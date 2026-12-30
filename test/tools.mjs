// Tables, schedules and frame styling, with two people on one board. SHOTS=dir saves pictures.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { serve } from './server.mjs';
const { base, stop } = await serve(8799);
const browser = await chromium.launch({ executablePath: process.env.CHROME }), errors = [], SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (SHOTS) { await p.waitForTimeout(300); await p.screenshot({ path: `${SHOTS}/${name}.png` }); } };
const person = async (name, opts = {}) => {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: SHOTS ? 2 : 1, ...opts });
  await ctx.addInitScript((n) => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; /* plain downloads, which tests can read */ if (!localStorage.getItem('wb.name')) localStorage.setItem('wb.name', JSON.stringify(n)); }, name);
  const p = await ctx.newPage(); p.setDefaultTimeout(6000);
  p.on('pageerror', (e) => errors.push(`${name}: ${e.stack}`)); p.on('console', (m) => m.type() === 'error' && !m.text().includes('unload is not allowed') && !/subsetting/.test(m.text()) /* SVG export then embeds the whole font */ && errors.push(`${name}: ${m.text()}`));
  return p;
};
const all = (p) => p.evaluate(() => window.board.api.getSceneElements());
const doc = (p) => p.evaluate(() => JSON.stringify(window.board.api.getSceneElements().map((e) => [e.id, e.version, e.versionNonce]).sort()));
const until = async (label, fn) => { for (let i = 0; i < 120; i++) { if (await fn()) return console.log('ok  ', label); await new Promise((r) => setTimeout(r, 50)); } throw new Error(`failed: ${label}`); };
const saved = (p) => p.evaluate(() => window.board.sync.status === 'live' && !window.board.sync.dirty().length);
const same = async () => (await doc(a)) === (await doc(b)) && (await saved(a)) && (await saved(b));
const drag = async (p, x1, y1, x2, y2) => { await p.mouse.move(x1, y1); await p.mouse.down(); await p.mouse.move(x2, y2, { steps: 8 }); await p.mouse.up(); await p.waitForTimeout(150); };
const screen = (p, id) => p.evaluate((id) => { const e = window.board.api.getSceneElements().find((x) => x.id === id), s = window.board.api.getAppState(), z = s.zoom.value; return { x: (e.x + s.scrollX) * z, y: (e.y + s.scrollY) * z, w: e.width * z, h: e.height * z }; }, id);
const clear = async (p) => { await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.evaluate(() => window.board.api.updateScene({ appState: { selectedElementIds: {}, selectedGroupIds: {}, editingGroupId: null } })); await p.waitForSelector('.parts', { state: 'detached' }); };
const cellOf = async (p, text) => { const e = await all(p), t = e.find((x) => x.type === 'text' && x.originalText === text); return e.find((x) => x.id === t?.containerId); };
const pick = (p, group) => p.evaluate((g) => { const els = window.board.api.getSceneElements().filter((e) => e.groupIds[0] === g); window.board.api.updateScene({ appState: { selectedElementIds: Object.fromEntries(els.map((e) => [e.id, true])), selectedGroupIds: { [g]: true }, editingGroupId: null } }); }, group);
/** The color of a spot on the board, as someone sees it. */
const colorAt = async (p, x, y) => { const png = (await p.screenshot({ clip: { x: Math.round(x), y: Math.round(y), width: 1, height: 1 }, scale: 'css' })).toString('base64'); return p.evaluate(async (d) => { const i = await createImageBitmap(await (await fetch(`data:image/png;base64,${d}`)).blob()), c = new OffscreenCanvas(1, 1).getContext('2d'); c.drawImage(i, 0, 0); return `#${[...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('')}`; }, png); };

const more = async (p, what, menu) => { await p.click('.App-toolbar__extra-tools-trigger'); if (menu) await shot(p, menu); await p.click(`[data-testid="toolbar-${what}"]`); };

