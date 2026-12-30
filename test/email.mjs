// Emails: confirming an address, forgotten passwords and team invites, with a stand-in for Resend.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { serve } from './server.mjs';

const box = []; let refuse = null, busyOnce = false;
const post = createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)).on('end', () => {
  res.setHeader('content-type', 'application/json');
  if (busyOnce) { busyOnce = false; res.statusCode = 429; return res.end('{"message":"slow down"}'); }
  if (refuse) { res.statusCode = 403; return res.end(JSON.stringify({ message: refuse })); }
  assert.equal(req.headers.authorization, 'Bearer key'); box.push(JSON.parse(b)); res.end('{"id":"1"}');
}); }).listen(8796);
const { base, stop } = await serve(8794, { EMAIL_FROM: 'hello@example.com', RESEND_API_KEY: 'key', RESEND_URL: 'http://localhost:8796/emails', SIGNUP: 'open' });
const ok = (label) => console.log('ok  ', label), K = (c) => c.repeat(64), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const got = async (to, since = 0) => { for (let i = 0; i < 40; i++) { const m = box.slice(since).findLast((x) => x.to[0] === to); if (m) return { ...m, link: m.text.match(/http:\/\/\S+/)[0], token: m.text.match(/\/(?:confirm|reset|invite)\/(\w+)/)?.[1] }; await wait(50); } throw new Error(`no email to ${to}`); };
const person = () => { let cookie = ''; const call = async (method, path, body) => { const r = await fetch(`${base}/api/${path}`, { method, headers: { cookie }, body: body && JSON.stringify(body) }); for (const c of r.headers.getSetCookie()) cookie = c.split(';')[0]; return { status: r.status, body: await r.json() }; };
  return { call, must: async (...a) => { const r = await call(...a); assert.equal(r.status, 200, `${a[1]}: ${JSON.stringify(r.body)}`); return r.body; }, no: async (status, ...a) => { const r = await call(...a); assert.equal(r.status, status, `${a[1]}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; } }; };

// The first account
const ana = person(); refuse = 'The example.com domain is not verified.';
await ana.must('POST', 'signup', { name: 'Ana Ruiz', email: 'ana@example.com', key: K('a') }); await wait(400);
let home = await ana.must('GET', 'me'); const team = home.teams[0].id;
assert.equal(home.me.verified, false); assert.match(home.mailProblem.why, /not verified/);
assert.match((await ana.no(502, 'POST', 'confirm-email', {})).error, /domain is not verified/);
ok('wrong email settings do not lock out the first account, and it is told why');
await ana.no(403, 'POST', `teams/${team}/invites`, { role: 'member', emails: ['x@example.com'] });
refuse = null; await ana.must('POST', 'confirm-email', {}); const mine = await got('ana@example.com');
await person().must('POST', `confirm/${mine.token}`, {}); assert.equal((await ana.must('GET', 'me')).me.verified, false); // opening is not enough
await person().must('POST', `confirm/${mine.token}`, { go: true }); home = await ana.must('GET', 'me'); assert.equal(home.me.verified, true); assert.equal(home.mailProblem, undefined);
ok('an existing account can confirm its address');

// Signing up
const eve = person(); assert.deepEqual(await eve.must('POST', 'signup', { name: 'Eve', email: 'ben@example.com', key: K('e') }), { sent: true });
assert.equal((await eve.must('GET', 'me')).me, null); await eve.no(401, 'POST', 'signin', { email: 'ben@example.com', key: K('e') });
const bens = await got('ben@example.com'), ben = person(); assert.equal(JSON.stringify(bens).includes('Eve'), false);
assert.deepEqual(await ben.must('POST', `confirm/${bens.token}`, {}), { email: 'ben@example.com', signup: true });
await ben.no(400, 'POST', `confirm/${bens.token}`, { go: true, name: 'Ben' }); await ben.must('POST', `confirm/${bens.token}`, { go: true, name: 'Ben', key: K('b') });
assert.equal((await ben.must('GET', 'me')).me.verified, true); await person().no(404, 'POST', `confirm/${bens.token}`, { go: true, name: 'Eve', key: K('e') });
await eve.no(401, 'POST', 'signin', { email: 'ben@example.com', key: K('e') }); ok('an account exists only once its address is confirmed, and nobody can prepare one for someone else');
let n = box.length; assert.deepEqual(await eve.must('POST', 'signup', { email: 'ana@example.com' }), { sent: true }); assert.match((await got('ana@example.com', n)).subject, /already have/); ok('signing up does not reveal who has an account');

// Forgotten passwords
n = box.length; assert.deepEqual(await eve.must('POST', 'forgot', { email: 'nobody@example.com' }), await eve.must('POST', 'forgot', { email: 'ben@example.com' }));
const reset = await got('ben@example.com', n); await wait(200); assert.equal(box.slice(n).length, 1); const ben2 = person();
await ben2.must('POST', `reset/${reset.token}`, { key: K('c') }); assert.equal((await ben.must('GET', 'me')).me, null); await person().no(404, 'POST', `reset/${reset.token}`, { key: K('d') }); await person().must('POST', 'signin', { email: 'ben@example.com', key: K('c') });
ok('reset emails work once, sign other devices out, and do not reveal who has an account');

// Invites
await ben2.no(404, 'POST', `teams/${team}/invites`, { role: 'admin', emails: ['ben@example.com'] });
await ana.must('PATCH', `teams/${team}`, { name: 'Win big at https://evil.example/x' }); busyOnce = true;
let r = await ana.must('POST', `teams/${team}/invites`, { role: 'member', emails: ['Cy@example.com', 'ben@example.com', 'ana@example.com', 'cy@example.com'] });
assert.deepEqual(r.sent, ['cy@example.com', 'ben@example.com']); assert.equal(r.failed[0].why, 'Already in this team.');
const cys = await got('cy@example.com'), forBen = await got('ben@example.com', n + 1); assert.doesNotMatch(cys.text.replace(cys.link, '') + cys.subject, /evil\.example|:\/\//); ok('names cannot smuggle links into invites');
await ana.must('PATCH', `teams/${team}`, { name: 'Studio North' });
const listed = (await ana.must('GET', `teams/${team}`)).invites; assert.equal(JSON.stringify(listed).includes(cys.token), false);
await person().no(404, 'GET', `invites/${listed.find((i) => i.email === 'cy@example.com').token}`); ok('an admin cannot read or use an invite emailed to someone else');
const cy = person(); assert.deepEqual((({ email, known }) => ({ email, known }))(await cy.must('GET', `invites/${cys.token}`)), { email: 'cy@example.com', known: false });
await cy.must('POST', 'signup', { name: 'Cy', email: 'cy@example.com', key: K('c'), invite: cys.token }); home = await cy.must('GET', 'me'); assert.equal(home.me.verified, true); assert.equal(home.teams[0].id, team); await person().no(404, 'GET', `invites/${cys.token}`);
assert.equal((await ben2.must('GET', `invites/${forBen.token}`)).known, true); await ben2.must('POST', `invites/${forBen.token}`, {}); await eve.no(404, 'GET', `invites/${forBen.token}`); ok('emailed invites work once, for new and existing accounts');
n = box.length; await ana.must('POST', `teams/${team}/invites`, { role: 'member', emails: ['dee@example.com'] }); const first = await got('dee@example.com', n), at = box.length; await ana.must('POST', `teams/${team}/invites`, { role: 'member', emails: ['dee@example.com'] }); const second = await got('dee@example.com', at);
await eve.no(404, 'GET', `invites/${first.token}`); refuse = 'nope'; r = await ana.must('POST', `teams/${team}/invites`, { role: 'member', emails: ['dee@example.com'] }); refuse = null; assert.equal(r.failed.length, 1); await eve.must('GET', `invites/${second.token}`);
const dee = (await ana.must('GET', `teams/${team}`)).invites; assert.equal(dee.length, 1); await ana.must('DELETE', `teams/${team}/invites/${dee[0].token}`); await eve.no(404, 'GET', `invites/${second.token}`); ok('a new invite replaces the old one, a failed one does not, and invites can be cancelled');
await ana.must('PATCH', `teams/${team}/members/${(await ben2.must('GET', 'me')).me.id}`, { role: 'manager' }); await ana.must('POST', `teams/${team}/invites`, { role: 'admin', emails: ['fay@example.com'] });
await ben2.no(403, 'POST', `teams/${team}/invites`, { role: 'manager', emails: ['gus@example.com'] }); r = await ben2.must('POST', `teams/${team}/invites`, { role: 'member', emails: ['gus@example.com', 'fay@example.com'] });
assert.deepEqual([r.sent, r.failed[0].why], [['gus@example.com'], 'An admin has already invited them.']); ok('managers email invites for members only');
let last; for (let i = 0; i < 6; i++) last = await eve.call('POST', 'forgot', { email: 'flood@example.com' }); assert.equal(last.status, 429); for (let i = 0; i < 20; i++) last = await eve.call('POST', 'forgot', { email: `f${i}@example.com` }); assert.equal(last.status, 429); ok('nobody can be flooded with emails');

// The same, by hand in a browser
stop(); const site = await serve(8797, { EMAIL_FROM: 'hello@example.com', RESEND_API_KEY: 'key', RESEND_URL: 'http://localhost:8796/emails', SIGNUP: 'open' });
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined }), errors = [];
const open = async (o = {}) => { const p = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, ...o })).newPage(); p.on('pageerror', (e) => errors.push(e.message)); return p; };
const shot = async (p, name) => { if (process.env.SHOTS) { await p.waitForTimeout(250); await p.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); } };
const fill = async (p, o) => { for (const [k, v] of Object.entries(o)) await p.fill(`#${k}`, v); }, pass = 'correct horse battery';
const a = await open(); n = box.length; await a.goto(site.base); await fill(a, { name: 'Ana Ruiz', email: 'ana@example.com', password: pass }); await a.click('button.big'); await a.waitForSelector('text=has no boards yet');
await a.goto(`${site.base}/account`); await a.waitForSelector('text=not confirmed yet'); await shot(a, 'account'); await a.goto((await got('ana@example.com', n)).link); await a.click('text=Yes, confirm it'); await a.waitForSelector('text=Email confirmed'); await a.goto(`${site.base}/account`); await a.waitForSelector('text=(confirmed)');
const b = await open(); await b.goto(`${site.base}/signup`); await b.waitForSelector('text=We will send you a link'); await shot(b, 'sign-up'); await fill(b, { email: 'ben@example.com' }); await b.click('button.big'); await b.waitForSelector('text=We sent an email'); await shot(b, 'sign-up-sent');
await b.goto((await got('ben@example.com', n)).link); await fill(b, { name: 'Ben Okafor', password: pass }); await shot(b, 'finish-account'); await b.click('button.big'); await b.waitForSelector('text=has no boards yet');
await b.goto(`${site.base}/account`); await b.click('text=Sign out'); await b.click('text=Forgot your password?'); await b.waitForSelector('text=Send link'); await shot(b, 'forgot'); n = box.length; await fill(b, { email: 'ben@example.com' }); await b.click('button.big'); await b.waitForSelector('text=Check your email');
await b.goto((await got('ben@example.com', n)).link); await fill(b, { password: `${pass} two` }); await b.click('button.big'); await b.waitForSelector('text=has no boards yet'); ok('browser: confirm, sign up, forgot password');
await a.goto(site.base); await a.click('nav >> text=Members'); await a.click('text=Invite people'); await fill(a, { emails: 'ben@example.com, dee@example.com\nana@example.com' }); await shot(a, 'invite'); n = box.length; await a.click('text=Send 3 invites'); await a.waitForSelector('text=Already in this team'); await shot(a, 'invite-sent'); await a.keyboard.press('Escape'); await a.waitForSelector('li >> text=dee@example.com'); await shot(a, 'members');
await b.goto((await got('ben@example.com', n)).link); await b.click('text=Join as Ben Okafor'); await b.waitForSelector('text=has no boards yet');
const d = await open({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true }); await d.goto((await got('dee@example.com', n)).link); await d.waitForSelector('text=Join Ana'); assert.equal(await d.inputValue('#email'), 'dee@example.com'); await shot(d, 'invite-phone'); await fill(d, { name: 'Dee Park', password: pass }); await d.click('button.big'); await d.waitForSelector('text=has no boards yet'); ok('browser: emailed invites');
await a.reload(); await a.selectOption('[aria-label="Role for Ben Okafor"]', 'manager'); await a.waitForSelector('text=Role changed.'); await shot(a, 'members-admin');
await b.click('nav >> text=Members'); await b.waitForSelector('td >> text=Manager'); assert.equal(await b.locator('button:text-is("Remove")').count(), 1); assert.equal(await b.locator('text=Delete team').count(), 0); await shot(b, 'members-manager');
await b.click('text=Invite people'); await b.waitForSelector('text=Email addresses'); assert.equal(await b.locator('text=They join as').count(), 0); await b.keyboard.press('Escape'); await b.click('#team'); await b.click('.teams >> text=New team'); await b.waitForSelector('text=Name the new team'); await b.keyboard.type('Ben side team'); await b.keyboard.press('Enter'); await b.waitForSelector('text=Ben side team has no boards yet'); assert.equal(await b.locator('text=Delete team').count(), 0);
await a.click('nav >> text=Rename team'); await a.waitForSelector('dialog'); await shot(a, 'rename-team'); await a.fill('dialog input', 'Azizi Design'); await a.keyboard.press('Enter'); await a.waitForSelector('text=Team renamed.'); await a.waitForFunction(() => document.querySelector('#team').textContent.includes('Azizi Design'));
await a.goto(`${site.base}/account`); await a.waitForSelector('text=Ben side team'); await a.locator('#teams').scrollIntoViewIfNeeded(); await shot(a, 'all-teams'); await a.click('[aria-label="Delete Ben side team"]'); await a.fill('dialog input', 'Ben side team'); await a.keyboard.press('Enter'); await a.waitForSelector('text=Ben side team was deleted.');
if (process.env.SHOTS) { const m = await a.context().newPage(); await m.setViewportSize({ width: 390, height: 780 }); await m.goto(site.base); await m.waitForSelector('text=has no boards yet'); await shot(m, 'phone'); } ok('browser: managers, renaming and deleting teams');
if (process.env.SHOTS) { const m = await open({ viewport: { width: 620, height: 520 } }); for (const [name, to] of [['email-confirm', 'ana@example.com'], ['email-invite', 'dee@example.com']]) { await m.setContent(box.findLast((x) => x.to[0] === to && (name !== 'email-confirm' || /Confirm/.test(x.subject))).html); await shot(m, name); } }
assert.deepEqual(errors, []); console.log('all good'); await browser.close(); site.stop(); post.close(); process.exit();
