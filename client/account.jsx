import { useEffect, useState } from 'react';
import { api, stretch } from './api.js';
import { brand } from './brand.js';
import { CopyLink, Brand, useAction } from './kit.jsx';
import photo from './sign-in.webp';
import { LOOK } from '../src/rules.js';
import { Icon } from './icons.jsx';
import { current, preview, shade, wear } from './look.js';
import { Shell } from './side.jsx';
import { newName, sureToDelete } from './teams.jsx';
import { toast } from './ui.js';

/** The pages for people who are not signed in: a photo on one side, a form on the other. */
const Page = ({ title, quiet, children }) => (
  <main className="gate">
    <div className="scene"><img src={photo} alt="" /><Brand /><div className="pitch"><p>{brand.headline}</p><p>{brand.pitch}</p></div></div>
    <div className="panel"><div className="inner"><Brand /><h1 className={quiet ? 'hide' : undefined}>{title}</h1>{children}</div></div>
  </main>
);
const Pill = ({ label, hint, ...p }) => <label className="pill"><input required placeholder={label} aria-label={label} aria-describedby={hint ? `${p.id}-hint` : undefined} {...p} />{hint && <small id={`${p.id}-hint`}>{hint}</small>}</label>;
const Field = ({ label, hint, ...p }) => <label className="field"><span>{label}</span><input required {...p} />{hint && <small>{hint}</small>}</label>;
const Err = ({ children }) => (children ? <p className="err" role="alert">{children}</p> : null);
const val = (e, k) => e.currentTarget.elements[k].value;
const long = (p) => { if (p.length < 10) throw new Error('Use at least 10 characters.'); return p; };

const G = <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.6 30.2.5 24 .5 14.6.5 6.5 5.9 2.6 13.8l7.8 6.1C12.3 13.9 17.7 9.5 24 9.5z" /><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4 7.1-10 7.1-17.5z" /><path fill="#FBBC05" d="M10.4 28.1c-.5-1.5-.8-3-.8-4.6s.3-3.1.8-4.6l-7.8-6.1C1 16.1 0 19.9 0 23.5s1 7.4 2.6 10.7l7.8-6.1z" /><path fill="#34A853" d="M24 47.5c6.2 0 11.5-2 15.4-5.5l-7.5-5.8c-2.1 1.4-4.8 2.3-7.9 2.3-6.3 0-11.7-4.4-13.6-10.4l-7.8 6.1C6.5 42.1 14.6 47.5 24 47.5z" /></svg>;
function Google({ home, invite, board }) {
  if (!home.google) return null;
  return <a className="google" href={`/api/google/start?${new URLSearchParams({ ...(invite ? { invite } : {}), ...(board ? { board } : {}) })}`}>{G}Continue with Google</a>;
}

export function SignIn({ home, board }) {
  const { busy, error, run } = useAction(), problem = new URLSearchParams(location.search).get('problem'), [forgot, setForgot] = useState(false);
  const submit = (e) => { e.preventDefault(); const email = val(e, 'email'), pass = val(e, 'password'); run(async () => { await api('POST', 'signin', { email, key: await stretch(email, pass) }); location.href = board ? `/b/${board}` : '/'; }); };
  return (
    <Page title={`Sign in to ${brand.name}`} quiet>
      <p className="aside">{home.signup === 'open' ? <>Don’t have an account? <a href="/signup">Create one</a></> : 'New here? Ask someone on your team for an invite link.'}</p>
      <Err>{problem}</Err>
      <form onSubmit={submit}>
        <Pill label="Email" id="email" type="email" autoComplete="username" autoFocus />
        <Pill label="Password" id="password" type="password" autoComplete="current-password" />
        <Err>{error}</Err><button className="primary big" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button><Google home={home} board={board} />
      </form>
      <p className="aside">{home.mail ? <a href="/forgot">Forgot your password?</a> : <button className="link" onClick={() => setForgot(!forgot)}>Forgot your password?</button>}</p>
      {forgot && <p className="note">Ask the person who runs this site for a reset link. They can make one under Your account.</p>}
    </Page>
  );
}

