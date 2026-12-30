import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CaptureUpdateAction, getCommonBounds } from '@excalidraw/excalidraw';
import { Dialog, useAction } from './kit.jsx';
import { toast } from './ui.js';
import { COLORS, fits, groupOf, newId } from './parts.js';
import { blank, GRIDS, key, letter, LIMIT, newTable, readTable, resizeTable, saveTable, SIZE, tableLines, tidyTable, writeTable } from './table.js';
import { LIMIT as PROJECTS, moveBar, newPlan, newRow, planLines, problem, range, readPlan, resizePlan, savePlan, tidyPlan, toDay, today, writePlan } from './plan.js';
import { look } from './frames.js';
import { download } from './images.js';

const kindOf = (e) => (e?.customData?.cell || e?.customData?.grid ? 'table' : e?.customData?.plan ? 'plan' : null);

// Read by Excalidraw's More tools menu each time it opens (see vite.config.js).
let open = () => {};
const Icon = ({ d }) => <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d={d} /></svg>;
window.moreTools = () => [
  { 'data-testid': 'toolbar-table', children: 'Table', icon: <Icon d="M3 4.5h14v11H3zM3 8.2h14M3 11.8h14M10 4.5v11" />, onSelect: () => open({ kind: 'table' }) },
  { 'data-testid': 'toolbar-schedule', children: 'Schedule', icon: <Icon d="M3 3v14M6 5.5h6M9 10h7M7 14.5h5" />, onSelect: () => open({ kind: 'plan' }) },
];

/** Which table, schedule or frame is selected, and putting tables and schedules in order after they are changed on the board. */
export function useParts(api, viewing) {
  const [parts, setParts] = useState(null), [editing, setEditing] = useState(null), last = useRef(''), busy = useRef(null), latest = useRef(null);
  useEffect(() => { open = setEditing; return () => { open = () => {}; }; }, []);
  // Double-clicking a schedule opens it, rather than going inside the group to its separate shapes.
  useEffect(() => {
    if (!api || viewing) return;
    const twice = (e) => {
      const p = latest.current; if (p?.kind !== 'plan' || !p.whole || e.target.tagName !== 'CANVAS') return;
      const [x1, y1, x2, y2] = p.box; if (e.clientX < x1 || e.clientX > x2 || e.clientY < y1 || e.clientY > y2) return;
      e.preventDefault(); e.stopPropagation(); setEditing({ kind: 'plan', group: p.group });
    };
    addEventListener('dblclick', twice, true); return () => removeEventListener('dblclick', twice, true);
  }, [api, viewing]);
  const watch = useCallback((app) => {
    if (!api || viewing) return;
    const all = api.getSceneElements(), chosen = all.filter((e) => app.selectedElementIds[e.id]);
    const moved = Boolean(app.selectedElementsAreBeingDragged || app.isResizing || app.isRotating || app.editingTextElement);
    let now = null;
    const frames = chosen.filter((e) => e.type === 'frame'), group = groupOf(chosen[0]);
    if (frames.length && frames.length === chosen.length) { const l = look(frames[0]); now = { kind: 'frame', ids: frames.map((f) => f.id), fill: l.fill, radius: l.radius ?? 8, max: Math.floor(Math.min(200, ...frames.map((f) => Math.min(f.width, f.height) / 2))) }; }
    else if (chosen.length && chosen.every((e) => e.type === 'image' && e.fileId)) now = { kind: 'image', files: [...new Set(chosen.map((e) => e.fileId))] };
    else if (group && kindOf(chosen[0]) && chosen.every((e) => groupOf(e) === group)) {
      now = { kind: kindOf(chosen[0]), group, whole: !app.editingGroupId };
      if (!moved && (now.kind === 'table' || now.whole)) now.lines = (now.kind === 'table' ? tableLines : planLines)(all, group);
    }
    if (now) {
      const [x1, y1, x2, y2] = getCommonBounds(now.group ? all.filter((e) => groupOf(e) === now.group) : chosen), z = app.zoom.value;
      Object.assign(now, { moved, view: { z, sx: app.scrollX, sy: app.scrollY }, box: [(x1 + app.scrollX) * z, (y1 + app.scrollY) * z, (x2 + app.scrollX) * z, (y2 + app.scrollY) * z].map(Math.round) });
    }
    latest.current = now;
    const s = JSON.stringify(now); if (s !== last.current) { last.current = s; setParts(now); }

    const typing = app.editingTextElement, box = typing?.containerId && all.find((e) => e.id === typing.containerId);
    const moving = app.editingGroupId && (app.selectedElementsAreBeingDragged || app.isResizing), scaled = (app.isResizing || (app.isRotating && now?.kind === 'plan')) && now?.group; // a schedule does not turn
    if (box && kindOf(box)) busy.current = { kind: kindOf(box), group: groupOf(box) };
    else if ((moving || scaled) && now?.group) busy.current = { kind: now.kind, group: now.group, sized: app.isResizing };
    else if (busy.current && !typing && !moving && !scaled) {
      const { kind, group: g, sized } = busy.current; busy.current = null;
      setTimeout(() => (kind === 'table' ? tidyTable(api, g, sized) : tidyPlan(api, g)));
    }
  }, [api, viewing]);
  return { parts, watch, editing, setEditing };
}

/**
 * Over a selected table or schedule: drag a line to size what is before it, or
 * the right or bottom edge to stretch the whole thing one way. Shown as a guide
 * while dragging and applied on release, which makes it one step to undo.
 */
