import { useEffect, useRef, useState } from 'react';
import { CaptureUpdateAction, convertToExcalidrawElements } from '@excalidraw/excalidraw';
import { fileId, ready, stickerOf, toDataURL } from './images.js';
import { middle } from './parts.js';
import { api as server } from './api.js';
import { toast } from './ui.js';

const files = import.meta.glob('./stickers/*.webp', { eager: true, query: '?url', import: 'default' });
// The pictures are made by art/stickers.mjs.
const SETS = [
  ['Reactions', { 'thumbs-up': 'Thumbs up', 'thumbs-down': 'Thumbs down', 'red-heart': 'Heart', 'clapping-hands': 'Applause', 'raising-hands': 'Hooray', fire: 'Fire', 'party-popper': 'Party', 'star-struck': 'Wow', 'face-with-tears-of-joy': 'Laughing', 'thinking-face': 'Thinking', 'hushed-face': 'Surprised', eyes: 'Eyes', rocket: 'Rocket', 'light-bulb': 'Idea', 'hundred-points': '100' }],
  ['Votes and status', { approved: 'Approved', changes: 'Needs changes', review: 'In review', hold: 'On hold', final: 'Final', urgent: 'Urgent', question: 'Question', discuss: 'Let’s talk', love: 'Love it', plus: 'Plus one', yes: 'Yes', no: 'No', first: 'First', second: 'Second', third: 'Third' }],
  ['Architecture and design', { north: 'North arrow', section: 'Section mark', revision: 'Revision', dimension: 'Dimension', plan: 'Floor plan', sun: 'Sun path', visit: 'Site visit', swatches: 'Materials', 'building-construction': 'Construction', 'house-with-garden': 'House', 'palm-tree': 'Palm tree', 'potted-plant': 'Plant', 'couch-and-lamp': 'Furniture', 'triangular-ruler': 'Set square', 'artist-palette': 'Colors' }],
].map(([title, names]) => [title, Object.entries(names).map(([id, name]) => ({ id, name, url: files[`./stickers/${id}.webp`] }))]);
const SIZE = 130; // on the screen, for a square one; others get the same area

