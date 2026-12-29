import { useEffect, useState } from 'react';
import { api, stretch } from './api.js';
import { CopyLink, Mark, useAction } from './kit.jsx';
import { toast } from './ui.js';

const Page = ({ title, children }) => <main className="door"><a className="brand" href="/"><Mark />Whiteboard</a><h1>{title}</h1>{children}</main>;
const Field = ({ label, hint, ...p }) => <label className="field"><span>{label}</span><input required {...p} />{hint && <small>{hint}</small>}</label>;
const Err = ({ children }) => (children ? <p className="err" role="alert">{children}</p> : null);
const val = (e, k) => e.currentTarget.elements[k].value;
const long = (p) => { if (p.length < 10) throw new Error('Use at least 10 characters.'); return p; };

function Google({ home, invite, board, label = 'Continue with Google' }) {
  if (!home.google) return null;
  const q = new URLSearchParams({ ...(invite ? { invite } : {}), ...(board ? { board } : {}) });
  return <><a className="google" href={`/api/google/start?${q}`}>{label}</a><p className="or">or</p></>;
}

export function SignIn({ home, board }) {
  const { busy, error, run } = useAction(), problem = new URLSearchParams(location.search).get('problem'), [forgot, setForgot] = useState(false);
  const submit = (e) => { e.preventDefault(); const email = val(e, 'email'), pass = val(e, 'password'); run(async () => { await api('POST', 'signin', { email, key: await stretch(email, pass) }); location.href = board ? `/b/${board}` : '/'; }); };
  return (
    <Page title="Sign in">
      <Err>{problem}</Err><Google home={home} board={board} />
      <form onSubmit={submit}>
        <Field label="Email" id="email" type="email" autoComplete="username" autoFocus />
        <Field label="Password" id="password" type="password" autoComplete="current-password" />
        <Err>{error}</Err><button className="primary big" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <p className="aside"><button className="link" onClick={() => setForgot(!forgot)}>Forgot your password?</button>{home.signup === 'open' ? <> New here? <a href="/signup">Create an account</a></> : null}</p>
      {forgot && <p className="note">Ask the person who runs this site for a reset link. They can make one under Your account.</p>}
      {home.signup !== 'open' && <p className="note">New here? You need an invite link from someone already using this site.</p>}
    </Page>
  );
}

function SignUpForm({ invite, button, home }) {
  const { busy, error, run } = useAction();
  const submit = (e) => { e.preventDefault(); const name = val(e, 'name'), email = val(e, 'email'), pass = val(e, 'password'); run(async () => { long(pass); await api('POST', 'signup', { name, email, invite, key: await stretch(email, pass) }); location.href = '/'; }); };
  return (
    <><Google home={home} invite={invite} />
      <form onSubmit={submit}>
        <Field label="Your name" id="name" maxLength={40} autoComplete="name" autoFocus />
        <Field label="Email" id="email" type="email" autoComplete="username" />
        <Field label="Password" id="password" type="password" autoComplete="new-password" hint="At least 10 characters." />
        <Err>{error}</Err><button className="primary big" disabled={busy}>{busy ? 'One moment…' : button}</button>
      </form></>
  );
}

export function SignUp({ home }) {
  if (home.signup !== 'open') return <Page title="You need an invite"><p>Ask someone who already uses this site for an invite link. Already have an account? <a href="/signin">Sign in</a></p></Page>;
  return (
    <Page title={home.first ? 'Set up your whiteboard' : 'Create an account'}>
      {home.first && <p>This is the first account, so it will run the site: it can make password reset links for other people.</p>}
      <SignUpForm home={home} button="Create account" />
      {!home.first && <p className="aside">Already have an account? <a href="/signin">Sign in</a></p>}
    </Page>
  );
}

