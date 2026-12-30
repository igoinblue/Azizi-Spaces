import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { Avatar, Brand, CopyLink, Dialog, useAction, when } from './kit.jsx';
import { coverOf } from './images.js';
import { ask, prefs, toast } from './ui.js';

const ROLES = [['member', 'Member'], ['manager', 'Manager'], ['admin', 'Admin']];
const roleName = (role) => ROLES.find(([r]) => r === role)[1];
const VIEWS = [['all', 'All boards'], ['recent', 'Recent'], ['starred', 'Starred'], ['trash', 'Trash']];
// How the list can be sorted, and the date each way shows.
const SORTS = [['updated', 'Last updated', 'Last edited'], ['opened', 'Last opened', 'Last opened'], ['title', 'Name', 'Last edited'], ['created', 'Date created', 'Created']];
const access = (b) => (b.link !== 'none' ? 'Anyone with the link' : b.team !== 'none' ? (b.team === 'view' ? 'Team can view' : 'Team can edit') : 'Private');

export function Teams({ home, teamId, view }) {
  const [team, setTeam] = useState(null), [bad, setBad] = useState(''), [find, setFind] = useState(''), [menu, setMenu] = useState(null), [sort, setSort] = useState(() => SORTS.find(([k]) => k === prefs.get('sort', null)) ?? SORTS[0]), { busy, run, error } = useAction();
  const load = useCallback(() => api('GET', `teams/${teamId}`).then(setTeam, (e) => setBad(e.message)), [teamId]);
  useEffect(() => { prefs.set('team', teamId); load(); const f = () => document.visibilityState === 'visible' && load(); document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f); }, [load]);
  useEffect(() => { if (!menu) return; const f = (e) => { if (!e.target.closest?.('.menuwrap') || e.key === 'Escape') setMenu(null); }; addEventListener('pointerdown', f); addEventListener('keydown', f); return () => { removeEventListener('pointerdown', f); removeEventListener('keydown', f); }; }, [menu]);
  useEffect(() => { if (error) toast(error); }, [error]);

  const boards = useMemo(() => {
    const q = find.trim().toLowerCase();
    return (team?.boards ?? []).filter((b) => (view === 'trash' ? b.trashed : !b.trashed) && (view !== 'starred' || b.star) && (view !== 'recent' || b.opened) && (!q || b.title.toLowerCase().includes(q) || b.owner.toLowerCase().includes(q)))
      .sort((a, b) => (view === 'recent' ? b.opened - a.opened : view === 'trash' ? b.trashed - a.trashed
        : sort[0] === 'title' ? a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }) || b.updated - a.updated : (b[sort[0]] || 0) - (a[sort[0]] || 0) || b.updated - a.updated));
  }, [team, find, view, sort]);

  const act = (f, done) => { setMenu(null); return run(async () => { await f(); if (done) toast(done); await load(); }); };
  const setCover = (b, body) => act(async () => { const res = await fetch(`/api/boards/${b.id}/cover`, body ? { method: 'PUT', headers: { 'content-type': body.type }, body } : { method: 'DELETE' }); if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'The photo could not be saved. Try again.'); }, body ? 'Photo saved.' : 'Photo removed.');
  const pickCover = (b) => {
    setMenu(null); const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
    input.onchange = async () => { try { setCover(b, await coverOf(input.files[0])); } catch (e) { toast(e.message); } }; input.click();
  };
  const create = (kind) => run(async () => { const { id } = await api('POST', `teams/${teamId}/boards`, { access: kind }); location.href = `/b/${id}`; });
  const newTeam = async () => { const name = await ask({ title: 'Name the new team', input: '', ok: 'Create team' }); if (name) run(async () => { location.href = `/t/${(await api('POST', 'teams', { name })).id}`; }); };
  const renameTeam = async () => { const name = await newName(team); if (name) act(() => api('PATCH', `teams/${teamId}`, { name }), 'Team renamed.'); };
  const rename = async (b) => { setMenu(null); const title = await ask({ title: 'Rename board', input: b.title, ok: 'Rename' }); if (title) act(() => api('PATCH', `boards/${b.id}`, { title })); };
  const erase = async (b) => { setMenu(null); if (await ask({ title: `Delete “${b.title}” forever?`, text: 'Its contents and images are erased. This cannot be undone.', ok: 'Delete forever' })) act(() => api('DELETE', `boards/${b.id}`), 'Board deleted.'); };
  const move = (b, to) => { setMenu(null); return run(async () => {
    const { takes } = await api('PATCH', `boards/${b.id}`, { team: to.id }) ?? {};
    if (takes) { if (!(await ask({ title: `Move “${b.title}” to ${to.name}?`, text: `${takes} owns this board but is not in ${to.name}. You become its owner, and ${takes} can no longer open it unless it is shared by link.`, ok: 'Move board' }))) return; await api('PATCH', `boards/${b.id}`, { team: to.id, take: true }); }
    toast(`Moved to ${to.name}.`); await load();
  }); };

  const runs = home.me.owner, others = home.teams.filter((t) => t.id !== teamId), dated = ['recent', 'trash'].includes(view) ? SORTS[0] : sort, day = (b) => when(b[dated[0] === 'title' ? 'updated' : dated[0]]), here = view === 'members' ? 'Members' : VIEWS.find(([v]) => v === view)?.[1];
  const row = (b) => (
    <tr key={b.id}>
      <td className="star"><button className="quiet" aria-pressed={b.star} aria-label={b.star ? `Unstar ${b.title}` : `Star ${b.title}`} onClick={() => act(() => api('PATCH', `boards/${b.id}`, { star: !b.star }))} disabled={!!b.trashed}>{b.star ? '★' : '☆'}</button></td>
      <td className="name"><div className="titled"><Cover b={b} pick={!b.trashed && ['manage', 'edit'].includes(b.role) ? () => pickCover(b) : null} /><div>{b.trashed ? <strong>{b.title}</strong> : <a href={`/b/${b.id}`}>{b.title}</a>}<small>{b.mine ? 'You' : b.owner}, {day(b).toLowerCase()}</small></div></div></td>
      <td className="opt">{b.mine ? 'You' : b.owner}</td><td className="opt">{b.trashed ? `Deleted ${when(b.trashed).toLowerCase()}` : day(b)}</td><td className="opt">{access(b)}</td>
      <td className="menuwrap">{(b.trashed ? b.restore : runs || ['manage', 'edit'].includes(b.role)) && <button className="quiet" aria-label={`More for ${b.title}`} aria-expanded={menu === b.id} onClick={() => setMenu(menu === b.id ? null : b.id)}>•••</button>}
        {menu === b.id && <div className="menu">{b.trashed ? <><button onClick={() => act(() => api('PATCH', `boards/${b.id}`, { trash: false }), 'Board restored.')}>Restore</button>{runs && <button className="danger" onClick={() => erase(b)}>Delete forever</button>}</>
          : <>{['manage', 'edit'].includes(b.role) && <><button onClick={() => rename(b)}>Rename</button><button onClick={() => pickCover(b)}>{b.cover ? 'Change photo' : 'Add photo'}</button>{b.cover && <button onClick={() => setCover(b)}>Remove photo</button>}</>}{runs && others.map((t) => <button key={t.id} onClick={() => move(b, t)}>Move to {t.name}</button>)}{runs && <button className="danger" onClick={() => act(() => api('PATCH', `boards/${b.id}`, { trash: true }), 'Moved to the trash for 30 days.')}>Move to trash</button>}</>}</div>}</td>
    </tr>
  );

  if (bad) return <main className="door"><h1>You cannot open this team</h1><p>{bad}</p><p><a href="/" onClick={() => prefs.set('team', null)}>Go to your teams</a></p></main>;
  return (
    <div className="shell">
      <nav className="side" aria-label="Team">
        <Brand />
        <Switch home={home} teamId={teamId} name={team?.name} newTeam={newTeam} />
        {team && mayRename(team, home.me) && <button className="rename" onClick={renameTeam}>Rename team</button>}
        <div className="links">{VIEWS.map(([v, l]) => <a key={v} href={`/t/${teamId}${v === 'all' ? '' : `/${v}`}`} aria-current={view === v ? 'page' : undefined}>{l}</a>)}<a href={`/t/${teamId}/members`} aria-current={view === 'members' ? 'page' : undefined}>Members</a></div>
        <a className="me" href="/account"><Avatar name={home.me.name} /><span>{home.me.name}</span></a>
      </nav>
      <main className="main">
        {team && (view === 'members' ? <Members team={team} me={home.me} org={home.org} mail={home.mail} load={load} /> : <>
          <header><h1>{here}</h1><div className="actions"><button className="line" disabled={busy} onClick={() => create('none')}>New private board</button><button className="primary" disabled={busy} onClick={() => create('edit')}>New board</button></div></header>
          <OldBoards teamId={teamId} load={load} teamName={team.name} />
          {(team.boards.length > 0) && <div className="find"><input className="search" type="search" id="find" placeholder="Search by board or owner" aria-label="Search boards" value={find} onChange={(e) => setFind(e.target.value)} />
            {!['recent', 'trash'].includes(view) && <label>Sort by <select id="sort" value={sort[0]} onChange={(e) => { prefs.set('sort', e.target.value); setSort(SORTS.find(([k]) => k === e.target.value)); }}>{SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}</div>}
          {view === 'trash' && !runs && boards.some((b) => !b.restore) && <p className="empty">Boards are erased 30 days after they are deleted. To get one back, ask the person who runs this site.</p>}
          {boards.length ? <table className="boards"><thead><tr><th><span className="hide">Star</span></th><th>Name</th><th className="opt">Owner</th><th className="opt">{view === 'trash' ? 'Deleted' : dated[2]}</th><th className="opt">Who can open it</th><th><span className="hide">More</span></th></tr></thead><tbody>{boards.map(row)}</tbody></table>
            : <p className="empty">{find ? 'No boards match that.' : { all: `${team.name} has no boards yet. Make one, and everyone in the team can open it.`, recent: 'Boards you open show up here.', starred: 'Star a board to keep it here.', trash: runs ? 'The trash is empty. Boards you delete stay here for 30 days.' : 'The trash is empty. Only the person who runs this site can delete boards. If they delete one of yours, it stays here for 30 days.' }[view]}</p>}
        </>)}
      </main>
    </div>
  );
}

