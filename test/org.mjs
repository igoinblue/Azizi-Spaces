// One team as the organization: roles, the team list, joining and leaving. SHOTS=dir saves pictures.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serve } from './server.mjs';
const { base, stop } = await serve(8803), SHOTS = process.env.SHOTS, errors = []; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ok = (s) => console.log('ok  ', s), K = (c) => c.repeat(64);
const person = (cookie = '') => {
  const call = async (method, path, body) => { const r = await fetch(`${base}/api/${path}`, { method, headers: { cookie, origin: base, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); const set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]; return { status: r.status, body: await r.json().catch(() => null) }; };
  return { call, cookie: () => cookie, must: async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a.join(' ')}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; }, no: async (status, ...a) => { const r = await call(...a); assert.equal(r.status, status, `${a.slice(0, 2).join(' ')}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; } };
};
const [ash, ben, cy, dee, eve, fay] = Array.from({ length: 6 }, () => person()), ids = new Map();
const join = async (p, name, team, by, role = 'member') => { const { token } = await by.must('POST', `teams/${team}/invites`, { role }); const inOne = p.cookie(); if (inOne) await p.must('POST', `invites/${token}`, {}); else { await p.must('POST', 'signup', { name, email: `${name.toLowerCase()}@example.com`, key: K('a'), invite: token }); ids.set(p, (await p.must('GET', 'me')).me.id); } };
const roles = async (p, team) => Object.fromEntries((await p.must('GET', `teams/${team}`)).members.map((m) => [m.name, m.role]));

await ash.must('POST', 'signup', { name: 'Ash', email: 'ash@example.com', key: K('a') }); ids.set(ash, (await ash.must('GET', 'me')).me.id);
const main = (await ash.must('GET', 'me')).teams[0].id; await ash.must('PATCH', `teams/${main}`, { name: 'Main' });
await join(ben, 'Ben', main, ash, 'manager'); await join(cy, 'Cy', main, ash);
const design = (await ben.must('POST', 'teams', { name: 'Design' })).id, sales = (await ash.must('POST', 'teams', { name: 'Atrium' })).id;
await join(cy, 'Cy', design, ben, 'admin'); await join(dee, 'Dee', sales, ash, 'manager'); await join(eve, 'Eve', sales, ash);
const { token: old } = await ash.must('POST', `teams/${sales}/invites`, { role: 'admin' });
assert.deepEqual(await roles(ash, design), { Ash: 'admin', Ben: 'admin', Cy: 'admin' }); assert.equal((await ash.must('GET', 'me')).org, undefined); ok('nothing changes until a team is chosen');

// Choosing it
await ben.no(403, 'POST', `teams/${main}/organization`, { go: true });
const plan = await ash.must('POST', `teams/${main}/organization`, {}); assert.deepEqual(plan.changes, [{ name: 'Ben', team: 'Design', from: 'admin', to: 'manager' }, { name: 'Cy', team: 'Design', from: 'admin', to: 'member' }]); assert.deepEqual(plan.outside.map((p) => [p.name, p.teams]), [['Dee', 'Atrium'], ['Eve', 'Atrium']]); assert.equal((await ash.must('GET', 'me')).org, undefined);
await ash.must('POST', `teams/${main}/organization`, { go: true }); ok('who is affected is shown first');
assert.deepEqual((await ash.must('GET', 'me')).teams.map((t) => t.name), ['Main', 'Atrium', 'Design']); assert.deepEqual((await cy.must('GET', 'me')).org, { id: main, name: 'Main' }); assert.equal((await dee.must('GET', 'me')).org, undefined);
assert.deepEqual(await roles(ash, design), { Ash: 'admin', Ben: 'manager', Cy: 'member' }); assert.deepEqual(await roles(ash, sales), { Ash: 'admin', Dee: 'manager', Eve: 'member' }); ok('one role everywhere, and people outside it keep theirs');

// What roles allow
await cy.no(403, 'POST', `teams/${design}/invites`, { role: 'member' }); await cy.no(403, 'POST', 'teams', { name: 'x' }); await dee.no(403, 'POST', 'teams', { name: 'x' }); assert.equal((await dee.must('GET', 'me')).me.addTeams, false);
await ben.must('PATCH', `teams/${design}`, { name: 'Design' }); await ben.no(403, 'PATCH', `teams/${main}`, { name: 'x' }); await cy.no(403, 'PATCH', `teams/${design}`, { name: 'x' }); await ben.no(404, 'PATCH', `teams/${sales}`, { name: 'x' });
await ash.no(400, 'PATCH', `teams/${design}/members/${ids.get(cy)}`, { role: 'manager' }); await ben.no(403, 'PATCH', `teams/${main}/members/${ids.get(ben)}`, { role: 'admin' });
await ash.must('PATCH', `teams/${main}/members/${ids.get(cy)}`, { role: 'manager' }); assert.equal((await roles(ben, design)).Cy, 'manager'); const third = (await cy.must('POST', 'teams', { name: 'Third' })).id; assert.deepEqual(await roles(cy, third), { Ash: 'admin', Cy: 'manager' }); await cy.no(403, 'DELETE', `teams/${third}`);
await ash.must('PATCH', `teams/${main}/members/${ids.get(cy)}`, { role: 'member' }); await cy.no(403, 'POST', 'teams', { name: 'x' }); assert.equal((await roles(cy, third)).Cy, 'member'); await ash.no(400, 'PATCH', `teams/${main}/members/${ids.get(ash)}`, { role: 'member' }); ok('a role changed there changes in every team, at once');

// Joining
assert.equal((await ash.must('POST', `teams/${design}/invites`, { role: 'admin' })).role, 'member'); assert.equal((await ash.must('GET', `teams/${sales}`)).invites.find((i) => i.token === old).role, 'member');
await join(fay, 'Fay', design, ben); assert.deepEqual((await fay.must('GET', 'me')).teams.map((t) => [t.name, t.role]), [['Main', 'member'], ['Design', 'member']]); ok('new people join the organization too, as members');
assert.deepEqual((await ben.must('GET', `teams/${design}`)).addable, []); assert.deepEqual((await ash.must('GET', `teams/${sales}`)).addable.map((p) => p.name), ['Ben', 'Cy', 'Fay']); assert.deepEqual((await dee.must('GET', `teams/${sales}`)).addable, []); assert.deepEqual((await ben.must('GET', `teams/${main}`)).outside, []);
await dee.no(404, 'POST', `teams/${sales}/people`, { user: ids.get(cy) }); await cy.no(403, 'POST', `teams/${third}/people`, { user: ids.get(fay) }); await ben.no(404, 'POST', `teams/${design}/people`, { user: ids.get(eve) }); await ben.no(404, 'POST', `teams/${sales}/people`, { user: ids.get(cy) }); await ben.no(403, 'POST', `teams/${main}/people`, { user: ids.get(eve), role: 'member' }); await ash.no(404, 'POST', `teams/${main}/people`, { user: 'nobody', role: 'member' });
await ash.must('POST', `teams/${sales}/people`, { user: ids.get(cy) }); assert.equal((await roles(dee, sales)).Cy, 'member'); await ash.must('POST', `teams/${main}/people`, { user: ids.get(dee), role: 'member' }); assert.equal((await roles(ash, sales)).Dee, 'member'); ok('people can be added without an invite, by those who may');

// Leaving, and boards
const { id: board } = await fay.must('POST', `teams/${design}/boards`, { access: 'none' }); await ben.no(403, 'GET', `boards/${board}`); await ash.no(403, 'GET', `boards/${board}`);
await ben.must('DELETE', `teams/${main}/members/${ids.get(fay)}`); assert.deepEqual((await fay.must('GET', 'me')).teams, []); await fay.no(403, 'GET', `boards/${board}`); assert.equal((await ash.must('GET', `boards/${board}`)).role, 'manage'); await ben.no(403, 'GET', `boards/${board}`); ok('leaving the organization is leaving every team');
await ash.no(400, 'DELETE', `teams/${main}`); await ash.must('POST', `teams/${main}/organization`, { off: true }); assert.deepEqual(await roles(ash, design), { Ash: 'admin', Ben: 'admin', Cy: 'admin' }); assert.equal((await roles(ash, sales)).Dee, 'manager'); ok('turning it off brings each team’s own roles back');

// In the browser
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const open = async (p, opts = {}) => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: SHOTS ? 2 : 1, ...opts }), [name, value] = p.cookie().split('='); await ctx.addCookies([{ name, value, url: base }]); const q = await ctx.newPage(); q.setDefaultTimeout(8000); q.on('pageerror', (e) => errors.push(e.stack)); q.on('console', (m) => m.type() === 'error' && errors.push(m.text())); return q; };
const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(250); await p.screenshot({ path: `${SHOTS}/org-${name}.png` }); } };
const a = await open(ash); await a.goto(`${base}/t/${main}/members`); await a.click('text=Make this the organization'); await a.waitForSelector('text=Ben in Design: admin to manager'); await a.waitForSelector('dialog >> text=Eve, in Atrium'); await shot(a, 'choose'); await a.click('text="Make it the organization"');
await a.waitForSelector('text=In a team, but not in Main'); await shot(a, 'members'); await a.selectOption('[aria-label="Role for Eve"]', 'manager'); await a.click('[aria-label="Add Eve"]'); await a.waitForSelector('text=Eve was added.'); assert.equal((await roles(ash, sales)).Eve, 'manager');
await a.click('#team'); assert.deepEqual(await a.locator('.teams a').allInnerTexts().then((x) => x.map((t) => t.replace(/\s+/g, ' ').replace(/^. /, ''))), ['Main Organization', 'Atrium', 'Design', 'Third']); await shot(a, 'list'); await a.keyboard.press('ArrowDown'); await a.keyboard.press('ArrowDown'); await a.keyboard.press('Enter'); await a.waitForURL(`**/t/${sales}`); await a.click('nav >> text=Members'); await a.waitForSelector('text=Roles come from Main'); assert.equal(await a.locator('td select').count(), 0);
await a.click('text=Invite people'); await a.click('[aria-label="Add Ben"]'); await a.waitForSelector('text="Added"'); await shot(a, 'add'); await a.keyboard.press('Escape'); await a.waitForSelector('td >> text="Ben"'); ok('browser: choose it, add people, pick teams');
const phone = await open(ben, { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true }); await phone.goto(`${base}/t/${design}`); await phone.tap('#team'); await phone.waitForSelector('.teams a.org'); await shot(phone, 'phone'); assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); await phone.touchscreen.tap(200, 700); await phone.waitForSelector('.teams', { state: 'detached' }); ok('browser: on a phone');
await a.goto(`${base}/account`); await a.waitForSelector('text=Main (organization)'); assert.equal(await a.locator('[aria-label="Delete Main"]').count(), 0);
await browser.close(); assert.deepEqual(errors, []); console.log('all good'); stop(); process.exit();
