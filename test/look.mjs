// The color scheme: chosen in Settings, kept with the account, readable in every accent. SHOTS=dir saves pictures.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serve } from './server.mjs';
import { LOOK } from '../src/rules.js';
const { base, stop } = await serve(8806), SHOTS = process.env.SHOTS, errors = []; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const ok = (s) => console.log('ok  ', s), browser = await chromium.launch({ executablePath: process.env.CHROME });
const signIn = { email: 'ana@example.com', key: 'a'.repeat(64) };
const open = async (opts = {}, path = 'signin', body = signIn) => { const ctx = await browser.newContext({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: SHOTS ? 2 : 1, ...opts }), p = await ctx.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', (e) => errors.push(e.stack)); p.on('console', (m) => m.type() === 'error' && !/unload is not|40\d/.test(m.text()) && errors.push(m.text()));
  p.api = async (method, at, data) => { const r = await ctx.request.fetch(`${base}/api/${at}`, { method, data, headers: { origin: base } }); return { status: r.status(), body: await r.json().catch(() => null) }; }; p.must = async (...a) => { const r = await p.api(...a); assert.ok(r.status < 300, `${a[1]} ${r.status}`); return r.body; };
  await p.must('POST', path, body); return p; };
const shot = async (p, name) => { if (SHOTS) { await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(300); await p.screenshot({ path: `${SHOTS}/${name}.png` }); } };
const a = await open({ colorScheme: 'light' }, 'signup', { ...signIn, name: 'Ana Ruiz' }), team = (await a.must('GET', 'me')).teams[0].id;
await a.must('PATCH', `teams/${team}`, { name: 'Azizi' }); const design = (await a.must('POST', 'teams', { name: 'Design' })).id; await a.must('POST', 'teams', { name: 'Riviera site' });
const link = async (role, t = team) => (await a.must('POST', `teams/${t}/invites`, { role })).token, people = [['Omar Haddad', 'manager'], ['Lina Costa', 'member'], ['Ben Okafor', 'member']], pages = [];
for (const [name, role] of people) { const p = await open({}, 'signup', { name, email: `${name.split(' ')[0].toLowerCase()}@example.com`, key: 'b'.repeat(64), invite: await link(role) }); await p.must('POST', `invites/${await link('member', design)}`, {}); pages.push(p); }
await a.must('POST', `teams/${team}/organization`, { go: true }); await a.must('POST', `teams/${team}/invites`, { role: 'member' });
const boards = [['Riviera tower lobby', a, '#c9803f', '#3b4a63'], ['Creek phase 2 planning', pages[0]], ['Show apartment mood board', pages[1], '#a9b39a', '#6d4c3d'], ['Site meeting notes', a], ['Landscape sketches', pages[2], '#4c7a54', '#d9c79a'], ['Budget draft', a]];
for (const [title, p, one, two] of boards) { const { id } = await p.must('POST', `teams/${team}/boards`, { title, access: title === 'Budget draft' ? 'none' : 'edit' }); if (title.startsWith('Site')) await a.must('PATCH', `boards/${id}`, { link: 'view' }); if (title.startsWith('Riviera')) await a.must('PATCH', `boards/${id}`, { star: true });
  if (one) { await a.goto(`${base}/icon.svg`); const d = await a.evaluate(async ([one, two]) => { const c = new OffscreenCanvas(240, 160), x = c.getContext('2d'); x.fillStyle = one; x.fillRect(0, 0, 240, 160); x.fillStyle = two; for (let i = 0; i < 6; i++) x.fillRect(20 + i * 36, 130 - i * 17, 26, 60 + i * 17); return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/webp' })).arrayBuffer())]; }, [one, two]); await a.context().request.fetch(`${base}/api/boards/${id}/cover`, { method: 'PUT', data: Buffer.from(d), headers: { origin: base, 'content-type': 'image/webp' } }); } }

// Every small text and button must stand out from what is behind it.
const faint = (p) => p.evaluate(() => {
  const cx = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true }), rgb = (over, c) => { cx.fillStyle = over; cx.fillRect(0, 0, 1, 1); cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); return `rgb(${[...cx.getImageData(0, 0, 1, 1).data].slice(0, 3)})`; };
  const lum = (c) => { const [r, g, b] = c.match(/\d+/g).map((v) => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
  const behind = (e) => { const up = []; for (; e; e = e.parentElement) up.unshift(getComputedStyle(e).backgroundColor); return up.reduce(rgb, '#fff'); };
  return [...document.querySelectorAll('body *')].filter((e) => e.checkVisibility() && !e.closest('.hide, option') && !e.disabled && ([...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim()) || e.matches('input:not([type=radio]), .icon'))).map((e) => { const bg = behind(e), fg = rgb(bg, getComputedStyle(e).color), [x, y] = [lum(bg), lum(fg)].sort((m, n) => n - m); return [(x + .05) / (y + .05), e]; })
    .filter(([r, e]) => +getComputedStyle(e).opacity > 0 && r < (e.matches('.icon') ? 3 : 4.5)).map(([r, e]) => `${r.toFixed(2)} ${e.className?.baseVal ?? e.className} ${e.tagName} ${e.textContent.slice(0, 30)}`);
});
const look = () => a.evaluate(() => [document.documentElement.dataset.mode, document.documentElement.dataset.accent, getComputedStyle(document.body).backgroundColor]), list = `${base}/t/${team}`;
await a.goto(list); await a.waitForSelector('.boards'); assert.deepEqual(await look(), ['dark', 'violet', 'rgb(19, 20, 21)']); await shot(a, 'boards-dark'); await a.click('#team'); await shot(a, 'teams-dark'); await a.keyboard.press('Escape');
for (const mode of ['dark', 'light']) for (const accent of LOOK[mode]) {
  await a.goto(`${base}/settings`); await a.click(`text="${{ dark: 'Dark', light: 'Light' }[mode]}"`); await a.click(`label:has([data-swatch=${accent}])`); assert.deepEqual((await look()).slice(0, 2), [mode, accent]); await a.waitForFunction(async (v) => { const l = (await (await fetch('/api/me')).json()).me.look; return l?.mode === v[0] && l[v[0]] === v[1]; }, [mode, accent]);
  await a.waitForTimeout(250); const weak = await faint(a); await shot(a, `settings-${mode}-${accent}`);
  await a.goto(list); await a.waitForSelector('.boards'); await a.click('#team'); weak.push(...await faint(a)); await a.keyboard.press('Escape'); await a.click('[aria-label="More for Riviera tower lobby"]'); weak.push(...await faint(a)); await shot(a, `boards-${mode}-${accent}`);
  for (const at of ['t/' + team + '/members', 'account', 't/' + team + '/trash']) { await a.goto(`${base}/${at}`); await a.waitForSelector('h1'); await a.waitForTimeout(150); weak.push(...await faint(a)); if (['violet', 'ochre'].includes(accent)) await shot(a, `${at.split('/').pop()}-${mode}`); }
  await a.goto(`${list}/members`); await a.click('text=Invite people'); await a.waitForSelector('dialog'); weak.push(...await faint(a)); if (accent === 'violet') await shot(a, 'invite-dark'); assert.deepEqual([...new Set(weak)], [], `${mode} ${accent}`);
}
ok('every accent, light and dark, is readable on every page');
const again = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); await again.goto(list); await again.waitForSelector('.boards'); assert.equal(await again.evaluate(() => document.documentElement.dataset.accent), 'clay'); ok('the choice follows the person to another device');
for (const mode of ['light', 'dark']) { await again.must('PATCH', 'me', { look: { mode, dark: 'violet', light: 'ochre' } }); for (const at of [`t/${team}`, `t/${team}/members`, 'settings', 'account']) { await again.goto(`${base}/${at}`); await again.waitForSelector('h1'); await again.waitForTimeout(100); assert.ok(await again.evaluate(() => document.documentElement.scrollWidth <= innerWidth), at); await shot(again, `phone-${mode}-${at.split('/').at(-1) === team ? 'boards' : at.split('/').at(-1)}`); } } ok('a phone shows every page without scrolling sideways');
await a.goto(`${base}/settings`); await a.click('text="Same as my device"'); assert.equal((await look())[0], 'light'); await a.emulateMedia({ colorScheme: 'dark' }); await a.waitForFunction(() => document.documentElement.dataset.mode === 'dark'); await a.waitForSelector('text=Amber'); ok('it can follow the device');
for (const l of [{ mode: 'x', dark: 'violet', light: 'ochre' }, { mode: 'dark' }, 'dark', null]) assert.equal((await a.api('PATCH', 'me', { look: l })).status, 400); assert.equal((await pages[0].must('GET', 'me')).me.look, undefined); ok('only looks that exist, and only their own');
const id = (await a.must('GET', `teams/${team}`)).boards[0].id; await a.goto(`${base}/b/${id}`); await a.waitForFunction(() => window.board?.sync.status === 'live'); assert.equal(await a.evaluate(() => document.documentElement.classList.contains('space')), false); await shot(a, 'board'); ok('boards look as before');
await a.goto(`${base}/account`); await a.click('text=Sign out'); await a.waitForSelector('.gate'); assert.equal(await a.evaluate(() => document.documentElement.classList.contains('space')), false); ok('so do the sign-in pages');
await browser.close(); assert.deepEqual(errors, []); console.log('all good'); stop(); process.exit();
