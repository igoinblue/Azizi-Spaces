import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Icon } from './icons.jsx';
import { Avatar, Brand } from './kit.jsx';
import { ask, prefs, toast } from './ui.js';

export const VIEWS = [['all', 'All boards'], ['recent', 'Recent'], ['starred', 'Starred'], ['trash', 'Trash']];
const ICONS = { all: 'boards', recent: 'recent', starred: 'starred', trash: 'trash' };

/** The side bar and the page beside it. `team` is the one on screen; other pages show the last one. */
export function Shell({ home, view, teamId, name, rename, children }) {
  const at = home.teams.find((t) => t.id === (teamId ?? prefs.get('team', null))) ?? home.teams[0], id = teamId ?? at?.id;
  const newTeam = async () => { const title = await ask({ title: 'Name the new team', input: '', ok: 'Create team' }); if (title) try { location.href = `/t/${(await api('POST', 'teams', { name: title })).id}`; } catch (e) { toast(e.message); } };
  const link = (v, href, label, icon) => <a key={v} href={href} aria-current={view === v ? 'page' : undefined}><Icon name={icon} /><span>{label}</span></a>;
  return (
    <div className="shell">
      <nav className="side" aria-label="Team">
        <Brand />
        {id && <Switch home={home} teamId={id} name={name} newTeam={newTeam} />}
        {rename && <button className="rename" onClick={rename}>Rename team</button>}
        {id && <div className="links">{VIEWS.map(([v, l]) => link(v, `/t/${id}${v === 'all' ? '' : `/${v}`}`, l, ICONS[v]))}{link('members', `/t/${id}/members`, 'Members', 'members')}</div>}
        <div className="links last">{link('settings', '/settings', 'Settings', 'settings')}<a className="me" href="/account" aria-current={view === 'account' ? 'page' : undefined} aria-label={`Your account, ${home.me.name}`}><Avatar name={home.me.name} /><span>{home.me.name}</span></a></div>
      </nav>
      <main className="main">{children}</main>
    </div>
  );
}

const Badge = ({ org, name }) => (org ? <span className="badge org"><Icon name="org" /></span> : <span className="badge" aria-hidden="true">{[...name][0]?.toUpperCase()}</span>);

/** Picks a team. The organization, if there is one, comes first and looks different. */
function Switch({ home, teamId, name, newTeam }) {
  const [open, setOpen] = useState(false), box = useRef(null), org = home.org?.id, named = (t) => (t.id === teamId && name ? name : t.name);
  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const key = (e) => {
      if (e.key === 'Escape') { setOpen(false); box.current.querySelector('#team').focus(); }
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!step) return;
      const all = [...box.current.querySelectorAll('.teams a, .teams button')], at = all.indexOf(document.activeElement); e.preventDefault(); all[at < 0 ? 0 : (at + step + all.length) % all.length].focus();
    };
    addEventListener('pointerdown', away); addEventListener('focusin', away); addEventListener('keydown', key);
    return () => { removeEventListener('pointerdown', away); removeEventListener('focusin', away); removeEventListener('keydown', key); };
  }, [open]);
  const here = home.teams.find((t) => t.id === teamId), item = (t) => <a key={t.id} href={`/t/${t.id}`} className={t.id === org ? 'org' : ''} aria-current={t.id === teamId ? 'true' : undefined}><Badge org={t.id === org} name={named(t)} /><span>{named(t)}{t.id === org && <small>Organization</small>}</span></a>;
  return (
    <div className="switch" ref={box}><span id="teamlabel">{teamId === org ? 'Organization' : 'Team'}</span>
      <button id="team" className={teamId === org ? 'org' : ''} aria-expanded={open} aria-labelledby="teamlabel team" onClick={() => setOpen(!open)}>{here && <><Badge org={teamId === org} name={named(here)} /><span>{named(here)}</span></>}<Icon name="down" /></button>
      {open && <div className="teams">{home.teams.filter((t) => t.id === org).map(item)}{org && home.teams.length > 1 && <p>Teams</p>}{home.teams.filter((t) => t.id !== org).map(item)}{home.me.addTeams && <button onClick={() => { setOpen(false); newTeam(); }}>New team…</button>}</div>}
    </div>
  );
}

