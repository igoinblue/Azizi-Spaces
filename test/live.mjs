// Drives real browsers: signing up, inviting, and editing one board together.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { serve } from './server.mjs';
const { base, stop } = await serve(8792);
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const errors = [];
const person = async (name, opts = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 820 }, ...opts });
  await ctx.addInitScript((n) => { delete window.showOpenFilePicker; /* use the plain file input, which tests can fill */ if (!localStorage.getItem('wb.name')) localStorage.setItem('wb.name', JSON.stringify(n)); }, name);
  const p = await ctx.newPage(); p.setDefaultTimeout(6000);
  p.on('pageerror', (e) => errors.push(`${name}: ${e.stack}`)); p.on('console', (m) => m.type() === 'error' && !m.text().includes('unload is not allowed') /* Excalidraw's own, harmless */ && errors.push(`${name}: ${m.text()} ${m.location().url}`));
  p.on('request', (r) => { if (!r.url().startsWith(base) && /^https?:/.test(r.url())) errors.push(`outside request: ${r.url()}`); });
  return p;
};
const live = (p) => p.evaluate(() => window.board?.sync.status === 'live');
const all = (p) => p.evaluate(() => window.board.api.getSceneElements());
const doc = (p) => p.evaluate(() => JSON.stringify(window.board.api.getSceneElements().map((e) => [e.id, e.version, e.versionNonce, Math.round(e.x), e.text ?? '']).sort()));
const until = async (label, fn) => { for (let i = 0; i < 120; i++) { if (await fn()) return console.log('ok  ', label); await new Promise((r) => setTimeout(r, 50)); } throw new Error(`failed: ${label}`); };
const same = async () => (await doc(a)) === (await doc(b)) && !(await a.evaluate(() => window.board.sync.dirty().length)) && !(await b.evaluate(() => window.board.sync.dirty().length));
const drag = async (p, x1, y1, x2, y2, steps = 8) => { await p.mouse.move(x1, y1); await p.mouse.down(); await p.mouse.move(x2, y2, { steps }); await p.mouse.up(); await p.waitForTimeout(80); };

