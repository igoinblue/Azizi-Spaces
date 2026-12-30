export class ApiError extends Error { constructor(status, body) { super(body?.error || `The server answered ${status}.`); this.status = status; this.body = body; } }

export async function api(method, path, body) {
  let res;
  try { res = await fetch(`/api/${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20_000) }); }
  catch (e) {
    if (e.name === 'TimeoutError') throw new ApiError(0, { error: 'The server took too long to answer. Try again.' });
    throw new ApiError(0, { error: 'Could not reach the server. Check your connection.' });
  }
  const out = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, out);
  return out;
}

/**
 * Turns a password into a key, slowly on purpose, so a stolen database is
 * expensive to guess against. Doing it here keeps the password in the browser
 * and keeps the slow part off the server, whose free plan allows only a few
 * milliseconds per request. The server salts and hashes the result again.
 */
export async function stretch(email, password) {
  const enc = new TextEncoder();
  // The word below is part of every stored password. It is not branding: changing it locks everyone out.
  const base = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(`whiteboard:${email.trim().toLowerCase()}`), iterations: 600_000 }, base, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
