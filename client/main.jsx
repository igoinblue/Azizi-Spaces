import './style.css';
import './space.css';
import { createRoot } from 'react-dom/client';
import { api } from './api.js';
import { Account, Confirm, Forgot, Invite, Reset, Settings, SignIn, SignUp } from './account.jsx';
import { Teams } from './teams.jsx';
import { brand } from './brand.js';
import { Brand } from './kit.jsx';
import { current, undress, wear } from './look.js';
import { prefs } from './ui.js';

const root = createRoot(document.getElementById('app')), [, page = '', arg = '', sub = ''] = location.pathname.split('/');
document.title = brand.name;
if (page === 'b') for (const k of ['logo', 'primary', 'tint', 'ink', 'panel']) document.documentElement.style.setProperty(`--${k}`, brand[k]);

async function start() {
  const board = page === 'b' && /^[A-Za-z0-9]{22}$/.test(arg);
  if (board) window.EXCALIDRAW_ASSET_PATH = '/'; // must be set before Excalidraw loads
  else if (prefs.get('look', null)) wear(current()); // before anything shows
  let home;
  try { [home] = await Promise.all([api('GET', 'me'), board && import('./board.jsx')]); }
  catch (e) { return root.render(<main className="door"><h1>Could not load</h1><p>{e.message}</p><p><a href="">Try again</a></p></main>); }
  const { me, teams } = home;
  if (board) return (await import('./board.jsx')).openBoard(root, arg, home);
  undress();
  if (page === 'invite' && arg) return root.render(<Invite token={arg} home={home} />);
  if (page === 'reset' && arg) return root.render(<Reset token={arg} />);
  if (page === 'confirm' && arg) return root.render(<Confirm token={arg} home={home} />);
  if (page === 'forgot' && home.mail) return root.render(<Forgot />);
  if (!me) return root.render(page === 'signup' || home.first ? <SignUp home={home} /> : <SignIn home={home} board={/^[A-Za-z0-9]{22}$/.test(new URLSearchParams(location.search).get('board') ?? '') ? new URLSearchParams(location.search).get('board') : ''} />);
  wear(me.look);
  if (page === 'settings') return root.render(<Settings home={home} />);
  if (page === 'account') return root.render(<Account home={home} />);
  if (page === 't' && arg) return root.render(<Teams home={home} teamId={arg} view={['recent', 'starred', 'trash', 'members'].includes(sub) ? sub : 'all'} />);
  const last = teams.find((t) => t.id === prefs.get('team', null)) ?? teams[0];
  if (last) return location.replace(`/t/${last.id}`);
  root.render(<NoTeam me={me} />);
}
function NoTeam({ me }) {
  if (!me.addTeams) return <main className="door"><Brand /><h1>You are not in a team</h1><p>Ask a team admin or manager to invite you. When you open their invite, your boards show up here.</p><p><a href="/account">Your account</a></p></main>;
  return <main className="door"><h1>You are not in a team</h1><p>Open an invite link to join one, or start your own.</p>
    <form onSubmit={async (e) => { e.preventDefault(); const { id } = await api('POST', 'teams', { name: e.currentTarget.elements.name.value }); location.href = `/t/${id}`; }}><label className="field"><span>Team name</span><input id="name" required maxLength={60} /></label><button className="primary big">Create team</button></form></main>;
}
start();
