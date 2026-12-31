import { DurableObject } from 'cloudflare:workers';
import { Directory } from './directory.js';
import { google } from './google.js';
import { accepts, beats, FILE_ID, IMAGE_TYPES, MAX_ELEMENT, MAX_FILE, MAX_ORIGINAL, MAX_STICKER, MOST_STICKERS } from './rules.js';

const BOARD_ID = /^[A-Za-z0-9]{22}$/;
const MAX_ELEMENTS = 20_000;
const MAX_FILES = 5_000;
const MAX_COVER = 100_000, COVER_TYPES = new Set(['image/webp', 'image/jpeg']); // browsers send about 10 KB
const PIECE = 4_000_000; // a row can hold at most 8 MB, so larger images are kept in pieces
const MAX_PEOPLE = 50;
const MAX_MESSAGE = 2_000_000;
const KEEP_DELETED = 24 * 60 * 60 * 1000; // so undo and brief disconnections still work

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
const cleanName = (v, fallback, max = 80) => (typeof v === 'string' && v.trim().slice(0, max)) || fallback;

// What others on the board see. Account ids stay on the server.
const shown = (p) => ({ id: p.id, name: p.user ? p.name : `${p.name} (guest)` });

// Kept up to date by the app itself, not changed by a person: an upload that finished, an arrow attached, the order of things.
const QUIET = new Set(['version', 'versionNonce', 'updated', 'status', 'index', 'boundElements', 'seed']);
const changed = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].some((k) => !QUIET.has(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k]));

function imageResponse(body, type, more) {
  return new Response(body, { headers: {
    ...more,
    'content-type': IMAGE_TYPES.has(type) ? type : 'application/octet-stream',
    'cache-control': 'private, max-age=31536000, immutable', // a file never changes under its id
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", // an SVG opened directly must not run scripts
  } });
}

export { Directory };

// __Host- cookies need https, which local development does not have.
const cookieName = (url) => (url.protocol === 'https:' ? '__Host-wb' : 'wb');
export function readCookie(request, name) {
  return request.headers.get('cookie')?.split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';
}
export const sessionCookie = (url, token) => `${cookieName(url)}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? 60 * 86_400 : 0}${url.protocol === 'https:' ? '; Secure' : ''}`;

/** Browsers only show a close reason if the connection opened first. */
function refuse(code, reason) {
  const [client, server] = Object.values(new WebSocketPair());
  server.accept(); server.close(code, reason);
  return new Response(null, { status: 101, webSocket: client });
}

/** The small photo beside a board's name in the list. Kept with the accounts, so showing the list wakes no boards. */
async function coverPhoto(request, directory, token, id, version) {
  if (request.method === 'GET' && version) { const c = await directory.readCover(token, id, version); return c ? imageResponse(c.data, c.type) : json({ error: 'not found' }, 404); }
  if (request.method === 'DELETE') { const status = await directory.setCover(token, id, null); return json(status === 200 ? { ok: true } : { error: 'You can only view this board.' }, status); }
  if (request.method !== 'PUT') return json({ error: 'not allowed' }, 405);
  const type = request.headers.get('content-type'), size = Number(request.headers.get('content-length'));
  if (!COVER_TYPES.has(type)) return json({ error: 'That is not a picture.' }, 415);
  if (!(size > 0 && size <= MAX_COVER)) return json({ error: 'That picture is too big.' }, 413);
  const data = await request.arrayBuffer(); if (!data.byteLength || data.byteLength > MAX_COVER) return json({ error: 'That picture is too big.' }, 413);
  const status = await directory.setCover(token, id, type, data);
  return json(status === 200 ? { ok: true } : { error: 'You can only view this board.' }, status);
}

/** A person's own stickers, kept with their account. */
async function ownStickers(request, directory, token, id) {
  const { method } = request, answer = (status) => json(status === 200 ? { ok: true } : { error: status === 401 ? 'Sign in to keep your own stickers.' : `You can keep ${MOST_STICKERS} stickers of your own. Remove one first.` }, status);
  if (!id) { if (method !== 'GET') return json({ error: 'not allowed' }, 405); const stickers = await directory.stickers(token); return stickers ? json({ stickers }) : answer(401); }
  if (!FILE_ID.test(id)) return json({ error: 'not found' }, 404);
  if (method === 'GET') { const s = await directory.readSticker(token, id); return s ? imageResponse(s.data, s.type) : json({ error: 'not found' }, 404); }
  if (method === 'DELETE') return answer(await directory.setSticker(token, id, null));
  if (method !== 'PUT') return json({ error: 'not allowed' }, 405);
  const type = request.headers.get('content-type'), size = Number(request.headers.get('content-length'));
  if (!['image/webp', 'image/png'].includes(type)) return json({ error: 'That is not a picture.' }, 415);
  if (!(size > 0 && size <= MAX_STICKER)) return json({ error: 'That picture is too big.' }, 413);
  const data = await request.arrayBuffer(); if (!data.byteLength || data.byteLength > MAX_STICKER) return json({ error: 'That picture is too big.' }, 413);
  return answer(await directory.setSticker(token, id, type, data));
}

