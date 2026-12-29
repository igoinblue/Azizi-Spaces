// "Continue with Google": OpenID Connect, authorization code flow with PKCE.
import { randomId } from './directory.js';
import { readCookie } from './worker.js';

const STATE = 'wb_google';
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const fromB64url = (s) => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))));
const go = (to, cookies = []) => { const h = new Headers({ location: to, 'cache-control': 'no-store' }); for (const c of cookies) h.append('set-cookie', c); return new Response(null, { status: 302, headers: h }); };

export async function google(request, env, { url, token, directory, sessionCookie }) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return new Response('Google sign-in is not set up here.', { status: 404 });
  const callback = `${url.origin}/api/google/callback`, secure = url.protocol === 'https:' ? '; Secure' : '';
  const cookie = (v, age) => `${STATE}=${v}; Path=/api/google; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`;

  if (url.pathname === '/api/google/start') {
    const state = randomId(), verifier = randomId(64), take = (k) => (url.searchParams.get(k) ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 64);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const q = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: callback, response_type: 'code', scope: 'openid email profile', state, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' });
    return go(`https://accounts.google.com/o/oauth2/v2/auth?${q}`, [cookie([state, verifier, take('invite'), take('board')].join('.'), 600)]);
  }
  if (url.pathname !== '/api/google/callback') return new Response('Not found', { status: 404 });

  const [state, verifier, invite, board] = readCookie(request, STATE).split('.');
  const fail = (why) => go(`/signin?problem=${encodeURIComponent(why)}`, [cookie('', 0)]);
  if (!state || state !== url.searchParams.get('state')) return fail('That sign-in took too long. Try again.');
  const code = url.searchParams.get('code');
  if (!code) return fail('Google sign-in was cancelled.');
  const res = await fetch(env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token', {
    method: 'POST', body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: callback, grant_type: 'authorization_code', code_verifier: verifier }),
  });
  if (!res.ok) return fail('Google did not confirm the sign-in. Try again.');
  // The token comes straight from Google over HTTPS, so its signature needs no second check.
  let who;
  try { who = fromB64url((await res.json()).id_token.split('.')[1]); } catch { return fail('Google did not confirm the sign-in. Try again.'); }
  if (who.aud !== env.GOOGLE_CLIENT_ID || !['https://accounts.google.com', 'accounts.google.com'].includes(who.iss) || who.exp * 1000 < Date.now()) return fail('Google did not confirm the sign-in. Try again.');
  if (!who.email || who.email_verified !== true) return fail('That Google account has no confirmed email.');

  const out = await directory.googleSignIn({ sub: String(who.sub), address: who.email.toLowerCase(), name: who.name, invite, token });
  if (out.error) return fail(out.error);
  const next = out.next ?? (invite ? `/invite/${invite}` : board ? `/b/${board}` : '/');
  return go(next, [cookie('', 0), ...(out.session ? [sessionCookie(url, out.session)] : [])]);
}
