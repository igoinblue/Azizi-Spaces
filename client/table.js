// A table: one rectangle per cell, its text, and the grid lines on top.
// customData.cell = { row, col } holds ids, not numbers: order comes from
// where cells are, so rows added by two people at once both survive.
import { groupOf, isColor, label, LINE, make, merge, middle, newId, PAD, pieces, plain, put, round, rule, textIn, fontReady } from './parts.js';

export const GRIDS = [['all', 'All lines'], ['rows', 'Between rows'], ['cols', 'Between columns'], ['outline', 'Outside only'], ['none', 'No lines']];
export const LIMIT = { rows: 40, cols: 12 };
export const SIZE = { rows: [20, 1500], cols: [30, 2000] };
const within = (n, [low, high], usual) => (Number(n) > 0 ? Math.min(high, Math.max(low, round(Number(n)))) : usual);
const ROW = 40, COL = 140;

// Rows are { id, h, now }: h is a height someone chose; without one, a row fits
// its text. Text always fits, so a row can be taller than h; now is what it is.
export const blank = (color = '#ffffff') => ({ id: newId(), text: '', color, align: 'left' });
export function newTable(rows = 3, cols = 3) {
  const t = { rows: Array.from({ length: rows }, () => ({ id: newId() })), cols: Array.from({ length: cols }, () => ({ id: newId(), w: COL })), cells: {}, grid: 'all', line: LINE, font: 16 };
  for (const c of t.cols) t.cells[key(t.rows[0], c)] = blank('#e9edec');
  return t;
}
export const key = (row, col) => `${row.id} ${col.id}`;
export const isTable = (e) => typeof e.customData?.cell?.row === 'string' && typeof e.customData.cell.col === 'string';
const median = (list) => list.sort((a, b) => a - b)[Math.floor((list.length - 1) / 2)];

/** `sized`: someone has just resized cells on the board, so take over the new sizes. */
export function readTable(api, group, sized) {
  const all = pieces(api, group), cells = all.filter(isTable), t = { cells: {}, grid: 'none', line: LINE, font: 16 }, rows = new Map(), cols = new Map();
  if (!cells.length) return null;
  for (const e of cells) {
    const { row, col, w, h, tall, align } = e.customData.cell, text = textIn(all, e);
    if (!rows.has(row)) rows.set(row, { id: row, ys: [], h: tall, now: h }); if (!cols.has(col)) cols.set(col, { id: col, xs: [], w: w || e.width });
    rows.get(row).ys.push(e.y); cols.get(col).xs.push(e.x);
    if (sized && Math.abs(e.width - w) > 1) cols.get(col).w = e.width;
    if (sized && Math.abs(e.height - h) > 1) rows.get(row).h = rows.get(row).now = e.height;
    if (text) t.font = text.fontSize;
    t.cells[`${row} ${col}`] = { id: e.id, text: text?.originalText ?? '', textId: text?.id, color: isColor(e.backgroundColor) ? e.backgroundColor : '#ffffff', align: text?.textAlign ?? align ?? 'left', ink: text?.strokeColor };
  }
  // The middle value, so that one cell dragged out of place goes back.
  const r = [...rows.values()].map(({ ys, ...o }) => ({ ...o, at: median(ys) })).sort((a, b) => a.at - b.at), c = [...cols.values()].map(({ xs, ...o }) => ({ ...o, at: median(xs) })).sort((a, b) => a.at - b.at);
  t.y = r[0].at; t.x = c[0].at; t.rows = r.map(({ id, h, now }) => ({ id, h, now })); t.cols = c.map(({ id, w }) => ({ id, w }));
  const line = all.find((e) => e.customData?.grid);
  if (line) { t.grid = GRIDS.some(([g]) => g === line.customData.grid) ? line.customData.grid : 'all'; t.line = isColor(line.strokeColor) ? line.strokeColor : LINE; }
  t.lines = all.filter((e) => e.customData?.grid).map((e) => e.id);
  return t;
}

