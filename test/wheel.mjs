// The mouse wheel zooms toward the pointer; trackpads, menus and dialogs scroll as usual.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { serve } from './server.mjs';
const { base, stop } = await serve(8807), errors = [], ok = (s) => console.log('ok  ', s);
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const ctx = await browser.newContext({ viewport: { width: 1360, height: 820 } }), p = await ctx.newPage(); p.setDefaultTimeout(8000);
p.on('pageerror', (e) => errors.push(e.stack)); p.on('console', (m) => m.type() === 'error' && !/unload is not|40\d/.test(m.text()) && errors.push(m.text()));
const api = async (path, data) => (await ctx.request.post(`${base}/api/${path}`, { data, headers: { origin: base } })).json();
await api('signup', { name: 'Ana', email: 'ana@example.com', key: 'a'.repeat(64) });
const team = (await (await ctx.request.get(`${base}/api/me`)).json()).teams[0].id, { id } = await api(`teams/${team}/boards`, { title: 'Wheel' });
const load = async () => { await p.goto(`${base}/b/${id}`); await p.waitForFunction(() => window.board?.sync.status === 'live'); };
await load();
const at = [900, 300], view = () => p.evaluate(([x, y]) => { const s = window.board.api.getAppState(), z = s.zoom.value; return { z, sx: s.scrollX, sy: s.scrollY, x: (x - s.offsetLeft) / z - s.scrollX, y: (y - s.offsetTop) / z - s.scrollY }; }, at);
const near = (a, b, by = .5) => assert.ok(Math.abs(a - b) < by, `${a} is not ${b}`);
const settle = async () => { let was; for (;;) { await p.waitForTimeout(120); const v = await view(); if (was && was.z === v.z && was.sx === v.sx && was.sy === v.sy) return v; was = v; } };
/** What a real device sends: `wheelDelta` tells a wheel's notches from fingers. */
const send = (list, target = 'canvas.interactive') => p.evaluate(async ([list, target, [x, y]]) => { for (const { wait = 8, wheelDeltaY, ...e } of list) { const w = new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: x, clientY: y, ...e }); Object.defineProperty(w, 'wheelDeltaY', { value: wheelDeltaY }); document.querySelector(target).dispatchEvent(w); await new Promise((r) => setTimeout(r, wait)); } }, [list, target, at]);
const pause = () => p.waitForTimeout(260);

await p.mouse.move(...at); const start = await settle();
await p.mouse.wheel(0, -120); const one = await settle(); near(one.z, start.z * 1.15, .001); near(one.x, start.x); near(one.y, start.y); ok('wheel up zooms in on the pointer');
await p.mouse.wheel(0, 120); const back = await settle(); near(back.z, start.z, .001); near(back.x, start.x); near(back.y, start.y); ok('wheel down comes back to the same view');
await send(Array.from({ length: 60 }, () => ({ deltaY: 100, wheelDeltaY: -120 }))); near((await settle()).z, .1, .0001); await send(Array.from({ length: 60 }, () => ({ deltaY: -100, wheelDeltaY: 120 }))); near((await settle()).z, 30, .001); ok('a long spin stops at the smallest and largest zoom');
await p.evaluate(() => window.board.api.updateScene({ appState: { zoom: { value: 1 }, scrollX: 0, scrollY: 0 } })); await pause(); let v = await settle();
await send([{ deltaY: 100, wheelDeltaY: -120, shiftKey: true }]); let w = await settle(); assert.equal(w.z, 1); near(w.sx, v.sx - 100); ok('Shift and the wheel move sideways'); await pause();
v = await settle(); await send([{ deltaY: 4, wheelDeltaY: -12 }, { deltaY: 40, wheelDeltaY: -120 }, { deltaY: 30, deltaX: 9, wheelDeltaY: -90 }]); w = await settle(); assert.equal(w.z, 1); near(w.sy, v.sy - 74); near(w.sx, v.sx - 9); ok('two fingers on a trackpad move the board'); await pause();
await send(Array.from({ length: 10 }, () => ({ deltaY: -1, wheelDeltaY: 120, ctrlKey: true }))); w = await settle(); assert.ok(w.z > 1.05 && w.z < 1.2, `${w.z}`); ok('a pinch zooms gently');
await p.evaluate(() => window.board.api.updateScene({ appState: { zoom: { value: 1 } } })); await pause();
await p.mouse.move(...at); v = await settle(); await p.mouse.down({ button: 'middle' }); await p.mouse.move(at[0] + 80, at[1] + 50, { steps: 5 }); await p.mouse.up({ button: 'middle' }); w = await settle(); assert.equal(w.z, v.z); near(w.sx, v.sx + 80); near(w.sy, v.sy + 50); ok('dragging with the wheel pressed moves the board');
await p.keyboard.press('2'); await p.mouse.move(400, 300); await p.mouse.down(); await p.mouse.move(600, 420, { steps: 4 }); await p.mouse.up(); await p.waitForSelector('.App-menu__left'); v = await settle();
await p.setViewportSize({ width: 1360, height: 480 }); await p.hover('.App-menu__left'); await p.mouse.wheel(0, 120); w = await settle(); assert.equal(w.z, v.z); assert.ok(await p.evaluate(() => [...document.querySelectorAll('.App-menu__left, .App-menu__left *')].some((e) => e.scrollTop > 0))); ok('panels still scroll'); await p.setViewportSize({ width: 1360, height: 820 });