/** A board's photo, which opens it. Without one, its first letter, which adds a photo for those who may. */
function Cover({ b, pick }) {
  const letter = [...b.title.trim()][0]?.toUpperCase();
  if (b.cover) { const img = <img src={`/api/boards/${b.id}/cover/${b.cover}`} alt="" loading="lazy" width="60" height="40" />; return b.trashed ? <span className="cover">{img}</span> : <a className="cover" href={`/b/${b.id}`} tabIndex={-1} aria-hidden="true">{img}</a>; }
  return pick ? <button className="cover" aria-label={`Add a photo to ${b.title}`} title="Add photo" onClick={pick}><span>{letter}</span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5.5h3l1.2-2h5.6l1.2 2h3v10.5H3zM10 8v5M7.5 10.5h5" /></svg></button> : <span className="cover" aria-hidden="true"><span>{letter}</span></span>;
}
const mayRename = (team, me) => team.role === 'admin' || me.owner || (team.orgRoles && team.role === 'manager');
const Badge = ({ org, name }) => (org ? <span className="badge org"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 17V4.5L11 3v14M11 8h5v9M2.5 17h15M6.5 7.5h2M6.5 10.5h2M6.5 13.5h2" /></svg></span> : <span className="badge" aria-hidden="true">{[...name][0]?.toUpperCase()}</span>);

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
      <button id="team" className={teamId === org ? 'org' : ''} aria-expanded={open} aria-labelledby="teamlabel team" onClick={() => setOpen(!open)}>{here && <><Badge org={teamId === org} name={named(here)} /><span>{named(here)}</span></>}<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 8l4 4 4-4" /></svg></button>
      {open && <div className="teams">{home.teams.filter((t) => t.id === org).map(item)}{org && home.teams.length > 1 && <p>Teams</p>}{home.teams.filter((t) => t.id !== org).map(item)}{home.me.addTeams && <button onClick={() => { setOpen(false); newTeam(); }}>New team…</button>}</div>}
    </div>
  );
}