export function Invite({ token, home }) {
  const [inv, setInv] = useState(null), [bad, setBad] = useState(''), [mode, setMode] = useState('new'), { busy, error, run } = useAction();
  useEffect(() => { api('GET', `invites/${token}`).then(setInv, (e) => setBad(e.message)); }, [token]);
  if (bad) return <Page title="This invite does not work"><p>{bad}</p><p><a href="/">Go to your boards</a></p></Page>;
  if (!inv) return null;
  const accept = () => run(async () => { const { team } = await api('POST', `invites/${token}`, {}); location.href = `/t/${team}`; });
  const signIn = (e) => { e.preventDefault(); const email = val(e, 'email'), pass = val(e, 'password'); run(async () => { await api('POST', 'signin', { email, key: await stretch(email, pass) }); const { team } = await api('POST', `invites/${token}`, {}); location.href = `/t/${team}`; }); };
  return (
    <Page title={`Join ${inv.name}`}>
      <p>{inv.by ? `${inv.by} invited you to work on boards together.` : 'You are invited to work on boards together.'}</p>
      {home.me ? (inv.joined ? <p>You are already in this team. <a href={`/t/${inv.team}`}>Open it</a></p>
        : <><Err>{error}</Err><button className="primary big" disabled={busy} onClick={accept}>Join as {home.me.name}</button></>)
        : mode === 'new' ? <><SignUpForm home={home} invite={token} button="Create account and join" /><p className="aside">Already have an account? <button className="link" onClick={() => setMode('old')}>Sign in and join</button></p></>
          : <><form onSubmit={signIn}><Field label="Email" id="email" type="email" autoComplete="username" autoFocus /><Field label="Password" id="password" type="password" autoComplete="current-password" /><Err>{error}</Err><button className="primary big" disabled={busy}>Sign in and join</button></form><p className="aside">New here? <button className="link" onClick={() => setMode('new')}>Create an account</button></p></>}
    </Page>
  );
}

export function Reset({ token }) {
  const [email, setEmail] = useState(null), [bad, setBad] = useState(''), { busy, error, run } = useAction();
  useEffect(() => { api('POST', `reset/${token}`, {}).then((r) => setEmail(r.email), (e) => setBad(e.message)); }, [token]);
  if (bad) return <Page title="This link does not work"><p>{bad}</p></Page>;
  if (!email) return null;
  const submit = (e) => { e.preventDefault(); const pass = val(e, 'password'); run(async () => { await api('POST', `reset/${token}`, { key: await stretch(email, long(pass)) }); location.href = '/'; }); };
  return (
    <Page title="Choose a new password"><form onSubmit={submit}>
      <Field label="Email" id="email" type="email" value={email} readOnly autoComplete="username" />
      <Field label="New password" id="password" type="password" autoComplete="new-password" hint="At least 10 characters." autoFocus />
      <Err>{error}</Err><button className="primary big" disabled={busy}>Save and sign in</button></form></Page>
  );
}

export function Account({ home }) {
  const { me } = home, name = useAction(), pass = useAction(), reset = useAction(), [link, setLink] = useState(null);
  const saveName = (e) => { e.preventDefault(); const v = val(e, 'name'); name.run(async () => { await api('PATCH', 'me', { name: v }); toast('Name saved.'); }); };
  const savePass = (e) => { e.preventDefault(); const f = e.currentTarget, now = me.pass ? val(e, 'current') : '', next = val(e, 'next'); pass.run(async () => { long(next); await api('PATCH', 'me', { ...(me.pass ? { current: await stretch(me.email, now) } : {}), key: await stretch(me.email, next) }); f.reset(); toast('Password saved. Other devices are signed out.'); }); };
  const makeReset = (e) => { e.preventDefault(); const v = val(e, 'who'); reset.run(async () => { const r = await api('POST', 'reset-links', { email: v }); setLink({ name: r.name, url: `${location.origin}/reset/${r.token}` }); }); };
  return (
    <main className="door wide"><a className="brand" href="/"><Mark />Whiteboard</a><h1>Your account</h1><p>{me.email}</p>
      <section><h2>Name</h2><form onSubmit={saveName}><Field label="Shown to people you work with" id="name" defaultValue={me.name} maxLength={40} /><Err>{name.error}</Err><button className="primary">Save name</button></form></section>
      {home.google && <section><h2>Google</h2>{me.google ? <p>You can sign in with Google.</p> : <a className="google" href="/api/google/start">Connect Google</a>}</section>}
      <section><h2>{me.pass ? 'Change password' : 'Add a password'}</h2><form onSubmit={savePass}><input type="hidden" autoComplete="username" value={me.email} readOnly />
        {me.pass && <Field label="Current password" id="current" type="password" autoComplete="current-password" />}<Field label="New password" id="next" type="password" autoComplete="new-password" hint="At least 10 characters." /><Err>{pass.error}</Err><button className="primary" disabled={pass.busy}>Save password</button></form></section>
      {me.owner && <section><h2>Help someone who forgot their password</h2><p>You run this site, so you can make a link that lets one person choose a new password. It works once, for 24 hours. Send it only to them.</p>
        <form onSubmit={makeReset}><Field label="Their email" id="who" type="email" autoComplete="off" /><Err>{reset.error}</Err><button className="primary" disabled={reset.busy}>Make a reset link</button></form>
        {link && <><p>Reset link for {link.name}:</p><CopyLink url={link.url} /></>}</section>}
      <section><button onClick={async () => { await api('POST', 'signout', {}); location.href = '/signin'; }}>Sign out</button></section>
    </main>
  );
}