const Sent = ({ to, children, again }) => (
  <div role="status"><p>We sent an email to <strong className="wrap">{to}</strong>. {children}</p><p className="note">Nothing after a few minutes? Check the spam folder, or <button className="link" onClick={again}>try again</button>.</p></div>
);

/** `to` is set when the invite was emailed, which already shows the address is theirs. */
function SignUpForm({ invite, button, home, to }) {
  const { busy, error, run } = useAction(), [sent, setSent] = useState(''), byMail = home.mail && !home.first && !to;
  const submit = (e) => {
    e.preventDefault(); const email = val(e, 'email');
    if (byMail) return run(async () => { await api('POST', 'signup', { email, invite }); setSent(email); });
    const name = val(e, 'name'), pass = val(e, 'password');
    run(async () => { long(pass); await api('POST', 'signup', { name, email, invite, key: await stretch(email, pass) }); location.href = '/'; });
  };
  if (sent) return <Sent to={sent} again={() => setSent('')}>Open the link in it to choose your name and password. It works for 24 hours.</Sent>;
  return (
    <form onSubmit={submit} key={byMail ? 'mail' : 'full'}>
        {!byMail && <Pill label="Your name" id="name" maxLength={40} autoComplete="name" autoFocus />}
        <Pill label="Email" id="email" type="email" autoComplete="username" autoFocus={byMail} defaultValue={to} readOnly={!!to} hint={byMail ? 'We will send you a link to confirm it.' : undefined} />
        {!byMail && <Pill label="Password" id="password" type="password" autoComplete="new-password" hint="At least 10 characters." />}
        <Err>{error}</Err><button className="primary big" disabled={busy}>{busy ? 'One moment…' : byMail ? 'Continue' : button}</button><Google home={home} invite={invite} />
      </form>
  );
}

export function Forgot() {
  const { busy, error, run } = useAction(), [sent, setSent] = useState('');
  const submit = (e) => { e.preventDefault(); const email = val(e, 'email'); run(async () => { await api('POST', 'forgot', { email }); setSent(email); }); };
  if (sent) return <Page title="Check your email"><p>If <strong className="wrap">{sent}</strong> has an account here, we sent it a link to choose a new password. The link works for 1 hour.</p><p className="note">Nothing after a few minutes? Check the spam folder, or <button className="link" onClick={() => setSent('')}>try again</button>.</p><p><a href="/signin">Back to sign in</a></p></Page>;
  return (
    <Page title="Forgot your password?"><p>Enter your email and we will send you a link to choose a new one.</p>
      <form onSubmit={submit}><Pill label="Email" id="email" type="email" autoComplete="username" autoFocus /><Err>{error}</Err><button className="primary big" disabled={busy}>{busy ? 'Sending…' : 'Send link'}</button></form>
      <p className="aside"><a href="/signin">Back to sign in</a></p></Page>
  );
}