/** Boards this browser opened before accounts existed can be brought into a team. */
function OldBoards({ teamId, teamName, load }) {
  const [old, setOld] = useState(() => prefs.get('recent', [])), { busy, run } = useAction();
  if (!old.length) return null;
  const add = () => run(async () => {
    let n = 0; for (const b of old) { try { await api('POST', `boards/${b.id}/claim`, { team: teamId }); n++; } catch (e) { if (![404, 409].includes(e.status)) throw e; } }
    prefs.set('recent', []); setOld([]); toast(n === 1 ? '1 board added.' : `${n} boards added.`); load();
  });
  return <div className="banner"><p>You opened {old.length === 1 ? '1 board' : `${old.length} boards`} here before accounts existed. Anyone with {old.length === 1 ? 'its link' : 'their links'} can still edit until you change that under Share.</p><button className="line" disabled={busy} onClick={add}>Add to {teamName}</button></div>;
}

export const newName = (team) => ask({ title: 'Rename team', input: team.name, ok: 'Rename', max: 60 });
export async function sureToDelete(team) {
  const name = await ask({ title: `Delete ${team.name}?`, text: `This erases all of its boards for everyone, for good, including private ones. Type ${team.name} to confirm.`, input: '', ok: 'Delete team' });
  if (name !== null && name !== team.name) toast('The name did not match, so nothing was deleted.');
  return name === team.name;
}

