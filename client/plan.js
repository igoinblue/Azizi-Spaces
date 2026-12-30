// A schedule: a bar for each project, from its first day to its last.
// Dates are kept on the name cell (customData.plan), as 'YYYY-MM-DD'.
import { groupOf, isColor, label, LINE, make, merge, middle, newId, PAD, pieces, plain, put, round, rule, textIn, fontReady } from './parts.js';

const DAY = 86_400_000, TOP = 26, SUB = 24, ROW = 40, WIDE = 860;
const SIZE = { name: [70, 700], dates: [150, 6000], row: [24, 600] }; // how far things can be stretched
const within = (n, [low, high], usual) => (n > 0 ? Math.min(high, Math.max(low, round(n))) : usual);
export const LIMIT = 60;
const DATE = /^\d{4}-\d\d-\d\d$/;
export const toDay = (s) => (DATE.test(s) && !Number.isNaN(Date.parse(s)) ? Date.parse(s) / DAY : null); // days since 1970, free of time zones
export const toDate = (d) => new Date(d * DAY).toISOString().slice(0, 10);
export const today = () => { const n = new Date(); return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / DAY; };
const say = (d, o) => new Date(d * DAY).toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
const short = (d) => say(d, { day: 'numeric', month: 'short' });

export const isPlan = (e) => typeof e.customData?.plan?.key === 'string';
export const newRow = (n, start, color) => ({ id: newId(), name: n, start: toDate(start), end: toDate(start + 13), color });
export const newPlan = () => ({ rows: [newRow('Project 1', today(), '#afd7ff'), newRow('Project 2', today() + 14, '#c9ec9a')] });

/** What is wrong with these dates, or nothing. */
export function problem(rows) {
  if (!rows.length) return 'Add at least one project.';
  for (const r of rows) {
    const name = r.name.trim() || 'Untitled', a = toDay(r.start), b = toDay(r.end);
    if (a === null || b === null) return `${name} needs a start and an end date.`;
    if (b < a) return `${name} ends before it starts.`;
  }
  const from = Math.min(...rows.map((r) => toDay(r.start))), to = Math.max(...rows.map((r) => toDay(r.end)));
  return from < toDay('1900-01-01') || to - from > 3660 ? 'A schedule can cover up to ten years. Check the years in the dates.' : null;
}

export function readPlan(api, group) {
  const all = pieces(api, group), ids = Object.fromEntries(all.filter(isPlan).map((e) => [e.customData.plan.key, e.id])), base = all.find((e) => e.customData?.plan?.key === 'base'), size = (base && base.width / base.customData.plan.w) || 1;
  const rows = all.filter((e) => e.customData?.plan?.start && !e.isDeleted).sort((a, b) => a.y - b.y).map((e) => {
    const { row, start, end, color, tall } = e.customData.plan, text = textIn(all, e), from = toDay(start) ?? today();
    return { id: row, name: text?.originalText ?? '', textId: text?.id, start: toDate(from), end: toDate(Math.max(from, toDay(end) ?? from)), color: isColor(color) ? color : '#afd7ff', h: tall, now: e.height / size };
  });
  if (!rows.length) return null;
  const at = base ?? all[0], { name, wide, from, to } = base?.customData.plan ?? {}, days = [toDay(from), toDay(to)];
  return { rows, ids, x: at.x, y: at.y, size, base, name, wide, keep: days.every(Number.isInteger) && days[1] - days[0] < 4000 ? days : null };
}

