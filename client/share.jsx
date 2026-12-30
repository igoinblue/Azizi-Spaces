import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Avatar, CopyLink, Dialog, useAction } from './kit.jsx';

const Pick = ({ label, value, onChange, none }) => <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}><option value="none">{none}</option><option value="view">Can view</option><option value="edit">Can edit</option></select>;

export function Share({ id, home, onClose }) {
  const [b, setB] = useState(null), { busy, error, setError, run } = useAction();
  const load = () => api('GET', `boards/${id}`).then(setB, (e) => setError(e.message));
  useEffect(() => { load(); }, []);
  // A choice shows at once and is saved in turn. The lists stay usable while that
  // happens: switching them off made a slow save look like a frozen popup.
  const [chosen, setChosen] = useState({}), line = useRef(Promise.resolve());
  const change = (key, value, path, method, body) => {
    const mine = { value }; setError(''); setChosen((c) => ({ ...c, [key]: mine }));
    line.current = line.current.then(async () => {
      try { await api(method, `boards/${id}${path}`, body); } catch (e) { setError(`That was not saved. ${e.message}`); }
      await load();
      setChosen((c) => { if (c[key] !== mine) return c; const { [key]: _, ...rest } = c; return rest; });
    });
  };
  const now = (key, saved) => chosen[key]?.value ?? saved, saving = Object.keys(chosen).length > 0;
  const url = `${location.origin}/b/${id}`;
  const mine = b?.role === 'manage', addable = (b?.members ?? []).filter((m) => m.id !== home?.me?.id && !b.people.some((p) => p.id === m.id));
  const linkText = b && { none: 'Only people with access can open this link.', view: 'Anyone with this link can view, without an account.', edit: 'Anyone with this link can edit, without an account.' }[b.old ? 'edit' : now('link', b.link)];
  return (
    <Dialog title="Share this board" onClose={onClose} wide>
      {b && <>
        {b.old && <div className="banner"><p>This board was made before accounts existed, so anyone with the link can edit it.{home?.me ? ' Add it to a team to control who can open it.' : ''}</p>{home?.me && home.teams.map((t) => <button key={t.id} className="line" disabled={busy} onClick={() => run(async () => { await api('POST', `boards/${id}/claim`, { team: t.id }); location.reload(); })}>Add to {t.name}</button>)}</div>}
        {b.inTeam && <ul className="rows">
          <li><span className="who"><Avatar name={b.owner.name} /><span>{b.owner.name}{b.owner.id === home.me.id ? ' (you)' : ''}</span></span><span>Owner</span></li>
          <li><span>Everyone in {b.teamName}</span>{mine ? <Pick label="Team access" none="No access" value={now('access', b.access)} onChange={(v) => change('access', v, '', 'PATCH', { access: v })} /> : <span>{{ none: 'No access', view: 'Can view', edit: 'Can edit' }[b.access]}</span>}</li>
          {b.people.map((p) => <li key={p.id}><span className="who"><Avatar name={p.name} /><span>{p.name}</span></span>{mine ? <Pick label={`Access for ${p.name}`} none="Remove" value={now(p.id, p.role)} onChange={(v) => change(p.id, v, `/people/${p.id}`, 'PUT', { role: v })} /> : <span>{p.role === 'edit' ? 'Can edit' : 'Can view'}</span>}</li>)}
          {mine && addable.length > 0 && <li><select aria-label="Add a teammate" value={now('add', '')} onChange={(e) => change('add', e.target.value, `/people/${e.target.value}`, 'PUT', { role: 'edit' })}><option value="">Add one teammate…</option>{addable.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.email})</option>)}</select></li>}
          <li><span>Anyone with the link</span>{mine ? <Pick label="Link access" none="No access" value={now('link', b.link)} onChange={(v) => change('link', v, '', 'PATCH', { link: v })} /> : <span>{{ none: 'No access', view: 'Can view', edit: 'Can edit' }[b.link]}</span>}</li>
        </ul>}
        <CopyLink url={url} /><p className="small">{linkText}{b.inTeam && !mine ? ` Only ${b.owner.name} can change this.` : ''} <span role="status">{saving ? 'Saving…' : ''}</span></p>
      </>}
      {error && <p className="err" role="alert">{error}</p>}
    </Dialog>
  );
}