/** Where the link in a confirmation email leads. */
export function Confirm({ token, home }) {
  const [c, setC] = useState(null), [bad, setBad] = useState(''), [done, setDone] = useState(false), { busy, error, run } = useAction();
  useEffect(() => { api('POST', `confirm/${token}`, {}).then(setC, (e) => setBad(e.message)); }, [token]);
  if (bad) return <Page title="This link does not work"><p>{bad}</p><p><a href="/">{home.me ? 'Go to your boards' : 'Sign in'}</a></p></Page>;
  if (!c) return null;
  if (done) return <Page title="Email confirmed"><p>Thank you. <a href="/">{home.me ? 'Go to your boards' : 'Sign in'}</a></p></Page>;
  if (!c.signup) return <Page title="Confirm your email"><p>Is <strong className="wrap">{c.email}</strong> your email address?</p><Err>{error}</Err><button className="primary big" disabled={busy} onClick={() => run(async () => { await api('POST', `confirm/${token}`, { go: true }); setDone(true); })}>Yes, confirm it</button></Page>;
  const submit = (e) => { e.preventDefault(); const name = val(e, 'name'), pass = val(e, 'password'); run(async () => { await api('POST', `confirm/${token}`, { go: true, name, key: await stretch(c.email, long(pass)) }); location.href = '/'; }); };
  return (
    <Page title="Finish your account"><form onSubmit={submit}>
      <Pill label="Email" id="email" type="email" value={c.email} readOnly autoComplete="username" />
      <Pill label="Your name" id="name" maxLength={40} autoComplete="name" autoFocus />
      <Pill label="Password" id="password" type="password" autoComplete="new-password" hint="At least 10 characters." />
      <Err>{error}</Err><button className="primary big" disabled={busy}>{busy ? 'One moment…' : 'Create account'}</button></form></Page>
  );
}

export function SignUp({ home }) {
  if (home.signup !== 'open') return <Page title="You need an invite"><p>Ask someone who already uses this site for an invite link. Already have an account? <a href="/signin">Sign in</a></p></Page>;
  return (
    <Page title={home.first ? `Set up ${brand.name}` : 'Create an account'}>
      {home.first && <p>This is the first account, so it will run the site: it can help people who cannot sign in.</p>}
      <SignUpForm home={home} button="Create account" />
      {!home.first && <p className="aside">Already have an account? <a href="/signin">Sign in</a></p>}
    </Page>
  );
}

export function Invite({ token, home }) {
  const [inv, setInv] = useState(null), [bad, setBad] = useState(''), [mode, setMode] = useState('new'), { busy, error, run } = useAction();
  useEffect(() => { api('GET', `invites/${token}`).then((i) => { setInv(i); if (i.known) setMode('old'); }, (e) => setBad(e.message)); }, [token]);
  if (bad) return <Page title="This invite does not work"><p>{bad}</p><p><a href="/">Go to your boards</a></p></Page>;
  if (!inv) return null;
  const accept = () => run(async () => { const { team } = await api('POST', `invites/${token}`, {}); location.href = `/t/${team}`; });
  const signIn = (e) => { e.preventDefault(); const email = val(e, 'email'), pass = val(e, 'password'); run(async () => { await api('POST', 'signin', { email, key: await stretch(email, pass) }); const { team } = await api('POST', `invites/${token}`, {}); location.href = `/t/${team}`; }); };
  return (
    <Page title={`Join ${inv.name}`}>
      <p>{inv.by ? `${inv.by} invited you` : 'You are invited'} to work on boards together in {brand.name}.</p>
      {home.me ? (inv.joined ? <p>You are already in this team. <a href={`/t/${inv.team}`}>Open it</a></p>
        : <><Err>{error}</Err><button className="primary big" disabled={busy} onClick={accept}>Join as {home.me.name}</button></>)
        : mode === 'new' ? <><SignUpForm home={home} invite={token} to={inv.email} button="Create account and join" /><p className="aside">Already have an account? <button className="link" onClick={() => setMode('old')}>Sign in and join</button></p></>
          : <><form onSubmit={signIn}><Pill label="Email" id="email" type="email" autoComplete="username" defaultValue={inv.email} autoFocus={!inv.email} /><Pill label="Password" id="password" type="password" autoComplete="current-password" autoFocus={!!inv.email} /><Err>{error}</Err><button className="primary big" disabled={busy}>Sign in and join</button></form><p className="aside">{home.mail && <a href="/forgot">Forgot your password?</a>} {!inv.known && <>New here? <button className="link" onClick={() => setMode('new')}>Create an account</button></>}</p></>}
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
      <Pill label="Email" id="email" type="email" value={email} readOnly autoComplete="username" />
      <Pill label="New password" id="password" type="password" autoComplete="new-password" hint="At least 10 characters." autoFocus />
      <Err>{error}</Err><button className="primary big" disabled={busy}>Save and sign in</button></form></Page>
  );
}

