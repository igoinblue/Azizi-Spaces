// Who can do what, checked against the server directly, the way an attacker would.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { serve } from './server.mjs';

let claims = {}, sentVerifier;
const fakeGoogle = createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)).on('end', () => { sentVerifier = new URLSearchParams(b).get('code_verifier'); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ id_token: `x.${Buffer.from(JSON.stringify({ aud: 'cid', iss: 'https://accounts.google.com', exp: Date.now() / 1000 + 600, email_verified: true, ...claims })).toString('base64url')}.x` })); }); }).listen(8795);
const { base, stop } = await serve(8791, { GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_TOKEN_URL: 'http://localhost:8795/token' });
const ok = (label) => console.log('ok  ', label);
const K = (c) => c.repeat(64);

class Person {
  cookie = '';
  async call(method, path, body, headers = {}) {
    const res = await fetch(`${base}/api/${path}`, { method, redirect: 'manual', headers: { cookie: this.cookie, ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) if (c.startsWith('wb=')) this.cookie = c.split(';')[0];
    const type = res.headers.get('content-type') ?? '';
    return { status: res.status, body: type.includes('json') ? await res.json() : await res.text(), headers: res.headers };
  }
  async must(...a) { const r = await this.call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; }
  async no(status, ...a) { const r = await this.call(...a); assert.equal(r.status, status, `${a[0]} ${a[1]} gave ${r.status} ${JSON.stringify(r.body)}`); return r.body; }
  open(board, headers = {}) {
    return new Promise((done) => {
      const ws = new WebSocket(`${base.replace('http', 'ws')}/api/boards/${board}/ws`, { headers: { cookie: this.cookie, ...headers } }), s = { ws, got: [], closed: null };
      ws.onopen = () => ws.send('{"t":"hello","name":"Visitor"}');
      ws.onmessage = (e) => { const m = JSON.parse(e.data); s.got.push(m); if (m.t === 'init') { s.role = m.role; done(s); } };
      ws.onclose = (e) => { s.closed = [e.code, e.reason]; done(s); };
    });
  }
}
const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const rect = (id, version = 1) => ({ id, type: 'rectangle', x: 0, y: 0, width: 9, height: 9, version, versionNonce: 5 });
const png = (p, board, file) => p.call('PUT', `boards/${board}/files/${file}`, 'picture', { 'content-type': 'image/png' });

const ana = new Person(), ben = new Person(), cy = new Person(), eve = new Person(), nobody = new Person();
await ana.must('POST', 'signup', { name: 'Ana', email: 'Ana@Example.com', key: K('a') });
const home = await ana.must('GET', 'me'), team = home.teams[0].id;
assert.equal(home.me.owner, true); assert.equal(home.me.email, 'ana@example.com'); assert.equal(JSON.stringify(home).includes('salt'), false);
await eve.no(403, 'POST', 'signup', { name: 'Eve', email: 'eve@example.com', key: K('e') });
ok('first account runs the site, and strangers need an invite');

const invite = await ana.must('POST', `teams/${team}/invites`, { role: 'member' });
await ben.must('POST', 'signup', { name: 'Ben', email: 'ben@example.com', key: K('b'), invite: invite.token });
await cy.must('POST', 'signup', { name: 'Cy', email: 'cy@example.com', key: K('c'), invite: invite.token });
await eve.must('POST', 'signup', { name: 'Eve', email: 'eve@example.com', key: K('e'), invite: invite.token });
const id = async (p) => (await p.must('GET', 'me')).me.id, benId = await id(ben), cyId = await id(cy), eveId = await id(eve), anaId = await id(ana);
await ana.must('DELETE', `teams/${team}/members/${eveId}`); // Eve has an account but no team here
await ana.must('DELETE', `teams/${team}/invites/${invite.token}`);
await eve.no(404, 'POST', `invites/${invite.token}`, {}); ok('invites work, and stop when turned off');

await eve.no(404, 'GET', `teams/${team}`); await nobody.no(401, 'GET', `teams/${team}`);
await ben.no(403, 'POST', `teams/${team}/invites`, { role: 'admin' }); await ben.no(403, 'PATCH', `teams/${team}/members/${benId}`, { role: 'admin' });
await ben.no(403, 'DELETE', `teams/${team}/members/${cyId}`); await ben.no(403, 'DELETE', `teams/${team}`); await ben.no(403, 'PATCH', `teams/${team}`, { name: 'x' });
await ana.no(400, 'DELETE', `teams/${team}/members/${anaId}`); await ana.no(400, 'PATCH', `teams/${team}/members/${anaId}`, { role: 'member' });
await ben.no(403, 'POST', 'reset-links', { email: 'ana@example.com' }); ok('members cannot act as admins, and a team keeps an admin');

// Managers
const gone = async (p, inv) => p.no(404, 'GET', `invites/${inv}`);
await ana.must('PATCH', `teams/${team}/members/${benId}`, { role: 'manager' });
const adminLink = (await ana.must('POST', `teams/${team}/invites`, { role: 'admin' })).token, managerLink = (await ana.must('POST', `teams/${team}/invites`, { role: 'manager' })).token, memberLink = (await ben.must('POST', `teams/${team}/invites`, { role: 'member' })).token;
assert.deepEqual((await ben.must('GET', `teams/${team}`)).invites.map((i) => i.token), [memberLink]); assert.equal((await ana.must('GET', `teams/${team}`)).invites.length, 3); assert.deepEqual((await cy.must('GET', `teams/${team}`)).invites, []);
for (const role of ['admin', 'manager']) { await ben.no(403, 'POST', `teams/${team}/invites`, { role }); await ben.no(403, 'PATCH', `teams/${team}/members/${benId}`, { role }); await ben.no(403, 'PATCH', `teams/${team}/members/${cyId}`, { role }); }
for (const t of [adminLink, managerLink]) { await ben.no(403, 'DELETE', `teams/${team}/invites/${t}`); await ana.must('DELETE', `teams/${team}/invites/${t}`); }
await ben.no(403, 'DELETE', `teams/${team}/members/${anaId}`); await ben.no(403, 'PATCH', `teams/${team}`, { name: 'x' }); await ben.no(403, 'DELETE', `teams/${team}`); await cy.no(403, 'DELETE', `teams/${team}/invites/${memberLink}`);
await eve.must('POST', `invites/${memberLink}`, {}); await ana.must('PATCH', `teams/${team}/members/${eveId}`, { role: 'manager' }); await ben.no(403, 'DELETE', `teams/${team}/members/${eveId}`); await ana.must('PATCH', `teams/${team}/members/${eveId}`, { role: 'member' });
const { id: eves } = await eve.must('POST', `teams/${team}/boards`, { access: 'none' }); assert.deepEqual((await ben.open(eves)).closed, [4403, 'denied']);
await ben.must('DELETE', `teams/${team}/members/${eveId}`); assert.deepEqual((await ben.open(eves)).closed, [4403, 'denied']); assert.equal((await ana.open(eves)).role, 'manage');
await ben.must('DELETE', `teams/${team}/invites/${memberLink}`); await gone(eve, memberLink); await ana.no(400, 'PATCH', `teams/${team}/members/${anaId}`, { role: 'manager' });
await ana.must('PATCH', `teams/${team}/members/${benId}`, { role: 'member' }); await ben.no(403, 'POST', `teams/${team}/invites`, { role: 'member' });
ok('managers invite and remove members only, never see admin invites, and never get anyone\'s private boards');

// Adding teams
for (const p of [ben, eve]) { await p.no(403, 'POST', 'teams', { name: 'Mine' }); assert.equal((await p.must('GET', 'me')).me.addTeams, false); }
await ana.must('PATCH', `teams/${team}/members/${benId}`, { role: 'manager' }); assert.equal((await ben.must('GET', 'me')).me.addTeams, true); const extra = (await ben.must('POST', 'teams', { name: 'Second' })).id, { id: secret } = await ben.must('POST', `teams/${extra}/boards`, { title: 'Secret plan', access: 'none' });
assert.equal((await ben.must('GET', `teams/${extra}`)).role, 'admin'); await ben.no(403, 'DELETE', `teams/${extra}`); await ben.no(400, 'DELETE', `teams/${extra}/members/${anaId}`); await ben.no(400, 'PATCH', `teams/${extra}/members/${anaId}`, { role: 'member' }); await ana.no(400, 'DELETE', `teams/${extra}/members/${anaId}`); await ana.must('PATCH', `teams/${team}/members/${benId}`, { role: 'admin' }); await ben.no(403, 'DELETE', `teams/${team}`); await ben.no(403, 'GET', 'teams'); await nobody.no(401, 'GET', 'teams');
const every = (await ana.must('GET', 'teams')).teams; assert.deepEqual(every.find((t) => t.id === extra), { id: extra, name: 'Second', people: 2, boards: 1, admin: 'Ben' }); assert.equal(JSON.stringify(every).includes('Secret'), false);
const seen = await ana.must('GET', `teams/${extra}`); assert.equal(seen.role, 'admin'); assert.deepEqual(seen.boards, []); assert.deepEqual((await ana.open(secret)).closed, [4403, 'denied']); await ana.must('PATCH', `teams/${extra}`, { name: 'Renamed' }); assert.equal((await ben.must('GET', `teams/${extra}`)).name, 'Renamed'); await cy.no(404, 'PATCH', `teams/${extra}`, { name: 'x' });
await ana.must('DELETE', `teams/${extra}`); await ben.no(404, 'GET', `teams/${extra}`); assert.deepEqual((await ben.open(secret)).closed, [4404, 'no such board']); await ana.no(404, 'DELETE', `teams/${extra}`);
await ana.must('PATCH', `teams/${team}/members/${benId}`, { role: 'member' }); await ben.no(403, 'POST', 'teams', { name: 'Mine' });
ok('managers and admins add teams, and only the site owner, an admin of every team, deletes them, without seeing private boards');

// A team board
const { id: board } = await ana.must('POST', `teams/${team}/boards`, { title: 'Plan' });
const a = await ana.open(board), b = await ben.open(board);
assert.equal(a.role, 'manage'); assert.equal(b.role, 'edit');
assert.deepEqual((await eve.open(board)).closed, [4403, 'denied']); assert.deepEqual((await nobody.open(board)).closed, [4403, 'signin']);
assert.deepEqual((await nobody.open(board, { 'x-wb-visitor': encodeURIComponent('{"role":"manage"}'), 'x-wb-session': ana.cookie.slice(3) })).closed, [4403, 'signin']);
assert.equal((await png(ben, board, 'picture01')).status, 201);
for (const [n, status] of [[3_900_000, 201], [4_000_001, 201], [10 * 1024 * 1024, 201], [10 * 1024 * 1024 + 1, 413]]) {
  const data = Buffer.alloc(n); for (let i = 0; i < n; i += 1000) data.writeUInt32LE(i, Math.min(i, n - 4)); // different everywhere, so a misplaced piece shows
  const at = `${base}/api/boards/${board}/files/large${n}`, put = await fetch(at, { method: 'PUT', body: data, headers: { cookie: ana.cookie, origin: base, 'content-type': 'image/png' } });
  assert.equal(put.status, status, `${n} bytes`); await put.text();
  const got = await fetch(at, { headers: { cookie: ben.cookie } }), back = Buffer.from(await got.arrayBuffer()); if (status === 201) assert.ok(back.equals(data), `${n} bytes come back unchanged`); else assert.equal(got.status, 404);
}
ok('images of up to 10 MB are kept whole');
for (const p of [eve, nobody]) { await p.no(404, 'GET', `boards/${board}/files/picture01`); assert.equal((await png(p, board, 'picture02')).status, 404); }
assert.equal((await ben.call('GET', `boards/${board}/files/picture01`)).body, 'picture');
await ben.no(403, 'PATCH', `boards/${board}`, { link: 'edit' }); await ben.no(403, 'PATCH', `boards/${board}`, { trash: true }); await ben.no(403, 'PUT', `boards/${board}/people/${cyId}`, { role: 'edit' });
await eve.no(403, 'GET', `boards/${board}`); await eve.no(403, 'PATCH', `boards/${board}`, { title: 'x' }); await eve.no(403, 'PATCH', `boards/${board}`, { star: true });
assert.equal(JSON.stringify(b.got).includes(anaId), false); ok('team boards: contents and images are closed to everyone else');

// View only
await ana.must('PATCH', `boards/${board}`, { access: 'view' }); await wait();
assert.ok(b.got.some((m) => m.t === 'role' && m.role === 'view'));
a.got.length = 0;
b.ws.send(JSON.stringify({ t: 'save', n: 1, els: [rect('sneaky')] })); b.ws.send(JSON.stringify({ t: 'live', c: [1, 2], els: [rect('sneaky')] })); b.ws.send(JSON.stringify({ t: 'title', title: 'Hacked' }));
assert.equal((await png(ben, board, 'picture03')).status, 403); await ben.no(403, 'PATCH', `boards/${board}`, { title: 'Hacked' }); await wait();
assert.equal(JSON.stringify(a.got).includes('sneaky'), false); assert.equal(JSON.stringify(a.got).includes('Hacked'), false); assert.ok(a.got.some((m) => m.t === 'live' && m.c));
ok('viewers can look but not change anything, including on an open connection');

await ana.must('PUT', `boards/${board}/people/${benId}`, { role: 'edit' }); await wait();
assert.equal(b.got.findLast((m) => m.t === 'role').role, 'edit');
await ana.no(400, 'PUT', `boards/${board}/people/${eveId}`, { role: 'edit' }); ok('one teammate can be given more access');

// Private
await ana.must('PATCH', `boards/${board}`, { access: 'none' }); await ana.must('PUT', `boards/${board}/people/${benId}`, { role: 'none' }); await wait();
assert.deepEqual(b.closed, [4403, 'denied']); await ben.no(404, 'GET', `boards/${board}/files/picture01`);
await ana.must('PATCH', `teams/${team}/members/${benId}`, { role: 'admin' });
assert.deepEqual((await ben.open(board)).closed, [4403, 'denied']); assert.equal(JSON.stringify(await ben.must('GET', `teams/${team}`)).includes(board), false);
await ana.must('PATCH', `teams/${team}/members/${benId}`, { role: 'member' }); ok('private boards are closed to teammates and admins, at once');

// Link
await ana.must('PATCH', `boards/${board}`, { link: 'view' });
const guest = await nobody.open(board); assert.equal(guest.role, 'view'); assert.equal((await nobody.call('GET', `boards/${board}/files/picture01`)).status, 200);
const info = await nobody.must('GET', `boards/${board}`); assert.equal(info.members, undefined); assert.equal(info.owner, undefined); assert.equal(JSON.stringify(info).includes('@'), false);
assert.equal(JSON.stringify(await cy.must('GET', `teams/${team}`)).includes(board), false);
await ana.must('PATCH', `boards/${board}`, { link: 'none' }); await wait(); assert.deepEqual(guest.closed, [4403, 'signin']); ok('link sharing works for guests, tells them nothing about members, and turns off at once');

// Leaving a team
await ana.must('PATCH', `boards/${board}`, { access: 'edit' });
const { id: bens } = await ben.must('POST', `teams/${team}/boards`, { access: 'none' }), b2 = await ben.open(board);
await ana.must('DELETE', `teams/${team}/members/${benId}`); await wait();
assert.deepEqual(b2.closed, [4403, 'denied']); assert.deepEqual((await ben.open(bens)).closed, [4403, 'denied']); assert.equal((await ana.open(bens)).role, 'manage');
ok('removing someone cuts them off, and their boards go to the admin');

// Trash
await ana.no(400, 'DELETE', `boards/${board}`); const c2 = await cy.open(board);
await ana.must('PATCH', `boards/${board}`, { trash: true }); await wait(); assert.equal(c2.closed[0], 4403); await cy.no(404, 'GET', `boards/${board}/files/picture01`);
await ana.must('PATCH', `boards/${board}`, { trash: false }); assert.equal((await cy.open(board)).role, 'edit');
await ana.must('PATCH', `boards/${board}`, { trash: true }); await ana.must('DELETE', `boards/${board}`); assert.deepEqual((await ana.open(board)).closed, [4404, 'no such board']); ok('trash, restore and delete');

// Only the person who runs the site moves and deletes boards, whoever owns them
const second = (await ana.must('POST', 'teams', { name: 'Second' })).id, cys = (await cy.must('POST', `teams/${team}/boards`, { title: 'Cy plans' })).id, listed = async (p, t = team) => (await p.must('GET', `teams/${t}`)).boards.find((x) => x.id === cys);
await ana.must('PATCH', `teams/${team}/members/${cyId}`, { role: 'admin' });
for (const body of [{ trash: true }, { trash: false }, { team: second }, { team: second, take: true }]) await cy.no(403, 'PATCH', `boards/${cys}`, body);
await cy.no(403, 'DELETE', `boards/${cys}`); await eve.no(403, 'PATCH', `boards/${cys}`, { trash: true }); await nobody.no(401, 'PATCH', `boards/${cys}`, { trash: true });
await ana.must('PATCH', `boards/${cys}`, { trash: true }); assert.equal((await listed(cy)).restore, false); assert.equal((await listed(ana)).restore, true);
await cy.no(403, 'PATCH', `boards/${cys}`, { trash: false }); await cy.no(403, 'DELETE', `boards/${cys}`); await cy.no(400, 'PATCH', `boards/${cys}`, { access: 'none' }); await ana.no(400, 'PATCH', `boards/${cys}`, { team: second }); // hiding it does not get it back
await ana.must('PATCH', `boards/${cys}`, { trash: false }); assert.equal((await cy.must('GET', `boards/${cys}`)).role, 'manage'); ok('a board’s owner, even a team admin, cannot move, delete or restore it');
await cy.must('PATCH', `boards/${cys}`, { access: 'none' }); assert.equal(await listed(ana), undefined); for (const body of [{ trash: true }, { team: second }]) await ana.no(404, 'PATCH', `boards/${cys}`, body); await ana.no(404, 'DELETE', `boards/${cys}`); await cy.no(403, 'PATCH', `boards/${cys}`, { trash: true }); await cy.must('PATCH', `boards/${cys}`, { access: 'edit' }); ok('someone else’s private board stays hidden, and nobody can delete it');
assert.deepEqual(await ana.must('PATCH', `boards/${cys}`, { team: second }), { takes: 'Cy' }); assert.ok(await listed(ana)); const cyOpen = await cy.open(cys);
await ana.must('PATCH', `boards/${cys}`, { team: second, take: true }); await wait(); assert.equal(cyOpen.closed[0], 4403); assert.equal((await listed(ana, second)).mine, true); await cy.no(403, 'GET', `boards/${cys}`);
await ana.must('PATCH', `boards/${cys}`, { trash: true }); await ana.must('DELETE', `boards/${cys}`); ok('moving a board where its owner is not hands it over, after a question');

// Passwords and sessions
await new Person().no(401, 'POST', 'signin', { email: 'ana@example.com', key: K('b') });
const { token } = await ana.must('POST', 'reset-links', { email: 'cy@example.com' }), c3 = await cy.open(bens).then(() => cy), fresh = new Person();
assert.equal((await fresh.must('POST', `reset/${token}`, {})).email, 'cy@example.com');
await fresh.must('POST', `reset/${token}`, { key: K('d') }); await new Person().no(404, 'POST', `reset/${token}`, { key: K('f') });
assert.equal((await c3.must('GET', 'me')).me, null); await new Person().no(401, 'POST', 'signin', { email: 'cy@example.com', key: K('c') }); await new Person().must('POST', 'signin', { email: 'cy@example.com', key: K('d') });
await fresh.no(403, 'PATCH', 'me', { key: K('9'), current: K('8') });
const old = fresh.cookie; await fresh.must('POST', 'signout', {}); fresh.cookie = old; assert.equal((await fresh.must('GET', 'me')).me, null); ok('reset links work once, and sign everyone else out');

await ana.no(403, 'POST', 'teams', { name: 'x' }, { origin: 'https://evil.example' }); assert.equal((await ana.open(bens, { origin: 'https://evil.example' })).role, undefined); ok('other websites cannot act for a signed-in visitor');

// Google, with a stand-in for Google's server
const viaGoogle = async (p, who, q = '') => {
  claims = who; const start = await p.call('GET', `google/start${q}`), to = new URL(start.headers.get('location')); assert.equal(to.host, 'accounts.google.com');
  const jar = start.headers.getSetCookie()[0].split(';')[0]; const r = await p.call('GET', `google/callback?code=1&state=${to.searchParams.get('state')}`, undefined, { cookie: [p.cookie, jar].filter(Boolean).join('; ') });
  assert.equal(Buffer.from(await crypto.subtle.digest('SHA-256', Buffer.from(sentVerifier))).toString('base64url'), to.searchParams.get('code_challenge')); return decodeURIComponent(r.headers.get('location'));
};
assert.match(await viaGoogle(new Person(), { sub: '1', email: 'new@example.com', name: 'New' }), /need an invite/);
const inv2 = await ana.must('POST', `teams/${team}/invites`, { role: 'member' }), gil = new Person();
assert.equal(await viaGoogle(gil, { sub: '1', email: 'gil@example.com', name: 'Gil' }, `?invite=${inv2.token}`), `/invite/${inv2.token}`); assert.equal((await gil.must('GET', 'me')).teams[0].id, team);
assert.match(await viaGoogle(new Person(), { sub: '2', email: 'ana@example.com', name: 'Ana' }), /already has an account/);
assert.equal(await viaGoogle(ana, { sub: '2', email: 'ana@example.com' }), '/account'); const ana2 = new Person(); assert.equal(await viaGoogle(ana2, { sub: '2', email: 'ana@example.com' }), '/'); assert.equal(await id(ana2), anaId);
assert.match(await viaGoogle(new Person(), { sub: '3', email: 'x@example.com', email_verified: false }), /no confirmed email/); assert.match(await viaGoogle(new Person(), { sub: '1', aud: 'other', email: 'gil@example.com' }), /did not confirm/);
assert.match(decodeURIComponent((await new Person().call('GET', 'google/callback?code=1&state=zzz')).headers.get('location')), /too long/); ok('Google sign-in: joins by invite, never takes over a password account, rejects bad tokens');

const guess = new Person(); let last; for (let i = 0; i < 12; i++) last = (await guess.call('POST', 'signin', { email: 'gil@example.com', key: K('0') })).status; assert.equal(last, 429); ok('password guessing is slowed down');
await ana.must('DELETE', `teams/${team}`); assert.deepEqual((await ana.open(bens)).closed, [4404, 'no such board']); ok('deleting a team erases its boards');
console.log('all good'); stop(); fakeGoogle.close(); process.exit();
