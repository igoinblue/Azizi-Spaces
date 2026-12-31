import { useEffect, useState } from 'react';
import { Dialog } from './kit.jsx';
import { kindOf } from './tools.jsx';

// "Info" in Excalidraw's right-click menu, which a long press opens on a phone (see "spots" in vite.config.js).
let show = null;
export const showInfo = (f) => { show = f; return () => { show = null; }; };
window.infoItem = {
  name: 'info', words: 'Info', predicate: () => Boolean(show),
  perform: (_, app) => { show?.(Object.keys(app.selectedElementIds).filter((id) => app.selectedElementIds[id])); return false; },
};

const NAMES = { image: 'Photo', text: 'Text', frame: 'Frame', arrow: 'Arrow', line: 'Line', freedraw: 'Drawing', embeddable: 'Embed', rectangle: 'Shape', diamond: 'Shape', ellipse: 'Shape' };
const nameOf = (e) => (e.customData?.sticker ? 'Sticker' : e.customData?.note ? 'Sticky note' : { table: 'Table', plan: 'Schedule' }[kindOf(e)] ?? NAMES[e.type]);
const day = (t) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const size = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);

/** Who made what is selected and who changed it last. */
export function Info({ api, sync, ids, onClose }) {
  const [it] = useState(() => {
    const all = api.getSceneElements(), chosen = all.filter((e) => ids.includes(e.id)), inside = all.filter((e) => e.containerId && ids.includes(e.containerId) && !ids.includes(e.id)); // the text in a note belongs to it
    const things = chosen.filter((e) => !e.containerId || !ids.includes(e.containerId)), count = new Set(things.map((e) => e.groupIds.at(-1) ?? e.id)).size, one = count === 1;
    const kinds = new Set(things.map(nameOf));
    return { ids: [...chosen, ...inside].map((e) => e.id), title: !one ? `${count} items` : kinds.size === 1 && (things.length === 1 || kindOf(things[0])) ? [...kinds][0] : 'Group', one, file: things.length === 1 && things[0].type === 'image' ? things[0].fileId : undefined, sticker: things[0]?.customData?.sticker };
  });
  const [m, setM] = useState(null), [error, setError] = useState('');
  useEffect(() => { let on = true; sync.info(it.ids, it.file).then((r) => on && setM(r), (e) => on && setError(e.message)); return () => { on = false; }; }, []);
  const row = (what, at, by) => <div><dt>{what}</dt><dd>{by && <strong>{by}</strong>}<span>{at}</span></dd></div>;
  const file = !it.sticker && m?.file;
  return (
    <Dialog title={it.title} onClose={onClose}>
      {error ? <p className="err" role="alert">{error}</p> : !m ? <p role="status">Loading…</p> : !m.found ? <p>There is nothing recorded about this yet.</p> : (
        <dl className="info">
          {m.made ? row(it.one ? 'Created by' : 'First created by', day(m.made.at), m.made.by) : row('Created by', 'Not recorded. Added before the board kept track of this.')}
          {!m.made && file && row('Photo added', day(file.added))}
          {m.edited ? row('Last edited by', m.edited.by ? day(m.edited.at) : `${day(m.edited.at)}. Who was not recorded.`, m.edited.by) : row('Last edited by', 'Not edited since')}
          {file?.name && row('File', `${file.name}, ${size(file.size)}`)}
        </dl>)}
    </Dialog>
  );
}
