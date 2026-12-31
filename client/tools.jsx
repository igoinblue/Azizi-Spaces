import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CaptureUpdateAction, getCommonBounds } from '@excalidraw/excalidraw';
import { Dialog, useAction } from './kit.jsx';
import { toast } from './ui.js';
import { COLORS, fits, groupOf, newId } from './parts.js';
import { blank, GRIDS, key, LIMIT, linesOf, newTable, readTable, resizeTable, saveTable, SIZE, tidyTable, writeTable } from './table.js';
import { LIMIT as PROJECTS, newPlan, newRow, problem, readPlan, savePlan, tidyPlan, toDay, today, writePlan } from './plan.js';
import { look } from './frames.js';
import { download, downloadOriginal, wasShrunk } from './images.js';

export const kindOf = (e) => (e?.customData?.cell || e?.customData?.grid ? 'table' : e?.customData?.plan ? 'plan' : null);

// Read by Excalidraw's More tools menu each time it opens (see vite.config.js).
let open = () => {};
const Icon = ({ d }) => <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d={d} /></svg>;
window.moreTools = () => [
  { 'data-testid': 'toolbar-table', children: 'Table', icon: <Icon d="M3 4.5h14v11H3zM3 8.2h14M3 11.8h14M10 4.5v11" />, onSelect: () => open({ kind: 'table' }) },
  { 'data-testid': 'toolbar-schedule', children: 'Schedule', icon: <Icon d="M3 3v14M6 5.5h6M9 10h7M7 14.5h5" />, onSelect: () => open({ kind: 'plan' }) },
];

/** Which table, schedule or frame is selected, and putting tables and schedules in order after they are changed on the board. */
export function useParts(api, viewing) {
  const [parts, setParts] = useState(null), [editing, setEditing] = useState(null), last = useRef(''), busy = useRef(null), locked = useRef(null);
  useEffect(() => { open = setEditing; return () => { open = () => {}; }; }, []);
  const watch = useCallback((app) => {
    if (!api || viewing) return;
    const all = api.getSceneElements(), chosen = all.filter((e) => app.selectedElementIds[e.id]);
    if (chosen.some((e) => e.id !== locked.current)) locked.current = null;
    const fixed = locked.current && all.find((e) => e.id === locked.current && e.locked), images = fixed ? [fixed] : chosen;
    let now = null;
    const frames = chosen.filter((e) => e.type === 'frame'), group = groupOf(chosen[0]);
    if (frames.length && frames.length === chosen.length) { const l = look(frames[0]); now = { kind: 'frame', ids: frames.map((f) => f.id), fill: l.fill, radius: l.radius ?? 8, max: Math.floor(Math.min(200, ...frames.map((f) => Math.min(f.width, f.height) / 2))) }; }
    else if (images.length && images.every((e) => e.type === 'image' && e.fileId)) {
      const z = app.zoom.value, [x1, y1, x2, y2] = getCommonBounds(images);
      if (!app.selectedElementsAreBeingDragged && !app.isResizing && !app.isRotating && !app.croppingElementId) now = { kind: 'image', sticker: images.every((e) => e.customData?.sticker), ids: images.map((e) => e.id), files: [...new Set(images.map((e) => e.fileId))], locked: Boolean(fixed), box: [(x1 + app.scrollX) * z, (y1 + app.scrollY) * z, (x2 + app.scrollX) * z, (y2 + app.scrollY) * z].map(Math.round) };
    }
    else if (group && kindOf(chosen[0]) && chosen.every((e) => groupOf(e) === group)) {
      now = { kind: kindOf(chosen[0]), group };
      if (now.kind === 'table' && !app.selectedElementsAreBeingDragged && !app.isResizing && !app.isRotating && !app.editingTextElement) now.lines = { ...linesOf(all, group), zoom: app.zoom.value, sx: app.scrollX, sy: app.scrollY };
    }
    const s = JSON.stringify(now); if (s !== last.current) { last.current = s; setParts(now); }

    const typing = app.editingTextElement, box = typing?.containerId && all.find((e) => e.id === typing.containerId);
    const moving = app.editingGroupId && (app.selectedElementsAreBeingDragged || app.isResizing), scaled = app.isResizing && now?.group;
    if (box && kindOf(box)) busy.current = { kind: kindOf(box), group: groupOf(box) };
    else if ((moving || scaled) && now?.group) busy.current = { kind: now.kind, group: now.group, sized: app.isResizing };
    else if (busy.current && !typing && !moving && !scaled) {
      const { kind, group: g, sized } = busy.current; busy.current = null;
      setTimeout(() => (kind === 'table' ? tidyTable(api, g, sized) : tidyPlan(api, g)));
    }
  }, [api, viewing]);
  // Excalidraw ignores clicks on locked things. For an image, a click brings up its tools, so that it can be unlocked.
  const showLocked = useCallback((id) => { locked.current = id; watch(api.getAppState()); }, [api, watch]);
  const press = useCallback((tool, down) => {
    if (!api || viewing) return;
    showLocked(null);
    if (tool.type !== 'selection' || down.hit?.element) return;
    const { x, y } = down.origin, there = api.getSceneElements().findLast((e) => {
      if (e.type !== 'image' || !e.locked || !e.fileId) return false;
      const cx = e.x + e.width / 2, cy = e.y + e.height / 2, c = Math.cos(-e.angle), s = Math.sin(-e.angle), dx = x - cx, dy = y - cy; // the click, turned back with the image
      return Math.abs(dx * c - dy * s) <= e.width / 2 && Math.abs(dx * s + dy * c) <= e.height / 2;
    });
    if (!there) return;
    const { x: px, y: py } = down.lastCoords ?? {}, z = api.getAppState().zoom.value;
    addEventListener('pointerup', () => setTimeout(() => { const to = down.lastCoords; if (Math.hypot(to.x - px, to.y - py) * z < 6 && !Object.keys(api.getAppState().selectedElementIds).length) showLocked(there.id); }), { once: true });
  }, [api, viewing, showLocked]);
  return { parts, watch, press, showLocked, editing, setEditing };
}