const a = await person('Ana'), b = await person('Ben');
await a.goto(base); for (const [k, v] of Object.entries({ name: 'Ana', email: 'ana@example.com', password: 'correct horse battery' })) await a.fill(`#${k}`, v);
await a.click('text=Create account'); await a.waitForURL(/\/t\//); await a.click('nav >> text=All boards'); await a.click('text="New board"'); await a.waitForURL(/\/b\//);
await until('board opens', () => a.evaluate(() => window.board?.sync.status === 'live'));
await a.click('text="Share"'); await a.selectOption('[aria-label="Link access"]', 'edit'); await a.click('[aria-label=Close]');
await b.goto(a.url()); await until('a second person joins', () => b.evaluate(() => window.board?.sync.status === 'live' && window.board.api));

// A table
await more(a, 'table', '0-more-tools'); await a.click('[aria-label="More rows"]');
const words = ['Item', 'Owner', 'Cost', 'Tiles', 'Ana', '1,200', 'Paint', 'Ben', '640', 'Doors', 'Ana', '3,050'];
for (const [i, w] of words.entries()) await a.fill(`[aria-label="${'ABC'[i % 3]}${Math.floor(i / 3) + 1}"]`, w);
await a.click('[aria-label="Select column C"]'); await a.click('.editor [aria-label="Green"]'); await a.selectOption('text=Align >> select', 'right');
await a.click('[aria-label="Select row 1"]'); await a.click('.editor [aria-label="Blue"]');
await shot(a, '1-table-editor');
await a.click('.editor >> text="Add table"'); await a.waitForSelector('dialog', { state: 'detached' });
await until('table reaches the other person', async () => (await all(b)).filter((e) => e.customData?.cell).length === 12 && same());
assert.equal((await cellOf(b, '640')).backgroundColor, '#c9ec9a'); assert.equal((await cellOf(b, 'Cost')).backgroundColor, '#afd7ff');
assert.equal((await all(b)).filter((e) => e.customData?.grid).length, 9);
const table = (await cellOf(a, 'Item')).groupIds[0];
await shot(a, '2-table');
await a.keyboard.press('Control+z'); await until('one undo takes the whole table away', async () => !(await all(a)).length);
await a.keyboard.press('Control+Shift+z'); await until('and redo brings it back', async () => (await all(a)).filter((e) => e.customData?.cell).length === 12 && same());

await clear(a); const paint = await screen(a, (await cellOf(a, 'Paint')).id); // typing straight on the board
await a.mouse.dblclick(paint.x + paint.w - 12, paint.y + 12); await a.waitForTimeout(200); await a.mouse.dblclick(paint.x + paint.w - 12, paint.y + 12); await a.waitForSelector('textarea.excalidraw-wysiwyg'); await a.keyboard.press('Control+a'); await a.keyboard.type('Paint for the walls and the ceiling of every room'); await a.keyboard.press('Escape');
await until('typing in a cell makes its whole row taller', async () => { const c = await cellOf(a, 'Paint for the walls and the ceiling of every room'), e = await all(a); const row = e.filter((x) => x.customData?.cell?.row === c?.customData.cell.row), next = await cellOf(a, 'Doors'); return c && c.height > 60 && row.every((x) => Math.abs(x.height - c.height) < 1) && Math.abs(next.y - c.y - c.height) < 1; });
await until('boards match', same);

// Sizes: one column, one row, then the whole table one way at a time
const sizes = async (p) => { const c = (await all(p)).filter((e) => e.customData?.cell && e.groupIds[0] === table), of = (k, n) => [...new Map(c.map((e) => [e.customData.cell[k], [e[k === 'col' ? 'x' : 'y'], e[n]]])).values()].sort((x, y) => x[0] - y[0]).map((v) => Math.round(v[1])); return JSON.stringify([of('col', 'width'), of('row', 'height')]); };
const pull = async (p, name, dx, dy, pic) => { const h = await p.locator(`.ruler[aria-label="${name}"]`).boundingBox(), x = h.x + h.width / 2, y = h.y + h.height / 2 + (dx && !name.startsWith('Table') ? 15 : 0); await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx, y + dy, { steps: 5 }); if (pic) await shot(p, pic); await p.mouse.up(); await p.waitForTimeout(150); };
await clear(a); await pick(a, table); const [w0, h0] = JSON.parse(await sizes(a)), font = (await all(a)).find((e) => e.type === 'text').fontSize; await a.waitForSelector('.ruler');
await pull(a, 'Width of column A', 60, 0, '2b-table-column'); await until('dragging a line makes one column wider', async () => JSON.parse(await sizes(b))[0].join() === [w0[0] + 60, w0[1], w0[2]].join());
await pull(a, 'Height of row 2', 0, 30); await until('and one row taller', async () => { const h = JSON.parse(await sizes(b))[1]; return h[1] === h0[1] + 30 && h[0] === h0[0] && h[3] === h0[3]; });
const mid = JSON.parse(await sizes(a)), sum = (l) => l.reduce((x, y) => x + y, 0);
await pull(a, 'Table width', 120, 0); await until('stretching sideways leaves the height alone', async () => { const s = JSON.parse(await sizes(b)); return Math.abs(sum(s[0]) - sum(mid[0]) - 120) < 3 && s[1][0] === mid[1][0] && s[1][1] === mid[1][1]; });
const wide = JSON.parse(await sizes(a));
await pull(a, 'Table height', 0, 80, '2c-table-height'); await until('stretching down leaves the width alone', async () => { const s = JSON.parse(await sizes(b)); return sum(s[1]) > sum(wide[1]) + 60 && s[0].join() === wide[0].join() && same(); });
assert.equal((await all(a)).find((e) => e.type === 'text').fontSize, font);
await a.keyboard.press('Control+z'); await until('one undo per stretch', async () => (await sizes(a)) === JSON.stringify(wide));
await a.click('text=Edit table'); await a.click('[aria-label="Select column C"]'); await a.fill('[aria-label="Column width"]', '90'); await a.click('[aria-label="Select row 4"]'); await a.fill('[aria-label="Row height"]', '64'); await shot(a, '1b-table-sizes'); await a.click('.editor >> text="Save"');
await until('exact sizes from the editor', async () => { const s = JSON.parse(await sizes(b)); return s[0][2] === 90 && s[1][3] === 64 && same(); });

