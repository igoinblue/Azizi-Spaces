// Tables and schedules are ordinary shapes, text and lines in one group, so
// live editing, saving, undo, copying and export need nothing special. What
// each piece is for is noted in its customData. The pieces are the only record:
// the editors read them, and put() then changes just what differs, so two people
// changing different cells do not overwrite each other.
import { convertToExcalidrawElements, CaptureUpdateAction, FONT_FAMILY, getCommonBounds } from '@excalidraw/excalidraw';

export const INK = '#1e1e1e', LINE = '#c4cbc8', PAD = 5;
export const COLORS = [['White', '#ffffff'], ['Gray', '#e9edec'], ['Yellow', '#ffe27a'], ['Orange', '#ffc08a'], ['Pink', '#ffb3c7'], ['Purple', '#d5c2ff'], ['Blue', '#afd7ff'], ['Green', '#c9ec9a']];
export const isColor = (c) => /^#[0-9a-f]{6}$/i.test(c);
export const newId = () => crypto.randomUUID().replaceAll('-', '').slice(0, 20);
export const round = (n) => Math.round(n * 100) / 100;

export const plain = { strokeColor: 'transparent', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 1, strokeStyle: 'solid', roughness: 0, roundness: null };
export const label = (text, more) => ({ text, fontFamily: FONT_FAMILY.Nunito, fontSize: 16, strokeColor: INK, textAlign: 'left', verticalAlign: 'middle', ...more });
export const rule = (x, y, w, h, color = LINE) => ({ ...plain, type: 'line', x, y, width: w, height: h, points: [[0, 0], [w, h]], strokeColor: color });

/** Text is measured as it is made, so its typeface has to be there first. */
export const fontReady = () => document.fonts.load('16px Nunito').catch(() => {});
export const make = (skeletons) => convertToExcalidrawElements(skeletons, { regenerateIds: false });

/** The group a piece belongs to: the innermost, as someone may have grouped the whole thing with something else. */
export const groupOf = (e) => e?.groupIds?.[0];
export const pieces = (api, group) => api.getSceneElements().filter((e) => groupOf(e) === group);
export const textIn = (all, box) => all.find((e) => e.type === 'text' && e.containerId === box.id);

const KEEP = ['x', 'y', 'width', 'height', 'angle', 'points', 'text', 'originalText', 'fontSize', 'textAlign', 'verticalAlign', 'containerId', 'boundElements', 'backgroundColor', 'strokeColor', 'roundness', 'customData'];
const bump = (e, more) => ({ ...e, ...more, version: e.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() });

/** Swaps the pieces of one table or schedule for `next`, in drawing order. Pieces with a known id are changed, not replaced. */
export function put(api, group, next, { select, undo = true } = {}) {
  const old = new Map(pieces(api, group).map((e) => [e.id, e])), any = [...old.values()][0];
  const groupIds = any?.groupIds ?? [group], frameId = any?.frameId ?? null;
  const done = next.map((n) => {
    const was = old.get(n.id);
    if (!was) return { ...n, groupIds, frameId, index: null };
    const now = Object.fromEntries(KEEP.filter((k) => k in n).map((k) => [k, n[k]]));
    now.boundElements = [...(n.boundElements ?? []), ...(was.boundElements ?? []).filter((b) => b.type !== 'text')]; // arrows stay attached
    if (!now.boundElements.length) now.boundElements = was.boundElements?.length ? [] : was.boundElements;
    return Object.entries(now).some(([k, v]) => JSON.stringify(v) !== JSON.stringify(was[k])) ? bump(was, now) : was;
  });
  const ids = new Set(done.map((e) => e.id)), all = api.getSceneElementsIncludingDeleted(), gone = [...old.values()].filter((e) => !ids.has(e.id)).map((e) => bump(e, { isDeleted: true }));
  if (!gone.length && done.every((e) => old.get(e.id) === e)) return false;
  const start = all.findIndex((e) => old.has(e.id)), rest = (list) => list.filter((e) => !old.has(e.id));
  const elements = start < 0 ? [...all, ...done] : [...rest(all.slice(0, start)), ...done, ...gone, ...rest(all.slice(start))];
  api.updateScene({ elements, captureUpdate: undo ? CaptureUpdateAction.IMMEDIATELY : CaptureUpdateAction.NEVER,
    ...(select ? { appState: { selectedElementIds: Object.fromEntries(done.filter((e) => !e.containerId).map((e) => [e.id, true])), selectedGroupIds: { [group]: true }, editingGroupId: null } } : {}) });
  return true;
}

/**
 * What to save after editing `was` into `mine` while the board moved on to `now`:
 * only what this person changed. Lists are of { id, ... }, in order.
 */
export function merge(was, mine, now) {
  const by = (list) => new Map(list.map((e) => [e.id, e])), w = by(was), n = by(now), m = by(mine);
  const out = mine.filter((e) => n.has(e.id) || !w.has(e.id)).map((e) => {
    const old = w.get(e.id), cur = n.get(e.id);
    return old && cur ? { ...cur, ...Object.fromEntries(Object.entries(e).filter(([k, v]) => v !== old[k])) } : e;
  });
  now.forEach((e, i) => { if (!w.has(e.id) && !m.has(e.id)) out.splice(out.findIndex((o) => o.id === now[i - 1]?.id) + 1, 0, e); }); // rows someone else added
  return out;
}

// The style panel covers the left of a wide screen once something is selected.
const room = ({ width, height }) => ({ left: width > 729 ? 240 : 12, top: 80, right: width - 24, bottom: height - (width > 729 ? 130 : 190) });

/** Where something new of this size goes: the middle of what can be seen. */
export function middle(api, w, h) {
  const app = api.getAppState(), { left, right, top, bottom } = room(app), z = app.zoom.value;
  return [Math.round((left + right) / 2 / z - app.scrollX - w / 2), Math.round((top + bottom) / 2 / z - app.scrollY - h / 2)];
}
/** Zooms out if something new does not fit there. */
export function fits(api, group) {
  const app = api.getAppState(), { left, right, top, bottom } = room(app), [x1, y1, x2, y2] = getCommonBounds(pieces(api, group));
  const z = Math.max(0.1, Math.min((right - left) / (x2 - x1), (bottom - top) / (y2 - y1)));
  if (z < app.zoom.value) api.updateScene({ appState: { zoom: { value: z }, scrollX: (left + right) / 2 / z - (x1 + x2) / 2, scrollY: (top + bottom) / 2 / z - (y1 + y2) / 2 } });
}
