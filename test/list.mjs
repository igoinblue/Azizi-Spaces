// The list of boards: photos beside the names, and sorting. SHOTS=dir saves pictures.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serve } from './server.mjs';
const { base, stop } = await serve(8804), SHOTS = process.env.SHOTS, errors = []; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ok = (s) => console.log('ok  ', s), browser = await chromium.launch({ executablePath: process.env.CHROME });
const person = async (name, invite, opts = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: SHOTS ? 2 : 1, ...opts }), p = await ctx.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', (e) => errors.push(e.stack)); p.on('console', (m) => m.type() === 'error' && !m.text().includes('unload is not allowed') && errors.push(m.text()));
  p.api = async (method, path, body) => { const r = await ctx.request.fetch(`${base}/api/${path}`, { method, data: body, headers: { origin: base } }); return { status: r.status(), headers: r.headers(), body: await r.body() }; };
  p.json = async (...a) => { const r = await p.api(...a); assert.ok(r.status < 300, `${a.slice(0, 2)} ${r.status} ${r.body}`); return JSON.parse(r.body); };
  await p.json('POST', 'signup', { name, email: `${name}@example.com`.toLowerCase(), key: 'a'.repeat(64), invite }); return p;
};
const a = await person('Ana'), team = (await a.json('GET', 'me')).teams[0].id, invite = async () => (await a.json('POST', `teams/${team}/invites`, { role: 'member' })).token;
const b = await person('Ben', await invite()), out = await browser.newContext(), board = {};
for (const title of ['Plan 10', 'Atrium', 'plan 2']) { board[title] = (await a.json('POST', `teams/${team}/boards`, { title })).id; await new Promise((r) => setTimeout(r, 30)); }
await a.json('PATCH', `boards/${board['Plan 10']}`, { star: true });

// Sorting
const names = (p = a) => p.locator('.boards .name a:not(.cover), .boards .name strong').allInnerTexts();
await a.goto(`${base}/t/${team}`); await a.waitForSelector('#sort'); assert.deepEqual(await names(), ['plan 2', 'Atrium', 'Plan 10']);
await a.selectOption('#sort', 'title'); assert.deepEqual(await names(), ['Atrium', 'plan 2', 'Plan 10']);
await a.goto(`${base}/b/${board.Atrium}`); await a.waitForFunction(() => window.board?.sync.status === 'live'); await a.goto(`${base}/t/${team}`); await a.waitForSelector('#sort'); assert.equal(await a.inputValue('#sort'), 'title'); assert.deepEqual(await names(), ['Atrium', 'plan 2', 'Plan 10']); ok('sorted by name, numbers in order, and remembered');
await a.selectOption('#sort', 'opened'); assert.equal((await names())[0], 'Atrium'); await a.waitForSelector('th:text-is("Last opened")'); await a.selectOption('#sort', 'created'); assert.deepEqual(await names(), ['plan 2', 'Atrium', 'Plan 10']); await a.waitForSelector('th:text-is("Created")');
await a.goto(`${base}/t/${team}/starred`); await a.waitForSelector('#sort'); assert.deepEqual(await names(), ['Plan 10']); await a.goto(`${base}/t/${team}/recent`); await a.waitForSelector('.find'); assert.equal(await a.locator('#sort').count(), 0); ok('sorted by opened and created; starred and recent as before');