// Two people edit the same table at once
await clear(a); await pick(a, table); await pick(b, table);
await a.click('text=Edit table'); await b.click('text=Edit table');
await a.fill('[aria-label="B2"]', 'Zoe'); await a.click('[aria-label="Select row 4"]'); await a.click('text=Insert row'); await a.fill('[aria-label="A5"]', 'Lights');
await b.fill('[aria-label="C4"]', '2,900'); await b.selectOption('text=Grid >> select', 'rows'); await b.click('[aria-label="Select column A"]'); await b.click('text=Insert column'); await b.fill('[aria-label="B1"]', 'Status');
await a.click('.editor >> text="Save"'); await until('first edit arrives', async () => Boolean(await cellOf(b, 'Zoe'))); await b.click('.editor >> text="Save"');
await until('both edits are kept', async () => { for (const t of ['Zoe', 'Lights', '2,900', 'Status']) if (!(await cellOf(a, t))) return false; return (await all(a)).filter((e) => e.customData?.cell).length === 20 && (await all(a)).filter((e) => e.customData?.grid).length === 6 && same(); });
await pick(a, table); await a.click('text=Edit table'); await a.click('[aria-label="Select column B"]'); await a.click('text=Delete column'); await a.click('[aria-label="Select row 5"]'); await a.click('text=Delete row'); await a.selectOption('text=Grid >> select', 'all'); await a.click('.editor >> text="Save"');
await until('a row and a column are deleted', async () => (await all(b)).filter((e) => e.customData?.cell).length === 12 && same());

// A duplicate is a table of its own
await clear(a); await pick(a, table); await a.keyboard.press('Control+d'); await until('duplicate', async () => new Set((await all(a)).filter((e) => e.customData?.cell).map((e) => e.groupIds[0])).size === 2);
await a.click('text=Edit table'); await a.fill('[aria-label="A1"]', 'Copy'); await a.click('.editor >> text="Save"');
await until('changing it leaves the first alone', async () => (await cellOf(a, 'Copy')) && (await cellOf(a, 'Item'))); await pick(a, (await cellOf(a, 'Copy')).groupIds[0]); await a.keyboard.press('Delete');