export async function writeTable(api, group, t, options) {
  await fontReady();
  const f = t.font / 16, boxes = [];
  t = { ...t, rows: t.rows.map((r) => ({ ...r, h: within(r.h, SIZE.rows) })), cols: t.cols.map((c) => ({ ...c, w: within(c.w, SIZE.cols, COL * f) })) };
  for (const row of t.rows) for (const col of t.cols) {
    const c = t.cells[key(row, col)] ??= blank();
    boxes.push({ ...plain, type: 'rectangle', id: c.id, x: 0, y: 0, width: col.w, height: 2 * PAD, backgroundColor: c.color, customData: { cell: { row: row.id, col: col.id, align: c.align, tall: row.h } }, ...(c.text.trim() ? { label: label(c.text, { fontSize: t.font, textAlign: c.align, ...(c.ink ? { strokeColor: c.ink } : {}) }) } : {}) });
  }
  const made = make(boxes), byId = new Map(made.map((e) => [e.id, e])), next = [], ys = [0], xs = [0];
  const width = t.cols.reduce((x, c) => { xs.push(x + c.w); return x + c.w; }, 0);
  const pairs = boxes.map((b) => ({ box: byId.get(b.id), text: made.find((e) => e.containerId === b.id) }));
  t.rows.forEach((row, r) => { const inRow = pairs.slice(r * t.cols.length, (r + 1) * t.cols.length); ys.push(ys[r] + Math.max(row.h || ROW * f, ...inRow.map((p) => (p.text ? p.text.height + (row.h ? 2 * PAD : 16 * f) : 0)))); });
  const height = ys.at(-1), [x0, y0] = t.x === undefined ? middle(api, width, height) : [t.x, t.y];
  pairs.forEach(({ box, text }, i) => {
    const r = Math.floor(i / t.cols.length), c = i % t.cols.length, { textId } = t.cells[key(t.rows[r], t.cols[c])];
    const x = round(x0 + xs[c]), y = round(y0 + ys[r]), h = round(ys[r + 1] - ys[r]), id = textId ?? text?.id;
    next.push({ ...box, x, y, height: h, customData: { cell: { ...box.customData.cell, w: box.width, h } }, angle: 0, boundElements: text ? [{ type: 'text', id }] : [] });
    if (text) next.push({ ...text, id, y: round(y + (h - text.height) / 2), x: round(text.textAlign === 'center' ? x + (box.width - text.width) / 2 : text.textAlign === 'right' ? x + box.width - text.width - PAD : x + PAD) });
  });
  const lines = [], add = (l) => lines.push({ ...l, id: t.lines?.[lines.length] ?? newId(), customData: { grid: t.grid } });
  if (t.grid !== 'none') {
    const across = t.grid === 'cols' ? [] : t.grid === 'outline' ? [0, height] : ys, down = t.grid === 'rows' ? [] : t.grid === 'outline' ? [0, width] : xs;
    for (const y of across) add(rule(round(x0), round(y0 + y), round(width), 0, t.line));
    for (const x of down) add(rule(round(x0 + x), round(y0), 0, round(height), t.line));
  }
  return put(api, group, [...next, ...make(lines)], options);
}

/** After typing or resizing on the board itself: rows and lines fit again. */
export async function tidyTable(api, group, sized) { const t = readTable(api, group, sized); return t && writeTable(api, group, t); }

/** What can be dragged on a selected table, for Handles in tools.jsx: each line, and the right and bottom edges for the whole table. */
export function tableLines(all, group) {
  const xs = new Map(), ys = new Map(); let x = Infinity, y = Infinity;
  for (const e of all) if (isTable(e) && groupOf(e) === group) {
    const { row, col } = e.customData.cell; x = Math.min(x, e.x); y = Math.min(y, e.y);
    xs.set(col, e.x + e.width); ys.set(row, e.y + e.height);
  }
  if (!xs.size) return null;
  const list = (m, start, what, name, whole) => [...m].sort((a, b) => a[1] - b[1]).map(([id, at], i, l) => (i === l.length - 1
    ? { key: 'edge', id: null, edge: true, title: whole, from: start, at, least: SIZE[what][0] * l.length, most: 10_000 }
    : { key: id, id, title: name(i), from: i ? l[i - 1][1] : start, at, least: SIZE[what][0], most: SIZE[what][1] }));
  const cols = list(xs, x, 'cols', (i) => `Width of column ${letter(i)}`, 'Table width'), rows = list(ys, y, 'rows', (i) => `Height of row ${i + 1}`, 'Table height');
  return { x, y, right: cols.at(-1).at, bottom: rows.at(-1).at, cols, rows };
}
export const letter = (i) => String.fromCharCode(65 + i);

/** Makes one column or row, or with no id all of them, this many times as wide or tall. */
export async function resizeTable(api, group, what, id, times) {
  const t = readTable(api, group); if (!t) return;
  t[what] = t[what].map((o) => (id && o.id !== id ? o : what === 'cols' ? { ...o, w: o.w * times } : { ...o, h: o.now * times }));
  await writeTable(api, group, t);
}

/** Saves an edit made in the dialog, keeping what others changed meanwhile. */
export async function saveTable(api, group, was, mine) {
  const now = readTable(api, group); if (!now) return null;
  const cells = (t) => Object.entries(t.cells).map(([at, { id, ...c }]) => ({ ...c, cell: id, id: at }));
  const t = { ...now, rows: merge(was.rows, mine.rows, now.rows), cols: merge(was.cols, mine.cols, now.cols) };
  for (const k of ['grid', 'line', 'font']) if (mine[k] !== was[k]) t[k] = mine[k];
  t.cells = Object.fromEntries(merge(cells(was), cells(mine), cells(now)).map(({ id: at, cell, ...c }) => [at, { ...c, id: cell }]));
  if (!t.rows.length || !t.cols.length) return null;
  await writeTable(api, group, t, { select: true }); return true;
}
