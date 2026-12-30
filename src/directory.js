import { LOOK, MOST_STICKERS } from './rules.js';
import { DurableObject } from 'cloudflare:workers';
import { letters, mailReady, send } from './mail.js';

const DAY = 86_400_000;
const SESSION_DAYS = 60, INVITE_DAYS = 14, RESET_HOURS = 24, MAILED_RESET_HOURS = 1, CONFIRM_HOURS = 24, TRASH_DAYS = 30;
const LIMITS = { teamsPerPerson: 50, boardsPerTeam: 2000, membersPerTeam: 500 };
// Emails: to one address per hour, asked for from one network per hour, team invites per person per day, and in all per day.
const MAIL = { address: 5, network: 20, invites: 100, all: 1000, atOnce: 20 };
const ID = /^[A-Za-z0-9]{22}$/;
const ROLES = ['member', 'manager', 'admin'];
// Someone's role in a team ("m" is their row in members). Once a team is the organization, the role they have there counts in
// every team. The role kept with each team is left alone, so it counts again if the organization is turned off.
const ROLE = "COALESCE((SELECT o.role FROM members o WHERE o.user = m.user AND o.team = (SELECT v FROM site WHERE k = 'org')), m.role)";
const RANK = { none: 0, view: 1, edit: 2, manage: 3 };
export const best = (...roles) => roles.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'none');

class Problem extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }
const stop = (status, message, extra) => { throw new Problem(status, message, extra); };

export function randomId(length = 22) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  while (out.length < length) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 248 && out.length < length) out += abc[b % 62]; // 248 = 4 * 62, avoids bias
  return out;
}
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const same = (a, b) => { const e = new TextEncoder(), x = e.encode(a), y = e.encode(b); return x.length === y.length && crypto.subtle.timingSafeEqual(x, y); };

const text = (v, what, max = 80) => { const s = typeof v === 'string' ? v.trim() : ''; if (!s) stop(400, `Enter ${what}.`); return s.slice(0, max); };
const email = (v) => { const s = String(v ?? '').trim().toLowerCase(); if (s.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) stop(400, 'Enter a valid email address.'); return s; };
const oneOf = (v, list) => (list.includes(v) ? v : stop(400, 'That is not a valid choice.'));
// Browsers stretch the password (600,000 rounds of PBKDF2) before sending it, so
// what arrives is already a random-looking 256-bit key. See client/api.js.
const passKey = (v) => (typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) ? v : stop(400, 'Enter a password.'));

/**
 * Accounts, teams, and who may open which board. There is one of these for the
 * whole site. Board contents live elsewhere, one Durable Object per board.
 */
