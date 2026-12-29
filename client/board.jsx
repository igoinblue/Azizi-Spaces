import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Excalidraw, MainMenu, Footer, convertToExcalidrawElements, CaptureUpdateAction, FONT_FAMILY } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { Sync } from './sync.js';
import { ask, toast, prefs } from './ui.js';

const NOTES = [['Yellow', '#ffe27a'], ['Orange', '#ffc08a'], ['Pink', '#ffb3c7'], ['Purple', '#d5c2ff'], ['Blue', '#afd7ff'], ['Green', '#c9ec9a']];
// Clean lines and a plain typeface by default. The hand-drawn look is still in the style panel.
const START = { appState: { currentItemRoughness: 0, currentItemFontFamily: FONT_FAMILY.Nunito, currentItemStrokeColor: '#1e1e1e', viewBackgroundColor: '#f5f6f6' } };

async function share() {
  try { await navigator.clipboard.writeText(location.href); toast('Link copied. Anyone who has it can edit this board.'); }
  catch { ask({ title: 'Copy this link', text: 'Anyone who has it can edit this board.', input: location.href, ok: 'Done' }); }
}

// The same breakpoint Excalidraw uses. Its phone layout has no footer or room
// beside the tools, so notes float above the bottom bar and Share is in the menu.
const phoneQuery = matchMedia('(max-width: 729px), (max-height: 499px) and (max-width: 999px)');
function usePhone() {
  const [phone, set] = useState(phoneQuery.matches);
  useEffect(() => { const f = () => set(phoneQuery.matches); phoneQuery.addEventListener('change', f); return () => phoneQuery.removeEventListener('change', f); }, []);
  return phone;
}

function NotePicker({ picked, pick, phone }) {
  return (
    <div className={`notes${phone ? ' phone' : ''}`} role="toolbar" aria-label="Sticky notes">
      {NOTES.map(([label, color]) => (
        <button key={color} style={{ background: color }} aria-label={`${label} sticky note`} title={`${label} sticky note${color === (picked || NOTES[0][1]) ? ' (N)' : ''}`} aria-pressed={picked === color} onClick={() => pick(picked === color ? null : color)} />
      ))}
    </div>
  );
}

function Title({ title, onRename }) {
  const [text, setText] = useState(title), box = useRef(null);
  useEffect(() => { if (document.activeElement !== box.current) setText(title); }, [title]);
  return <input ref={box} id="board-name" aria-label="Board name" maxLength={80} value={text} onChange={(e) => setText(e.target.value)}
    onBlur={() => { const t = text.trim() || 'Untitled board'; setText(t); if (t !== title) onRename(t); }}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }} />;
}