/**
 * Over a selected table: drag a line to size the column or row before it, or
 * the right or bottom edge to stretch the whole table one way. Shown as a guide
 * while dragging and applied on release, which makes it one step to undo.
 */
export function TableHandles({ api, group, lines }) {
  const [drag, setDrag] = useState(null), { zoom: z, sx, sy, x, y } = lines;
  const X = (v) => (v + sx) * z, Y = (v) => (v + sy) * z, right = lines.cols.at(-1).at, bottom = lines.rows.at(-1).at;
  const handle = (what, i) => {
    const list = lines[what], across = what === 'cols', last = i === list.length - 1, start = across ? x : y, end = list[i].at, from = last || !i ? start : list[i - 1].at, size = end - from;
    const least = last ? SIZE[what][0] * list.length : SIZE[what][0], most = last ? 10_000 : SIZE[what][1];
    const id = last ? null : list[i].id, on = drag && drag.what === what && drag.i === i, at = on ? drag.at : end;
    const move = (e) => Math.min(most, Math.max(least, size + ((across ? e.clientX : e.clientY) - drag.p) / z));
    const thing = last ? (across ? 'Table width' : 'Table height') : across ? `Width of column ${letter(i)}` : `Height of row ${i + 1}`;
    return (
      <div key={`${what} ${list[i].id}`} className={`ruler ${what}${last ? ' edge' : ''}${on ? ' on' : ''}`} role="separator" aria-label={thing} title={thing}
        style={across ? { left: X(at), top: Y(y), height: (bottom - y) * z } : { top: Y(at), left: X(x), width: (right - x) * z }}
        onPointerDown={(e) => { if (e.button) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDrag({ what, i, at: end, p: across ? e.clientX : e.clientY }); }}
        onPointerMove={(e) => on && setDrag({ ...drag, at: from + move(e) })} onPointerCancel={() => setDrag(null)}
        onPointerUp={(e) => { if (!on) return; const now = move(e); setDrag(null); if (Math.abs(now - size) * z > 1) resizeTable(api, group, what, id, now / size); }}>
        {on && <span>{Math.round(at - from)}</span>}
      </div>);
  };
  return <div className="rulers">{lines.cols.map((_, i) => handle('cols', i))}{lines.rows.map((_, i) => handle('rows', i))}</div>;
}

