import './dots.js';
import './frames.js';
import './wheel.js';
import { Info, showInfo } from './info.jsx';
import { StickerButton, Stickers } from './stickers.jsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Excalidraw, MainMenu, Footer, convertToExcalidrawElements, CaptureUpdateAction, FONT_FAMILY } from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import { Sync } from './sync.js';
import { brand } from './brand.js';
import { Brand, Logo } from './kit.jsx';
import { Share } from './share.jsx';
import { fileId } from './images.js';
import { FramePanel, ImagePanel, PlanEditor, Popup, TableEditor, TableHandles, useParts } from './tools.jsx';
import { ask, prefs } from './ui.js';

const NOTES = [['Yellow', '#ffe27a'], ['Orange', '#ffc08a'], ['Pink', '#ffb3c7'], ['Purple', '#d5c2ff'], ['Blue', '#afd7ff'], ['Green', '#c9ec9a']];
// Clean lines and a plain typeface by default. The hand-drawn look is still in the style panel.
const START = { appState: { currentItemRoughness: 0, currentItemFontFamily: FONT_FAMILY.Nunito, currentItemStrokeColor: '#1e1e1e', viewBackgroundColor: '#f5f6f6' } };

// The same breakpoint Excalidraw uses. Its phone layout has no footer or room
// beside the tools, so notes float above the bottom bar and Share is in the menu.
const phoneQuery = matchMedia('(max-width: 729px), (max-height: 499px) and (max-width: 999px)');
function usePhone() {
  const [phone, set] = useState(phoneQuery.matches);
  useEffect(() => { const f = () => set(phoneQuery.matches); phoneQuery.addEventListener('change', f); return () => phoneQuery.removeEventListener('change', f); }, []);
  return phone;
}

function NotePicker({ picked, pick, phone, children }) {
  return (
    <div className={`notes${phone ? ' phone' : ''}`} role="toolbar" aria-label="Sticky notes and stickers">
      {NOTES.map(([label, color]) => (
        <button key={color} style={{ background: color }} aria-label={`${label} sticky note`} title={`${label} sticky note${color === (picked || NOTES[0][1]) ? ' (N)' : ''}`} aria-pressed={picked === color} onClick={() => pick(picked === color ? null : color)} />
      ))}
      {children}
    </div>
  );
}

function Title({ title, onRename, fixed }) {
  const [text, setText] = useState(title), box = useRef(null);
  useEffect(() => { if (document.activeElement !== box.current) setText(title); }, [title]);
  return <input ref={box} id="board-name" aria-label="Board name" maxLength={80} readOnly={fixed} value={text} onChange={(e) => setText(e.target.value)}
    onBlur={() => { const t = text.trim() || 'Untitled board'; setText(t); if (!fixed && t !== title) onRename(t); }}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }} />;
}

