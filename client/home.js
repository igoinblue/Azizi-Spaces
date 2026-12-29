import { el, ask, toast, prefs } from './ui.js';

const recent = () => prefs.get('recent', []);
export const remember = (id, title) => prefs.set('recent', [{ id, title, at: Date.now() }, ...recent().filter((b) => b.id !== id)].slice(0, 60));
export const forget = (id) => prefs.set('recent', recent().filter((b) => b.id !== id));

/** Calls the API, asking for the create key once if this server wants one. */
async function api(method, path, body) {
  for (let tries = 0; tries < 3; tries++) {
    const res = await fetch(path, { method, headers: { 'content-type': 'application/json', 'x-create-key': encodeURIComponent(prefs.get('key', '')) }, body: body && JSON.stringify(body) });
    if (res.status !== 401) { if (!res.ok) throw new Error(`The server answered ${res.status}.`); return res.json(); }
    const key = await ask({ title: tries ? 'That key did not work' : 'Enter the create key', text: 'This server only lets people with the key add or delete boards.', input: '', ok: 'Continue', secret: true });
    if (key === null) return null;
    prefs.set('key', key);
  }
  throw new Error('That key did not work.');
}

async function createBoard(btn) {
  btn.disabled = true;
  try {
    const b = await api('POST', '/api/boards', { title: 'Untitled board' });
    if (b) { remember(b.id, b.title); location.href = `/b/${b.id}`; }
  } catch (e) { toast(`Could not create a board. ${e.message}`); }
  btn.disabled = false;
}

export function home(app = document.getElementById('app')) {
  document.title = 'Whiteboard';
  const list = recent();
  const when = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  app.replaceChildren(el('main', { class: 'home' },
    el('header', {}, el('h1', {}, 'Whiteboard'), el('button', { class: 'primary', onclick: (e) => createBoard(e.currentTarget) }, 'New board')),
    list.length ? el('ul', { class: 'boards' }, ...list.map((b) => el('li', {},
      el('a', { href: `/b/${b.id}` }, el('strong', {}, b.title), el('span', {}, `Opened ${when(b.at)}`)),
      el('button', { class: 'quiet', 'aria-label': `Remove ${b.title}`, onclick: () => removeBoard(b) }, 'Remove'))))
      : el('p', { class: 'empty' }, 'Boards you open show up here. Create one, then send its link to the people you want on it.')));
}

async function removeBoard(b) {
  const choice = await ask({ title: `Remove “${b.title}”?`, text: 'Taking it off this list keeps the board and its link. Deleting erases it for everyone, for good.', ok: 'Take off my list', danger: 'Delete for everyone' });
  if (choice === null) return;
  if (choice === 'danger') {
    try { if (!(await api('DELETE', `/api/boards/${b.id}`))) return; } catch (e) { return toast(`Could not delete it. ${e.message}`); }
  }
  forget(b.id); home();
}