// A board full of photos: measured, and nothing about zooming is saved to the board.
await p.keyboard.press('Escape'); await p.evaluate(async () => {
  const { api } = window.board, files = [], els = [], seed = api.getSceneElements()[0];
  for (let i = 0; i < 40; i++) { const c = new OffscreenCanvas(1440, 960), x = c.getContext('2d'); for (let k = 0; k < 300; k++) { x.fillStyle = `hsl(${(i * 37 + k * 11) % 360} 60% 55%)`; x.fillRect((k * 97) % 1440, (k * 53) % 960, 160, 120); } const b = await c.convertToBlob({ type: 'image/jpeg' }), dataURL = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); }); files.push({ id: `wheel-photo-${i}`, dataURL, mimeType: 'image/jpeg', created: Date.now() });
    els.push({ ...seed, id: `photo-${i}`, index: undefined, type: 'image', x: (i % 8) * 760, y: Math.floor(i / 8) * 520, width: 720, height: 480, fileId: `wheel-photo-${i}`, status: 'saved', scale: [1, 1], crop: null, backgroundColor: 'transparent', roundness: null }); }
  api.addFiles(files); api.updateScene({ elements: [...api.getSceneElementsIncludingDeleted(), ...els] }); api.scrollToContent(undefined, { fitToViewport: true, animate: false });
}); await p.waitForTimeout(2500); await p.mouse.move(...at); await settle(); const versions = () => p.evaluate(() => window.board.api.getSceneElements().map((e) => e.version).join()), old = await versions();
const times = p.evaluate(() => new Promise((done) => { const t = [], end = performance.now() + 1500; const f = (n) => { t.push(n); n < end ? requestAnimationFrame(f) : done(t.slice(1).map((v, i) => v - t[i]).sort((a, b) => a - b)); }; requestAnimationFrame(f); }));
for (let i = 0; i < 16; i++) { await p.mouse.wheel(0, i < 8 ? -120 : 120); await p.waitForTimeout(60); } const t = await times; console.log(`      40 photos: half the frames within ${t[t.length >> 1].toFixed(0)} ms, 95% within ${t[Math.floor(t.length * .95)].toFixed(0)} ms, longest ${t.at(-1).toFixed(0)} ms`);
await settle(); assert.equal(await versions(), old); ok('zooming changes nothing on the board');
await browser.close(); assert.deepEqual(errors, []); console.log('all good'); stop(); process.exit();