function Board({ id, home }) {
  const [state, setState] = useState({ status: 'connecting', role: 'view', title: '', people: 1 });
  const [api, setApi] = useState(null), [sharing, setSharing] = useState(false), share = () => setSharing(true);
  const me = home.me, viewing = state.role === 'view';
  const [note, setNote] = useState(null), phone = usePhone();
  const [stickers, setStickers] = useState(false), closeStickers = useCallback(() => setStickers(false), []), sticker = <StickerButton open={stickers} toggle={() => setStickers(!stickers)} />;
  const [about, setAbout] = useState(null); useEffect(() => showInfo(viewing && !me ? null : setAbout), [viewing, me]);
  const lastNote = useRef(NOTES[0][1]);
  const sync = useMemo(() => {
    let name = me?.name ?? prefs.get('name', '');
    if (!name) { name = `Guest ${Math.floor(Math.random() * 90 + 10)}`; prefs.set('name', name); }
    return new Sync({ url: `${location.origin.replace(/^http/, 'ws')}/api/boards/${id}/ws`, filesUrl: `/api/boards/${id}/files`, name, onState: setState });
  }, [id]);
  const started = useRef(false);
  useEffect(() => {
    if (!api || started.current) return;
    started.current = true; window.board = { sync, api }; sync.start(api);
  }, [api, sync]);
  useEffect(() => { if (state.title) { document.title = `${state.title} · ${brand.name}`; } }, [state.title]);

  const pick = (color) => {
    setNote(color);
    if (color) { lastNote.current = color; api.setActiveTool({ type: 'custom', customType: 'note' }); } else api.setActiveTool({ type: 'selection' });
  };
  useEffect(() => {
    if (!api || viewing) return;
    const key = (e) => {
      if (e.key.toLowerCase() !== 'n' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || document.querySelector('dialog[open], .excalidraw .Modal')) return;
      e.preventDefault(); e.stopPropagation(); pick(lastNote.current);
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [api, viewing]);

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

  const { parts, watch, press, showLocked, editing, setEditing } = useParts(api, viewing);

  const rename = async () => {
    const n = await ask({ title: 'Your name', text: 'Shown beside your cursor on every board.', input: sync.name, ok: 'Save' });
    if (n) { prefs.set('name', n.slice(0, 40)); sync.setName(n.slice(0, 40)); }
  };
  const words = { connecting: 'Opening…', live: state.dirty ? 'Saving…' : state.photos ? 'Saving photo…' : 'Saved', offline: state.dirty ? 'Offline. Keep this tab open' : 'Reconnecting…' }[state.status];

  const end = {
    missing: ['This board does not exist', 'It may have been deleted, or part of the link is missing.'],
    full: ['This board is full', 'Fifty people are already here. Try again when someone leaves.'],
    denied: ['You do not have access', `Ask the board’s owner to share it with you. You are signed in as ${me?.email}.`],
    signin: ['Sign in to open this board', 'It is shared only with certain people.'],
  }[state.status];
  if (end) return <div className="gone"><Brand /><h1>{end[0]}</h1><p>{end[1]}</p>{state.status === 'signin' ? <a href={`/signin?board=${id}`}>Sign in</a> : <a href="/">Go to your boards</a>}</div>;
  return (
    <div className="canvas">
      <Excalidraw excalidrawAPI={setApi} initialData={START} isCollaborating={state.people > 1} viewModeEnabled={state.status === 'connecting' || viewing}
        handleKeyboardGlobally autoFocus aiEnabled={false} generateIdForFile={fileId} name={`${state.title || 'Board'} - ${brand.name}`}
        UIOptions={{ canvasActions: { loadScene: true, saveToActiveFile: false } }}
        onChange={(_, app) => { sync.changed(); watch(app); if (note && app.activeTool.type !== 'custom') setNote(null); }}
        onPointerUpdate={(p) => sync.pointer(p)} onPointerDown={(tool, down) => { press(tool, down); place(tool, down); }}
        renderTopRightUI={() => (phone ? null :
          <div className="top">
            <a className="logo" href="/" aria-label={brand.name} title={brand.name}><Logo /><Logo bars /></a>
            <span className={`state${state.status === 'offline' ? ' bad' : ''}`} role="status">{viewing && state.status === 'live' ? 'View only' : words}</span>
            <Title fixed={viewing} title={state.title} onRename={(t) => sync.setTitle(t)} />
            <button className="share" onClick={share}>Share</button>
          </div>
        )}>
        <MainMenu>
          <MainMenu.Item onSelect={() => { location.href = '/'; }}>{me ? 'All boards' : 'Sign in'}</MainMenu.Item>
          {phone && <MainMenu.Item onSelect={share}>Share</MainMenu.Item>}
          {!me && <MainMenu.Item onSelect={rename}>Your name</MainMenu.Item>}
          <MainMenu.Separator />
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.Export />
          {!viewing && <MainMenu.DefaultItems.LoadScene />}
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.Help />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ToggleTheme />
          {!viewing && <MainMenu.DefaultItems.ChangeCanvasBackground />}
        </MainMenu>
        {!phone && !viewing && <Footer><NotePicker picked={note} pick={pick}>{sticker}</NotePicker></Footer>}
      </Excalidraw>
      {phone && api && !viewing && <NotePicker picked={note} pick={pick} phone>{sticker}</NotePicker>}
      {stickers && api && !viewing && <Stickers api={api} me={me} onClose={closeStickers} />}
      {phone && state.status === 'offline' && <div className="notes phone warn" role="status">{words}</div>}
      {parts?.lines && !viewing && !editing && <TableHandles key={parts.group} api={api} group={parts.group} lines={parts.lines} />}
      {parts?.kind === 'image' && !viewing && <Popup box={parts.box} phone={phone}><ImagePanel api={api} sync={sync} {...parts} showLocked={showLocked} onInfo={setAbout} name={state.title || 'Board'} /></Popup>}
      {parts && parts.kind !== 'image' && !viewing && !editing && (
        <div className={`parts${phone ? ' phone' : ''}`}>
          {parts.kind === 'frame' ? <FramePanel key={parts.ids.join()} api={api} {...parts} />
            : <><button onClick={() => setEditing({ kind: parts.kind, group: parts.group })}>{parts.kind === 'table' ? 'Edit table' : 'Edit schedule'}</button><button onClick={() => setAbout(api.getSceneElements().filter((e) => e.groupIds.includes(parts.group)).map((e) => e.id))}>Info</button></>}
        </div>)}
      {editing?.kind === 'table' && !viewing && <TableEditor api={api} group={editing.group} onClose={() => setEditing(null)} />}
      {editing?.kind === 'plan' && !viewing && <PlanEditor api={api} group={editing.group} onClose={() => setEditing(null)} />}
      {about && <Info api={api} sync={sync} ids={about} onClose={() => setAbout(null)} />}
      {sharing && <Share id={id} home={home} onClose={() => setSharing(false)} />}
    </div>
  );
}

export function openBoard(root, id, home) { root.render(<Board id={id} home={home} />); }