/** Shown only to the person who runs the site, who may not be in every team. */
function AllTeams({ org }) {
  const [teams, setTeams] = useState(null), { busy, error, run } = useAction(), many = (n, one) => `${n} ${n === 1 ? one : one === 'person' ? 'people' : `${one}s`}`;
  const load = () => api('GET', 'teams').then((r) => setTeams(r.teams));
  useEffect(() => { run(load); }, []);
  const rename = async (t) => { const name = await newName(t); if (name) run(async () => { await api('PATCH', `teams/${t.id}`, { name }); toast('Team renamed.'); await load(); }); };
  const erase = async (t) => { if (await sureToDelete(t)) run(async () => { await api('DELETE', `teams/${t.id}`); toast(`${t.name} was deleted.`); await load(); }); };
  return (
    <section className="card" id="teams"><h2>All teams</h2><p>You run this site, so you are an admin of every team, and only you can delete one. Other people’s private boards stay hidden from you.</p><Err>{error}</Err>
      {teams && <ul className="rows">{teams.map((t) => <li key={t.id}><span className="wrap"><strong>{t.name}</strong>{t.id === org?.id ? ' (organization)' : ''}<small className="sub">{t.admin ? `${t.admin}, ` : ''}{many(t.people, 'person')}, {many(t.boards, 'board')}</small></span><span className="nowrap"><button className="quiet" disabled={busy} aria-label={`Rename ${t.name}`} onClick={() => rename(t)}>Rename</button>{t.id !== org?.id && <button className="danger" disabled={busy} aria-label={`Delete ${t.name}`} onClick={() => erase(t)}>Delete</button>}</span></li>)}</ul>}
    </section>
  );
}

