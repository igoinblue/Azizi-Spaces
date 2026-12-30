import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { Avatar, Brand, CopyLink, Dialog, useAction, when } from './kit.jsx';
import { ask, prefs, toast } from './ui.js';

const ROLES = [['member', 'Member'], ['manager', 'Manager'], ['admin', 'Admin']];
const roleName = (role) => ROLES.find(([r]) => r === role)[1];
const VIEWS = [['all', 'All boards'], ['recent', 'Recent'], ['starred', 'Starred'], ['trash', 'Trash']];
const access = (b) => (b.link !== 'none' ? 'Anyone with the link' : b.team !== 'none' ? (b.team === 'view' ? 'Team can view' : 'Team can edit') : 'Private');

export function Teams({ home, teamId, view }) {
  const [team, setTeam] = useState(null), [bad, setBad] = useState(''), [find, setFind] = useState(''), [menu, setMenu] = useState(null), { busy, run, error } = useAction();
  const load = useCallback(() => api('GET', `teams/${teamId}`).then(setTeam, (e) => setBad(e.message)), [teamId]);
  useEffect(() => { prefs.set('team', teamId); load(); const f = () => document.visibilityState === 'visible' && load(); document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f); }, [load]);
  useEffect(() => { if (!menu) return; const f = (e) => { if (!e.target.closest?.('.menuwrap') || e.key === 'Escape') setMenu(null); }; addEventListener('pointerdown', f); addEventListener('keydown', f); return () => { removeEventListener('pointerdown', f); removeEventListener('keydown', f); }; }, [menu]);
  useEffect(() => { if (error) toast(error); }, [error]);

  const boards = useMemo(() => {
    const q = find.trim().toLowerCase();
    return (team?.boards ?? []).filter((b) => (view === 'trash' ? b.trashed : !b.trashed) && (view !== 'starred' || b.star) && (view !== 'recent' || b.opened) && (!q || b.title.toLowerCase().includes(q) || b.owner.toLowerCase().includes(q)))
      .sort((a, b) => (view === 'recent' ? b.opened - a.opened : view === 'trash' ? b.trashed - a.trashed : b.updated - a.updated));
  }, [team, find, view]);

  const act = (f, done) => { setMenu(null); return run(async () => { await f(); if (done) toast(done); await load(); }); };
  const create = (kind) => run(async () => { const { id } = await api('POST', `teams/${teamId}/boards`, { access: kind }); location.href = `/b/${id}`; });
  const newTeam = async () => { const name = await ask({ title: 'Name the new team', input: '', ok: 'Create team' }); if (name) run(async () => { location.href = `/t/${(await api('POST', 'teams', { name })).id}`; }); };
  const renameTeam = async () => { const name = await newName(team); if (name) act(() => api('PATCH', `teams/${teamId}`, { name }), 'Team renamed.'); };
  const rename = async (b) => { setMenu(null); const title = await ask({ title: 'Rename board', input: b.title, ok: 'Rename' }); if (title) act(() => api('PATCH', `boards/${b.id}`, { title })); };
  const erase = async (b) => { setMenu(null); if (await ask({ title: `Delete “${b.title}” forever?`, text: 'Its contents and images are erased. This cannot be undone.', ok: 'Delete forever' })) act(() => api('DELETE', `boards/${b.id}`), 'Board deleted.'); };
  const move = async (b, to) => act(() => api('PATCH', `boards/${b.id}`, { team: to.id }), `Moved to ${to.name}.`);

  const others = home.teams.filter((t) => t.id !== teamId), here = view === 'members' ? 'Members' : VIEWS.find(([v]) => v === view)?.[1];
  const row = (b) => (
    <tr key={b.id}>
      <td className="star"><button className="quiet" aria-pressed={b.star} aria-label={b.star ? `Unstar ${b.title}` : `Star ${b.title}`} onClick={() => act(() => api('PATCH', `boards/${b.id}`, { star: !b.star }))} disabled={!!b.trashed}>{b.star ? '★' : '☆'}</button></td>
      <td className="name">{b.trashed ? <strong>{b.title}</strong> : <a href={`/b/${b.id}`}>{b.title}</a>}<small>{b.mine ? 'You' : b.owner}, {when(b.updated).toLowerCase()}</small></td>
      <td className="opt">{b.mine ? 'You' : b.owner}</td><td className="opt">{b.trashed ? `Deleted ${when(b.trashed).toLowerCase()}` : when(b.updated)}</td><td className="opt">{access(b)}</td>
      <td className="menuwrap">{(b.trashed || ['manage', 'edit'].includes(b.role)) && <button className="quiet" aria-label={`More for ${b.title}`} aria-expanded={menu === b.id} onClick={() => setMenu(menu === b.id ? null : b.id)}>•••</button>}
        {menu === b.id && <div className="menu">{b.trashed ? <><button onClick={() => act(() => api('PATCH', `boards/${b.id}`, { trash: false }), 'Board restored.')}>Restore</button><button className="danger" onClick={() => erase(b)}>Delete forever</button></>
          : <><button onClick={() => rename(b)}>Rename</button>{b.mine && others.map((t) => <button key={t.id} onClick={() => move(b, t)}>Move to {t.name}</button>)}{b.mine && <button className="danger" onClick={() => act(() => api('PATCH', `boards/${b.id}`, { trash: true }), 'Moved to the trash for 30 days.')}>Move to trash</button>}</>}</div>}</td>
    </tr>
  );

  if (bad) return <main className="door"><h1>You cannot open this team</h1><p>{bad}</p><p><a href="/" onClick={() => prefs.set('team', null)}>Go to your teams</a></p></main>;
  return (
    <div className="shell">
      <nav className="side" aria-label="Team">
        <Brand />
        <label className="switch"><span>Team</span><select id="team" value={teamId} onChange={(e) => { if (e.target.value === '+') newTeam(); else location.href = `/t/${e.target.value}`; }}>
          {home.teams.map((t) => <option key={t.id} value={t.id}>{t.id === teamId && team ? team.name : t.name}</option>)}{home.me.addTeams && <option value="+">New team…</option>}</select></label>
        {team && (team.role === 'admin' || home.me.owner) && <button className="rename" onClick={renameTeam}>Rename team</button>}
        <div className="links">{VIEWS.map(([v, l]) => <a key={v} href={`/t/${teamId}${v === 'all' ? '' : `/${v}`}`} aria-current={view === v ? 'page' : undefined}>{l}</a>)}<a href={`/t/${teamId}/members`} aria-current={view === 'members' ? 'page' : undefined}>Members</a></div>
        <a className="me" href="/account"><Avatar name={home.me.name} /><span>{home.me.name}</span></a>
      </nav>
      <main className="main">
        {team && (view === 'members' ? <Members team={team} me={home.me} mail={home.mail} load={load} /> : <>
          <header><h1>{here}</h1><div className="actions"><button className="line" disabled={busy} onClick={() => create('none')}>New private board</button><button className="primary" disabled={busy} onClick={() => create('edit')}>New board</button></div></header>
          <OldBoards teamId={teamId} load={load} teamName={team.name} />
          {(team.boards.length > 0) && <input className="search" type="search" id="find" placeholder="Search by board or owner" aria-label="Search boards" value={find} onChange={(e) => setFind(e.target.value)} />}
          {boards.length ? <table className="boards"><thead><tr><th><span className="hide">Star</span></th><th>Name</th><th className="opt">Owner</th><th className="opt">{view === 'trash' ? 'Deleted' : 'Last edited'}</th><th className="opt">Who can open it</th><th><span className="hide">More</span></th></tr></thead><tbody>{boards.map(row)}</tbody></table>
            : <p className="empty">{find ? 'No boards match that.' : { all: `${team.name} has no boards yet. Make one, and everyone in the team can open it.`, recent: 'Boards you open show up here.', starred: 'Star a board to keep it here.', trash: 'The trash is empty. Boards you delete stay here for 30 days.' }[view]}</p>}
        </>)}
      </main>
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

function Members({ team, me, mail, load }) {
  const admin = team.role === 'admin', manages = (role) => admin || (team.role === 'manager' && role === 'member'), [inviting, setInviting] = useState(false), { run, error } = useAction();
  useEffect(() => { if (error) toast(error); }, [error]);
  const act = (f, done) => run(async () => { await f(); if (done) toast(done); await load(); });
  const remove = async (m) => { if (await ask({ title: `Remove ${m.name}?`, text: `They lose access to this team’s boards right away. Boards they own, including private ones, ${admin ? 'become yours' : 'go to a team admin'}.`, ok: 'Remove' })) act(() => api('DELETE', `teams/${team.id}/members/${m.id}`), `${m.name} was removed.`); };
  const leave = async () => { if (await ask({ title: `Leave ${team.name}?`, text: 'You lose access to its boards. Boards you own here, including private ones, go to a team admin.', ok: 'Leave team' })) run(async () => { await api('DELETE', `teams/${team.id}/members/${me.id}`); prefs.set('team', null); location.href = '/'; }); };
  const rename = async () => { const name = await newName(team); if (name) act(() => api('PATCH', `teams/${team.id}`, { name })); };
  const erase = async () => { if (await sureToDelete(team)) run(async () => { await api('DELETE', `teams/${team.id}`); prefs.set('team', null); location.href = '/'; }); };
  return (
    <>
      <header><h1>Members</h1>{manages('member') && <div className="actions"><button className="primary" onClick={() => setInviting(true)}>Invite people</button></div>}</header>
      <table className="boards people"><thead><tr><th>Name</th><th className="opt">Email</th><th>Role</th><th><span className="hide">Remove</span></th></tr></thead><tbody>
        {team.members.map((m) => <tr key={m.id}><td className="name"><span className="who"><Avatar name={m.name} /><span>{m.name}{m.id === me.id ? ' (you)' : ''}<small>{m.email}</small></span></span></td><td className="opt">{m.email}</td>
          <td>{admin && !m.runs ? <select aria-label={`Role for ${m.name}`} value={m.role} onChange={(e) => act(() => api('PATCH', `teams/${team.id}/members/${m.id}`, { role: e.target.value }), 'Role changed.')}>{ROLES.map(([r, l]) => <option key={r} value={r}>{l}</option>)}</select> : roleName(m.role)}</td>
          <td className="end">{m.runs ? null : m.id === me.id ? <button className="quiet" onClick={leave}>Leave</button> : manages(m.role) && <button className="quiet" onClick={() => remove(m)}>Remove</button>}</td></tr>)}
      </tbody></table>
      <p className="empty">Managers can invite and remove members. Admins can also change roles and rename the team. Neither can open someone else’s private board. The person who runs this site is an admin of every team, and only they can delete one.</p>
      {team.invites.length > 0 && <section><h2>Open invites</h2><ul className="invites">{team.invites.map((i) => <li key={i.token}><span className="wrap">{i.email ? <><strong>{i.email}</strong> joins</> : 'Link. Joins'} as {i.role === 'admin' ? 'an admin' : `a ${i.role}`}. Works until {new Date(i.expires).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.</span><span>{!i.email && <button className="quiet" onClick={() => navigator.clipboard.writeText(`${location.origin}/invite/${i.token}`).then(() => toast('Link copied.'))}>Copy</button>}<button className="quiet" onClick={() => act(() => api('DELETE', `teams/${team.id}/invites/${i.token}`), i.email ? 'Invite cancelled.' : 'Link turned off.')}>{i.email ? 'Cancel' : 'Turn off'}</button></span></li>)}</ul></section>}
      {(admin || me.owner) && <section className="foot"><button className="line" onClick={rename}>Rename team</button>{me.owner && <button className="danger" onClick={erase}>Delete team</button>}</section>}
      {inviting && <InviteDialog team={team} mail={mail} onClose={() => { setInviting(false); load(); }} />}
    </>
  );
}

function InviteDialog({ team, mail, onClose }) {
  const [role, setRole] = useState('member'), [link, setLink] = useState(null), [emails, setEmails] = useState(''), [done, setDone] = useState(null), { busy, error, run } = useAction();
  const path = `teams/${team.id}/invites`, list = emails.split(/[\s,;]+/).filter(Boolean);
  const submit = (e) => { e.preventDefault(); run(async () => { const r = await api('POST', path, { role, emails: list }); setDone(r); setEmails(r.failed.map((f) => f.email).join('\n')); }); };
  return (
    <Dialog title={`Invite people to ${team.name}`} onClose={onClose}>
      {team.role === 'admin' && <label className="as">They join as <select value={role} onChange={(e) => { setRole(e.target.value); setLink(null); }}>{ROLES.map(([r, l]) => <option key={r} value={r}>{l}</option>)}</select></label>}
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