/** Puts a sticker on the board as an image, in the middle of the screen or where it was dropped. */
async function put(api, { id, url }, at) {
  const res = await fetch(url); if (!res.ok) throw new Error('That sticker could not be loaded. Try again.');
  const blob = await res.blob(), bmp = await createImageBitmap(blob), file = await fileId(new File([blob], id, { type: blob.type }));
  ready.add(file); // already as light as it gets
  const app = api.getAppState(), z = app.zoom.value, k = SIZE / Math.sqrt(bmp.width * bmp.height) / z, width = bmp.width * k, height = bmp.height * k; bmp.close();
  let [x, y] = at ? [(at[0] - app.offsetLeft) / z - app.scrollX - width / 2, (at[1] - app.offsetTop) / z - app.scrollY - height / 2] : middle(api, width, height);
  const others = api.getSceneElements(), step = 26 / z;
  if (!at) while (others.some((e) => Math.hypot(e.x + e.width / 2 - x - width / 2, e.y + e.height / 2 - y - height / 2) < step / 2)) { x += step; y += step; }
  const [el] = convertToExcalidrawElements([{ type: 'image', x, y, width, height, fileId: file, status: 'pending', customData: { sticker: true } }]);
  api.setActiveTool({ type: 'selection' });
  api.updateScene({ elements: [...api.getSceneElementsIncludingDeleted(), el], appState: { selectedElementIds: { [el.id]: true }, selectedGroupIds: {}, editingGroupId: null }, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
  api.addFiles([{ id: file, mimeType: blob.type, dataURL: await toDataURL(blob), created: Date.now() }]);
}

/** A button beside the sticky notes, and the stickers above it. */
export const StickerButton = ({ open, toggle }) => (
  <button className="sticker" aria-label="Stickers" title="Stickers" aria-expanded={open} onClick={toggle}>
    <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M17 11V5.5A2.5 2.5 0 0 0 14.5 3h-9A2.5 2.5 0 0 0 3 5.5v9A2.5 2.5 0 0 0 5.5 17H11zM17 11h-3.5A2.5 2.5 0 0 0 11 13.5V17M7.3 7.5v.6M12.7 7.5v.6M7 11a3.6 3.6 0 0 0 3 1.5" /></svg>
  </button>
);

export function Stickers({ api, me, onClose }) {
  const [own, setOwn] = useState([]), [drag, setDrag] = useState(null), [busy, setBusy] = useState(false), box = useRef(null), dragged = useRef(false);
  const kept = (id) => ({ id, name: 'Your sticker', url: `/api/stickers/${id}` });
  useEffect(() => { if (me) server('GET', 'stickers').then((r) => setOwn(r.stickers.map(kept)), () => toast('Your own stickers could not be loaded.')); }, []);
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    const press = (e) => { if (!box.current?.contains(e.target) && !e.target.closest?.('.sticker')) onClose(); };
    addEventListener('keydown', key, true); addEventListener('pointerdown', press, true);
    return () => { removeEventListener('keydown', key, true); removeEventListener('pointerdown', press, true); };
  }, [onClose]);
  const place = async (s, at) => { try { await put(api, s, at); if (innerWidth < 1000) onClose(); } catch (e) { toast(e.message); } };
  const add = () => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
    input.onchange = async () => {
      setBusy(true);
      try {
        const small = await stickerOf(input.files[0]), id = await fileId(small);
        if (me) {
          const res = await fetch(`/api/stickers/${id}`, { method: 'PUT', headers: { 'content-type': small.type }, body: small });
          if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'The sticker could not be saved. Try again.');
        }
        setOwn((o) => [me ? kept(id) : { id, name: 'Your sticker', url: URL.createObjectURL(small) }, ...o.filter((s) => s.id !== id)]);
        box.current?.scrollTo({ top: 0 }); toast(me ? 'Added to your stickers.' : 'Added. Sign in to keep your stickers for other boards.');
      } catch (e) { toast(e.message); } finally { setBusy(false); }
    };
    input.click();
  };
  const remove = async (s) => { try { if (me) await server('DELETE', `stickers/${s.id}`); setOwn((o) => o.filter((x) => x !== s)); } catch (e) { toast(e.message); } };
  const tile = (s, mine) => (
    <li key={s.id}>
      <button aria-label={s.name} title={s.name} onClick={() => { if (dragged.current) dragged.current = false; else place(s); }}
        onPointerDown={(e) => { dragged.current = false; if (e.button || e.pointerType === 'touch') return; e.currentTarget.setPointerCapture(e.pointerId); setDrag({ s, x: e.clientX, y: e.clientY, on: false }); }}
        onPointerMove={(e) => { if (drag && (drag.on || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6)) { dragged.current = true; setDrag({ ...drag, x: e.clientX, y: e.clientY, on: true }); } }}
        onPointerCancel={() => setDrag(null)}
        onPointerUp={(e) => { if (drag?.on && !box.current.contains(document.elementFromPoint(e.clientX, e.clientY))) place(s, [e.clientX, e.clientY]); setDrag(null); }}>
        <img src={s.url} alt="" draggable={false} loading="lazy" />
      </button>
      {mine && <button className="drop" aria-label="Remove from your stickers" title="Remove from your stickers" onClick={() => remove(s)}>×</button>}
    </li>);
  return (
    <section ref={box} className="stickers" aria-label="Stickers" onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); /* or Excalidraw acts on what is selected */ }}>
      <div className="head"><h2>Stickers</h2><button className="line" disabled={busy} onClick={add}>{busy ? 'Adding…' : 'Add your own'}</button><button className="quiet x" aria-label="Close" onClick={onClose}>×</button></div>
      {own.length > 0 && <><h3>Yours</h3><ul>{own.map((s) => tile(s, true))}</ul></>}
      {SETS.map(([title, list]) => <div key={title}><h3>{title}</h3><ul>{list.map((s) => tile(s))}</ul></div>)}
      {drag?.on && <img className="held" src={drag.s.url} alt="" style={{ left: drag.x, top: drag.y }} />}
    </section>
  );
}