const a = await person('Ana'), b = await person('Ben');
const fillIn = async (p, v) => { for (const [k, x] of Object.entries(v)) await p.fill(`#${k}`, x); };
await a.goto(base); await a.waitForSelector('text=Set up Azizi Spaces');
await fillIn(a, { name: 'Ana', email: 'ana@example.com', password: 'correct horse battery' }); await a.click('text=Create account'); await a.waitForURL(/\/t\//);
await a.click('text=Members'); await a.click('text=Invite people'); await a.click('text=Make invite link');
const invite = await a.inputValue('.copy input'); await a.click('[aria-label=Close]'); await a.waitForSelector('text=Open invites');
await b.goto(invite); await fillIn(b, { name: 'Ben', email: 'ben@example.com', password: 'another long password' }); await b.click('text=Create account and join'); await b.waitForURL(/\/t\//); console.log('ok   sign up and join by invite');
await a.click('nav >> text=All boards'); await a.click('text="New board"'); await a.waitForURL(/\/b\//);
await until('board opens', () => live(a));
await b.goto(base); await b.click('text=Untitled board'); await until('second person joins', () => live(b));
await until('both see each other', async () => (await a.evaluate(() => window.board.sync.peers.size)) === 1);

await a.keyboard.press('n'); await a.mouse.click(400, 350); await a.waitForTimeout(150); await a.keyboard.type('Interview five customers');
await a.keyboard.press('Escape');
await until('sticky note with text arrives', async () => { const e = await all(b); return e.some((x) => x.customData?.note) && e.some((x) => x.type === 'text' && x.containerId && x.originalText === 'Interview five customers'); });
await a.keyboard.press('Escape'); await a.keyboard.press('r'); await drag(a, 760, 280, 960, 420);
await a.keyboard.press('Escape'); await a.keyboard.press('a'); await drag(a, 520, 350, 745, 350);
await until('arrow attaches at both ends', async () => (await all(b)).some((s) => s.type === 'arrow' && s.startBinding && s.endBinding));
await until('boards match', same);

// Ben drags: Ana sees it move before it is stored.
const noteX = async (p) => (await all(p)).find((e) => e.customData?.note).x;
const x0 = await noteX(a);
await b.keyboard.press('Escape'); await b.mouse.move(330, 280); await b.mouse.down(); await b.mouse.move(330, 420, { steps: 5 }); await b.mouse.move(380, 480, { steps: 5 });
await until('drag shows live', async () => (await noteX(a)) > x0 + 20);
await a.waitForTimeout(150); await a.screenshot({ path: 'test/shots/live-drag.png' });
await b.mouse.up(); await until('boards match after the drag', same);
await b.keyboard.press('Control+z'); await until('undo reaches the other person', async () => Math.abs((await noteX(a)) - x0) < 2 && same());

// Both change the same thing at once.
const rect = (await all(a)).find((e) => e.type === 'rectangle' && !e.customData?.note).id;
await Promise.all([a, b].map((p, i) => p.evaluate(([id, dx]) => { const { api } = window.board; api.updateScene({ elements: api.getSceneElementsIncludingDeleted().map((e) => (e.id === id ? { ...e, x: e.x + dx, version: e.version + 1, versionNonce: Math.floor(Math.random() * 1e9) } : e)) }); }, [rect, (i + 1) * 30])));
await until('a clash ends the same for both', same);

// Images
const png = await a.evaluate(async () => { const c = document.createElement('canvas'); c.width = 1800; c.height = 1200; const x = c.getContext('2d'); const g = x.createLinearGradient(0, 0, 1800, 1200); g.addColorStop(0, '#f80'); g.addColorStop(1, '#06c'); x.fillStyle = g; x.fillRect(0, 0, 1800, 1200); for (let i = 0; i < 9000; i++) { x.fillStyle = `hsla(${i % 360} 70% 50% / .3)`; x.fillRect((i * 97) % 1800, (i * 61) % 1200, 25, 25); } return c.toDataURL('image/png').split(',')[1]; });
await a.keyboard.press('Escape');
await a.waitForTimeout(150); const chooser = a.waitForEvent('filechooser'); await a.click('label:has([data-testid="toolbar-image"])');
await (await chooser).setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
await a.waitForTimeout(400); await a.mouse.click(500, 650);
await until('image reaches the other person', () => b.evaluate(() => { const e = window.board.api.getSceneElements().find((x) => x.type === 'image'); return !!e && !!window.board.api.getFiles()[e.fileId]; }));
await until('boards match with the image', same);
const file = await b.evaluate(() => Object.values(window.board.api.getFiles())[0]);
console.log(`     picture: ${Math.round((png.length * 0.75) / 1024)} KB as chosen, ${Math.round(((file.dataURL.length - 23) * 0.75) / 1024)} KB stored (${file.mimeType})`);

// Downloading it, by the person who did not add it
await until('the original is stored too', () => a.evaluate(() => !window.board.sync.photosLeft().length && !window.board.sync.sending));
const pic = (await all(b)).find((e) => e.type === 'image'); await b.evaluate((id) => window.board.api.updateScene({ appState: { selectedElementIds: { [id]: true }, selectedGroupIds: {} } }), pic.id);
const [saved] = await Promise.all([b.waitForEvent('download'), b.click('.popup [aria-label="Download"]')]), bytes = readFileSync(await saved.path());
assert.equal(saved.suggestedFilename(), 'photo.png'); assert.ok(bytes.equals(Buffer.from(png, 'base64'))); console.log('ok   the original can be downloaded'); if (process.env.SHOTS) await b.screenshot({ path: `${process.env.SHOTS}/11-download.png` });
// The rest of the tools that pop up over an image
const imgs = async (p) => (await all(p)).filter((e) => e.type === 'image'), onScreen = (p) => p.evaluate((id) => { const e = window.board.api.getSceneElements().find((x) => x.id === id), s = window.board.api.getAppState(), z = s.zoom.value; return { x: (e.x + s.scrollX) * z, y: (e.y + s.scrollY) * z, w: e.width * z, h: e.height * z }; }, pic.id);
const tool = (name) => b.click(`.popup [aria-label="${name}"]`), spot = await onScreen(b), bar = await b.locator('.popup').boundingBox();
assert.ok(bar.y + bar.height < spot.y && Math.abs(bar.x + bar.width / 2 - spot.x - spot.w / 2) < 3, 'sits above the middle of the image');
await tool('Lock'); await until('lock reaches the other person', async () => (await imgs(a))[0].locked && same()); await b.waitForSelector('.popup [aria-label="Unlock"]'); if (process.env.SHOTS) await b.screenshot({ path: `${process.env.SHOTS}/12-locked.png` });
await b.keyboard.press('Escape'); await b.mouse.click(1150, 600); await b.waitForSelector('.popup', { state: 'detached' });
await drag(b, spot.x + 330, spot.y + 250, spot.x + 380, spot.y + 280); assert.equal((await imgs(b))[0].x, pic.x); assert.equal(await b.locator('.popup').count(), 0); console.log('ok   a locked image stays put');
await b.keyboard.press('Escape'); await b.mouse.click(spot.x + 330, spot.y + 250); await tool('Unlock'); await until('clicking it offers to unlock it', async () => !(await imgs(a))[0].locked && same());
await tool('Duplicate'); await until('duplicate', async () => (await imgs(a)).length === 2); await tool('Delete'); await until('delete', async () => (await imgs(a)).length === 1 && same());
await b.evaluate((id) => window.board.api.updateScene({ appState: { selectedElementIds: { [id]: true } } }), (await imgs(b))[0].id); await tool('Crop'); await b.waitForFunction(() => window.board.api.getAppState().croppingElementId); await b.waitForSelector('.popup', { state: 'detached' }); await b.keyboard.press('Escape'); console.log('ok   crop');
await b.evaluate(() => window.board.api.updateScene({ appState: { selectedElementIds: {}, croppingElementId: null } }));

// Offline
const setOff = (p) => p.evaluate(() => { const s = window.board.sync; s.realOpen = s.open; s.open = () => {}; s.lost(); });
await setOff(a);
await a.keyboard.press('Escape'); await a.keyboard.press('o'); await drag(a, 1050, 500, 1200, 620);
await b.keyboard.press('Escape'); await b.keyboard.press('d'); await drag(b, 1050, 250, 1200, 370);
await a.waitForTimeout(600); assert.ok(!(await same())); await a.screenshot({ path: 'test/shots/offline.png' });
await a.evaluate(() => { const s = window.board.sync; s.open = s.realOpen; s.open(); });
await until('offline work merges on reconnect', same);
const plain = async (p) => JSON.stringify((await all(p)).map((e) => [e.id, Math.round(e.x), Math.round(e.y), e.text ?? '']).sort());
const before = await plain(a);
await b.reload(); await until('everything reloads from the server', async () => (await live(b)) && (await plain(b)) === before && (await same()) && (await b.evaluate(() => Object.keys(window.board.api.getFiles()).length === 1)));
const settled = await doc(a); await b.reload(); await until('opens again', () => live(b)); await b.waitForTimeout(700);
assert.equal(await doc(a), settled, 'opening a board must not rewrite it'); assert.ok(await same()); console.log('ok   opening a board writes nothing');

await a.fill('#board-name', 'Launch plan'); await a.press('#board-name', 'Enter');
await until('name syncs', () => b.evaluate(() => document.title.startsWith('Launch plan')));
await b.waitForTimeout(300); await b.screenshot({ path: 'test/shots/board.png' });
const image = (await all(a)).find((e) => e.type === 'image').fileId, api = `${base}/api/boards/${a.url().split('/').pop()}`;
await a.click('text="Share"'); await a.selectOption('[aria-label="Link access"]', 'edit'); await a.waitForSelector('text=Anyone with this link can edit'); await a.click('[aria-label=Close]');
const phone = await person('Cy', { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
await phone.goto(a.url()); await until('opens on a phone', () => live(phone)); await until('picture loads on a phone', () => phone.evaluate(() => Object.keys(window.board.api.getFiles()).length === 1)); await phone.waitForTimeout(500);
const had = (await all(phone)).length; await phone.tap('[aria-label^="Pink"]'); await phone.touchscreen.tap(190, 560); await until('sticky note by touch', async () => (await all(phone)).length > had); await phone.screenshot({ path: 'test/shots/phone.png' });

await a.click('text="Share"'); await a.selectOption('[aria-label="Link access"]', 'view'); await until('guest drops to view only', () => phone.evaluate(() => window.board.api.getAppState().viewModeEnabled));
// A slow or silent server: the popup shows the choice at once and stays usable.
let answer; const later = new Promise((done) => { answer = done; }); await a.route(/\/api\/boards\/[^/]+$/, async (r) => { await later; await r.continue(); });
await a.selectOption('[aria-label="Link access"]', 'edit'); await a.waitForSelector('text=Saving…'); assert.equal(await a.inputValue('[aria-label="Link access"]'), 'edit'); assert.ok(await a.isEnabled('[aria-label="Link access"]'));
await a.selectOption('[aria-label="Link access"]', 'view'); answer();
await a.waitForSelector('text=Saving…', { state: 'detached' }); assert.equal(await a.inputValue('[aria-label="Link access"]'), 'view'); await a.unroute(/\/api\/boards\/[^/]+$/); await a.route(/\/api\/boards\/[^/]+$/, (r) => (r.request().method() === 'PATCH' ? r.abort() : r.continue()));
await a.selectOption('[aria-label="Link access"]', 'edit'); await a.waitForSelector('text=That was not saved'); await a.waitForFunction(() => document.querySelector('[aria-label="Link access"]').value === 'view'); await a.unroute(/\/api\/boards\/[^/]+$/); console.log('ok   sharing stays usable while saving, and says when it fails');
await a.selectOption('[aria-label="Link access"]', 'none'); await phone.waitForSelector('text=Sign in to open this board'); console.log('ok   guest is cut off when link sharing ends');
await a.selectOption('[aria-label="Team access"]', 'none'); await b.waitForSelector('text=You do not have access'); await a.selectOption('[aria-label="Team access"]', 'edit'); await a.click('[aria-label=Close]'); console.log('ok   private board closes for a teammate');

await a.evaluate(() => window.board.sync.post({ t: 'save', n: 999, els: [{ id: 'bad', type: 'iframe', x: 0, y: 0, width: 9, height: 9, version: 1, versionNonce: 1 }] }));
await b.reload(); await until('teammate is let back in', () => live(b)); assert.ok(!(await all(b)).some((e) => e.id === 'bad')); console.log('ok   refuses raw HTML');
const lost = await person('Dee'); await lost.goto(`${base}/b/${'x'.repeat(22)}`); await lost.waitForSelector('text=does not exist'); console.log('ok   unknown board');

await a.goto(base); await a.click('[aria-label^="Star Launch"]'); await a.click('nav >> text=Starred'); await a.waitForSelector('text=Launch plan'); await a.click('[aria-label^="More for"]'); await a.click('text=Move to trash');
await b.waitForSelector('text=You do not have access'); await a.click('nav >> text=Trash'); await a.click('[aria-label^="More for"]'); await a.click('text=Restore'); await a.waitForSelector('text=The trash is empty'); console.log('ok   star, trash and restore');
await b.goto(`${base}/account`); await b.click('text=Sign out'); await b.waitForURL(/signin/); await fillIn(b, { email: 'ben@example.com', password: 'wrong password here' }); await b.click('button:text("Sign in")'); await b.waitForSelector('text=do not match');
await b.fill('#password', 'another long password'); await b.click('button:text("Sign in")'); await b.waitForSelector('text=Launch plan'); console.log('ok   sign out and back in');
await browser.close();
assert.deepEqual(errors.filter((e) => !/40[134] \(|ERR_FAILED/.test(e)), []); // refusals above are expected
console.log('all good'); stop(); process.exit();