export class Directory extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.tries = new Map(); // failed sign-ins, kept in memory only
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS looks (user TEXT PRIMARY KEY, look TEXT NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, pass TEXT, salt TEXT, google TEXT UNIQUE, owner INTEGER NOT NULL DEFAULT 0, created INTEGER) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user TEXT NOT NULL, expires INTEGER) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS resets (hash TEXT PRIMARY KEY, user TEXT NOT NULL, expires INTEGER) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS members (team TEXT, user TEXT, role TEXT NOT NULL, joined INTEGER, PRIMARY KEY (team, user)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS members_user ON members (user);
      CREATE TABLE IF NOT EXISTS invites (token TEXT PRIMARY KEY, team TEXT NOT NULL, role TEXT NOT NULL, by TEXT, expires INTEGER) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS boards (id TEXT PRIMARY KEY, team TEXT NOT NULL, owner TEXT NOT NULL, title TEXT NOT NULL, team_access TEXT NOT NULL, link_access TEXT NOT NULL, created INTEGER, updated INTEGER, trashed INTEGER) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS boards_team ON boards (team);
      CREATE TABLE IF NOT EXISTS board_people (board TEXT, user TEXT, role TEXT NOT NULL, PRIMARY KEY (board, user)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS visits (user TEXT, board TEXT, at INTEGER, star INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user, board)) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS confirms (hash TEXT PRIMARY KEY, email TEXT NOT NULL, user TEXT, invite TEXT, expires INTEGER) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS mailed (n INTEGER PRIMARY KEY, who TEXT NOT NULL, at INTEGER);
      CREATE TABLE IF NOT EXISTS originals (board TEXT PRIMARY KEY, bytes INTEGER NOT NULL) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS covers (board TEXT PRIMARY KEY, version TEXT NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS stickers (user TEXT NOT NULL, id TEXT NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL, added INTEGER, PRIMARY KEY (user, id));
      CREATE TABLE IF NOT EXISTS site (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;`);
    // Added after the first release. "verified": we know the address is theirs.
    const has = (table, column) => this.all(`PRAGMA table_info(${table})`).some((c) => c.name === column);
    if (!has('users', 'verified')) { this.run('ALTER TABLE users ADD COLUMN verified INTEGER NOT NULL DEFAULT 0'); this.run('UPDATE users SET verified = 1 WHERE pass IS NULL'); } // no password: made by Google sign-in
    if (!has('resets', 'mailed')) this.run('ALTER TABLE resets ADD COLUMN mailed INTEGER NOT NULL DEFAULT 0');
    if (!has('invites', 'email')) this.run('ALTER TABLE invites ADD COLUMN email TEXT');
    // The person who runs the site is an admin of every team, including those made before that was a rule. Writes nothing once true.
    this.run("INSERT INTO members (team, user, role, joined) SELECT t.id, u.id, 'admin', ? FROM teams t JOIN users u ON u.owner = 1 WHERE NOT EXISTS (SELECT 1 FROM members m WHERE m.team = t.id AND m.user = u.id)", Date.now());
    this.run("UPDATE members SET role = 'admin' WHERE role != 'admin' AND user IN (SELECT id FROM users WHERE owner = 1)");
  }

  all(q, ...a) { return this.sql.exec(q, ...a).toArray(); }
  one(q, ...a) { return this.all(q, ...a)[0]; }
  run(q, ...a) { this.sql.exec(q, ...a); }
  tx(f) { return this.ctx.storage.transactionSync(f); }
  boardObject(id) { return this.env.BOARD.get(this.env.BOARD.idFromName(id)); }

  // ---------- space for original photos ----------
  /** Cloudflare's free plan stops saving once 5 GB is used, so originals may only take part of it. */
  roomForOriginal(size) { return this.one('SELECT COALESCE(SUM(bytes), 0) AS n FROM originals').n + size <= Number(this.env.ORIGINALS_GB ?? 3) * 1e9; }
  originalsOn(board, bytes) { if (bytes) this.run('INSERT OR REPLACE INTO originals (board, bytes) VALUES (?, ?)', board, bytes); else this.run('DELETE FROM originals WHERE board = ?', board); }

  // ---------- who may do what ----------
  role(userId, board) {
    if (!board || board.trashed) return 'none';
    if (userId) {
      if (board.owner === userId) return 'manage';
      const member = this.one('SELECT 1 FROM members WHERE team = ? AND user = ?', board.team, userId);
      if (member) return best(board.team_access, board.link_access, this.one('SELECT role FROM board_people WHERE board = ? AND user = ?', board.id, userId)?.role ?? 'none');
    }
    return board.link_access;
  }
  /** Is it in this team member's list? Other people's private boards are not, and one shared only by link is only once they opened it. */
  listed(b, user) {
    if (b.owner === user) return true;
    if (!this.one('SELECT 1 FROM members WHERE team = ? AND user = ?', b.team, user)) return false;
    return b.team_access !== 'none' || !!this.one('SELECT 1 FROM board_people WHERE board = ? AND user = ?', b.id, user) || (b.link_access !== 'none' && !!this.one('SELECT 1 FROM visits WHERE board = ? AND user = ? AND at > 0', b.id, user));
  }
  /** Only the person who runs the site moves and deletes boards, among those they can see. */
  runsBoard(b, me) {
    if (!me.owner) stop(403, 'Only the person who runs this site can move or delete boards.');
    if (!this.listed(b, me.id)) stop(404, 'Not found.');
  }
  /** Owners can take a board out of the trash only if the person who runs the site cannot see it there: they put it in before this rule. */
  mayRestore(b, me) { return me.owner ? this.listed(b, me.id) : b.owner === me.id && !this.listed(b, this.one('SELECT id FROM users WHERE owner = 1').id); }
  async whoIs(token) {
    if (!token) return null;
    return this.one('SELECT u.id, u.email, u.name, u.owner, u.verified, u.google IS NOT NULL AS google, u.pass IS NOT NULL AS pass FROM sessions s JOIN users u ON u.id = s.user WHERE s.hash = ? AND s.expires > ?', await sha(token), Date.now()) ?? null;
  }
  /** Asked by the front door for every live connection and image request. */
  async access(token, boardId, visiting = false) {
    const board = this.one('SELECT * FROM boards WHERE id = ?', boardId), user = await this.whoIs(token);
    if (!board) return { known: false, user: user && { id: user.id, name: user.name } };
    const role = this.role(user?.id, board);
    if (visiting && user && role !== 'none') this.run('INSERT INTO visits (user, board, at) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET at = excluded.at', user.id, boardId, Date.now());
    return { known: true, role, user: user && { id: user.id, name: user.name } };
  }
  // ---------- photos in the list ----------
  async readCover(token, boardId, version) {
    const board = this.board(boardId), user = await this.whoIs(token);
    if (!board || (this.role(user?.id, board) === 'none' && !(user && (board.owner === user.id || (user.owner && this.listed(board, user.id)))))) return null; // the owner and the person who runs the site see it in the trash too
    return this.one('SELECT type, data FROM covers WHERE board = ? AND version = ?', boardId, version) ?? null;
  }
  /** Anyone with an account who can edit the board. Without `type`, removes it. */
  async setCover(token, boardId, type, data) {
    const user = await this.whoIs(token), role = user ? this.role(user.id, this.board(boardId)) : 'none';
    if (RANK[role] < RANK.edit) return !user ? 401 : role === 'none' ? 404 : 403;
    if (type) this.run('INSERT OR REPLACE INTO covers (board, version, type, data) VALUES (?, ?, ?, ?)', boardId, randomId(8), type, data);
    else this.run('DELETE FROM covers WHERE board = ?', boardId);
    return 200;
  }

  // ---------- people's own stickers, seen only by them; a board keeps a copy of those put on it ----------
  async stickers(token) { const user = await this.whoIs(token); return user && this.all('SELECT id FROM stickers WHERE user = ? ORDER BY added DESC', user.id).map((s) => s.id); }
  async readSticker(token, id) { const user = await this.whoIs(token); return (user && this.one('SELECT type, data FROM stickers WHERE user = ? AND id = ?', user.id, id)) ?? null; }
  /** Without `type`, removes it. */
  async setSticker(token, id, type, data) {
    const user = await this.whoIs(token); if (!user) return 401;
    if (!type) this.run('DELETE FROM stickers WHERE user = ? AND id = ?', user.id, id);
    else {
      if (this.one('SELECT COUNT(*) AS n FROM stickers WHERE user = ? AND id != ?', user.id, id).n >= MOST_STICKERS) return 507;
      this.run('INSERT OR REPLACE INTO stickers (user, id, type, data, added) VALUES (?, ?, ?, ?, ?)', user.id, id, type, data, Date.now());
    }
    return 200;
  }

  /** Asked by a board after its sharing changed, about the people on it now. */
  rolesFor(boardId, userIds) {
    const board = this.one('SELECT * FROM boards WHERE id = ?', boardId);
    return board ? userIds.map((u) => this.role(u, board)) : userIds.map(() => 'none');
  }
  /** Told by a board that its contents or name changed. */
  touched(boardId, title) {
    if (title) this.run('UPDATE boards SET title = ?, updated = ? WHERE id = ?', title, Date.now(), boardId);
    else this.run('UPDATE boards SET updated = ? WHERE id = ?', Date.now(), boardId);
  }
  /** Applies new access to people already on these boards. Waits a moment at most: a board that is slow to wake must not hold up the answer, and carries on by itself. */
  recheck(ids, dropUser) {
    const all = Promise.all(ids.map((id) => this.boardObject(id).recheck(dropUser).catch(() => {})));
    this.ctx.waitUntil(all);
    return Promise.race([all, new Promise((done) => setTimeout(done, 1500))]);
  }
  visitedBy(user, team) {
    return this.all(`SELECT v.board FROM visits v JOIN boards b ON b.id = v.board WHERE v.user = ? AND v.at > ? ${team ? 'AND b.team = ?' : ''}`, ...[user, Date.now() - 7 * DAY, team].filter((x) => x !== undefined)).map((r) => r.board);
  }

  // ---------- requests ----------
  async fetch(request) {
    try {
      const url = new URL(request.url), path = url.pathname.replace(/^\/api\//, '').split('/'), method = request.method;
      const token = request.headers.get('x-wb-session') || '', ip = request.headers.get('cf-connecting-ip') || 'local';
      const body = method === 'GET' || method === 'DELETE' ? {} : (await request.json().catch(() => null)) ?? {};
      const me = await this.whoIs(token);
      const out = await this.route(`${method} ${path[0]}`, path.slice(1), { me, token, ip, body, url });
      if (out?.session !== undefined) return Response.json({ ok: true, ...out.body }, { headers: { 'x-wb-set-session': out.session ?? '' } });
      return Response.json(out ?? { ok: true });
    } catch (e) {
      if (e instanceof Problem) return Response.json({ error: e.message, ...e.extra }, { status: e.status });
      console.error(e);
      return Response.json({ error: 'Something went wrong. Try again.' }, { status: 500 });
    }
  }

  async route(key, [a, b, c], ctx) {
    const { me, body } = ctx;
    switch (key) { // open to everyone
      case 'GET me': return this.home(me);
      case 'POST signup': return this.signup(ctx);
      case 'POST signin': return this.signin(ctx);
      case 'POST forgot': return this.forgot(ctx);
      case 'POST confirm': return this.confirm(a, ctx);
      case 'POST reset': return this.finishReset(a, ctx);
      case 'GET invites': return this.showInvite(a, me);
      case 'GET boards': return this.showBoard(a, me);
      case 'POST signout': if (ctx.token) this.run('DELETE FROM sessions WHERE hash = ?', await sha(ctx.token)); return { session: null };
    }
    if (!me) stop(401, 'Sign in first.');
    switch (key) {
      case 'PATCH me': return this.updateMe(me, body);
      case 'POST confirm-email': return this.askConfirm(me, ctx.url);
      case 'POST reset-links': return this.makeReset(me, body);
      case 'POST invites': return this.acceptInvite(a, me);
      case 'POST teams':
        if (!a) { if (!this.mayAddTeams(me)) stop(403, 'Only team admins and managers can add teams.'); return this.createTeam(me, body); }
        if (b === 'invites') return body.emails === undefined ? this.makeInvite(a, me, body) : this.mailInvites(a, me, body, ctx.url);
        if (b === 'boards') return this.createBoard(a, me, body);
        if (b === 'people') return this.addPerson(a, me, body);
        if (b === 'organization') return this.setOrg(a, me, body);
        break;
      case 'GET teams': return a ? this.showTeam(a, me) : this.allTeams(me);
      case 'PATCH teams':
        if (b === 'members' && c) return this.setMember(a, c, me, body);
        if (!me.owner && !(this.org() && a !== this.org() && this.member(a, me) === 'manager')) this.admin(a, me); // with an organization, managers look after the other teams
        this.run('UPDATE teams SET name = ? WHERE id = ?', text(body.name, 'a team name', 60), a); return;
      case 'DELETE teams':
        if (b === 'members' && c) return this.removeMember(a, c, me);
        if (b === 'invites' && c) return this.cancelInvite(a, c, me);
        if (!b) return this.deleteTeam(a, me);
        break;
      case 'POST boards': if (b === 'claim') return this.claimBoard(a, me, body); break;
      case 'PATCH boards': return this.updateBoard(a, me, body);
      case 'PUT boards': if (b === 'people' && c) return this.shareWith(a, c, me, body); break;
      case 'DELETE boards': return this.destroyBoard(a, me);
    }
    stop(404, 'Not found.');
  }

  // ---------- accounts ----------
  home(me) {
    const open = this.env.SIGNUP === 'open', first = !this.one('SELECT 1 FROM users LIMIT 1');
    const org = this.org();
    return {
      org: org && me && this.one('SELECT 1 FROM members WHERE team = ? AND user = ?', org, me.id) ? { id: org, name: this.one('SELECT name FROM teams WHERE id = ?', org).name } : undefined,
      me: me && { ...me, look: JSON.parse(this.one('SELECT look FROM looks WHERE user = ?', me.id)?.look ?? 'null') ?? undefined, owner: !!me.owner, google: !!me.google, pass: !!me.pass, verified: !!me.verified, addTeams: this.mayAddTeams(me) }, mail: mailReady(this.env), mailProblem: me?.owner ? this.ctx.storage.kv.get('mailProblem') : undefined, google: !!(this.env.GOOGLE_CLIENT_ID && this.env.GOOGLE_CLIENT_SECRET), signup: open || first ? 'open' : 'invite', first,
      teams: me ? this.all(`SELECT t.id, t.name, ${ROLE} AS role FROM members m JOIN teams t ON t.id = m.team WHERE m.user = ? ORDER BY t.id = ? DESC, t.name COLLATE NOCASE`, me.id, org ?? '') : [],
    };
  }
  async newSession(user) {
    const token = randomId(43), now = Date.now();
    this.run('DELETE FROM sessions WHERE user = ? AND expires < ?', user, now);
    this.run('INSERT INTO sessions (hash, user, expires) VALUES (?, ?, ?)', await sha(token), user, now + SESSION_DAYS * DAY);
    return token;
  }
  /**
   * An invite is either a link anyone may use until it expires, or was emailed
   * to one person. Whoever holds an emailed one has shown the address is theirs,
   * so only its hash is kept: a team admin must not be able to read it.
   */
  async validInvite(token) {
    if (!token) return undefined;
    return this.one('SELECT i.*, t.name AS teamName FROM invites i JOIN teams t ON t.id = i.team WHERE ((i.token = ? AND i.email IS NULL) OR (i.token = ? AND i.email IS NOT NULL)) AND i.expires > ?', String(token), await sha(String(token)), Date.now());
  }
  isFirst() { return !this.one('SELECT 1 FROM users LIMIT 1'); }
  mayJoin(inv) { if (!inv && !this.isFirst() && this.env.SIGNUP !== 'open') stop(403, 'You need an invite link to create an account here.'); }
  /** Until the site is set to open, new accounts need an invite. The very first account runs the site. */
  addUser({ email: address, name, pass = null, salt = null, google = null, verified = false, inv }) {
    this.mayJoin(inv);
    const first = this.isFirst();
    if (this.one('SELECT 1 FROM users WHERE email = ?', address)) stop(409, 'There is already an account with that email. Sign in instead.');
    const id = randomId();
    this.tx(() => {
      this.run('INSERT INTO users (id, email, name, pass, salt, google, owner, created, verified) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, address, name, pass, salt, google, first ? 1 : 0, Date.now(), verified ? 1 : 0);
      if (inv) this.join(inv, id);
      else this.createTeam({ id }, { name: `${name}'s team` });
      this.run('DELETE FROM confirms WHERE email = ?', address);
    });
    return id;
  }
  slow(key, max, minutes, count = true) {
    const now = Date.now(), t = this.tries.get(key);
    if (this.tries.size > 20_000) this.tries.clear();
    if (t && t.until > now && t.n >= max) stop(429, 'Too many tries. Wait a few minutes, then try again.');
    if (count) this.tries.set(key, t && t.until > now ? { ...t, n: t.n + 1 } : { n: 1, until: now + minutes * 60_000 });
  }
  async signup({ body, ip, url }) {
    this.slow(`up ${ip}`, 30, 60);
    const address = email(body.email), inv = await this.validInvite(body.invite), invited = inv?.email === address;
    this.mayJoin(inv);
    // The first account skips the email, so a mistake in the email settings cannot lock its owner out.
    if (mailReady(this.env) && !invited && !this.isFirst()) return this.startSignup(address, inv && body.invite, ip, url);
    const id = await this.newPerson(address, body, { inv, verified: invited });
    if (mailReady(this.env) && !invited) this.ctx.waitUntil(this.askConfirm({ id, email: address }, url).catch(() => {}));
    return { session: await this.newSession(id) };
  }
  async newPerson(address, body, more) {
    const name = text(body.name, 'your name', 40), key = passKey(body.key), salt = randomId();
    return this.addUser({ email: address, name, salt, pass: await sha(`${salt}:${key}`), ...more });
  }
  /**
   * Nothing is created, and no password is taken, until the link in the email is
   * opened. Otherwise someone could prepare an account in another person's name,
   * with a password they know. The answer never says whether the address is known.
   */
  async startSignup(address, invite, ip, url) {
    this.mayMail(address, ip);
    const token = await this.newConfirm(address, null, invite || null);
    const known = this.one('SELECT 1 FROM users WHERE email = ?', address);
    if (known) this.run('DELETE FROM confirms WHERE email = ? AND user IS NULL', address);
    this.ctx.waitUntil(this.mail(address, known ? letters.exists(`${url.origin}/signin`) : letters.signup(`${url.origin}/confirm/${token}`)));
    return { sent: true };
  }
  async newConfirm(address, user, invite = null) {
    const token = randomId(43), now = Date.now();
    this.run('DELETE FROM confirms WHERE expires < ?', now);
    this.run('INSERT INTO confirms (hash, email, user, invite, expires) VALUES (?, ?, ?, ?, ?)', await sha(token), address, user, invite, now + CONFIRM_HOURS * 3_600_000);
    return token;
  }
  /** Someone with an account from before emails were set up confirms their address. */
  async askConfirm(me, url) {
    if (!mailReady(this.env)) stop(400, 'This site does not send email.');
    if (me.verified) return { sent: true };
    this.mayMail(me.email);
    if (!(await this.mail(me.email, letters.confirm(`${url.origin}/confirm/${await this.newConfirm(me.email, me.id)}`)))) stop(502, `The email could not be sent. ${me.owner ? this.ctx.storage.kv.get('mailProblem')?.why ?? '' : 'Try again later.'}`.trim());
    return { sent: true };
  }
  /** Asked twice: first to see what the link is for, then, after a press of a button, to do it. Mail scanners open links by themselves. */
  async confirm(token, { body, ip }) {
    this.slow(`cf ${ip}`, 60, 15);
    const hash = await sha(String(token)), c = this.one('SELECT * FROM confirms WHERE hash = ? AND expires > ?', hash, Date.now());
    if (!c) stop(404, 'This link has expired or was already used. If you already have an account, sign in. If not, sign up again to get a new link.');
    if (!body.go) return { email: c.email, signup: !c.user };
    if (c.user) { this.run('UPDATE users SET verified = 1 WHERE id = ? AND email = ?', c.user, c.email); this.run('DELETE FROM confirms WHERE user = ?', c.user); return; }
    return { session: await this.newSession(await this.newPerson(c.email, body, { verified: true, inv: await this.validInvite(c.invite) })) };
  }
  async forgot({ body, ip, url }) {
    if (!mailReady(this.env)) stop(400, 'This site does not send email. Ask the person who runs it for a reset link.');
    const address = email(body.email), token = randomId(43), hash = await sha(token), now = Date.now();
    this.mayMail(address, ip);
    const u = this.one('SELECT id FROM users WHERE email = ?', address);
    this.run('DELETE FROM resets WHERE expires < ?', now);
    if (u) { // the answer is the same either way
      this.run('INSERT INTO resets (hash, user, expires, mailed) VALUES (?, ?, ?, 1)', hash, u.id, now + MAILED_RESET_HOURS * 3_600_000);
      this.ctx.waitUntil(this.mail(address, letters.reset(`${url.origin}/reset/${token}`)));
    }
    return { sent: true };
  }

  // ---------- email ----------
  /** Counted in the database, not in memory, so waiting for the site to sleep does not reset it. */
  mayMail(address, ip, inviter) {
    const now = Date.now(), count = (who, hours) => this.one('SELECT COUNT(*) AS n FROM mailed WHERE who = ? AND at > ?', who, now - hours * 3_600_000).n;
    this.run('DELETE FROM mailed WHERE at < ?', now - DAY);
    if (count(`to ${address}`, 1) >= MAIL.address) stop(429, 'We already sent several emails to that address. Check the spam folder, or try again in an hour.');
    if ((ip && count(`ip ${ip}`, 1) >= MAIL.network) || (inviter && count(`by ${inviter}`, 24) >= MAIL.invites) || count('all', 24) >= MAIL.all) stop(429, 'Too many emails have been sent. Try again later.');
    for (const who of [`to ${address}`, 'all', ip && `ip ${ip}`, inviter && `by ${inviter}`]) if (who) this.run('INSERT INTO mailed (who, at) VALUES (?, ?)', who, now);
  }
  /** Says whether the email was handed over. The last failure is kept to show the person who runs the site. */
  async mail(to, letter) {
    const { kv } = this.ctx.storage;
    try { await send(this.env, to, letter); if (kv.get('mailProblem')) kv.delete('mailProblem'); return true; }
    catch (e) { console.error('Email failed:', e); kv.put('mailProblem', { at: Date.now(), why: String(e.message).slice(0, 300) }); return false; }
  }
  async signin({ body, ip }) {
    const address = email(body.email), key = passKey(body.key), wrong = () => stop(401, 'That email and password do not match.');
    this.slow(`in ${ip}`, 50, 15); this.slow(`in ${ip} ${address}`, 10, 15); this.slow(`in ${address}`, 100, 60);
    const u = this.one('SELECT id, pass, salt FROM users WHERE email = ?', address);
    const given = await sha(`${u?.salt ?? 'none'}:${key}`);
    if (!u?.pass || !same(given, u.pass)) wrong();
    this.tries.delete(`in ${ip} ${address}`);
    return { session: await this.newSession(u.id) };
  }
  /** Called by the front door once Google has confirmed who this is. */
  async googleSignIn({ sub, address, name, invite, token }) {
    try {
      const me = await this.whoIs(token), known = this.one('SELECT id FROM users WHERE google = ?', sub);
      if (me) { // already signed in: connect Google to this account
        if (known && known.id !== me.id) stop(409, 'That Google account belongs to another account here.');
        this.run('UPDATE users SET google = ? WHERE id = ?', sub, me.id);
        return { next: '/account' };
      }
      if (known) return { session: await this.newSession(known.id) };
      // Emails typed at sign-up are not checked, so an email match alone must not link accounts.
      if (this.one('SELECT 1 FROM users WHERE email = ?', address)) stop(409, 'That email already has an account with a password. Sign in with the password, then connect Google under Your account.');
      const inv = await this.validInvite(invite);
      const id = this.addUser({ email: address, name: (name || address.split('@')[0]).slice(0, 40), google: sub, verified: true, inv });
      return { session: await this.newSession(id), next: inv?.email ? `/t/${inv.team}` : undefined }; // an emailed invite is used up by now
    } catch (e) { if (e instanceof Problem) return { error: e.message }; throw e; }
  }
  async updateMe(me, body) {
    if (body.name !== undefined) this.run('UPDATE users SET name = ? WHERE id = ?', text(body.name, 'your name', 40), me.id);
    if (body.look !== undefined) this.run('INSERT OR REPLACE INTO looks (user, look) VALUES (?, ?)', me.id, JSON.stringify(Object.fromEntries(Object.entries(LOOK).map(([k, any]) => [k, oneOf(body.look?.[k], any)]))));
    if (body.key !== undefined) {
      this.slow(`pw ${me.id}`, 10, 15);
      const u = this.one('SELECT pass, salt FROM users WHERE id = ?', me.id);
      if (u.pass && !same(await sha(`${u.salt}:${passKey(body.current)}`), u.pass)) stop(403, 'Your current password is not right.');
      return { session: await this.setPassword(me.id, passKey(body.key)) };
    }
  }
  /** Changes a password and signs that person out everywhere else. */
  async setPassword(user, key) {
    const salt = randomId(), pass = await sha(`${salt}:${key}`);
    this.tx(() => { this.run('UPDATE users SET pass = ?, salt = ? WHERE id = ?', pass, salt, user); this.run('DELETE FROM sessions WHERE user = ?', user); this.run('DELETE FROM resets WHERE user = ?', user); });
    await this.recheck(this.visitedBy(user), user);
    return this.newSession(user);
  }
  async makeReset(me, body) {
    if (!me.owner) stop(403, 'Only the person who runs this site can do that.');
    const u = this.one('SELECT id, name FROM users WHERE email = ?', email(body.email));
    if (!u) stop(404, 'Nobody here uses that email.');
    const token = randomId(43);
    this.run('DELETE FROM resets WHERE user = ?', u.id);
    this.run('INSERT INTO resets (hash, user, expires) VALUES (?, ?, ?)', await sha(token), u.id, Date.now() + RESET_HOURS * 3_600_000);
    return { token, name: u.name };
  }
  async finishReset(token, { body, ip }) {
    this.slow(`rs ${ip}`, 20, 15);
    const r = this.one('SELECT r.user, r.mailed, u.email FROM resets r JOIN users u ON u.id = r.user WHERE r.hash = ? AND r.expires > ?', await sha(String(token)), Date.now());
    if (!r) stop(404, 'This link has expired or was already used. Ask for a new one.');
    if (body.key === undefined) return { email: r.email }; // the browser needs it to stretch the password
    const key = passKey(body.key);
    if (r.mailed) this.run('UPDATE users SET verified = 1 WHERE id = ?', r.user);
    return { session: await this.setPassword(r.user, key) };
  }

  // ---------- teams ----------
  /** The team that is the organization, if the person who runs the site has chosen one. */
  org() { return this.one("SELECT v FROM site WHERE k = 'org'")?.v; }
  roleIn(team, user) { return this.one(`SELECT ${ROLE} AS role FROM members m WHERE m.team = ? AND m.user = ?`, String(team), user)?.role; }
  /** Asked first without "go", to see what would change. */
  setOrg(team, me, body) {
    if (!me.owner) stop(403, 'Only the person who runs this site can do that.');
    if (!this.one('SELECT 1 FROM teams WHERE id = ?', team)) stop(404, 'That team no longer exists.');
    if (body.off) { if (this.org() === team) this.run("DELETE FROM site WHERE k = 'org'"); return; }
    if (!body.go) return {
      changes: this.all(`SELECT u.name, t.name AS team, ${ROLE} AS "from", n.role AS "to" FROM members m JOIN members n ON n.user = m.user AND n.team = ?1 JOIN users u ON u.id = m.user JOIN teams t ON t.id = m.team WHERE m.team != ?1 AND ${ROLE} != n.role ORDER BY u.name COLLATE NOCASE, t.name COLLATE NOCASE`, team),
      outside: this.outside(team),
    };
    this.tx(() => {
      this.run("INSERT OR REPLACE INTO site (k, v) VALUES ('org', ?)", team);
      this.run("UPDATE invites SET role = 'member' WHERE team != ?", team);
    });
  }
  /** People who are in some team but not in this one. */
  outside(team) { return this.all('SELECT u.id, u.name, u.email, GROUP_CONCAT(t.name, \', \') AS teams FROM users u JOIN members m ON m.user = u.id JOIN teams t ON t.id = m.team WHERE NOT EXISTS (SELECT 1 FROM members n WHERE n.user = u.id AND n.team = ?) GROUP BY u.id ORDER BY u.name COLLATE NOCASE', team); }
  /** Puts someone from the organization in a team, or someone from a team in the organization, without an invite. */
  async addPerson(team, me, body) {
    const org = this.org(), user = String(body.user), role = team === org ? oneOf(body.role, ROLES) : 'member';
    if (!org) stop(400, 'Choose which team is the organization first.');
    if (team === org) { if (!me.owner) stop(403, 'Only the person who runs this site can do that.'); if (!this.one('SELECT 1 FROM members WHERE user = ?', user)) stop(404, 'They are not in any team.'); }
    else { this.mayManage(team, me, 'member'); if (!this.roleIn(org, me.id) || !this.roleIn(org, user)) stop(404, 'They are not in the organization.'); }
    this.join({ team, role }, user);
    await this.recheck(this.visitedBy(user, team));
  }
  member(team, me) { return this.roleIn(team, me.id) ?? stop(404, 'You are not in that team.'); }
  admin(team, me) { if (this.member(team, me) !== 'admin') stop(403, 'Only team admins can do that.'); }
  /** Admins look after everyone. Managers look after plain members only, so they cannot raise anyone, themselves included, above that. */
  mayManage(team, me, role) {
    const mine = this.member(team, me);
    if (mine !== 'admin' && !(mine === 'manager' && role === 'member')) stop(403, mine === 'manager' ? 'Managers can only do that for members. Ask a team admin.' : 'Only team admins and managers can do that.');
    return mine;
  }
  /** The person who runs the site, and anyone who is an admin or manager of some team. */
  mayAddTeams(me) {
    const org = this.org();
    if (me.owner || org) return !!me.owner || ['admin', 'manager'].includes(this.roleIn(org, me.id));
    return !!this.one("SELECT 1 FROM members WHERE user = ? AND role IN ('admin', 'manager') LIMIT 1", me.id);
  }
  createTeam(me, body) {
    const runs = this.one('SELECT id FROM users WHERE owner = 1').id;
    if (me.id !== runs && this.all('SELECT 1 FROM members WHERE user = ?', me.id).length >= LIMITS.teamsPerPerson) stop(400, 'You are in too many teams to add another.');
    const id = randomId(), name = text(body.name, 'a team name', 60), now = Date.now();
    this.run('INSERT INTO teams (id, name, created) VALUES (?, ?, ?)', id, name, now);
    for (const user of new Set([me.id, runs])) this.run("INSERT INTO members (team, user, role, joined) VALUES (?, ?, 'admin', ?)", id, user, now);
    return { id };
  }
  showTeam(id, me) {
    const role = this.member(id, me), org = this.org();
    const boards = this.all(`SELECT b.id, b.title, b.team_access, b.link_access, b.owner, b.created, b.updated, b.trashed, b.team, b.owner = ? AS mine, u.name AS ownerName, v.at AS opened, v.star AS star, p.role AS personal, c.version AS cover
      FROM boards b JOIN users u ON u.id = b.owner LEFT JOIN visits v ON v.board = b.id AND v.user = ? LEFT JOIN board_people p ON p.board = b.id AND p.user = ? LEFT JOIN covers c ON c.board = b.id WHERE b.team = ?`, me.id, me.id, me.id, id)
      .filter((b) => b.mine || ((!b.trashed || me.owner) && (b.team_access !== 'none' || b.link_access !== 'none' || b.personal)))
      .filter((b) => b.mine || b.team_access !== 'none' || b.personal || b.opened) // a private board shared by link is not advertised
      .map((b) => ({ id: b.id, title: b.title, owner: b.ownerName, mine: !!b.mine, role: b.mine ? 'manage' : this.role(me.id, b), team: b.team_access, link: b.link_access, created: b.created, updated: b.updated, trashed: b.trashed, restore: b.trashed ? this.mayRestore(b, me) : undefined, opened: b.opened, star: !!b.star, cover: b.cover }));
    return {
      ...this.one('SELECT id, name FROM teams WHERE id = ?', id), role, boards, isOrg: id === org, orgRoles: !!org && id !== org,
      members: this.all(`SELECT u.id, u.name, u.email, u.owner AS runs, ${ROLE} AS role, m.joined, EXISTS (SELECT 1 FROM members o WHERE o.user = m.user AND o.team = ?) AS inOrg FROM members m JOIN users u ON u.id = m.user WHERE m.team = ? ORDER BY u.name COLLATE NOCASE`, org ?? '', id),
      outside: id === org && me.owner ? this.outside(org) : [],
      addable: org && id !== org && role !== 'member' && this.roleIn(org, me.id) ? this.all('SELECT u.id, u.name, u.email FROM members m JOIN users u ON u.id = m.user WHERE m.team = ? AND NOT EXISTS (SELECT 1 FROM members n WHERE n.team = ? AND n.user = u.id) ORDER BY u.name COLLATE NOCASE', org, id) : [],
      // A link is as good as the role it gives, so managers do not see the ones for managers and admins.
      invites: role === 'member' ? [] : this.all('SELECT token, role, email, expires FROM invites WHERE team = ? AND expires > ? ORDER BY expires', id, Date.now()).filter((i) => role === 'admin' || i.role === 'member'),
    };
  }
  /** Roles come from the organization, so an invite to another team cannot give one. */
  inviteRole(team, body) { const role = oneOf(body.role, ROLES), org = this.org(); return org && team !== org ? 'member' : role; }
  makeInvite(team, me, body) {
    const role = this.inviteRole(team, body), token = randomId(), now = Date.now();
    this.mayManage(team, me, role);
    this.run('DELETE FROM invites WHERE expires < ?', now);
    if (this.all('SELECT 1 FROM invites WHERE team = ? AND email IS NULL', team).length >= 50) stop(400, 'There are too many open invite links. Turn some off first.');
    this.run('INSERT INTO invites (token, team, role, by, expires) VALUES (?, ?, ?, ?, ?)', token, team, role, me.id, now + INVITE_DAYS * DAY);
    return { token, role, expires: now + INVITE_DAYS * DAY };
  }
  cancelInvite(team, token, me) {
    const i = this.one('SELECT role FROM invites WHERE token = ? AND team = ?', token, team);
    this.mayManage(team, me, i?.role ?? 'member');
    if (i) this.run('DELETE FROM invites WHERE token = ?', token);
  }
  async mailInvites(team, me, body, url) {
    const role = this.inviteRole(team, body), mine = this.mayManage(team, me, role);
    if (!mailReady(this.env)) stop(400, 'This site does not send email. Make an invite link instead.');
    if (!me.verified) stop(403, 'Confirm your own email first, under Your account.');
    const to = [...new Set((Array.isArray(body.emails) ? body.emails : []).map(email))];
    if (!to.length || to.length > MAIL.atOnce) stop(400, `Enter between 1 and ${MAIL.atOnce} email addresses.`);
    const name = this.one('SELECT name FROM teams WHERE id = ?', team).name, sent = [], failed = [];
    for (const address of to) {
      try {
        if (this.one('SELECT 1 FROM members m JOIN users u ON u.id = m.user WHERE m.team = ? AND u.email = ?', team, address)) stop(409, 'Already in this team.');
        if (mine !== 'admin' && this.one("SELECT 1 FROM invites WHERE team = ? AND email = ? AND role != 'member' AND expires > ?", team, address, Date.now())) stop(409, 'An admin has already invited them.');
        this.mayMail(address, null, me.id);
        const token = randomId(43), hash = await sha(token), now = Date.now();
        this.run('INSERT INTO invites (token, team, role, by, expires, email) VALUES (?, ?, ?, ?, ?, ?)', hash, team, role, me.id, now + INVITE_DAYS * DAY, address);
        if (!(await this.mail(address, letters.invite(`${url.origin}/invite/${token}`, me.name, name)))) { this.run('DELETE FROM invites WHERE token = ?', hash); stop(502, 'The email could not be sent.'); }
        this.run('DELETE FROM invites WHERE team = ? AND email = ? AND token != ?', team, address, hash); // the newest one replaces the rest
        sent.push(address);
      } catch (e) { if (!(e instanceof Problem)) throw e; failed.push({ email: address, why: e.message }); }
    }
    return { sent, failed };
  }
  async showInvite(token, me) {
    const i = (await this.validInvite(token)) ?? stop(404, 'This invite has expired, was turned off or was already used. Ask for a new one.');
    return { team: i.team, name: i.teamName, by: this.one('SELECT name FROM users WHERE id = ?', i.by)?.name, joined: !!(me && this.one('SELECT 1 FROM members WHERE team = ? AND user = ?', i.team, me.id)),
      ...(i.email ? { email: i.email, known: !!this.one('SELECT 1 FROM users WHERE email = ?', i.email) } : {}) };
  }
  join(invite, user) {
    const org = this.org();
    if (org && invite.team !== org && !this.one('SELECT 1 FROM members WHERE user = ?', user)) this.join({ team: org, role: 'member' }, user); // everyone new is in the organization
    if (this.all('SELECT 1 FROM members WHERE team = ?', invite.team).length >= LIMITS.membersPerTeam) stop(400, 'That team is full.');
    this.run('INSERT OR IGNORE INTO members (team, user, role, joined) VALUES (?, ?, ?, ?)', invite.team, user, invite.role, Date.now());
    if (invite.email) this.run('DELETE FROM invites WHERE token = ?', invite.token); // meant for one person
  }
  async acceptInvite(token, me) {
    const i = (await this.validInvite(token)) ?? stop(404, 'This invite has expired, was turned off or was already used. Ask for a new one.');
    this.join(i, me.id);
    await this.recheck(this.visitedBy(me.id, i.team));
    return { team: i.team };
  }
  notOwner(user) { if (this.one('SELECT 1 FROM users WHERE id = ? AND owner = 1', user)) stop(400, 'The person who runs this site stays an admin of every team.'); }
  lastAdmin(team, user) {
    const admins = this.all(`SELECT m.user FROM members m WHERE m.team = ? AND ${ROLE} = 'admin'`, team);
    return admins.length === 1 && admins[0].user === user;
  }
  setMember(team, user, me, body) {
    this.admin(team, me);
    const org = this.org();
    if (org && team !== org) stop(400, 'Roles are set in the organization, and count in every team.');
    const role = oneOf(body.role, ROLES);
    if (role !== 'admin') this.notOwner(user);
    if (role !== 'admin' && this.lastAdmin(team, user)) stop(400, 'A team needs at least one admin. Make someone else an admin first.');
    this.run('UPDATE members SET role = ? WHERE team = ? AND user = ?', role, team, user);
  }
  async removeMember(team, user, me) {
    const leaving = user === me.id;
    const target = this.roleIn(team, user);
    if (leaving) this.member(team, me); else this.mayManage(team, me, target ?? 'member');
    if (!target) stop(404, 'They are not in this team.');
    this.notOwner(user);
    if (this.lastAdmin(team, user)) stop(400, 'A team needs at least one admin. Make someone else an admin first. Only the person who runs this site can delete a team.');
    // Whoever leaves the organization leaves every team.
    const teams = team === this.org() ? this.all('SELECT team FROM members WHERE user = ?', user).map((r) => r.team) : [team];
    const affected = new Set(this.tx(() => teams.flatMap((t) => this.dropFrom(t, user, leaving ? null : me))));
    await this.recheck([...affected]);
  }
  /** Their boards stay with the team: an admin takes them over. */
  dropFrom(team, user, by) {
    const heir = by && this.roleIn(team, by.id) === 'admin' ? by.id : this.one(`SELECT m.user FROM members m WHERE m.team = ? AND ${ROLE} = 'admin' AND m.user != ? ORDER BY m.joined LIMIT 1`, team, user).user;
    const affected = [...this.visitedBy(user, team), ...this.all('SELECT id FROM boards WHERE team = ? AND owner = ?', team, user).map((r) => r.id)];
    this.run('DELETE FROM members WHERE team = ? AND user = ?', team, user);
    this.run('DELETE FROM board_people WHERE user = ? AND board IN (SELECT id FROM boards WHERE team = ?)', user, team);
    this.run('DELETE FROM board_people WHERE user = ? AND board IN (SELECT id FROM boards WHERE team = ? AND owner = ?)', heir, team, user);
    this.run('UPDATE boards SET owner = ? WHERE team = ? AND owner = ?', heir, team, user);
    return affected;
  }
  /** For the person who runs the site: names and sizes only, nothing about the boards. */
  allTeams(me) {
    if (!me.owner) stop(403, 'Only the person who runs this site can do that.');
    return { teams: this.all(`SELECT t.id, t.name, (SELECT COUNT(*) FROM members WHERE team = t.id) AS people, (SELECT COUNT(*) FROM boards WHERE team = t.id) AS boards,
      (SELECT u.name FROM members m JOIN users u ON u.id = m.user WHERE m.team = t.id AND ${ROLE} = 'admin' ORDER BY u.owner, m.joined LIMIT 1) AS admin FROM teams t ORDER BY t.name COLLATE NOCASE`) };
  }
  async deleteTeam(team, me) {
    if (!me.owner) stop(403, 'Only the person who runs this site can delete a team.');
    if (!this.one('SELECT 1 FROM teams WHERE id = ?', team)) stop(404, 'That team no longer exists.');
    if (team === this.org()) stop(400, 'This team is the organization. Turn that off first.');
    for (const { id } of this.all('SELECT id FROM boards WHERE team = ?', team)) await this.erase(id);
    this.tx(() => { for (const t of ['members', 'invites']) this.run(`DELETE FROM ${t} WHERE team = ?`, team); this.run('DELETE FROM teams WHERE id = ?', team); });
  }

  // ---------- boards ----------
  board(id) { return ID.test(id ?? '') ? this.one('SELECT * FROM boards WHERE id = ?', id) : undefined; }
  owned(id, me) { const b = this.board(id); if (!b || b.owner !== me.id) stop(403, 'Only the board owner can do that.'); return b; }
  roomFor(team) { if (this.one('SELECT COUNT(*) AS n FROM boards WHERE team = ?', team).n >= LIMITS.boardsPerTeam) stop(400, 'This team has reached its limit of boards.'); }
  addBoard(id, team, me, title, teamAccess, link) {
    const now = Date.now();
    this.run('INSERT INTO boards (id, team, owner, title, team_access, link_access, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, team, me.id, title, teamAccess, link, now, now);
    this.run('INSERT OR IGNORE INTO visits (user, board, at) VALUES (?, ?, ?)', me.id, id, now);
  }
  async createBoard(team, me, body) {
    this.member(team, me); this.roomFor(team);
    const id = randomId(), title = text(body.title || 'Untitled board', 'a name');
    await this.boardObject(id).create(id, title);
    this.addBoard(id, team, me, title, oneOf(body.access ?? 'edit', ['none', 'view', 'edit']), 'none');
    return { id };
  }
  /** Boards made before accounts existed stay open to anyone with the link until someone adds them to a team. */
  async claimBoard(id, me, body) {
    if (!ID.test(id ?? '')) stop(404, 'Not found.');
    this.member(body.team, me); this.roomFor(body.team);
    const title = await this.boardObject(id).oldTitle();
    if (!title) stop(404, 'That board no longer exists.');
    if (this.board(id)) stop(409, 'That board is already in a team.');
    this.addBoard(id, body.team, me, title, 'edit', 'edit');
  }
  async showBoard(id, me) {
    const b = this.board(id);
    if (!b) return ID.test(id ?? '') && (await this.boardObject(id).oldTitle()) ? { id, old: true, role: 'edit' } : stop(404, 'Not found.');
    const role = this.role(me?.id, b);
    if (role === 'none') stop(me ? 403 : 401, 'You do not have access to this board.');
    const inTeam = me && this.one('SELECT 1 FROM members WHERE team = ? AND user = ?', b.team, me.id);
    return {
      id, role, title: b.title, link: b.link_access, inTeam: !!inTeam,
      ...(inTeam ? {
        team: b.team, teamName: this.one('SELECT name FROM teams WHERE id = ?', b.team).name, access: b.team_access, owner: this.one('SELECT id, name FROM users WHERE id = ?', b.owner),
        people: this.all('SELECT u.id, u.name, p.role FROM board_people p JOIN users u ON u.id = p.user WHERE p.board = ? ORDER BY u.name COLLATE NOCASE', id),
        members: role === 'manage' ? this.all('SELECT u.id, u.name, u.email FROM members m JOIN users u ON u.id = m.user WHERE m.team = ? ORDER BY u.name COLLATE NOCASE', b.team) : [],
      } : {}),
    };
  }
  async updateBoard(id, me, body) {
    const b = this.board(id) ?? stop(404, 'Not found.');
    if (body.star !== undefined) {
      if (this.role(me.id, b) === 'none') stop(403, 'You do not have access to this board.');
      this.run('INSERT INTO visits (user, board, at, star) VALUES (?, ?, 0, ?) ON CONFLICT DO UPDATE SET star = excluded.star', me.id, id, body.star ? 1 : 0);
      return;
    }
    if (body.title !== undefined) {
      if (RANK[this.role(me.id, b)] < RANK.edit) stop(403, 'You can only view this board.');
      const title = text(body.title, 'a name');
      this.run('UPDATE boards SET title = ? WHERE id = ?', title, id);
      await this.boardObject(id).rename(title);
      return;
    }
    if (body.trash !== undefined) {
      if (body.trash || !this.mayRestore(b, me)) this.runsBoard(b, me);
      this.run('UPDATE boards SET trashed = ? WHERE id = ?', body.trash ? b.trashed ?? Date.now() : null, id);
      if (body.trash && !(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + DAY);
      return this.recheck([id]);
    }
    if (body.team !== undefined) return this.moveBoard(b, me, body);
    this.owned(id, me); this.notInTrash(b);
    const set = [];
    if (body.access !== undefined) set.push(['team_access', oneOf(body.access, ['none', 'view', 'edit'])]);
    if (body.link !== undefined) set.push(['link_access', oneOf(body.link, ['none', 'view', 'edit'])]);
    this.tx(() => { for (const [k, v] of set) this.run(`UPDATE boards SET ${k} = ? WHERE id = ?`, v, id); }); // k is one of the fixed names above
    await this.recheck([id]);
  }
  notInTrash(b) { if (b.trashed) stop(400, 'This board is in the trash.'); }
  /** An owner who is not in the new team would lose sight of the board, so it changes hands, once whoever moves it has agreed (`take`). */
  async moveBoard(b, me, { team, take }) {
    this.runsBoard(b, me); this.notInTrash(b); this.member(team, me);
    if (team === b.team) return;
    this.roomFor(team);
    const stays = this.one('SELECT 1 FROM members WHERE team = ? AND user = ?', team, b.owner);
    if (!stays && !take) return { takes: this.one('SELECT name FROM users WHERE id = ?', b.owner).name };
    this.tx(() => {
      this.run('UPDATE boards SET team = ?, owner = ? WHERE id = ?', team, stays ? b.owner : me.id, b.id);
      this.run('DELETE FROM board_people WHERE board = ? AND (user NOT IN (SELECT user FROM members WHERE team = ?) OR user = (SELECT owner FROM boards WHERE id = ?))', b.id, team, b.id);
    });
    await this.recheck([b.id]);
  }
  async shareWith(id, user, me, body) {
    const b = this.owned(id, me), role = oneOf(body.role, ['none', 'view', 'edit']); this.notInTrash(b);
    if (user === me.id || !this.one('SELECT 1 FROM members WHERE team = ? AND user = ?', b.team, user)) stop(400, 'Choose someone in this team.');
    if (role === 'none') this.run('DELETE FROM board_people WHERE board = ? AND user = ?', id, user);
    else this.run('INSERT OR REPLACE INTO board_people (board, user, role) VALUES (?, ?, ?)', id, user, role);
    await this.recheck([id]);
  }
  async destroyBoard(id, me) {
    const b = this.board(id) ?? stop(404, 'Not found.'); this.runsBoard(b, me);
    if (!b.trashed) stop(400, 'Move the board to the trash first.');
    await this.erase(id);
  }
  async erase(id) {
    await this.boardObject(id).destroy();
    this.originalsOn(id, 0);
    this.tx(() => { this.run('DELETE FROM boards WHERE id = ?', id); this.run('DELETE FROM board_people WHERE board = ?', id); this.run('DELETE FROM covers WHERE board = ?', id); this.run('DELETE FROM visits WHERE board = ?', id); });
  }
  /** Once a day while the trash holds anything: erase what has been there 30 days. */
  async alarm() {
    for (const { id } of this.all('SELECT id FROM boards WHERE trashed < ? LIMIT 100', Date.now() - TRASH_DAYS * DAY)) await this.erase(id);
    if (this.one('SELECT 1 FROM boards WHERE trashed IS NOT NULL LIMIT 1')) await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}