export function Account({ home }) {
  const { me } = home, name = useAction(), pass = useAction(), reset = useAction(), mail = useAction(), [asked, setAsked] = useState(false), [link, setLink] = useState(null);
  const saveName = (e) => { e.preventDefault(); const v = val(e, 'name'); name.run(async () => { await api('PATCH', 'me', { name: v }); toast('Name saved.'); }); };
  const savePass = (e) => { e.preventDefault(); const f = e.currentTarget, now = me.pass ? val(e, 'current') : '', next = val(e, 'next'); pass.run(async () => { long(next); await api('PATCH', 'me', { ...(me.pass ? { current: await stretch(me.email, now) } : {}), key: await stretch(me.email, next) }); f.reset(); toast('Password saved. Other devices are signed out.'); }); };
  const makeReset = (e) => { e.preventDefault(); const v = val(e, 'who'); reset.run(async () => { const r = await api('POST', 'reset-links', { email: v }); setLink({ name: r.name, url: `${location.origin}/reset/${r.token}` }); }); };
  return (
    <Shell home={home} view="account"><div className="narrow"><header><h1>Your account</h1></header><p className="lead">{me.email}{home.mail && me.verified ? ' (confirmed)' : ''}</p>
      {home.mail && !me.verified && <div className="banner"><p role="status">{asked ? 'We sent you a link. Open it to confirm your email.' : 'Your email is not confirmed yet.'}{mail.error && <> <span className="err">{mail.error}</span></>}</p>{!asked && <button className="line" disabled={mail.busy} onClick={() => mail.run(async () => { await api('POST', 'confirm-email', {}); setAsked(true); })}>Send confirmation email</button>}</div>}
      {home.mailProblem && <section className="card"><h2>Emails are not going out</h2><p>The last one failed on {new Date(home.mailProblem.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. The email service said: {home.mailProblem.why}</p></section>}
      <section className="card"><h2>Name</h2><form onSubmit={saveName}><Field label="Shown to people you work with" id="name" defaultValue={me.name} maxLength={40} /><Err>{name.error}</Err><button className="primary">Save name</button></form></section>
      {home.google && <section className="card"><h2>Google</h2>{me.google ? <p>You can sign in with Google.</p> : <a className="google" href="/api/google/start">Connect Google</a>}</section>}
      <section className="card"><h2>{me.pass ? 'Change password' : 'Add a password'}</h2><form onSubmit={savePass}><input type="hidden" autoComplete="username" value={me.email} readOnly />
        {me.pass && <Field label="Current password" id="current" type="password" autoComplete="current-password" />}<Field label="New password" id="next" type="password" autoComplete="new-password" hint="At least 10 characters." /><Err>{pass.error}</Err><button className="primary" disabled={pass.busy}>Save password</button></form></section>
      {me.owner && <AllTeams org={home.org} />}
      {me.owner && <section className="card"><h2>Help someone who forgot their password</h2><p>You run this site, so you can make a link that lets one person choose a new password. It works once, for 24 hours. Send it only to them.</p>
        <form onSubmit={makeReset}><Field label="Their email" id="who" type="email" autoComplete="off" /><Err>{reset.error}</Err><button className="primary" disabled={reset.busy}>Make a reset link</button></form>
        {link && <><p>Reset link for {link.name}:</p><CopyLink url={link.url} /></>}</section>}
      <section className="card"><button onClick={async () => { await api('POST', 'signout', {}); location.href = '/signin'; }}>Sign out</button></section>
    </div></Shell>
  );
}

const WORDS = { dark: 'Dark', light: 'Light', device: 'Same as my device', violet: 'Violet and white', iris: 'Violet', amber: 'Amber', white: 'White', ochre: 'Ochre', terracotta: 'Terracotta', sienna: 'Sienna', clay: 'Clay' };
export function Settings({ home }) {
  const [look, setLook] = useState(current), [kept, setKept] = useState(current), [saved, setSaved] = useState(false), { busy, error, run } = useAction(), [, setTurn] = useState(0);
  useEffect(() => { const q = matchMedia('(prefers-color-scheme: light)'), f = () => setTurn((n) => n + 1); q.addEventListener('change', f); return () => q.removeEventListener('change', f); }, []);
  const mode = shade(look), changed = Object.keys(LOOK).some((k) => look[k] !== kept[k]);
  const choose = (k, v) => { const next = { ...look, [k]: v }; setLook(next); preview(next); setSaved(false); };
  const save = () => run(async () => { await api('PATCH', 'me', { look }); wear(look); setKept(look); setSaved(true); });
  const undo = () => { setLook(kept); preview(kept); };
  return (
    <Shell home={home} view="settings"><div className="narrow">
      <header><h1>Settings</h1></header>
      <section className="card"><h2>Color scheme</h2><p>Only you see this. It follows you to every device you sign in on.</p>
        <fieldset className="modes"><legend>Light or dark</legend>{LOOK.mode.map((m) => <label key={m}><input type="radio" name="mode" checked={look.mode === m} onChange={() => choose('mode', m)} /><span><Icon name={m} />{WORDS[m]}</span></label>)}</fieldset>
        <fieldset className="accents"><legend>Accent</legend>{LOOK[mode].map((a) => <label key={a}><input type="radio" name="accent" checked={look[mode] === a} onChange={() => choose(mode, a)} /><span><i data-swatch={a} />{WORDS[a]}</span></label>)}</fieldset>
        <p className="hint">Light and dark each remember their own accent. Boards have their own light and dark switch, in the menu on the board.</p>
        <Err>{error && `That was not saved. ${error}`}</Err>
        <div className="save"><button className="primary" disabled={busy || !changed} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>{changed && <button className="quiet" disabled={busy} onClick={undo}>Undo</button>}<span role="status">{changed ? 'Not saved yet' : saved ? <><Icon name="check" />Saved</> : ''}</span></div>
      </section>
    </div></Shell>
  );
}