function Board({ id, remember, forget }) {
  const [state, setState] = useState({ status: 'connecting', title: '', people: 1 });
  const [api, setApi] = useState(null);
  const [note, setNote] = useState(null), phone = usePhone();
  const lastNote = useRef(NOTES[0][1]);
  const sync = useMemo(() => {
    let name = prefs.get('name', '');
    if (!name) { name = `Guest ${Math.floor(Math.random() * 90 + 10)}`; prefs.set('name', name); }
    return new Sync({ url: `${location.origin.replace(/^http/, 'ws')}/api/boards/${id}/ws`, filesUrl: `/api/boards/${id}/files`, name, onState: setState });
  }, [id]);
  const started = useRef(false);
  useEffect(() => {
    if (!api || started.current) return;
    started.current = true; window.board = { sync, api }; sync.start(api);
  }, [api, sync]);
  useEffect(() => { if (state.title) { document.title = `${state.title} · Whiteboard`; remember(id, state.title); } }, [state.title]);
  useEffect(() => { if (state.status === 'missing') forget(id); }, [state.status]);

  const pick = (color) => {
    setNote(color);
    if (color) { lastNote.current = color; api.setActiveTool({ type: 'custom', customType: 'note' }); } else api.setActiveTool({ type: 'selection' });
  };
  useEffect(() => {
    if (!api) return;
    const key = (e) => {
      if (e.key.toLowerCase() !== 'n' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || document.querySelector('dialog[open], .excalidraw .Modal')) return;
      e.preventDefault(); e.stopPropagation(); pick(lastNote.current);
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [api]);

  const place = (tool, down) => {
    if (tool.type !== 'custom' || tool.customType !== 'note') return;
    const color = lastNote.current, size = 200, { x, y } = down.origin;
    const [el] = convertToExcalidrawElements([{ type: 'rectangle', x: x - size / 2, y: y - size / 2, width: size, height: size, backgroundColor: color, strokeColor: 'transparent', fillStyle: 'solid', roughness: 0, roundness: null, customData: { note: true } }]);
    // After Excalidraw has finished with this click, select the note and start typing in it.
    addEventListener('pointerup', () => setTimeout(() => {
      api.updateScene({ elements: [...api.getSceneElementsIncludingDeleted(), el], appState: { selectedElementIds: { [el.id]: true } }, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
      api.setActiveTool({ type: 'selection' }); setNote(null);
      api.updateScene({ appState: { selectedElementIds: { [el.id]: true } } });
      setTimeout(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })), 30);
    }), { once: true });
  };

  const rename = async () => {
    const n = await ask({ title: 'Your name', text: 'Shown beside your cursor on every board.', input: sync.name, ok: 'Save' });
    if (n) { prefs.set('name', n.slice(0, 40)); sync.setName(n.slice(0, 40)); }
  };
  const words = { connecting: 'Opening…', live: state.dirty ? 'Saving…' : 'Saved', offline: state.dirty ? 'Offline. Keep this tab open' : 'Reconnecting…' }[state.status];

  if (state.status === 'missing' || state.status === 'full') {
    const gone = state.status === 'missing';
    return <div className="gone"><h1>{gone ? 'This board does not exist' : 'This board is full'}</h1><p>{gone ? 'It may have been deleted, or part of the link is missing.' : 'Fifty people are already here. Try again when someone leaves.'}</p><a href="/">Go to your boards</a></div>;
  }
  return (
    <div className="canvas">
      <Excalidraw excalidrawAPI={setApi} initialData={START} isCollaborating={state.people > 1} viewModeEnabled={state.status === 'connecting'}
        handleKeyboardGlobally autoFocus aiEnabled={false} name={state.title || 'Board'}
        UIOptions={{ canvasActions: { loadScene: true, saveToActiveFile: false } }}
        onChange={(_, app) => { sync.changed(); if (note && app.activeTool.type !== 'custom') setNote(null); }}
        onPointerUpdate={(p) => sync.pointer(p)} onPointerDown={place}
        renderTopRightUI={() => (phone ? null :
          <div className="top">
            <span className={`state${state.status === 'offline' ? ' bad' : ''}`} role="status">{words}</span>
            <Title title={state.title} onRename={(t) => sync.setTitle(t)} />
            <button className="share" onClick={share}>Share</button>
          </div>
        )}>
        <MainMenu>
          <MainMenu.Item onSelect={() => { location.href = '/'; }}>All boards</MainMenu.Item>
          {phone && <MainMenu.Item onSelect={share}>Share</MainMenu.Item>}
          <MainMenu.Item onSelect={rename}>Your name</MainMenu.Item>
          <MainMenu.Separator />
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.Export />
          <MainMenu.DefaultItems.LoadScene />
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.Help />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ToggleTheme />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
        </MainMenu>
        {!phone && <Footer><NotePicker picked={note} pick={pick} /></Footer>}
      </Excalidraw>
      {phone && api && <NotePicker picked={note} pick={pick} phone />}
      {phone && state.status === 'offline' && <div className="notes phone warn" role="status">{words}</div>}
    </div>
  );
}

export function openBoard(root, id, hooks) { createRoot(root).render(<Board id={id} {...hooks} />); }