function Members({ team, me, org, mail, load }) {
  const admin = team.role === 'admin', manages = (role) => admin || (team.role === 'manager' && role === 'member'), [inviting, setInviting] = useState(false), [choosing, setChoosing] = useState(false), { run, error } = useAction();
  useEffect(() => { if (error) toast(error); }, [error]);
  const act = (f, done) => run(async () => { await f(); if (done) toast(done); await load(); });
  const remove = async (m) => { if (await ask({ title: `Remove ${m.name}?`, text: team.isOrg ? 'They leave the organization and every other team, and lose access to those boards right away. Boards they own, including private ones, go to an admin.' : `They lose access to this team’s boards right away. Boards they own, including private ones, ${admin ? 'become yours' : 'go to a team admin'}.`, ok: 'Remove' })) act(() => api('DELETE', `teams/${team.id}/members/${m.id}`), `${m.name} was removed.`); };
  const leave = async () => { if (await ask({ title: `Leave ${team.name}?`, text: team.isOrg ? 'You leave every other team too, and lose access to those boards. Boards you own, including private ones, go to an admin.' : 'You lose access to its boards. Boards you own here, including private ones, go to a team admin.', ok: 'Leave team' })) run(async () => { await api('DELETE', `teams/${team.id}/members/${me.id}`); prefs.set('team', null); location.href = '/'; }); };
  const rename = async () => { const name = await newName(team); if (name) act(() => api('PATCH', `teams/${team.id}`, { name })); };
  const erase = async () => { if (await sureToDelete(team)) run(async () => { await api('DELETE', `teams/${team.id}`); prefs.set('team', null); location.href = '/'; }); };
  const stopOrg = async () => { if (await ask({ title: `Stop using ${team.name} as the organization?`, text: 'Nobody leaves any team. Each team goes back to the roles it had of its own.', ok: 'Stop using it' })) run(async () => { await api('POST', `teams/${team.id}/organization`, { off: true }); location.reload(); }); };
  return (
    <>
      <header><h1>Members</h1>{manages('member') && <div className="actions"><button className="primary" onClick={() => setInviting(true)}>Invite people</button></div>}</header>
      <table className="boards people"><thead><tr><th>Name</th><th className="opt">Email</th><th>Role</th><th><span className="hide">Remove</span></th></tr></thead><tbody>
        {team.members.map((m) => <tr key={m.id}><td className="name"><span className="who"><Avatar name={m.name} /><span>{m.name}{m.id === me.id ? ' (you)' : ''}<small>{m.email}</small></span></span></td><td className="opt">{m.email}</td>
          <td>{admin && !m.runs && !team.orgRoles ? <select aria-label={`Role for ${m.name}`} value={m.role} onChange={(e) => act(() => api('PATCH', `teams/${team.id}/members/${m.id}`, { role: e.target.value }), 'Role changed.')}>{ROLES.map(([r, l]) => <option key={r} value={r}>{l}</option>)}</select> : <>{roleName(m.role)}{team.orgRoles && !m.inOrg && <small className="sub">Not in {org?.name ?? 'the organization'}</small>}</>}</td>
          <td className="end">{m.runs ? null : m.id === me.id ? <button className="quiet" onClick={leave}>Leave</button> : manages(m.role) && <button className="quiet" onClick={() => remove(m)}>Remove</button>}</td></tr>)}
      </tbody></table>
      <p className="empty">{team.isOrg ? 'This is the organization. The role someone has here counts in every team they are in, and decides who can add teams. Managers can add teams, rename them, and invite and remove members. Admins can also change roles. Nobody sees a team they are not in, or someone else’s private board. The person who runs this site is an admin of every team, and only they can delete one.'
        : team.orgRoles ? <>Roles come from {org ? <><a href={`/t/${org.id}/members`}>{org.name}</a>, where an admin can change them</> : 'the organization'}. Managers can rename this team, and invite and remove members. Nobody can open someone else’s private board.</>
          : 'Managers can invite and remove members. Admins can also change roles and rename the team. Neither can open someone else’s private board. The person who runs this site is an admin of every team, and only they can delete one.'}</p>
      {team.outside.length > 0 && <section><h2>In a team, but not in {team.name}</h2><p className="note">They keep their teams and the roles they had there, and cannot add teams. Once you add them, the role you choose counts everywhere, and they can open boards shared with {team.name}.</p>
        <ul className="invites">{team.outside.map((p) => <Outsider key={p.id} p={p} add={(role) => act(() => api('POST', `teams/${team.id}/people`, { user: p.id, role }), `${p.name} was added.`)} />)}</ul></section>}
      {team.invites.length > 0 && <section><h2>Open invites</h2><ul className="invites">{team.invites.map((i) => <li key={i.token}><span className="wrap">{i.email ? <><strong>{i.email}</strong> joins</> : 'Link. Joins'} as {i.role === 'admin' ? 'an admin' : `a ${i.role}`}. Works until {new Date(i.expires).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.</span><span>{!i.email && <button className="quiet" onClick={() => navigator.clipboard.writeText(`${location.origin}/invite/${i.token}`).then(() => toast('Link copied.'))}>Copy</button>}<button className="quiet" onClick={() => act(() => api('DELETE', `teams/${team.id}/invites/${i.token}`), i.email ? 'Invite cancelled.' : 'Link turned off.')}>{i.email ? 'Cancel' : 'Turn off'}</button></span></li>)}</ul></section>}
      {mayRename(team, me) && <section className="foot"><button className="line" onClick={rename}>Rename team</button>{me.owner && (team.isOrg ? <button className="line" onClick={stopOrg}>Stop using as the organization</button> : <button className="line" onClick={() => setChoosing(true)}>Make this the organization</button>)}{me.owner && !team.isOrg && <button className="danger" onClick={erase}>Delete team</button>}</section>}
      {choosing && <OrgDialog team={team} was={org} onClose={() => setChoosing(false)} />}
      {inviting && <InviteDialog team={team} org={org} mail={mail} onClose={() => { setInviting(false); load(); }} />}
    </>
  );
}

function Outsider({ p, add }) {
  const [role, setRole] = useState('member');
  return <li><span className="wrap"><strong>{p.name}</strong><small className="sub">{p.email}, in {p.teams}</small></span><span><select aria-label={`Role for ${p.name}`} value={role} onChange={(e) => setRole(e.target.value)}>{ROLES.map(([r, l]) => <option key={r} value={r}>{l}</option>)}</select> <button className="line" aria-label={`Add ${p.name}`} onClick={() => add(role)}>Add</button></span></li>;
}

/** Says who is affected before anything changes. */
function OrgDialog({ team, was, onClose }) {
  const [plan, setPlan] = useState(null), { busy, error, run } = useAction(), path = `teams/${team.id}/organization`;
  useEffect(() => { run(async () => setPlan(await api('POST', path, {}))); }, []);
  const go = () => run(async () => { await api('POST', path, { go: true }); location.reload(); });
  return (
    <Dialog title={`Make ${team.name} the organization?`} onClose={onClose}>
      <p>It goes to the top of the team list. The role someone has in {team.name} then counts in every team they are in{was ? `, instead of the one in ${was.name}` : ''}. Nobody is added to a team or removed from one. Open invites to other teams become member invites.</p>
      {plan && <>
        {plan.changes.length > 0 ? <><p><strong>These roles change:</strong></p><ul className="plain">{plan.changes.map((c, i) => <li key={i}>{c.name} in {c.team}: {roleName(c.from).toLowerCase()} to <strong>{roleName(c.to).toLowerCase()}</strong></li>)}</ul></> : <p>No one’s role changes.</p>}
        {plan.outside.length > 0 && <><p><strong>Not in {team.name} yet:</strong></p><ul className="plain">{plan.outside.map((p) => <li key={p.id}>{p.name}, in {p.teams}</li>)}</ul><p>They keep their teams and roles there, but cannot add teams. You can add them to {team.name} on this page afterwards.</p></>}
      </>}
      {error && <p className="err" role="alert">{error}</p>}
      <div className="row"><button className="quiet" onClick={onClose}>Cancel</button><button className="primary" disabled={busy || !plan} onClick={go}>Make it the organization</button></div>
    </Dialog>
  );
}

function InviteDialog({ team, org, mail, onClose }) {
  const [role, setRole] = useState('member'), [link, setLink] = useState(null), [emails, setEmails] = useState(''), [done, setDone] = useState(null), [added, setAdded] = useState([]), { busy, error, run } = useAction();
  const path = `teams/${team.id}/invites`, list = emails.split(/[\s,;]+/).filter(Boolean);
  const submit = (e) => { e.preventDefault(); run(async () => { const r = await api('POST', path, { role, emails: list }); setDone(r); setEmails(r.failed.map((f) => f.email).join('\n')); }); };
  return (
    <Dialog title={`Invite people to ${team.name}`} onClose={onClose}>
      {team.addable.length > 0 && <div className="from"><p>From {org.name}</p><ul className="invites">{team.addable.map((p) => <li key={p.id}><span className="wrap">{p.name}<small className="sub">{p.email}</small></span><span>{added.includes(p.id) ? 'Added' : <button className="line" disabled={busy} aria-label={`Add ${p.name}`} onClick={() => run(async () => { await api('POST', `teams/${team.id}/people`, { user: p.id }); setAdded((a) => [...a, p.id]); })}>Add</button>}</span></li>)}</ul></div>}
      {team.orgRoles && <p>{team.addable.length > 0 ? 'Or invite someone new. ' : ''}New people also join {org?.name ?? 'the organization'}, as members.</p>}
      {team.role === 'admin' && !team.orgRoles && <label className="as">They join as <select value={role} onChange={(e) => { setRole(e.target.value); setLink(null); }}>{ROLES.map(([r, l]) => <option key={r} value={r}>{l}</option>)}</select></label>}
      {mail && <form onSubmit={submit}>
        <label className="field"><span>Email addresses</span><textarea id="emails" rows={3} required autoFocus value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="One per line, or separated by commas" /></label>
        {done && <div role="status">{done.sent.length > 0 && <p>Sent to {done.sent.join(', ')}.</p>}{done.failed.map((f) => <p className="err" key={f.email}>{f.email}: {f.why}</p>)}</div>}
        <button className="primary" disabled={busy || !list.length}>{busy ? 'Sending…' : list.length > 1 ? `Send ${list.length} invites` : 'Send invite'}</button>
      </form>}
      {error && <p className="err" role="alert">{error}</p>}
      <div className={mail ? 'orlink' : ''}><p>{mail ? 'Or make a link and send it yourself.' : 'Make a link and send it to them however you like.'} Anyone who has it can join for 14 days, unless you turn it off.</p>
        {link ? <CopyLink url={link} done="Invite link copied." /> : <button className={mail ? 'line' : 'primary'} disabled={busy} onClick={() => run(async () => setLink(`${location.origin}/invite/${(await api('POST', path, { role })).token}`))}>Make invite link</button>}</div>
    </Dialog>
  );
}