/** Whole weeks or months around the projects, and how wide a day is. `wide`: the width someone chose for all the dates. `keep`: days shown so far, so the calendar does not jump when a bar is dragged. */
export function scale(rows, wide, keep) {
  let from = Math.min(...rows.map((r) => toDay(r.start))), to = Math.max(...rows.map((r) => toDay(r.end))) + 1;
  if (keep) { from = Math.min(from, keep[0]); to = Math.max(to, keep[1]); }
  const monday = (d) => d - ((d + 3) % 7), month = (d, n = 0) => { const x = new Date(d * DAY); return Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + n, 1) / DAY; };
  const days = to - from;
  if (days <= 130) { from = monday(from); to = monday(to + 6); } else { from = month(from); to = month(to - 1, 1); }
  if (to - from < 28) to = from + 28;
  const px = wide ? wide / (to - from) : Math.min(28, Math.max(1, WIDE / (to - from))), kind = px >= 20 ? 'days' : px >= 5 ? 'weeks' : 'months';
  const steps = (first, next) => { const out = []; for (let d = first; d < to; d = next(d)) out.push(d); return out; };
  const year = (d, n = 0) => Date.UTC(new Date(d * DAY).getUTCFullYear() + n, 0, 1) / DAY;
  const big = kind === 'months' ? steps(from, (d) => year(d, 1)) : steps(from, (d) => month(d, 1));
  const small = kind === 'days' ? steps(from, (d) => d + 1) : kind === 'weeks' ? steps(from, (d) => d + 7) : steps(from, (d) => month(d, 1));
  return { from, to, px, kind, big, small, width: (to - from) * px };
}

