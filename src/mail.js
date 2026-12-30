// The emails this site sends, and the two services that can send them.
import { brand } from '../client/brand.js';

/** Off until there is a sender address and a service. Everything else works without it. */
export const mailReady = (env) => !!(env.EMAIL_FROM && (env.RESEND_API_KEY || env.EMAIL));

export async function send(env, to, { subject, text, html }) {
  if (!env.RESEND_API_KEY) return void (await env.EMAIL.send({ to, from: { email: env.EMAIL_FROM, name: brand.name }, subject, text, html }));
  const request = () => fetch(env.RESEND_URL || 'https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(10_000),
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json', 'user-agent': 'whiteboard' },
    body: JSON.stringify({ from: `${brand.name} <${env.EMAIL_FROM}>`, to: [to], subject, text, html }),
  });
  let res = await request();
  if (res.status === 429) { await new Promise((r) => setTimeout(r, 1200)); res = await request(); } // a few emails a second is the limit
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.message || `Resend answered ${res.status}.`);
}

const escape = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// People choose their own names. In an email, a name must not turn into a link or a new line.
const plain = (s) => s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/[/\\@]|:(?=\/)|\.(?=[\p{L}\p{N}]{2})/gu, ' ').replace(/\s+/g, ' ').trim();

function letter(subject, lines, button, url, end) {
  const p = (s, style = '') => `<p style="margin:0 0 16px;${style}">${escape(s)}</p>`;
  return {
    subject,
    text: `${lines.join('\n\n')}\n\n${button}:\n${url}\n\n${end}\n`,
    html: `<!doctype html><html lang="en"><body style="margin:0;padding:32px 20px;background:#fff;color:${brand.ink};font:16px/1.5 -apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"><div style="max-width:480px;margin:0 auto">
<p style="margin:0 0 28px;font-weight:700;font-size:20px;line-height:24px;color:${brand.logo}"><img src="${escape(new URL(url).origin)}/logo-email.png" width="96" height="21" alt="AZIZI" style="border:0;vertical-align:middle;margin-right:8px"><span style="vertical-align:middle">${escape(brand.beside)}</span></p>
${lines.map((l) => p(l)).join('\n')}
<p style="margin:24px 0"><a href="${escape(url)}" style="display:inline-block;background:${brand.primary};color:#fff;font-weight:600;text-decoration:none;padding:12px 20px;border-radius:8px">${escape(button)}</a></p>
${p('If the button does not work, copy this address into your browser:', 'font-size:14px;color:#5b6866;margin-bottom:4px')}
<p style="margin:0 0 24px;font-size:14px;word-break:break-all"><a href="${escape(url)}" style="color:${brand.primary}">${escape(url)}</a></p>
${p(end, 'font-size:14px;color:#5b6866')}
</div></body></html>`,
  };
}

export const letters = {
  signup: (url) => letter(`Finish creating your ${brand.name} account`, ['Confirm this is your email address, then choose a name and password.'], 'Confirm and continue', url, 'This link works once, for 24 hours. If you did not ask for an account, ignore this email and nothing will be created.'),
  exists: (url) => letter(`You already have an account on ${brand.name}`, ['Someone, probably you, tried to create an account with this email address. It already has one, so you can sign in.'], 'Sign in', url, 'Forgot your password? You can choose a new one from the sign-in page. If this was not you, you can ignore this email.'),
  confirm: (url) => letter(`Confirm your email for ${brand.name}`, ['Confirm that this email address belongs to your account.'], 'Confirm email', url, 'This link works once, for 24 hours. If you do not have an account, you can ignore this email.'),
  reset: (url) => letter(`Choose a new password for ${brand.name}`, ['Someone asked to reset the password for your account.'], 'Choose a new password', url, 'This link works once, for 1 hour. If this was not you, ignore this email and your password stays the same.'),
  invite: (url, by, team) => letter(`${plain(by)} invited you to ${plain(team)}`, [`${plain(by)} invited you to join ${plain(team)}, to work on boards together in ${brand.name}.`], 'Accept the invite', url, 'This link works once, for 14 days. It is meant for you, so please do not forward it.'),
};