/** Swatches, and any other color. */
function Colors({ value, pick, none, label, commit }) {
  return (
    <span className="colors" role="group" aria-label={label}>
      {none && <button type="button" className="none" aria-label="No color" title="No color" aria-pressed={!value} onClick={() => pick(null)} />}
      {COLORS.map(([name, c]) => <button type="button" key={c} style={{ background: c }} aria-label={name} title={name} aria-pressed={value === c} onClick={() => pick(c)} />)}
      <input type="color" aria-label="Another color" title="Another color" value={value ?? '#ffffff'} onChange={(e) => (commit ?? pick)(e.target.value)} onBlur={(e) => commit && value && pick(e.target.value)} />
    </span>
  );
}

/** Tools beside what is selected: over it, or under it when there is no room. */
export function Popup({ box: [x1, y1, x2, y2], phone, children }) {
  const el = useRef(null), [[w, h], setSize] = useState([0, 0]);
  useLayoutEffect(() => { const { offsetWidth, offsetHeight } = el.current; if (offsetWidth !== w || offsetHeight !== h) setSize([offsetWidth, offsetHeight]); });
  const high = 72, low = innerHeight - (phone ? 134 : 68) - h, over = y1 - 44 - h, under = y2 + 16; // 44 leaves room for the turning handle
  const top = over >= high ? Math.min(over, low) : under <= low ? Math.max(under, high) : high + 8;
  return <div ref={el} className="parts popup" role="toolbar" aria-label="Image tools" style={{ top, left: Math.min(innerWidth - w - 8, Math.max(phone ? 8 : 228 /* beside the style panel */, (x1 + x2 - w) / 2)), visibility: w ? 'visible' : 'hidden' }}>{children}</div>;
}

const Tool = ({ name, icon, ...rest }) => <button aria-label={name} title={name} {...rest}><Icon d={icon} /><span>{name}</span></button>;
// Excalidraw's own shortcuts, so that undo, frames and arrows are taken care of.
const shortcut = (key, code, more) => document.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, ...more }));
const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true };

