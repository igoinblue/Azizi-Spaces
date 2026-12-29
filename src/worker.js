import { DurableObject } from 'cloudflare:workers';
import { accepts, beats, FILE_ID, IMAGE_TYPES, MAX_ELEMENT, MAX_FILE } from './rules.js';

const BOARD_ID = /^[A-Za-z0-9]{22}$/;
const MAX_ELEMENTS = 20_000;
const MAX_FILES = 5_000;
const MAX_PEOPLE = 50;
const MAX_MESSAGE = 2_000_000;
const KEEP_DELETED = 24 * 60 * 60 * 1000; // so undo and brief disconnections still work

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const cleanName = (v, fallback, max = 80) => (typeof v === 'string' && v.trim().slice(0, max)) || fallback;
const decode = (v) => { try { return decodeURIComponent(v ?? ''); } catch { return ''; } };

function newBoardId() {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  while (out.length < 22) {
    for (const b of crypto.getRandomValues(new Uint8Array(32))) {
      if (b < 248 && out.length < 22) out += abc[b % 62]; // 248 = 4 * 62, avoids bias
    }
  }
  return out;
}

async function keyMatches(given, wanted) {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([given, wanted].map((s) => crypto.subtle.digest('SHA-256', enc.encode(String(s ?? '')))));
  return crypto.subtle.timingSafeEqual(a, b);
}

function imageResponse(body, type) {
  return new Response(body, { headers: {
    'content-type': IMAGE_TYPES.has(type) ? type : 'application/octet-stream',
    'cache-control': 'private, max-age=31536000, immutable', // a file never changes under its id
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", // an SVG opened directly must not run scripts
  } });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    // When CREATE_KEY is set, only people who know it can add or delete boards.
    const allowed = async () => !env.CREATE_KEY || keyMatches(decode(request.headers.get('x-create-key')), env.CREATE_KEY);

    if (pathname === '/api/boards' && request.method === 'POST') {
      if (!(await allowed())) return json({ error: 'key' }, 401);
      const body = await request.json().catch(() => ({}));
      const id = newBoardId(), title = cleanName(body?.title, 'Untitled board');
      await env.BOARD.get(env.BOARD.idFromName(id)).create(id, title);
      return json({ id, title }, 201);
    }

    const m = pathname.match(/^\/api\/boards\/([^/]+)(?:\/(ws|files\/([^/]+)))?$/);
    if (!m || !BOARD_ID.test(m[1])) return json({ error: 'not found' }, 404);
    const [, id, rest, file] = m, board = env.BOARD.get(env.BOARD.idFromName(id));

    if (rest === 'ws') {
      if (request.headers.get('upgrade') !== 'websocket') return json({ error: 'expected websocket' }, 426);
      return board.fetch(request);
    }
    if (file) {
      if (!FILE_ID.test(file)) return json({ error: 'not found' }, 404);
      if (request.method === 'GET') {
        const stored = await env.FILES?.get(`${id}/${file}`); // straight from R2, without waking the board
        if (stored) return imageResponse(stored.body, stored.httpMetadata?.contentType);
        const kept = await board.readFile(file);
        return kept ? imageResponse(kept.data, kept.type) : json({ error: 'not found' }, 404);
      }
      if (request.method === 'PUT') {
        const type = request.headers.get('content-type');
        if (!IMAGE_TYPES.has(type)) return json({ error: 'not an image' }, 415);
        if (Number(request.headers.get('content-length')) > MAX_FILE) return json({ error: 'too big' }, 413);
        const room = await board.canStore(file);
        if (room !== 'ok') return room === 'have' ? json({ ok: true }) : json({ error: room }, room === 'full' ? 507 : 404);
        const data = await request.arrayBuffer();
        if (!data.byteLength || data.byteLength > MAX_FILE) return json({ error: 'too big' }, 413);
        if (env.FILES) await env.FILES.put(`${id}/${file}`, data, { httpMetadata: { contentType: type } });
        await board.storeFile(file, type, data.byteLength, env.FILES ? null : data);
        return json({ ok: true }, 201);
      }
      return json({ error: 'not allowed' }, 405);
    }
    if (request.method === 'DELETE' && !rest) {
      if (!(await allowed())) return json({ error: 'key' }, 401);
      await board.destroy();
      return json({ ok: true });
    }
    return json({ error: 'not found' }, 404);
  },
};

/**
 * One instance per board. It sleeps whenever nobody is sending anything, even
 * with people connected, and Cloudflare does not bill sleeping time.
 */
