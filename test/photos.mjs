// Large photos: a light copy on the board, the original on download. SHOTS=dir saves pictures.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from './server.mjs';
const browser = await chromium.launch({ executablePath: process.env.CHROME, env: { ...process.env, LC_ALL: 'C.UTF-8' } /* for file names */ }), errors = [], SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ok = (s) => console.log('ok  ', s), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (label, fn) => { for (let i = 0; i < 200; i++) { if (await fn()) return ok(label); await wait(75); } throw new Error(`failed: ${label}`); };
const person = async (name, opts = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: SHOTS ? 2 : 1, ...opts });
  await ctx.addInitScript((n) => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; if (location.protocol !== 'about:' && !localStorage.getItem('wb.name')) localStorage.setItem('wb.name', JSON.stringify(n)); }, name);
  const p = await ctx.newPage(); p.setDefaultTimeout(8000); p.loaded = [];
  p.on('request', (r) => /\/files\//.test(r.url()) && p.loaded.push(`${r.method()} ${r.url().split('/files/')[1]}`));
  p.on('pageerror', (e) => errors.push(`${name}: ${e.stack}`)); p.on('console', (m) => m.type() === 'error' && !/unload is not allowed|507/.test(m.text()) && errors.push(`${name}: ${m.text()}`));
  return p;
};
const start = async (p, base) => {
  await p.goto(base); for (const [k, v] of Object.entries({ name: 'Ana', email: 'ana@example.com', password: 'correct horse battery' })) await p.fill(`#${k}`, v);
  await p.click('text=Create account'); await p.waitForURL(/\/t\//); await board(p);
};
const board = async (p) => { await p.click('nav >> text=All boards'); await p.click('text="New board"'); await p.waitForURL(/\/b\//); await p.waitForFunction(() => window.board?.sync.status === 'live'); };
/** A camera-like picture, `mb` large: the noise keeps it from compressing. */
const photo = async (p, w, h, seed, type = 'image/jpeg') => Buffer.from(await p.evaluate(async ([w, h, seed, type]) => {
  const c = new OffscreenCanvas(w, h), x = c.getContext('2d'), g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, `hsl(${seed} 70% 45%)`); g.addColorStop(1, `hsl(${seed + 80} 70% 70%)`); x.fillStyle = g; x.fillRect(0, 0, w, h);
  const n = new OffscreenCanvas(512, 512), y = n.getContext('2d'), d = y.createImageData(512, 512); for (let i = 0; i < d.data.length; i += 4) { d.data[i] = d.data[i + 1] = d.data[i + 2] = Math.random() * 255; d.data[i + 3] = 40; } y.putImageData(d, 0, 0);
  x.fillStyle = x.createPattern(n, 'repeat'); x.fillRect(0, 0, w, h); x.fillStyle = '#fff'; x.font = `bold ${h / 8}px sans-serif`; x.fillText('Lobby, level 1', w / 12, h / 4);
  const r = new Uint8Array(await (await c.convertToBlob({ type, quality: 0.95 })).arrayBuffer()); let s = ''; for (let i = 0; i < r.length; i += 32768) s += String.fromCharCode(...r.subarray(i, i + 32768)); return btoa(s);
}, [w, h, seed, type]), 'base64');
const sha1 = (b) => createHash('sha1').update(b).digest('hex');
const add = async (p, name, buffer, at) => {
  const id = sha1(buffer), ch = p.waitForEvent('filechooser'); await p.click('label:has([data-testid="toolbar-image"])'); const file = join(mkdtempSync(join(tmpdir(), 'photo-')), name); writeFileSync(file, buffer); await (await ch).setFiles(file);
  await p.waitForFunction((id) => window.board.api.getFiles()[id], id); await p.waitForTimeout(250); await p.mouse.click(...at);
  await p.waitForFunction((id) => window.board.api.getSceneElements().some((e) => e.fileId === id && e.status === 'saved'), id); return id;
};
const sent = (p) => p.evaluate(() => { const { sync } = window.board; return !sync.photosLeft().length && !sync.sending && !sync.dirty().length; });
const select = (p, id) => p.evaluate((id) => { const { api } = window.board, e = api.getSceneElements().find((x) => x.fileId === id); api.updateScene({ appState: { selectedElementIds: { [e.id]: true } } }); }, id);
const save = async (p, id) => { await select(p, id); const [d] = await Promise.all([p.waitForEvent('download'), p.click('[aria-label="Image tools"] [aria-label="Download"]')]); return { name: d.suggestedFilename(), data: readFileSync(await d.path()) }; };
const shown = (p, id) => p.evaluate(async (id) => { const f = window.board.api.getFiles()[id]; if (!f) return null; const b = await (await fetch(f.dataURL)).blob(), i = await createImageBitmap(b); return { type: b.type, size: b.size, w: i.width, h: i.height }; }, id);

const config = '.wrangler-plain.test.jsonc', WITHOUT = ['--config', config]; process.on('exit', () => rmSync(config, { force: true }));
writeFileSync(config, readFileSync('wrangler.jsonc', 'utf8').replace(/^\s*, "r2_buckets".*$/m, '')); assert.doesNotMatch(readFileSync(config, 'utf8'), /"r2_buckets"/);
const { base, stop, dir } = await serve(8801, { ORIGINALS_GB: '0.03' }, WITHOUT);
const a = await person('Ana'), b = await person('Ben'); await start(a, base);
await a.click('text="Share"'); await a.selectOption('[aria-label="Link access"]', 'edit'); await a.click('[aria-label=Close]');
await b.goto(a.url()); await b.waitForFunction(() => window.board?.sync.status === 'live' && window.board.api);

const big = await photo(a, 6000, 4000, 200); assert.ok(big.length > 8.2e6 && big.length < 25e6, `${big.length}`);
await a.evaluate(() => { window.long = []; new PerformanceObserver((l) => l.getEntries().forEach((e) => window.long.push(Math.round(e.duration)))).observe({ entryTypes: ['longtask'] }); });
const id = await add(a, 'Lobby – “final” été.jpg', big, [450, 400]); const frozen = await a.evaluate(() => Math.max(0, ...window.long));
const early = await save(a, id); assert.equal(sha1(early.data), id); ok('it can be downloaded at once');
await until('the original goes to the server', () => sent(a));
const light = await shown(a, id); assert.deepEqual([light.type, light.w, light.h], ['image/webp', 1920, 1280]); assert.ok(light.size < big.length / 8); ok(`the board shows ${Math.round(light.size / 1024)} KB instead of ${Math.round(big.length / 1024)} KB; longest pause ${frozen} ms`);
await until('the light copy reaches the other person', async () => (await shown(b, id))?.size === light.size);
const got = await save(b, id); assert.equal(sha1(got.data), id); assert.match(got.name, /^Lobby – .final. été\.jpg$/); ok('they download the original, byte for byte, with its name');
assert.ok(!b.loaded.includes(`GET ${id}/original`) || b.loaded.filter((x) => x === `GET ${id}/original`).length === 1); assert.equal(b.loaded.filter((x) => x === `GET ${id}`).length, 1);
await a.reload(); await a.waitForFunction((id) => window.board?.api?.getFiles()[id], id); await a.waitForTimeout(900); assert.ok(!a.loaded.slice(a.loaded.lastIndexOf(`GET ${id}`)).some((x) => x.includes('original'))); ok('opening a board loads only the light copy');
if (SHOTS) { await a.evaluate(() => window.board.api.scrollToContent(undefined, { fitToContent: true })); await select(a, id); await a.waitForTimeout(600); await a.screenshot({ path: `${SHOTS}/photo.png` }); }

// A sideways phone photo, a transparent PNG, a small picture
const jpg = await photo(a, 3000, 2000, 20), turn = Buffer.from([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
const side = await add(a, 'IMG_1.jpg', Buffer.concat([jpg.subarray(0, 2), turn, jpg.subarray(2)]), [1000, 300]); const s = await shown(a, side); assert.deepEqual([s.w, s.h], [1280, 1920]); ok('a sideways phone photo stands up');
const clear = Buffer.from(await a.evaluate(async () => { const c = new OffscreenCanvas(2400, 1600), x = c.getContext('2d'); for (let i = 0; i < 9000; i++) { x.fillStyle = `hsl(${i % 360} 80% 50%)`; x.fillRect(1200 + Math.random() * 1200, Math.random() * 1600, 40, 30); } return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())]; }));
const glass = await add(a, 'Plan.png', clear, [1000, 650]); assert.equal(await a.evaluate(async (id) => { const i = await createImageBitmap(await (await fetch(window.board.api.getFiles()[id].dataURL)).blob()), c = new OffscreenCanvas(9, 9).getContext('2d'); c.drawImage(i, 0, 0); return c.getImageData(2, 2, 1, 1).data[3]; }, glass), 0); ok('see-through stays see-through');
const little = await photo(a, 300, 200, 100, 'image/png'), tiny = await add(a, 'Icon.png', little, [600, 700]); await until('all are sent', () => sent(a));
assert.equal((await fetch(`${base}/api/boards/${a.url().split('/').at(-1)}/files/${tiny}/original`, { method: 'HEAD' })).status, 204); assert.equal(sha1((await save(b, tiny)).data), tiny); ok('a small picture is kept as it is, once');

// Who may
const url = `${base}/api/boards/${a.url().split('/').at(-1)}/files/${id}/original`, put = (u, body, h = {}) => fetch(u, { method: 'PUT', headers: { 'content-type': 'image/jpeg', ...h }, body });
const res = await fetch(url); assert.match(res.headers.get('content-disposition'), /^attachment; filename\*=UTF-8''Lobby/); assert.match(res.headers.get('content-security-policy'), /sandbox/); assert.equal(Number(res.headers.get('content-length')), big.length); await res.body.cancel();
assert.equal((await put(url.replace(id, 'nosuchphoto1'), 'x')).status, 404); assert.equal((await put(url, 'x', { 'content-type': 'text/html' })).status, 415); assert.equal((await put(url, 'x', { origin: 'https://example.com' })).status, 403);
await a.click('text="Share"'); await a.selectOption('[aria-label="Link access"]', 'view'); await wait(500); assert.equal((await put(url, 'x')).status, 403); for (const method of ['GET', 'HEAD']) assert.equal((await fetch(url, { method })).status, 403); assert.equal((await fetch(url.replace('/original', ''))).status, 200);
await a.selectOption('[aria-label="Link access"]', 'none'); await wait(500); assert.equal((await fetch(url)).status, 404); assert.equal((await fetch(url, { method: 'HEAD' })).status, 404); await a.selectOption('[aria-label="Link access"]', 'edit'); await wait(500); await a.click('[aria-label=Close]'); await b.reload(); await b.waitForFunction((id) => window.board?.api?.getFiles()[id], side); ok('only people who can edit get originals');

// Changes made straight in the board's database: an older board, and a day later
const db = async (sql, ...v) => { for (const f of readdirSync(join(dir, 'v3/do'), { recursive: true }).filter((x) => x.includes('Board') && x.endsWith('.sqlite') && !x.includes('metadata'))) { const d = new DatabaseSync(join(dir, 'v3/do', f)); try { if (d.prepare("SELECT 1 FROM sqlite_master WHERE name = 'originals'").get()) return d.prepare(sql).all(...v); } finally { d.close(); } } };
await db('DELETE FROM originals WHERE id = ?', side); const was = await save(b, side); assert.match(was.name, /image\.png$/); await b.waitForSelector('text=/original was not kept/'); ok('without an original, the copy on the board is saved, and it says so');
await until('adding the photo again', async () => { await add(a, 'IMG_1.jpg', Buffer.concat([jpg.subarray(0, 2), turn, jpg.subarray(2)]), [300, 700]); return true; }); await until('gives it back its original', async () => await sent(a) && (await fetch(url.replace(id, side), { method: 'HEAD' })).status === 200);

// No room: the board goes on with light copies
const next = await photo(a, 6000, 4000, 300), more = await photo(a, 6000, 4000, 90); const full = [];
for (const [i, x] of [next, more].entries()) { full.push(await add(a, `More ${i}.jpg`, x, [500 + i * 60, 500])); await until(`photo ${i + 2} is dealt with`, () => sent(a)); }
await a.waitForSelector('text=/space for original photos is full/'); await until('a full store still shares the light copy', async () => Boolean(await shown(b, full[1]))); assert.equal((await fetch(url.replace(id, full[1]), { method: 'HEAD' })).status, 204);
// A day after the photos are deleted, the space is free again
await a.evaluate(() => { const { api } = window.board; api.updateScene({ elements: api.getSceneElementsIncludingDeleted().map((e) => ({ ...e, isDeleted: true, version: e.version + 1 })) }); }); await until('photos are deleted', () => sent(a)); await wait(300);
const link = a.url(); await b.goto('about:blank'); await a.goto('about:blank'); await wait(500); await db('UPDATE files SET added = 1'); await db('UPDATE elements SET gone = 1 WHERE gone IS NOT NULL'); await db('INSERT INTO pieces (file, n, data) VALUES (?, 0, ?)', '~cut-off', randomBytes(10));
await a.goto(link); await a.waitForFunction(() => window.board?.sync.status === 'live'); await until('old photos and cut-off uploads are cleared away', async () => { const [n] = await db('SELECT (SELECT COUNT(*) FROM pieces) + (SELECT COUNT(*) FROM originals) + (SELECT COUNT(*) FROM files) AS n'); return n.n === 0; });
const again = await add(a, 'More 1.jpg', more, [500, 400]); await until('which makes room', async () => await sent(a) && (await fetch(url.replace(id, again), { method: 'HEAD' })).status === 200);

const phone = await person('Cy', { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, ...(SHOTS ? { deviceScaleFactor: 3 } : {}) });
await phone.goto(link); await phone.waitForFunction((id) => window.board?.api?.getFiles()[id], again); await phone.evaluate(() => window.board.api.scrollToContent(undefined, { fitToContent: true })); if (SHOTS) { await select(phone, again); await phone.waitForTimeout(600); await phone.screenshot({ path: `${SHOTS}/photo-phone.png` }); }
assert.equal(sha1((await save(phone, again)).data), again); ok('a phone downloads the original');
for (const p of [a, b, phone]) await p.context().close(); stop();

// The same with R2
// First without it, as the site once ran, then with it on the same data.
const plain = await serve(8802, {}, WITHOUT), c = await person('Ana'); await start(c, plain.base); const kept = await add(c, 'Before.jpg', big, [450, 400]); await until('an original is kept with its board', () => sent(c)); const at = c.url();
await c.goto('about:blank'); plain.stop(); await wait(1500);
const r2 = await serve(8802, {}, [], plain.dir); await c.goto(at); await c.waitForFunction((id) => window.board?.api?.getFiles()[id], kept);
const before = await save(c, kept); assert.equal(sha1(before.data), kept); assert.equal(before.name, 'Before.jpg'); ok('it can still be downloaded after the switch to R2');
const small = await photo(c, 700, 500, 40), tagged = Buffer.concat([small.subarray(0, 2), turn, small.subarray(2)]); assert.ok(tagged.length < 300_000, `${tagged.length}`);
const fresh = await add(c, 'After.jpg', next, [900, 500]), place = await add(c, 'Small.jpg', tagged, [500, 700]); await until('R2 takes the originals', () => sent(c));
assert.equal(new Set(readdirSync(join(plain.dir, 'v3/r2'), { recursive: true }).filter((f) => f.includes('blobs/'))).size, 4); // two light copies and two originals
await c.reload(); await c.waitForFunction((ids) => ids.every((id) => window.board?.api?.getFiles()[id]), [fresh, place]); const back = await save(c, fresh); assert.equal(sha1(back.data), fresh); assert.equal(back.name, 'After.jpg'); ok('R2 gives them back');
assert.equal(await c.evaluate(async (id) => (await (await fetch(window.board.api.getFiles()[id].dataURL)).text()).includes('Exif'), place), false); assert.equal(sha1((await save(c, place)).data), place); ok('hidden details of a small photo are not on the board, only in its original');
await browser.close(); assert.deepEqual(errors, []); console.log('all good'); r2.stop(); process.exit();