// The largest table
await a.evaluate(() => window.board.api.updateScene({ appState: { scrollX: -3000 } }));
await more(a, 'table'); for (let i = 3; i < 40; i++) await a.click('[aria-label="More rows"]'); for (let i = 3; i < 12; i++) await a.click('[aria-label="More columns"]');
await a.click('.editor >> text="Add table"'); await until('a table of 40 by 12 arrives', async () => (await all(b)).filter((e) => e.customData?.cell).length === 492 && same()); await a.keyboard.press('Delete');

// A schedule
await a.evaluate(() => window.board.api.updateScene({ appState: { scrollX: -6000, scrollY: 0, zoom: { value: 1 } } }));
await more(a, 'schedule'); await a.click('text=Add project'); await a.click('text=Add project');
const plan = [['Marina lobby', '2027-01-11', '2027-02-05'], ['Creek tower', '2027-01-25', '2027-03-19'], ['Show apartment', '2027-03-01', '2027-03-05'], ['Handover', '2027-03-22', '2027-04-16']];
for (const [i, [n, s, e]] of plan.entries()) { await a.fill(`[aria-label="Name of project ${i + 1}"]`, n); await a.fill(`[aria-label="Start of ${n}"]`, s); await a.fill(`[aria-label="End of ${n}"]`, e); }
await a.fill('[aria-label="End of Handover"]', '2027-03-01'); await a.click('.editor >> text="Add schedule"'); await a.waitForSelector('text=Handover ends before it starts'); await a.fill('[aria-label="End of Handover"]', '2027-04-16');
await shot(a, '3-schedule-editor');
await a.click('.editor >> text="Add schedule"'); await a.waitForSelector('dialog', { state: 'detached' });
await until('schedule reaches the other person', async () => (await all(b)).filter((e) => e.customData?.plan?.bar).length === 4 && same());
await shot(a, '4-schedule');
const rowOf = async (p, name) => (await cellOf(p, name)).customData.plan, barOf = async (p, name) => { const { row } = await rowOf(p, name); return (await all(p)).find((e) => e.customData?.plan?.bar && e.customData.plan.row === row); };
const group = (await cellOf(a, 'Handover')).groupIds[0], px = (await all(a)).find((e) => e.customData?.plan?.key === 'base').customData.plan.px;
await clear(a); let bar = await screen(a, (await barOf(a, 'Marina lobby')).id); // drag a bar a week later
await pick(a, group); await a.waitForSelector('.plan-bar');
await a.mouse.move(bar.x + 20, bar.y + 15); await a.mouse.down(); await a.mouse.move(bar.x + 20 + 7 * px, bar.y + 22, { steps: 6 }); await shot(a, '4b-schedule-bar'); await a.mouse.up();
await until('dragging a bar changes its dates', async () => { const r = await rowOf(b, 'Marina lobby'); return r.start === '2027-01-18' && r.end === '2027-02-12' && same(); });
bar = await screen(a, (await barOf(a, 'Marina lobby')).id);
await drag(a, bar.x + bar.w + 4, bar.y + bar.h / 2, bar.x + bar.w + 4 + 7 * px, bar.y + bar.h / 2);
await until('stretching a bar changes its end', async () => { const r = await rowOf(b, 'Marina lobby'); return r.start === '2027-01-18' && r.end === '2027-02-19' && same(); });
bar = await screen(a, (await barOf(a, 'Marina lobby')).id); await drag(a, bar.x - 4, bar.y + bar.h / 2, bar.x - 4 - 7 * px, bar.y + bar.h / 2);
await until('or its start', async () => (await rowOf(b, 'Marina lobby')).start === '2027-01-11'); await a.keyboard.press('Control+z'); await until('one undo puts the bar back', async () => (await rowOf(b, 'Marina lobby')).start === '2027-01-18' && same());