// Photos
const photo = (p, w = 3000, h = 2000) => p.evaluate(async ([w, h]) => { const c = new OffscreenCanvas(w, h), x = c.getContext('2d'); x.fillStyle = '#e07a3f'; x.fillRect(0, 0, w, h); x.fillStyle = '#2b4c7e'; x.fillRect(w * .2, h * .35, w * .25, h * .65); x.fillStyle = '#7fb7be'; x.fillRect(w * .5, h * .2, w * .3, h * .8); return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg' })).arrayBuffer())]; }, [w, h]).then((x) => ({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(x) }));
const choose = async (p, click, file) => { const [c] = await Promise.all([p.waitForEvent('filechooser'), click()]); await c.setFiles(file); };
const loaded = (p) => p.waitForFunction(() => { const i = document.querySelector('img[src*="/cover/"]'); return i?.complete && i.naturalWidth; });
await b.goto(`${base}/t/${team}`); await choose(b, () => b.click('[aria-label="Add a photo to Atrium"]'), await photo(b)); await b.waitForSelector('text=Photo saved.'); await loaded(b); assert.equal(await loaded(b).then(() => b.evaluate(() => document.querySelector('img[src*="/cover/"]').naturalWidth)), 240);
await a.goto(`${base}/t/${team}`); await loaded(a); const src = await a.getAttribute('img[src*="/cover/"]', 'src'), kept = await a.api('GET', src.slice(5)); assert.ok(kept.body.length < 20_000, `${kept.body.length}`); assert.equal(kept.headers['content-type'], 'image/webp'); await a.selectOption('#sort', 'updated'); if (SHOTS) { await a.hover('[aria-label="Add a photo to plan 2"]'); await a.screenshot({ path: `${SHOTS}/list.png` }); } ok(`a photo added by someone who can edit shows for everyone, as ${Math.round(kept.body.length / 1024)} KB`);
await a.click('[aria-label="More for Atrium"]'); if (SHOTS) await a.screenshot({ path: `${SHOTS}/list-menu.png` }); await choose(a, async () => a.click('text=Change photo'), await photo(a, 500, 1500)); await a.waitForFunction((old) => { const i = document.querySelector('img[src*="/cover/"]'); return i && i.getAttribute('src') !== old; }, src); assert.equal((await a.api('GET', src.slice(5))).status, 404); ok('it can be changed');
await choose(a, () => a.click('[aria-label="Add a photo to plan 2"]'), { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }); await a.waitForSelector('text=could not be read as a picture'); const now = (await a.getAttribute('img[src*="/cover/"]', 'src')).slice(5), at = `boards/${board.Atrium}/cover`;
const put = (ctx, path, type, data) => ctx.request.fetch(`${base}/api/${path}`, { method: 'PUT', data, headers: { 'content-type': type, origin: base } }).then((r) => r.status());
assert.equal(await put(a.context(), at, 'text/html', Buffer.from('x')), 415); assert.equal(await put(a.context(), at, 'image/webp', Buffer.alloc(100_001)), 413); assert.equal(await put(out, at, 'image/webp', Buffer.from('x')), 401); assert.equal((await out.request.get(`${base}/api/${now}`)).status(), 404);
await a.json('PATCH', `boards/${board.Atrium}`, { access: 'view' }); assert.equal(await put(b.context(), at, 'image/webp', Buffer.from('x')), 403); assert.equal((await b.api('DELETE', at)).status, 403); assert.equal((await b.api('GET', now)).status, 200); await b.reload(); await loaded(b); assert.equal(await b.locator('[aria-label="More for Atrium"]').count(), 0);
await a.json('PATCH', `boards/${board.Atrium}`, { access: 'none' }); assert.equal((await b.api('GET', now)).status, 404); assert.equal(await put(b.context(), at, 'image/webp', Buffer.from('x')), 404); ok('as private as the board, and only for those who can edit');
await a.json('PATCH', `boards/${board.Atrium}`, { trash: true }); await a.goto(`${base}/t/${team}/trash`); await loaded(a); await a.json('PATCH', `boards/${board.Atrium}`, { trash: false }); await a.json('PATCH', `boards/${board.Atrium}`, { access: 'edit' });
const phone = await person('Cy', await invite(), { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true }); await phone.goto(`${base}/t/${team}`); await loaded(phone); assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); if (SHOTS) await phone.screenshot({ path: `${SHOTS}/list-phone.png` }); await choose(phone, () => phone.tap('[aria-label="Add a photo to plan 2"]'), await photo(phone)); await phone.waitForSelector('text=Photo saved.'); ok('on a phone');
await a.goto(`${base}/t/${team}`); await a.click('[aria-label="More for Atrium"]'); await a.click('text=Remove photo'); await a.waitForSelector('[aria-label="Add a photo to Atrium"]'); assert.equal((await a.api('GET', now)).status, 404); ok('it can be removed');

// Only the person who runs the site moves and deletes boards
const other = (await a.json('POST', 'teams', { name: 'Interiors' })).id, bens = (await b.json('POST', `teams/${team}/boards`, { title: 'Ben’s board' })).id;
await b.goto(`${base}/t/${team}`); await b.click('[aria-label="More for Ben’s board"]'); assert.deepEqual(await b.locator('.menu button').allInnerTexts(), ['Rename', 'Add photo']);
await a.goto(`${base}/t/${team}`); await a.click('[aria-label="More for Ben’s board"]'); assert.deepEqual(await a.locator('.menu button').allInnerTexts(), ['Rename', 'Add photo', 'Move to Interiors', 'Move to trash']); if (SHOTS) await a.screenshot({ path: `${SHOTS}/only-you.png` });
await a.click('text=Move to trash'); await a.waitForSelector('text=Moved to the trash'); await b.goto(`${base}/t/${team}/trash`); await b.waitForSelector('text=ask the person who runs this site'); assert.equal(await b.locator('[aria-label^="More for"]').count(), 0); if (SHOTS) await b.screenshot({ path: `${SHOTS}/their-trash.png` });
await a.goto(`${base}/t/${team}/trash`); await a.click('[aria-label="More for Ben’s board"]'); await a.click('text=Restore'); await a.waitForSelector('text=Board restored.');
await a.goto(`${base}/t/${team}`); await a.click('[aria-label="More for Ben’s board"]'); await a.click('text=Move to Interiors'); await a.waitForSelector('dialog >> text=Ben owns this board but is not in Interiors'); if (SHOTS) await a.screenshot({ path: `${SHOTS}/move.png` });
await a.click('dialog >> text=Cancel'); assert.equal((await a.json('GET', `boards/${bens}`)).team, team); await a.click('[aria-label="More for Ben’s board"]'); await a.click('text=Move to Interiors'); await a.click('dialog >> text=Move board'); await a.waitForSelector('text=Moved to Interiors.'); assert.equal((await a.json('GET', `boards/${bens}`)).team, other); ok('only the person who runs the site has Move and Delete, on everyone’s boards');
await browser.close(); assert.deepEqual(errors, []); console.log('all good'); stop(); process.exit();