/** The photo as it was added, for Download. Boards themselves only load the light copy. */
async function originalPhoto(request, env, { directory, board, id, file, role }) {
  const { method } = request, key = `${id}/${file}/original`;
  if (role === 'view') return json({ error: 'view only' }, 403); // originals can hold hidden details, such as where a photo was taken
  if (method === 'GET' || method === 'HEAD') {
    const about = await board.aboutOriginal(file);
    if (!about) return method === 'HEAD' ? new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } }) : json({ error: 'not found' }, 404);
    const name = encodeURIComponent(about.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
    const headers = { 'content-disposition': `attachment; filename*=UTF-8''${name}`, 'content-length': String(about.size) };
    if (method === 'HEAD') return imageResponse(null, about.type, headers);
    const body = about.pieces ? await board.readOriginal(file) : (await env.FILES?.get(key))?.body;
    return body ? imageResponse(body.pipeThrough(new FixedLengthStream(about.size)), about.type, headers) : json({ error: 'not found' }, 404);
  }
  if (method !== 'PUT') return json({ error: 'not allowed' }, 405);
  const type = request.headers.get('content-type'), size = Number(request.headers.get('content-length'));
  if (!IMAGE_TYPES.has(type)) return json({ error: 'not an image' }, 415);
  if (!(size > 0) || !request.body) return json({ error: 'empty' }, 411);
  if (size > MAX_ORIGINAL) return json({ error: 'too big' }, 413);
  if (!await board.hasFile(file)) return json({ error: 'not found' }, 404); // the light copy comes first
  if (await board.aboutOriginal(file)) return json({ ok: true });
  if (!await directory.roomForOriginal(size)) return json({ error: 'full' }, 507);
  let name = ''; try { name = decodeURIComponent(request.headers.get('x-wb-name') ?? ''); } catch { /* not a name */ }
  name = name.replace(/[\\/:*?"<>|\x00-\x1f\x7f]+/g, ' ').trim().slice(-150).toWellFormed() || 'Photo';
  if (env.FILES) { await env.FILES.put(key, request.body, { httpMetadata: { contentType: type } }); await board.noteOriginal(file, type, name, size, null); }
  else if (!await board.keepOriginal(file, type, name, size, request.body)) return json({ error: 'incomplete' }, 400);
  return json({ ok: true }, 201);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), { pathname } = url, method = request.method;
    const directory = env.DIRECTORY.get(env.DIRECTORY.idFromName('main'));
    const token = readCookie(request, cookieName(url));

    // Other websites must not act for a signed-in visitor.
    const origin = request.headers.get('origin'), upgrade = request.headers.get('upgrade') === 'websocket';
    if ((method !== 'GET' || upgrade) && origin && origin !== url.origin) return json({ error: 'Wrong origin.' }, 403);

    if (pathname.startsWith('/api/google/')) return google(request, env, { url, token, directory, sessionCookie });

    const cover = pathname.match(/^\/api\/boards\/([A-Za-z0-9]{22})\/cover(?:\/([a-z0-9]+))?$/i);
    if (cover) return coverPhoto(request, directory, token, cover[1], cover[2]);

    const sticker = pathname.match(/^\/api\/stickers(?:\/([^/]+))?$/);
    if (sticker) return ownStickers(request, directory, token, sticker[1]);

    const m = pathname.match(/^\/api\/boards\/([^/]+)\/(ws|files\/([^/]+?)(\/original)?)$/);
    if (!m) { // accounts, teams and sharing
      if (Number(request.headers.get('content-length')) > 20_000) return json({ error: 'Too big.' }, 413);
      const headers = new Headers({ 'x-wb-session': token, 'cf-connecting-ip': request.headers.get('cf-connecting-ip') ?? '' });
      const res = await directory.fetch(new Request(request.url, { method, headers, body: method === 'GET' || method === 'DELETE' ? undefined : await request.text() }));
      const out = new Response(res.body, res), session = out.headers.get('x-wb-set-session');
      out.headers.delete('x-wb-set-session'); out.headers.set('cache-control', 'no-store');
      if (session !== null) out.headers.append('set-cookie', sessionCookie(url, session));
      return out;
    }

    // Everything below touches a board's contents, so check access first.
    const [, id, rest, file, original] = m;
    if (!BOARD_ID.test(id)) return json({ error: 'not found' }, 404);
    const board = env.BOARD.get(env.BOARD.idFromName(id));
    const who = await directory.access(token, id, rest === 'ws');
    let role = who.role ?? 'none';
    if (!who.known) { // made before accounts existed: anyone with the link may edit
      if (!(await board.oldTitle())) return upgrade ? refuse(4404, 'no such board') : json({ error: 'not found' }, 404);
      role = 'edit';
    }

    if (rest === 'ws') {
      if (!upgrade) return json({ error: 'expected websocket' }, 426);
      if (role === 'none') return refuse(4403, who.user ? 'denied' : 'signin');
      const headers = new Headers(request.headers);
      headers.delete('cookie');
      headers.set('x-wb-visitor', encodeURIComponent(JSON.stringify({ role, user: who.user?.id ?? null, name: who.user?.name ?? null }))); // replaces anything the visitor sent
      return board.fetch(new Request(request, { headers }));
    }
    if (!FILE_ID.test(file) || role === 'none') return json({ error: 'not found' }, 404);
    if (original) return originalPhoto(request, env, { directory, board, id, file, role });
    if (method === 'GET') {
      const stored = await env.FILES?.get(`${id}/${file}`); // straight from R2, without waking the board
      if (stored) return imageResponse(stored.body, stored.httpMetadata?.contentType);
      const kept = await board.readFile(file);
      return kept ? imageResponse(kept.data, kept.type) : json({ error: 'not found' }, 404);
    }
    if (method !== 'PUT') return json({ error: 'not allowed' }, 405);
    if (role === 'view') return json({ error: 'view only' }, 403);
    const type = request.headers.get('content-type');
    if (!IMAGE_TYPES.has(type)) return json({ error: 'not an image' }, 415);
    if (Number(request.headers.get('content-length')) > MAX_FILE) return json({ error: 'too big' }, 413);
    const room = await board.canStore(file);
    if (room !== 'ok') return room === 'have' ? json({ ok: true }) : json({ error: room }, room === 'full' ? 507 : 404);
    if (!request.body) return json({ error: 'empty' }, 400);
    if (env.FILES) {
      const data = await request.arrayBuffer();
      if (!data.byteLength || data.byteLength > MAX_FILE) return json({ error: 'too big' }, 413);
      await env.FILES.put(`${id}/${file}`, data, { httpMetadata: { contentType: type } });
      await board.noteFile(file, type, data.byteLength);
    } else if (!await board.keepFile(file, type, request.body)) return json({ error: 'too big' }, 413); // passed on as it arrives: the free plan allows little work here
    return json({ ok: true }, 201);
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
      CREATE TABLE elements (id TEXT PRIMARY KEY, version INTEGER, nonce INTEGER, gone INTEGER, data TEXT NOT NULL, made INTEGER, maker TEXT, edited INTEGER, editor TEXT) WITHOUT ROWID;
      CREATE TABLE files (id TEXT PRIMARY KEY, type TEXT, size INTEGER, added INTEGER, data BLOB);
      CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;`);
    this.setMeta('id', id);
    this.setMeta('title', title);
  }

  /** Who made and last changed each thing. Boards from before 31 December 2026 do not have these yet, and what was on them stays without a maker. */
  track() {
    if (this.tracked) return;
    const have = this.all('PRAGMA table_info(elements)').map((c) => c.name);
    for (const c of ['made INTEGER', 'maker TEXT', 'edited INTEGER', 'editor TEXT']) if (!have.includes(c.split(' ')[0])) this.sql.exec(`ALTER TABLE elements ADD COLUMN ${c}`);
    this.tracked = true;
  }

  oldTitle() { return this.exists() ? this.getMeta('title') : null; }
  rename(title) { if (this.exists()) { this.setMeta('title', title); this.send({ t: 'title', title }); } }
  directory() { return this.env.DIRECTORY.get(this.env.DIRECTORY.idFromName('main')); }

  /** Sharing changed: apply it to people already here. */
  async recheck(dropUser) {
    const open = this.ctx.getWebSockets().map((ws) => [ws, ws.deserializeAttachment()]);
    if (!open.length) return;
    const roles = await this.directory().rolesFor(this.getMeta('id'), open.map(([, me]) => me.user));
    open.forEach(([ws, me], i) => {
      if (roles[i] === 'none' || (dropUser && me.user === dropUser)) return ws.close(4403, me.user && roles[i] === 'none' ? 'denied' : 'signin');
      if (roles[i] === me.role) return;
      ws.serializeAttachment({ ...me, role: roles[i] });
      try { ws.send(JSON.stringify({ t: 'role', role: roles[i] })); } catch { /* already closing */ }
    });
  }

  /** Keeps "last edited" roughly right without a request for every change. */
  noteEdit(title) {
    const now = Date.now();
    if (!title && now - (this.noted ?? 0) < 60_000) return;
    this.noted = now;
    this.ctx.waitUntil(this.directory().touched(this.getMeta('id'), title).catch(() => {}));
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
  noteFile(file, type, size, data = null) {
    if (this.exists()) this.sql.exec('INSERT OR REPLACE INTO files (id, type, size, added, data) VALUES (?, ?, ?, ?, ?)', file, type, size, Date.now(), data);
  }
  // Boards made before large images were allowed do not have this table yet.
  pieces() { this.sql.exec('CREATE TABLE IF NOT EXISTS pieces (file TEXT, n INTEGER, data BLOB NOT NULL, PRIMARY KEY (file, n)) WITHOUT ROWID'); }
  /** False if there is nothing, or too much. */
  async keepFile(file, type, body) {
    const parts = []; let size = 0;
    for await (const part of body) { size += part.byteLength; if (size > MAX_FILE) return false; parts.push(part); }
    if (!size || !this.exists()) return false;
    const data = new Uint8Array(size); let at = 0;
    for (const part of parts) { data.set(part, at); at += part.byteLength; }
    if (size <= PIECE) { this.noteFile(file, type, size, data); return true; }
    this.pieces();
    this.ctx.storage.transactionSync(() => {
      for (let n = 0; n * PIECE < size; n++) this.sql.exec('INSERT OR REPLACE INTO pieces (file, n, data) VALUES (?, ?, ?)', file, n, data.slice(n * PIECE, (n + 1) * PIECE));
      this.noteFile(file, type, size);
    });
    return true;
  }
  readFile(file) {
    if (!this.exists()) return null;
    const f = this.all('SELECT type, size, data FROM files WHERE id = ?', file)[0];
    if (!f) return null;
    if (f.data) return { type: f.type, data: f.data };
    this.pieces();
    if (!this.all('SELECT 1 FROM pieces WHERE file = ? LIMIT 1', file).length) return null;
    return { type: f.type, data: this.readPieces(file) };
  }
  readPieces(key) {
    let n = 0;
    const next = () => this.all('SELECT data FROM pieces WHERE file = ? AND n = ?', key, n++)[0]?.data;
    return new ReadableStream({ type: 'bytes', pull(c) { const data = next(); if (data) c.enqueue(new Uint8Array(data)); else { c.close(); c.byobRequest?.respond(0); } } });
  }
  // ---- original photos, kept only to be downloaded ----
  hasFile(file) { return this.exists() && this.all('SELECT 1 FROM files WHERE id = ?', file).length > 0; }
  originals() { this.pieces(); this.sql.exec('CREATE TABLE IF NOT EXISTS originals (id TEXT PRIMARY KEY, type TEXT, name TEXT, size INTEGER, pieces TEXT) WITHOUT ROWID'); }
  aboutOriginal(file) {
    if (!this.exists()) return null;
    this.originals();
    return this.all('SELECT type, name, size, pieces FROM originals WHERE id = ?', file)[0] ?? null;
  }
  async noteOriginal(file, type, name, size, pieces) {
    this.originals();
    this.sql.exec('INSERT OR REPLACE INTO originals (id, type, name, size, pieces) VALUES (?, ?, ?, ?, ?)', file, type, name, size, pieces);
    await this.countOriginals();
  }
  /** Tells the directory how much this board holds. A total, not a change, so a lost message corrects itself. */
  countOriginals() { return this.directory().originalsOn(this.getMeta('id'), this.all('SELECT COALESCE(SUM(size), 0) AS n FROM originals')[0].n); }
  /** Written piece by piece as it arrives, so a large photo never fills the memory. */
  async keepOriginal(file, type, name, size, body) {
    this.originals();
    const key = `~${crypto.randomUUID()}`, piece = new Uint8Array(PIECE); let used = 0, n = 0, total = 0, done = false;
    const write = () => { this.sql.exec('INSERT INTO pieces (file, n, data) VALUES (?, ?, ?)', key, n++, piece.slice(0, used)); used = 0; };
    (this.arriving ??= new Set()).add(key);
    try {
      for await (let part of body) {
        total += part.byteLength; if (total > size) return false;
        while (part.byteLength) { const take = Math.min(part.byteLength, PIECE - used); piece.set(part.subarray(0, take), used); used += take; part = part.subarray(take); if (used === PIECE) write(); }
      }
      if (total !== size || !this.hasFile(file) || this.aboutOriginal(file)) return total === size;
      if (used) write();
      await this.noteOriginal(file, type, name, size, key);
      return done = true;
    } finally { this.arriving.delete(key); if (!done && this.exists() && !this.all('SELECT 1 FROM originals WHERE pieces = ?', key).length) this.sql.exec('DELETE FROM pieces WHERE file = ?', key); }
  }
  readOriginal(file) { const about = this.aboutOriginal(file); return about?.pieces ? this.readPieces(about.pieces) : null; }

  async dropFiles(ids) {
    const board = this.getMeta('id');
    this.originals();
    for (const f of ids) {
      const about = this.aboutOriginal(f); if (!about) continue;
      if (about.pieces) this.sql.exec('DELETE FROM pieces WHERE file = ?', about.pieces); else await this.env.FILES?.delete(`${board}/${f}/original`);
      this.sql.exec('DELETE FROM originals WHERE id = ?', f);
    }
    if (this.env.FILES) for (let i = 0; i < ids.length; i += 1000) await this.env.FILES.delete(ids.slice(i, i + 1000).map((f) => `${board}/${f}`));
    this.pieces();
    for (const f of ids) { this.sql.exec('DELETE FROM files WHERE id = ?', f); this.sql.exec('DELETE FROM pieces WHERE file = ?', f); }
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
    this.originals(); // uploads that were cut off
    for (const { file } of this.all("SELECT DISTINCT file FROM pieces WHERE file LIKE '~%' AND file NOT IN (SELECT pieces FROM originals WHERE pieces IS NOT NULL)")) if (!this.arriving?.has(file)) this.sql.exec('DELETE FROM pieces WHERE file = ?', file);
    if (unused.length) this.ctx.waitUntil(this.countOriginals().catch(() => {}));
  }

  // ---- live editing ----
  async fetch(request) {
    const visitor = JSON.parse(decodeURIComponent(request.headers.get('x-wb-visitor')));
    const [client, server] = Object.values(new WebSocketPair());
    const refuse = !this.exists() ? [4404, 'no such board']
      : this.ctx.getWebSockets().length >= MAX_PEOPLE ? [4429, 'board is full'] : null;
    if (refuse) { server.accept(); server.close(...refuse); }
    else {
      if (!this.ctx.getWebSockets().length) await this.tidy();
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment(visitor);
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_MESSAGE) return ws.close(1009, 'too big');
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    const me = ws.deserializeAttachment();
    if (!me || (!me.id && msg.t !== 'hello')) return;
    const canEdit = me.role === 'edit' || me.role === 'manage';

    switch (msg.t) {
      case 'hello': return me.id ? undefined : this.hello(ws, me, msg);
      case 'save': return canEdit ? this.save(ws, me, msg) : ws.send(JSON.stringify({ t: 'role', role: 'view' }));
      case 'live': { // cursors and unfinished drags: passed on, never stored
        const out = { t: 'live', by: me.id };
        const c = msg.c;
        if (Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1])) out.c = [c[0], c[1], c[2] === 'laser' ? 'laser' : 'pointer', c[3] === 'down' ? 'down' : 'up'];
        if (canEdit && Array.isArray(msg.els)) out.els = msg.els.filter(accepts);
        return this.send(out, ws);
      }
      case 'info': return this.info(ws, me, msg);
      case 'name':
        if (me.user) return; // account names are changed under Your account
        me.name = cleanName(msg.name, 'Guest', 40);
        ws.serializeAttachment(me);
        return this.send({ t: 'join', peer: shown(me) }, ws);
      case 'title': {
        if (!canEdit) return;
        const title = cleanName(msg.title, 'Untitled board');
        this.setMeta('title', title); this.noteEdit(title);
        return this.send({ t: 'title', title }, ws);
      }
    }
  }

  hello(ws, visitor, msg) {
    const me = { ...visitor, id: crypto.randomUUID().slice(0, 8), name: visitor.name ?? cleanName(msg.name, 'Guest', 40) };
    const peers = this.ctx.getWebSockets().map((s) => s.deserializeAttachment()).filter((p) => p?.id).map(shown);
    ws.serializeAttachment(me);
    const els = this.all('SELECT data FROM elements').map((r) => r.data);
    ws.send(`{"t":"init","role":"${me.role}","me":${JSON.stringify(shown(me))},"title":${JSON.stringify(this.getMeta('title'))},"peers":${JSON.stringify(peers)},"els":[${els.join(',')}]}`);
    this.send({ t: 'join', peer: shown(me) }, ws);
  }

  /** About one thing, or several taken together: a table is many shapes. */
  info(ws, me, { n, ids, file }) {
    if (!Number.isInteger(n) || !Array.isArray(ids)) return;
    if (!me.user && me.role === 'view') return ws.send(JSON.stringify({ t: 'info', n })); // names are not for everyone who has a link
    this.track();
    const rows = ids.slice(0, 5000).flatMap((id) => (typeof id === 'string' ? this.all("SELECT made, maker, edited, editor, json_extract(data, '$.updated') AS updated FROM elements WHERE id = ?", id) : []));
    const out = { t: 'info', n, found: rows.length > 0 };
    if (rows.length && rows.every((r) => r.made)) { const r = rows.reduce((a, b) => (b.made < a.made ? b : a)); out.made = { at: r.made, by: r.maker }; }
    // Without a record, the browser that changed it last still noted when.
    const edits = rows.map((r) => (r.edited ? { at: r.edited, by: r.editor } : r.made ? null : { at: r.updated, by: null })).filter((e) => e?.at > 1);
    if (edits.length) out.edited = edits.reduce((a, b) => (b.at > a.at ? b : a));
    if (typeof file === 'string') {
      const f = this.all('SELECT added FROM files WHERE id = ?', file)[0], original = me.role !== 'view' && f && this.aboutOriginal(file);
      if (f) out.file = { added: f.added, ...(original ? { name: original.name, size: original.size } : {}) };
    }
    ws.send(JSON.stringify(out));
  }

  save(ws, me, msg) {
    if (!Array.isArray(msg.els)) return;
    this.track();
    const now = Date.now(), name = shown(me).name;
    const kept = [], newer = [], refused = [];
    let count = null;
    this.ctx.storage.transactionSync(() => {
      for (const e of msg.els) {
        const data = accepts(e) && JSON.stringify(e);
        if (!data || data.length > MAX_ELEMENT) { refused.push(e?.id); continue; }
        const row = this.all('SELECT version, nonce AS versionNonce, data, made, maker, edited, editor FROM elements WHERE id = ?', e.id)[0];
        if (!beats(e, row)) {
          if (row.version !== e.version || row.versionNonce !== e.versionNonce) newer.push(JSON.parse(row.data));
          continue;
        }
        if (!row) {
          count ??= this.all('SELECT COUNT(*) AS n FROM elements')[0].n;
          if (count >= MAX_ELEMENTS) { refused.push(e.id); continue; }
          count++;
        }
        const who = !row ? [now, name, null, null] : changed(JSON.parse(row.data), e) ? [row.made, row.maker, now, name] : [row.made, row.maker, row.edited, row.editor];
        this.sql.exec('INSERT OR REPLACE INTO elements (id, version, nonce, gone, data, made, maker, edited, editor) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', e.id, e.version, e.versionNonce, e.isDeleted ? now : null, data, ...who);
        kept.push(e);
      }
    });
    ws.send(JSON.stringify({ t: 'ack', n: msg.n, newer, refused }));
    if (kept.length) this.noteEdit();
    if (kept.length) this.send({ t: 'saved', by: me.id, els: kept }, ws);
  }

  send(msg, except) {
    const data = JSON.stringify(msg);
    for (const s of this.ctx.getWebSockets()) {
      if (s === except || !s.deserializeAttachment()?.id) continue;
      try { s.send(data); } catch { /* already closing */ }
    }
  }

  gone(ws) {
    const me = ws.deserializeAttachment();
    if (me?.id) this.send({ t: 'leave', id: me.id }, ws);
  }
  webSocketClose(ws) { this.gone(ws); }
  webSocketError(ws) { this.gone(ws); }
}