// The schedule as one thing: stretched one way at a time, and its parts sized on their own
const shape = async (p) => { const e = (await all(p)).filter((x) => x.groupIds[0] === group), of = (k) => e.find((x) => x.customData?.plan?.key === k), rows = e.filter((x) => x.customData?.plan?.start).sort((x, y) => x.y - y.y); return { x: of('base').x, y: of('base').y, w: Math.round(of('base').width), h: Math.round(of('base').height), name: Math.round(rows[0].width), rows: rows.map((r) => Math.round(r.height)), font: rows.map((r) => e.find((t) => t.containerId === r.id).fontSize).join() }; };
const s0 = await shape(a);
await pull(a, 'Schedule width', -160, 0, '4c-schedule-width'); await until('pulling the side changes only the width', async () => { const s = await shape(b); return Math.abs(s.w - s0.w + 160) < 3 && s.h === s0.h && s.name === s0.name && s.font === s0.font && s.x === s0.x && s.y === s0.y; });
const s1 = await shape(a);
await pull(a, 'Schedule height', 0, 100); await until('pulling the bottom changes only the height', async () => { const s = await shape(b); return Math.abs(s.h - s0.h - 100) < 3 && s.w === s1.w && s.name === s0.name && s.font === s0.font && s.y === s0.y; });
const s2 = await shape(a);
await pull(a, 'Width of the names', 40, 0); await until('the names can be made wider', async () => { const s = await shape(b); return s.name === s0.name + 40 && s.h === s2.h && s.w === s2.w + 40; });
{ const h = await a.locator('.ruler[aria-label="Height of row 2"]').boundingBox(); await drag(a, h.x + 60, h.y + h.height / 2, h.x + 60, h.y + h.height / 2 + 30); await until('and one row taller', async () => { const s = await shape(b); return s.rows[1] === s2.rows[1] + 30 && s.rows[0] === s2.rows[0]; }); }
{ const s3 = await shape(a), h = await a.locator('.ruler[aria-label="Width of the dates"]').first().boundingBox(); await drag(a, h.x + h.width / 2, h.y + 20, h.x + h.width / 2 + 10, h.y + 20); await until('and the date columns wider', async () => { const s = await shape(b); return s.w > s3.w + 60 && s.name === s3.name && s.h === s3.h && same(); }); }
await shot(a, '4d-schedule-sized'); const s4 = await shape(a);
{ const b0 = await screen(a, (await cellOf(a, 'Handover')).id); await drag(a, b0.x + 60, b0.y + b0.h / 2, b0.x + 90, b0.y + b0.h / 2 + 40); await until('it moves as one', async () => { const s = await shape(b); return Math.round(s.x - s4.x) === 30 && Math.round(s.y - s4.y) === 40 && s.w === s4.w && same(); });
  const b1 = await screen(a, (await cellOf(a, 'Handover')).id); await a.mouse.dblclick(b1.x + 60, b1.y + b1.h / 2); await a.waitForSelector('text="Edit schedule"'); assert.equal(await a.inputValue('[aria-label="Name of project 1"]'), 'Marina lobby'); await a.fill('[aria-label="End of Handover"]', '2027-04-30'); await a.click('.editor >> text="Save"'); }
await until('a double click opens it, and its size is kept', async () => { const s = await shape(b); return (await rowOf(b, 'Handover')).end === '2027-04-30' && Math.abs(s.w - s4.w) < 2 && s.h === s4.h && s.name === s4.name && same(); });
await a.click('.parts >> text="Duplicate"'); await until('duplicate', async () => (await all(b)).filter((e) => e.customData?.plan?.key === 'base').length === 2); await a.click('.parts >> text="Delete"'); await until('and delete', async () => (await all(b)).filter((e) => e.customData?.plan?.key === 'base').length === 1 && same());