export function ImagePanel({ api, sync, ids, files, sticker, locked, name, showLocked, onInfo }) {
  const { busy, run } = useAction();
  const save = () => run(async () => {
    const have = api.getFiles();
    if (files.some((f) => !have[f]?.dataURL)) return toast('Still loading. Try again in a moment.');
    let copy = false;
    for (const [i, f] of files.entries()) {
      if (!await downloadOriginal(sync.originalUrl(f), f)) { await download(have[f].dataURL, files.length > 1 ? `${name} image ${i + 1}` : `${name} image`); copy ||= await wasShrunk(have[f].dataURL); }
      if (i < files.length - 1) await new Promise((r) => setTimeout(r, 300)); // browsers drop downloads started all at once
    }
    if (copy) toast(`Saved the board’s copy (${copy}). The original was not kept, or is still uploading.`);
  });
  const lock = (on) => {
    api.updateScene({
      elements: api.getSceneElementsIncludingDeleted().map((e) => (ids.includes(e.id) ? { ...e, locked: on, version: e.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() } : e)),
      appState: { selectedElementIds: on ? {} : Object.fromEntries(ids.map((id) => [id, true])), selectedGroupIds: {} }, captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    showLocked(on && ids.length === 1 ? ids[0] : null);
    if (on) toast(ids.length > 1 ? 'Locked. Click one to unlock it.' : `Locked. Click the ${sticker ? 'sticker' : 'image'} to unlock it.`);
  };
  return (
    <>
      {!sticker && <Tool name={files.length > 1 ? `Download ${files.length}` : 'Download'} icon="M10 3v9M6.5 9 10 12.5 13.5 9M4 16.5h12" disabled={busy} onClick={save} />}
      {locked ? <Tool name="Unlock" icon="M5 9h10v7.5H5zM7 9V6.5a3 3 0 0 1 5.8-1" onClick={() => lock(false)} /> : <>
        {ids.length === 1 && !sticker && <Tool name="Crop" icon="M6 2.5V14h11.5M2.5 6H14v11.5" onClick={() => shortcut('Enter', 'Enter')} />}
        <Tool name="Lock" icon="M5 9h10v7.5H5zM7 9V6.5a3 3 0 0 1 6 0V9" onClick={() => lock(true)} />
        <Tool name="Duplicate" icon="M7 7h9.5v9.5H7zM13 7V3.5H3.5V13H7" onClick={() => shortcut('d', 'KeyD', MOD)} />
        <Tool name="Delete" icon="M4 5.5h12M8 5.5V3.5h4v2M5.5 5.5l.8 11h7.4l.8-11M8.5 8.5v5M11.5 8.5v5" onClick={() => shortcut('Delete', 'Delete')} />
      </>}
      <Tool name="Info" icon="M10 2.8a7.2 7.2 0 1 0 0 14.4 7.2 7.2 0 0 0 0-14.4M10 9.2v4.2M10 6.5v.1" onClick={() => onInfo(ids)} />
    </>
  );
}

export function FramePanel({ api, ids, fill, radius, max }) {
  const set = (more, done) => api.updateScene({
    elements: api.getSceneElementsIncludingDeleted().map((e) => (ids.includes(e.id) ? { ...e, customData: { ...e.customData, ...more }, version: e.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() } : e)),
    captureUpdate: done ? CaptureUpdateAction.IMMEDIATELY : CaptureUpdateAction.EVENTUALLY, // one undo step for a whole drag of the slider
  });
  const end = (e) => set({ radius: Number(e.target.value) }, true);
  return (
    <>
      <Colors label="Frame background" none value={fill} pick={(c) => set({ fill: c }, true)} commit={(c) => set({ fill: c })} />
      <label>Corners <input type="range" min="0" max={max} value={Math.min(radius, max)} onChange={(e) => set({ radius: Number(e.target.value) })} onPointerUp={end} onKeyUp={end} /></label>
      <input type="number" aria-label="Corner radius" min="0" max={max} value={Math.round(radius)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }} onChange={(e) => set({ radius: Math.min(max, Math.max(0, Number(e.target.value) || 0)) }, true)} />
    </>
  );
}

/** Opens on what is on the board, or on something new; `save` and `add` put it there. */
function useEditor(api, group, read, fresh, onClose) {
  const [was] = useState(() => (group ? read(api, group) : null)), [it, setIt] = useState(() => structuredClone(was ?? fresh())), action = useAction();
  useEffect(() => { if (group && !was) onClose(); }, []);
  const submit = (save, add) => action.run(async () => {
    if (group) { if (await save(api, group, was, it) === null) toast('Someone has deleted this. Nothing was saved.'); } else { const g = newId(); await add(api, g, it, { select: true }); api.setActiveTool({ type: 'selection' }); fits(api, g); }
    onClose();
  });
  return { it, setIt, submit, ...action };
}

const letter = (i) => String.fromCharCode(65 + i);

export function TableEditor({ api, group, onClose }) {
  const { it: t, setIt, submit, busy, error } = useEditor(api, group, readTable, newTable, onClose);
  const [sel, setSel] = useState({ r1: 0, c1: 0, r2: 0, c2: 0 }), dragging = useRef(false);
  const R = t.rows.length - 1, C = t.cols.length - 1;
  const top = Math.min(sel.r1, sel.r2, R), bottom = Math.min(Math.max(sel.r1, sel.r2), R), left = Math.min(sel.c1, sel.c2, C), right = Math.min(Math.max(sel.c1, sel.c2), C);
  const inside = (r, c) => r >= top && r <= bottom && c >= left && c <= right;
  const cell = (r, c) => t.cells[key(t.rows[r], t.cols[c])] ?? { text: '', color: '#ffffff', align: 'left' };
  const change = (more, test = inside) => setIt((t) => {
    const cells = { ...t.cells };
    t.rows.forEach((row, r) => t.cols.forEach((col, c) => { if (test(r, c)) cells[key(row, col)] = { ...(cells[key(row, col)] ?? blank()), ...more }; }));
    return { ...t, cells };
  });
  // A new row or column looks like the one it was added beside.
  const add = (what, i) => setIt((t) => {
    if (t[what].length >= LIMIT[what]) return t;
    const near = t[what][Math.max(0, i - 1)], one = { ...near, id: newId() }, cells = { ...t.cells }, other = what === 'rows' ? 'cols' : 'rows';
    const at = (a, b) => (what === 'rows' ? key(a, b) : key(b, a));
    for (const o of t[other]) { const c = cells[at(near, o)]; cells[at(one, o)] = { ...blank(what === 'rows' && i === 1 ? '#ffffff' : c?.color), align: c?.align ?? 'left' }; }
    return { ...t, cells, [what]: [...t[what].slice(0, i), one, ...t[what].slice(i)] };
  });
  const remove = (what, a, b) => setIt((t) => (t[what].length > b - a + 1 ? { ...t, [what]: t[what].filter((_, i) => i < a || i > b) } : t));
  const count = (what, n) => { const have = t[what].length; for (let i = have; i < Math.min(n, LIMIT[what]); i++) add(what, i); if (n >= 1 && n < have) remove(what, n, have - 1); };
  const size = (what, a, b, k, v) => setIt((t) => ({ ...t, [what]: t[what].map((o, i) => (i >= a && i <= b ? { ...o, [k]: v === '' ? '' : Number(v) } : o)) }));
  const over = (e) => { if (!dragging.current) return; const at = document.elementFromPoint(e.clientX, e.clientY)?.closest('td')?.dataset; if (at?.r) setSel((s) => ({ ...s, r2: Number(at.r), c2: Number(at.c) })); };
  const on = cell(top, left);
  return (
    <Dialog wide title={group ? 'Edit table' : 'Add a table'} onClose={onClose}>
      <form className="editor" noValidate onSubmit={(e) => { e.preventDefault(); submit(saveTable, writeTable); }}>
        <div className="bar">
          {[['rows', 'Rows'], ['cols', 'Columns']].map(([what, name]) => (
            <span className="count" key={what}>{name}
              <button type="button" aria-label={`Fewer ${name.toLowerCase()}`} disabled={t[what].length < 2} onClick={() => count(what, t[what].length - 1)}>−</button>
              <output aria-label={name}>{t[what].length}</output>
              <button type="button" aria-label={`More ${name.toLowerCase()}`} disabled={t[what].length >= LIMIT[what]} onClick={() => count(what, t[what].length + 1)}>+</button>
            </span>))}
          <label>Grid <select value={t.grid} onChange={(e) => setIt({ ...t, grid: e.target.value })}>{GRIDS.map(([g, name]) => <option key={g} value={g}>{name}</option>)}</select></label>
          <label>Line color <input type="color" disabled={t.grid === 'none'} value={t.line} onChange={(e) => setIt({ ...t, line: e.target.value })} /></label>
        </div>
        <div className="sheet" onPointerMove={over} onPointerUp={() => { dragging.current = false; }} onPointerLeave={() => { dragging.current = false; }}>
          <table>
            <thead><tr><th><button type="button" aria-label="Select the whole table" onClick={() => setSel({ r1: 0, c1: 0, r2: R, c2: C })} /></th>
              {t.cols.map((c, i) => <th key={c.id}><button type="button" aria-label={`Select column ${letter(i)}`} aria-pressed={top === 0 && bottom === R && i >= left && i <= right} onClick={(e) => setSel((s) => ({ r1: 0, r2: R, c1: e.shiftKey ? s.c1 : i, c2: i }))}>{letter(i)}</button></th>)}</tr></thead>
            <tbody>{t.rows.map((row, r) => (
              <tr key={row.id}><th><button type="button" aria-label={`Select row ${r + 1}`} aria-pressed={left === 0 && right === C && r >= top && r <= bottom} onClick={(e) => setSel((s) => ({ c1: 0, c2: C, r1: e.shiftKey ? s.r1 : r, r2: r }))}>{r + 1}</button></th>
                {t.cols.map((col, c) => { const v = cell(r, c); return (
                  <td key={col.id} data-r={r} data-c={c} className={inside(r, c) ? 'on' : ''} style={{ background: v.color }}
                    onPointerDown={(e) => { if (e.shiftKey) { e.preventDefault(); setSel((s) => ({ ...s, r2: r, c2: c })); return; } dragging.current = e.pointerType === 'mouse'; setSel({ r1: r, c1: c, r2: r, c2: c }); }}>
                    <textarea rows={Math.min(6, v.text.split('\n').length)} maxLength={2000} aria-label={`${letter(c)}${r + 1}`} value={v.text} style={{ textAlign: v.align }}
                      onFocus={() => { if (!dragging.current && !inside(r, c)) setSel({ r1: r, c1: c, r2: r, c2: c }); }} onChange={(e) => change({ text: e.target.value }, (a, b) => a === r && b === c)} />
                  </td>); })}
              </tr>))}</tbody>
          </table>
        </div>
        <div className="bar">
          <Colors label="Cell color" value={on.color} pick={(color) => change({ color })} />
          <label>Align <select value={on.align} onChange={(e) => change({ align: e.target.value })}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
          <label>Width <input type="number" aria-label="Column width" min={SIZE.cols[0]} max={SIZE.cols[1]} value={t.cols[left].w === '' ? '' : Math.round(t.cols[left].w)} onChange={(e) => size('cols', left, right, 'w', e.target.value)} /></label>
          <label>Height <input type="number" aria-label="Row height" min={SIZE.rows[0]} max={SIZE.rows[1]} placeholder="Auto" value={t.rows[top].h ? Math.round(t.rows[top].h) : ''} onChange={(e) => size('rows', top, bottom, 'h', e.target.value)} /></label>
          <span className="acts">
            <button type="button" disabled={R + 1 >= LIMIT.rows} onClick={() => add('rows', bottom + 1)}>Insert row</button>
            <button type="button" disabled={C + 1 >= LIMIT.cols} onClick={() => add('cols', right + 1)}>Insert column</button>
            <button type="button" disabled={bottom - top === R} onClick={() => remove('rows', top, bottom)}>Delete row</button>
            <button type="button" disabled={right - left === C} onClick={() => remove('cols', left, right)}>Delete column</button>
          </span>
        </div>
        <p className="hint">Color, alignment, size and delete apply to the selected cells. Click a letter or number for a whole column or row, or drag across cells.</p>
        {error && <p className="err" role="alert">{error}</p>}
        <div className="row"><button type="button" className="quiet" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{group ? 'Save' : 'Add table'}</button></div>
      </form>
    </Dialog>
  );
}

export function PlanEditor({ api, group, onClose }) {
  const { it: p, setIt, submit, busy, error, setError } = useEditor(api, group, readPlan, newPlan, onClose);
  const set = (i, more) => { setError(''); setIt({ ...p, rows: p.rows.map((r, n) => (n === i ? { ...r, ...more } : r)) }); };
  const move = (i, by) => { const rows = [...p.rows]; [rows[i], rows[i + by]] = [rows[i + by], rows[i]]; setIt({ ...p, rows }); };
  const add = () => { const end = toDay(p.rows.at(-1)?.end); setIt({ ...p, rows: [...p.rows, newRow('', end === null ? today() : end + 1, COLORS[2 + ((p.rows.length + 4) % 6)][1])] }); };
  return (
    <Dialog wide title={group ? 'Edit schedule' : 'Add a schedule'} onClose={onClose}>
      <form className="editor" noValidate onSubmit={(e) => { e.preventDefault(); const wrong = problem(p.rows); if (wrong) setError(wrong); else submit(savePlan, writePlan); }}>
        <ul className="plan">
          {p.rows.map((r, i) => { const n = r.name.trim() || `project ${i + 1}`; return (
            <li key={r.id}>
              <input className="name" aria-label={`Name of project ${i + 1}`} placeholder="Project name" maxLength={120} value={r.name} onChange={(e) => set(i, { name: e.target.value })} />
              <label>Start <input type="date" aria-label={`Start of ${n}`} value={r.start} onChange={(e) => set(i, { start: e.target.value })} /></label>
              <label>End <input type="date" aria-label={`End of ${n}`} min={r.start} value={r.end} onChange={(e) => set(i, { end: e.target.value })} /></label>
              <input type="color" aria-label={`Color of ${n}`} title="Bar color" value={r.color} onChange={(e) => set(i, { color: e.target.value })} />
              <span className="acts">
                <button type="button" aria-label={`Move ${n} up`} disabled={!i} onClick={() => move(i, -1)}>↑</button>
                <button type="button" aria-label={`Move ${n} down`} disabled={i === p.rows.length - 1} onClick={() => move(i, 1)}>↓</button>
                <button type="button" aria-label={`Remove ${n}`} disabled={p.rows.length === 1} onClick={() => setIt({ ...p, rows: p.rows.filter((_, x) => x !== i) })}>×</button>
              </span>
            </li>); })}
        </ul>
        <button type="button" className="more" disabled={p.rows.length >= PROJECTS} onClick={add}>Add project</button>
        {error && <p className="err" role="alert">{error}</p>}
        <div className="row"><button type="button" className="quiet" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>{group ? 'Save' : 'Add schedule'}</button></div>
      </form>
    </Dialog>
  );
}