export async function writePlan(api, group, p, options) {
  if (problem(p.rows)) return false;
  await fontReady();
  const NAME = within(p.name, SIZE.name, 180), wide = within(p.wide, SIZE.dates);
  const { from, to, px, kind, big, small, width } = scale(p.rows, wide, p.keep), size = p.size ?? 1, w = round(NAME + width), ids = { ...p.ids }, id = (key) => (ids[key] ??= newId());
  const list = [], add = (key, e, more) => list.push({ ...e, id: id(key), customData: { plan: { key, ...more } } }), x = (d) => NAME + (d - from) * px;
  const names = make(p.rows.map((r) => ({ ...plain, type: 'rectangle', id: id(`name ${r.id}`), x: 0, y: 0, width: NAME, height: 2 * PAD, customData: { plan: { key: `name ${r.id}`, row: r.id, start: r.start, end: r.end, color: r.color, tall: within(r.h, SIZE.row) } }, label: label(r.name.trim() || 'Untitled') })));
  const ys = [TOP + SUB];
  p.rows.forEach((r, i) => ys.push(ys[i] + Math.max(within(r.h, SIZE.row, ROW), names.find((e) => e.containerId === id(`name ${r.id}`)).height + (r.h ? 6 : 16))));
  const h = round(ys.at(-1));
  add('base', { ...plain, type: 'rectangle', x: 0, y: 0, width: w, height: h, backgroundColor: '#ffffff', strokeColor: LINE }, { w, from: toDate(from), to: toDate(to), px, name: NAME, wide });
  add('head', { ...plain, type: 'rectangle', x: 0, y: 0, width: w, height: TOP + SUB, backgroundColor: '#e9edec' });
  const words = [], word = (key, text, left, right, y, high, more) => words.push({ key, left, right, y, high, e: { type: 'text', x: 0, y: 0, ...label(text, { fontSize: 13, ...more }) } });
  big.forEach((d, i) => { const end = big[i + 1] ?? to; if (i) add(`big ${i}`, rule(x(d), 0, 0, kind === 'months' ? h : TOP)); word(`bigt ${i}`, kind === 'months' ? say(d, { year: 'numeric' }) : say(d, { month: 'long', year: 'numeric' }), x(d), x(end), 0, TOP, { fontSize: 14 }); });
  small.forEach((d, i) => { const end = small[i + 1] ?? to; add(`small ${i}`, rule(round(x(d)), TOP, 0, round(h - TOP), i ? '#e3e8e6' : LINE)); word(`smallt ${i}`, kind === 'months' ? say(d, { month: 'short' }) : kind === 'weeks' ? short(d) : `${new Date(d * DAY).getUTCDate()}`, x(d), x(end), TOP, SUB, { strokeColor: '#5b6866' }); });
  for (let i = 0; i < p.rows.length; i++) add(`rule ${i}`, rule(0, round(ys[i]), w, 0));
  p.rows.forEach((r, i) => {
    const a = toDay(r.start), b = toDay(r.end) + 1, high = round((ys[i + 1] - ys[i]) * 0.75), long = r.start.slice(0, 4) === r.end.slice(0, 4) ? short : (d) => say(d, { day: 'numeric', month: 'short', year: 'numeric' }), y = round((ys[i] + ys[i + 1] - high) / 2);
    add(`bar ${r.id}`, { ...plain, type: 'rectangle', x: round(x(a)), y, width: round((b - a) * px), height: high, backgroundColor: r.color, roundness: { type: 3 } }, { row: r.id, bar: true });
    word(`dates ${r.id}`, a === b - 1 ? short(a) : `${long(a)} to ${long(b - 1)}`, x(a), x(b), y, high, { bar: `bar ${r.id}` });
  });
  const made = make(list), shapes = new Map(made.map((e) => [e.id, e])), next = list.map((e) => shapes.get(e.id));
  const texts = make(words.map(({ key, e: { bar, ...e } }) => ({ ...e, id: id(key), customData: { plan: { key } } })));
  words.forEach((o, i) => {
    const t = texts[i], bar = o.e.bar && next.find((e) => e.id === id(o.e.bar)), high = round(o.y + (o.high - t.height) / 2);
    let left = o.left + 5;
    if (t.width <= o.right - o.left - 10) { if (bar) { bar.boundElements = [{ type: 'text', id: t.id }]; t.containerId = bar.id; } } // part of the bar, so it moves with it
    else if (!bar) return; // no room for this one
    else { left = o.right + 5; if (left + t.width > w) left = o.left - t.width - 5; }
    next.push({ ...t, x: round(left), y: high });
  });
  names.filter((e) => e.type === 'rectangle').forEach((box, i) => {
    const text = names.find((e) => e.containerId === box.id), tid = p.rows[i].textId ?? text.id, high = ys[i + 1] - ys[i];
    next.push({ ...box, x: 0, y: round(ys[i]), height: round(high), boundElements: [{ type: 'text', id: tid }] }, { ...text, id: tid, x: PAD + 3, y: round(ys[i] + (high - text.height) / 2) });
  });
  const [x0, y0] = p.x === undefined ? middle(api, w, h) : [p.x, p.y];
  return put(api, group, next.map((e) => ({ ...e, angle: 0, x: round(x0 + e.x * size), y: round(y0 + e.y * size), width: round(e.width * size), height: round(e.height * size), ...(e.points ? { points: e.points.map(([a, b]) => [round(a * size), round(b * size)]) } : {}), ...(e.fontSize ? { fontSize: round(e.fontSize * size) } : {}) })), options);
}

/** After typing, or moving a bar, on the board itself. Dates follow the bars. */
export async function tidyPlan(api, group) {
  const p = readPlan(api, group); if (!p?.base) return false;
  const { from, px } = p.base.customData.plan, day = px * p.size, first = toDay(from), bars = pieces(api, group).filter((e) => e.customData?.plan?.bar);
  if (!(day > 0) || first === null) return false;
  for (const r of p.rows) {
    const bar = bars.find((b) => b.customData.plan.row === r.id); if (!bar) continue;
    const start = toDay(r.start), days = toDay(r.end) + 1 - start, x = first + (bar.x - p.x - (p.name ?? 180) * p.size) / day, wide = bar.width / day, off = Math.max(0.5, 2 / day);
    const n = Math.abs(wide - days) < off ? days : Math.max(1, Math.round(wide));
    const s = Math.abs(x - start) < off ? start : n !== days && Math.abs(x + wide - start - days) < off ? start + days - n : Math.round(x); // stretched at its left end: the last day stays
    r.start = toDate(s); r.end = toDate(s + n - 1);
  }
  return writePlan(api, group, p);
}