await clear(a); await pick(a, group); await pick(b, group); await a.click('text=Edit schedule'); await b.click('text=Edit schedule');
await a.fill('[aria-label="End of Creek tower"]', '2028-06-30'); await b.fill('[aria-label="Name of project 4"]', 'Final handover'); await b.click('[aria-label="Remove Show apartment"]');
await a.click('.editor >> text="Save"'); await until('first edit arrives', async () => (await rowOf(b, 'Creek tower')).end === '2028-06-30'); await b.click('.editor >> text="Save"');
await until('both schedule edits are kept', async () => (await cellOf(a, 'Final handover')) && (await rowOf(a, 'Creek tower')).end === '2028-06-30' && !(await cellOf(a, 'Show apartment')) && same());
await a.evaluate((g) => { const { api } = window.board; api.scrollToContent(api.getSceneElements().filter((e) => e.groupIds[0] === g), { fitToContent: true }); }, group); await a.waitForTimeout(700); await clear(a); await shot(a, '5-schedule-long');

// Frames
await clear(a); await a.evaluate(() => window.board.api.updateScene({ appState: { scrollX: -12000, scrollY: 0, zoom: { value: 1 } } })); await a.waitForTimeout(300);
await a.keyboard.press('f'); await drag(a, 400, 200, 900, 560); const frame = (await all(a)).find((e) => e.type === 'frame');
assert.equal(frame.customData, undefined); assert.equal(await colorAt(a, 650, 300), '#f5f6f6');
await a.click('.parts [aria-label="Yellow"]'); await a.fill('[aria-label="Corner radius"]', '60');
await until('frame look reaches the other person', async () => { const f = (await all(b)).find((e) => e.type === 'frame'); return f.customData?.fill === '#ffe27a' && f.customData.radius === 60 && same(); });
await until('background is drawn', async () => (await colorAt(a, 650, 300)) === '#ffe27a'); assert.equal(await colorAt(a, 408, 208), '#f5f6f6'); console.log('ok   corners are cut');
await clear(a); await a.keyboard.press('r'); await drag(a, 380, 480, 640, 540); await a.evaluate(() => { const { api } = window.board, r = api.getSceneElements().at(-1).id, all = api.getSceneElements(); const el = all.find((e) => e.type === 'rectangle' && Math.abs(e.width - 260) < 3); api.updateScene({ elements: api.getSceneElementsIncludingDeleted().map((e) => (e.id === el.id ? { ...e, backgroundColor: '#c9ec9a', fillStyle: 'solid', frameId: all.find((f) => f.type === 'frame').id, version: e.version + 1, versionNonce: 7 } : e)) }); });
await until('what is inside a frame is on top of its background', async () => (await colorAt(a, 560, 500)) === '#c9ec9a'); await clear(a);
await until('and is cut at the round corner', async () => (await colorAt(a, 404, 545)) === '#f5f6f6');
await a.evaluate((id) => window.board.api.updateScene({ appState: { selectedElementIds: { [id]: true } } }), frame.id); await shot(a, '6-frame');

// Export, of the whole board and of one frame
const exported = async (kind, only) => {
  await a.evaluate((id) => window.board.api.updateScene({ appState: { selectedElementIds: id ? { [id]: true } : {}, selectedGroupIds: {}, editingGroupId: null } }), only);
  await a.keyboard.press('Control+Shift+e'); await a.waitForSelector('.ImageExportModal'); await a.waitForTimeout(500); await shot(a, `export-${kind}-${only ? 'frame' : 'all'}`); const [d] = await Promise.all([a.waitForEvent('download', { timeout: 20_000 }), a.click(`.ImageExportModal [aria-label="Export to ${kind}"]`)]); const f = readFileSync(await d.path()); await a.mouse.click(5, 400); await a.waitForSelector('.ImageExportModal', { state: 'detached' }); return f;
};
const svg = (await exported('SVG')).toString(); assert.match(svg, /<rect[^>]*rx="60"[^>]*fill="#ffe27a"/); assert.match(svg, /<clipPath[^>]*><rect[^>]*rx="60"/); assert.match(svg, /Final handover/); assert.match(svg, /Tiles/); console.log('ok   SVG has the frame look, table and schedule');
const has = (png, color) => a.evaluate(async ([d, c]) => { const i = await createImageBitmap(await (await fetch(`data:image/png;base64,${d}`)).blob()), x = new OffscreenCanvas(i.width, i.height).getContext('2d'); x.drawImage(i, 0, 0); const p = x.getImageData(0, 0, i.width, i.height).data; let n = 0; for (let k = 0; k < p.length; k += 4) if ((p[k] << 16 | p[k + 1] << 8 | p[k + 2]) === c) n++; return n / (p.length / 4); }, [png.toString('base64'), color]);
assert.ok((await has(await exported('PNG'), 0xffe27a)) > 0); const single = await exported('PNG', frame.id); const one = await has(single, 0xffe27a); assert.ok(one > 0.6, `yellow is ${one} of the frame`); console.log('ok   PNG has the frame background');