export class Board extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    // Keep-alives are answered without waking the board.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  all(q, ...args) { return this.sql.exec(q, ...args).toArray(); }

  // Checked without writing, so guessing at links never creates storage.
  exists() { return this.all("SELECT 1 FROM sqlite_master WHERE type='table' AND name='elements'").length > 0; }

  create(id, title) {
    // WITHOUT ROWID makes each saved change cost one written row, not two.
    this.sql.exec(`
      CREATE TABLE elements (id TEXT PRIMARY KEY, version INTEGER, nonce INTEGER, gone INTEGER, data TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE files (id TEXT PRIMARY KEY, type TEXT, size INTEGER, added INTEGER, data BLOB);
      CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;`);
    this.setMeta('id', id);
    this.setMeta('title', title);
  }

  getMeta(k) { return this.all('SELECT v FROM meta WHERE k = ?', k)[0]?.v; }
  setMeta(k, v) { this.sql.exec('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', k, v); }

  async destroy() {
    if (this.exists()) await this.dropFiles(this.all('SELECT id FROM files').map((r) => r.id));
    for (const ws of this.ctx.getWebSockets()) ws.close(4404, 'deleted');
    await this.ctx.storage.deleteAll();
  }

  // ---- images ----
  canStore(file) {
    if (!this.exists()) return 'missing';
    if (this.all('SELECT 1 FROM files WHERE id = ?', file).length) return 'have';
    return this.all('SELECT COUNT(*) AS n FROM files')[0].n >= MAX_FILES ? 'full' : 'ok';
  }
  storeFile(file, type, size, data) {
    if (this.exists()) this.sql.exec('INSERT OR REPLACE INTO files (id, type, size, added, data) VALUES (?, ?, ?, ?, ?)', file, type, size, Date.now(), data);
  }
  readFile(file) {
    if (!this.exists()) return null;
    const f = this.all('SELECT type, data FROM files WHERE id = ?', file)[0];
    return f?.data ? { type: f.type, data: f.data } : null;
  }
  async dropFiles(ids) {
    const board = this.getMeta('id');
    if (this.env.FILES) for (let i = 0; i < ids.length; i += 1000) await this.env.FILES.delete(ids.slice(i, i + 1000).map((f) => `${board}/${f}`));
    for (const f of ids) this.sql.exec('DELETE FROM files WHERE id = ?', f);
  }

  /** Forgets things deleted over a day ago, and images nothing uses any more. */
  async tidy() {
    const before = Date.now() - KEEP_DELETED;
    this.sql.exec('DELETE FROM elements WHERE gone < ?', before); // NULL (not deleted) never matches
    const files = this.all('SELECT id FROM files WHERE added < ?', before);
    if (!files.length) return;
    const used = new Set(this.all("SELECT json_extract(data, '$.fileId') AS f FROM elements WHERE json_extract(data, '$.type') = 'image'").map((r) => r.f));
    const unused = files.map((r) => r.id).filter((f) => !used.has(f));
    if (unused.length) await this.dropFiles(unused);
  }

  // ---- live editing ----
  async fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    const refuse = !this.exists() ? [4404, 'no such board']
      : this.ctx.getWebSockets().length >= MAX_PEOPLE ? [4429, 'board is full'] : null;
    if (refuse) { server.accept(); server.close(...refuse); }
    else {
      if (!this.ctx.getWebSockets().length) await this.tidy();
      this.ctx.acceptWebSocket(server);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE) return ws.close(1009, 'too big');
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    const me = ws.deserializeAttachment();
    if (!me && msg.t !== 'hello') return;

    switch (msg.t) {
      case 'hello': return me ? undefined : this.hello(ws, msg);
      case 'save': return this.save(ws, me, msg);
      case 'live': { // cursors and unfinished drags: passed on, never stored
        const out = { t: 'live', by: me.id };
        const c = msg.c;
        if (Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1])) out.c = [c[0], c[1], c[2] === 'laser' ? 'laser' : 'pointer', c[3] === 'down' ? 'down' : 'up'];
        if (Array.isArray(msg.els)) out.els = msg.els.filter(accepts);
        return this.send(out, ws);
      }
      case 'name':
        me.name = cleanName(msg.name, 'Guest', 40);
        ws.serializeAttachment(me);
        return this.send({ t: 'join', peer: me }, ws);
      case 'title': {
        const title = cleanName(msg.title, 'Untitled board');
        this.setMeta('title', title);
        return this.send({ t: 'title', title }, ws);
      }
    }
  }

  hello(ws, msg) {
    const me = { id: crypto.randomUUID().slice(0, 8), name: cleanName(msg.name, 'Guest', 40) };
    const peers = this.ctx.getWebSockets().map((s) => s.deserializeAttachment()).filter(Boolean);
    ws.serializeAttachment(me);
    const els = this.all('SELECT data FROM elements').map((r) => r.data);
    ws.send(`{"t":"init","me":${JSON.stringify(me)},"title":${JSON.stringify(this.getMeta('title'))},"peers":${JSON.stringify(peers)},"els":[${els.join(',')}]}`);
    this.send({ t: 'join', peer: me }, ws);
  }

  save(ws, me, msg) {
    if (!Array.isArray(msg.els)) return;
    const kept = [], newer = [], refused = [];
    let count = null;
    this.ctx.storage.transactionSync(() => {
      for (const e of msg.els) {
        const data = accepts(e) && JSON.stringify(e);
        if (!data || data.length > MAX_ELEMENT) { refused.push(e?.id); continue; }
        const row = this.all('SELECT version, nonce AS versionNonce, data FROM elements WHERE id = ?', e.id)[0];
        if (!beats(e, row)) {
          if (row.version !== e.version || row.versionNonce !== e.versionNonce) newer.push(JSON.parse(row.data));
          continue;
        }
        if (!row) {
          count ??= this.all('SELECT COUNT(*) AS n FROM elements')[0].n;
          if (count >= MAX_ELEMENTS) { refused.push(e.id); continue; }
          count++;
        }
        this.sql.exec('INSERT OR REPLACE INTO elements (id, version, nonce, gone, data) VALUES (?, ?, ?, ?, ?)', e.id, e.version, e.versionNonce, e.isDeleted ? Date.now() : null, data);
        kept.push(e);
      }
    });
    ws.send(JSON.stringify({ t: 'ack', n: msg.n, newer, refused }));
    if (kept.length) this.send({ t: 'saved', by: me.id, els: kept }, ws);
  }

  send(msg, except) {
    const data = JSON.stringify(msg);
    for (const s of this.ctx.getWebSockets()) {
      if (s === except || !s.deserializeAttachment()) continue;
      try { s.send(data); } catch { /* already closing */ }
    }
  }

  gone(ws) {
    const me = ws.deserializeAttachment();
    if (me) this.send({ t: 'leave', id: me.id }, ws);
  }
  webSocketClose(ws) { this.gone(ws); }
  webSocketError(ws) { this.gone(ws); }
}