/** What can be dragged on a selected schedule, for Handles in tools.jsx. All dates share one scale, so sizing one column of dates sizes them all. */
export function planLines(all, group) {
  const mine = all.filter((e) => groupOf(e) === group && isPlan(e)), of = (k) => mine.find((e) => e.customData.plan.key === k), base = of('base'), names = mine.filter((e) => e.customData.plan.start).sort((a, b) => a.y - b.y);
  if (!base || !names.length) return null;
  const { w, from, px } = base.customData.plan, size = base.width / w || 1, { x, y } = base, right = x + base.width, bottom = y + base.height, left = names[0].x + names[0].width, wide = right - left, top = names[0].y;
  const ticks = mine.filter((e) => /^small [1-9]/.test(e.customData.plan.key)).map((e) => e.x).sort((a, b) => a - b);
  const dates = (at) => ({ id: 'dates', from: left, at, least: SIZE.dates[0] * size * (at - left) / wide, most: SIZE.dates[1] * size * (at - left) / wide });
  return {
    x, y, right, bottom, head: top, names: left, day: px * size, first: toDay(from), left,
    cols: [{ key: 'name', id: 'name', title: 'Width of the names', from: x, at: left, least: SIZE.name[0] * size, most: SIZE.name[1] * size },
      ...ticks.map((at, i) => ({ key: `date ${i}`, title: 'Width of the dates', short: true, parts: i + 1, ...dates(at) })),
      { key: 'edge', title: 'Schedule width', edge: true, ...dates(right) }],
    rows: names.map((e, i) => (i === names.length - 1
      ? { key: 'edge', id: null, title: 'Schedule height', edge: true, from: top, at: bottom, least: SIZE.row[0] * size * names.length, most: SIZE.row[1] * size * names.length }
      : { key: e.customData.plan.row, id: e.customData.plan.row, title: `Height of row ${i + 1}`, short: true, from: e.y, at: e.y + e.height, least: SIZE.row[0] * size, most: SIZE.row[1] * size })),
    // The last row's own line is the bottom edge, which sizes every row.
    bars: mine.filter((e) => e.customData.plan.bar).map((e) => { const { row } = e.customData.plan, n = names.find((c) => c.customData.plan.row === row)?.customData.plan; return n && { row, x: e.x, y: e.y, w: e.width, h: e.height, color: n.color, start: toDay(n.start), end: toDay(n.end) }; }).filter(Boolean),
  };
}

/** Makes the names, the dates, one row, or with no id every row, this many times as large. */
export async function resizePlan(api, group, what, id, times) {
  const p = readPlan(api, group); if (!p?.base) return;
  if (id === 'name') p.name = (p.name ?? 180) * times;
  else if (id === 'dates') p.wide = (p.base.customData.plan.w - (p.name ?? 180)) * times;
  else p.rows = p.rows.map((r) => (id && r.id !== id ? r : { ...r, h: r.now * times }));
  await writePlan(api, group, p);
}

/** Moves the first and last day of one project. */
export async function moveBar(api, group, row, start, end) {
  const p = readPlan(api, group); if (!p) return;
  p.rows = p.rows.map((r) => (r.id === row ? { ...r, start: toDate(start), end: toDate(end) } : r));
  if (problem(p.rows)) return false;
  return writePlan(api, group, p);
}
export const range = (start, end) => (start === end ? short(start) : `${short(start)} to ${short(end)}`);

/** Saves an edit made in the dialog, keeping what others changed meanwhile. */
export async function savePlan(api, group, was, mine) {
  const now = readPlan(api, group); if (!now) return null;
  const rows = merge(was.rows, mine.rows, now.rows), wrong = problem(rows);
  if (wrong) throw new Error(wrong);
  await writePlan(api, group, { ...now, rows, keep: null }, { select: true }); return true;
}