// A 9 MB image
await clear(a); await a.waitForTimeout(150);
const chooser = a.waitForEvent('filechooser'); await a.click('label:has([data-testid="toolbar-image"])');
await (await chooser).setFiles({ name: 'plan.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#246"/><desc>${'large drawing '.repeat(650_000)}</desc></svg>`) });
await a.waitForTimeout(1500); await a.mouse.click(1100, 300);
await until('a 9 MB image reaches the other person', () => b.evaluate(() => { const { api } = window.board, i = api.getSceneElements().find((e) => e.type === 'image'); return Boolean(i && api.getFiles()[i.fileId]?.dataURL.length > 9e6); }));
await a.keyboard.press('Escape');

// Reload, view only, phone
await until('all saved', same); const before = await doc(a); await a.reload(); await until('nothing changes on reload', async () => (await a.evaluate(() => window.board?.sync.status === 'live' && Boolean(window.board.api))) && (await doc(a)) === before && saved(a));
const phone = await person('Cy', { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, ...(SHOTS ? { deviceScaleFactor: 3 } : {}) });
await phone.goto(a.url()); await until('phone opens', () => phone.evaluate(() => window.board?.sync.status === 'live' && Boolean(window.board.api)));
await more(phone, 'table', '7-phone-more-tools'); await shot(phone, '7-phone-table'); assert.ok(await phone.evaluate(() => { const d = document.querySelector('dialog'); return d.scrollWidth <= d.clientWidth + 1; })); await phone.tap('text=Cancel');
await phone.evaluate((g) => { const { api } = window.board; api.scrollToContent(api.getSceneElements().filter((e) => e.groupIds[0] === g), { fitToContent: true }); }, group); await pick(phone, group); await shot(phone, '8-phone-schedule'); await phone.tap('text=Edit schedule'); await shot(phone, '9-phone-edit'); await phone.fill('[aria-label="Name of project 1"]', 'Marina reception'); await phone.tap('.editor >> text="Save"');
await until('a phone can edit the schedule', async () => Boolean(await cellOf(b, 'Marina reception')));
await phone.evaluate((g) => { const { api } = window.board; api.scrollToContent(api.getSceneElements().filter((e) => e.groupIds[0] === g), { fitToContent: true }); }, table); await phone.waitForTimeout(700); await pick(phone, table); await phone.waitForSelector('.ruler');
const h = await phone.locator('.ruler[aria-label="Width of column A"]').boundingBox(), touch = await phone.context().newCDPSession(phone), at = { x: h.x + h.width / 2, y: h.y + 12 }, old = JSON.parse(await sizes(phone)); await shot(phone, '10-phone-table');
await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }); for (let i = 1; i < 5; i++) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x - i * 8, y: at.y }] }); await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
await until('a finger can size a column', async () => { const s = JSON.parse(await sizes(b)); return s[0][0] < old[0][0] - 20 && s[0][1] === old[0][1]; });
await a.click('text="Share"'); await a.selectOption('[aria-label="Link access"]', 'view'); await a.click('[aria-label=Close]');
await until('view only', () => phone.evaluate(() => window.board.api.getAppState().viewModeEnabled)); assert.equal(await phone.locator('.parts, .App-toolbar__extra-tools-trigger').count(), 0); console.log('ok   no tools for people who can only look');
await browser.close(); assert.deepEqual(errors, []); console.log('all good'); stop(); process.exit();