export function Handles({ api, group, kind, lines, view, onOpen }) {
  const [drag, setDrag] = useState(null), { z, sx, sy } = view, { x, y, right, bottom } = lines, resize = kind === 'table' ? resizeTable : resizePlan;
  const X = (v) => (v + sx) * z, Y = (v) => (v + sy) * z;
  const handle = (what, l) => {
    const across = what === 'cols', size = l.at - l.from, on = drag?.what === what && drag.key === l.key, at = on ? drag.at : l.at;
    const move = (e) => Math.min(l.most, Math.max(l.least, size + ((across ? e.clientX : e.clientY) - drag.p) / z));
    // On a schedule, lines are picked up in the headings, which leaves the middle for the bars.
    const long = !l.short || on, end = across ? (long ? bottom : lines.head) : long ? right : lines.names;
    return (
      <div key={`${what} ${l.key}`} className={`ruler ${what}${l.edge ? ' edge' : ''}${on ? ' on' : ''}`} role="separator" aria-label={l.title} title={l.title}
        style={across ? { left: X(at), top: Y(y), height: (end - y) * z } : { top: Y(at), left: X(x), width: (end - x) * z }}
        onPointerDown={(e) => { if (e.button) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDrag({ what, key: l.key, at: l.at, p: across ? e.clientX : e.clientY }); }}
        onPointerMove={(e) => on && setDrag({ ...drag, at: l.from + move(e) })} onPointerCancel={() => setDrag(null)}
        onPointerUp={(e) => { if (!on) return; const now = move(e); setDrag(null); if (Math.abs(now - size) * z > 1) resize(api, group, what, l.id, now / size); }}>
        {on && <span>{Math.round((at - l.from) / (l.parts ?? 1))}</span>}
      </div>);
  };
  return <div className="rulers">{lines.bars?.map((b) => <Bar key={b.row} api={api} group={group} b={b} day={lines.day} X={X} Y={Y} z={z} onOpen={onOpen} />)}{lines.cols.map((l) => handle('cols', l))}{lines.rows.map((l) => handle('rows', l))}</div>;
}

/** A project's bar: drag it to move the project, or an end to change that date. */
function Bar({ api, group, b, day, X, Y, z, onOpen }) {
  const [drag, setDrag] = useState(null);
  const days = drag ? Math.round((drag.x - drag.p) / z / day) : 0, side = drag?.side;
  const start = side === 'end' ? b.start : side === 'start' ? Math.min(b.end, b.start + days) : b.start + days, end = side === 'start' ? b.end : side === 'end' ? Math.max(b.start, b.end + days) : b.end + days;
  const grab = (side) => (e) => { if (e.button) return; e.preventDefault(); e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); setDrag({ side, p: e.clientX, x: e.clientX }); };
  const rest = { onPointerMove: (e) => drag && setDrag({ ...drag, x: e.clientX }), onPointerCancel: () => setDrag(null), onPointerUp: () => { if (!drag) return; setDrag(null); if (start !== b.start || end !== b.end) moveBar(api, group, b.row, start, end); } };
  return (
    <div className={`plan-bar${drag ? ' on' : ''}`} aria-label={`Move ${range(b.start, b.end)}`} style={{ left: X(b.x + (start - b.start) * day), top: Y(b.y), width: (b.w + (end - start - b.end + b.start) * day) * z, height: b.h * z, ...(drag ? { background: b.color } : {}) }} onPointerDown={grab('all')} onDoubleClick={onOpen} {...rest}>
      <i className="start" aria-label="Change the start" onPointerDown={grab('start')} /><i className="end" aria-label="Change the end" onPointerDown={grab('end')} />
      {drag && <span>{range(start, end)}</span>}
    </div>);
}

/** Buttons beside what is selected: under it, or over it when there is no room. */
export function Popup({ box: [x1, y1, x2, y2], phone, children }) {
  const el = useRef(null), [size, setSize] = useState([0, 0]);
  useLayoutEffect(() => { const { offsetWidth: w, offsetHeight: h } = el.current; if (w !== size[0] || h !== size[1]) setSize([w, h]); });
  const [w, h] = size, low = innerHeight - (phone ? 134 : 68) - h, high = phone ? 70 : 72, gap = 26, over = 48; // over leaves room for the turning handle
  const top = y2 + gap <= low ? Math.max(high, y2 + gap) : y1 - over - h >= high ? y1 - over - h : low;
  const left = Math.min(innerWidth - w - 8, Math.max(8, (x1 + x2 - w) / 2));
  return <div ref={el} className="parts" style={{ top, left, visibility: w ? 'visible' : 'hidden' }}>{children}</div>;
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

/** Copying and deleting work through Excalidraw's own shortcuts, so undo and frames are handled. */
const press = (key, code, more) => document.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true, ...more }));
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
export const WholePanel = ({ kind, onOpen }) => (
  <>
    <button onClick={onOpen}>{kind === 'table' ? 'Edit table' : 'Edit schedule'}</button>
    <button className="plain" onClick={() => press('d', 'KeyD', mac ? { metaKey: true } : { ctrlKey: true })}>Duplicate</button>
    <button className="plain" onClick={() => press('Delete', 'Delete')}>Delete</button>
  </>
);

export function ImagePanel({ api, files, name }) {
  const { busy, run } = useAction();
  const save = () => run(async () => {
    const have = api.getFiles();
    if (files.some((f) => !have[f]?.dataURL)) return toast('Still loading. Try again in a moment.');
    for (const [i, f] of files.entries()) { await download(have[f].dataURL, files.length > 1 ? `${name} image ${i + 1}` : `${name} image`); if (i < files.length - 1) await new Promise((r) => setTimeout(r, 300)); } // browsers drop downloads started all at once
  });
  return <button disabled={busy} onClick={save}>{files.length > 1 ? `Download ${files.length} images` : 'Download image'}</button>;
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
