import { useEffect, useRef, useState } from 'react';
import { brand } from './brand.js';
import { BARS, BARS_WIDTH, LETTERS, SIZE } from './logo.js';
import { toast } from './ui.js';

export function Dialog({ title, onClose, children, wide }) {
  const box = useRef(null);
  useEffect(() => { const d = box.current; d.showModal(); return () => d.close(); }, []);
  return (
    <dialog ref={box} className={`ask${wide ? ' wide' : ''}`} onCancel={(e) => { e.preventDefault(); onClose(); }} onKeyDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.target === box.current && onClose()}>
      <div className="head"><h2>{title}</h2><button className="quiet x" aria-label="Close" onClick={onClose}>×</button></div>
      {children}
    </dialog>
  );
}

/** Runs an action, showing any error, and stops double clicks. */
export function useAction() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const run = async (f) => {
    if (busy) return;
    setBusy(true); setError('');
    try { return await f(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return { busy, error, setError, run };
}

export async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done); return true; } catch { toast('Could not copy. Select the link and copy it yourself.'); return false; }
}

export function CopyLink({ url, done = 'Link copied.' }) {
  return <div className="copy"><input readOnly value={url} aria-label="Link" onFocus={(e) => e.target.select()} /><button className="primary" onClick={() => copy(url, done)}>Copy link</button></div>;
}

/** In the color of the text around it, so it is light on dark. `bars` leaves out the letters. */
export const Logo = ({ bars }) => <svg className="mark" viewBox={`0 0 ${bars ? BARS_WIDTH : SIZE[0]} ${SIZE[1]}`} aria-hidden="true"><path fill="currentColor" fillRule="evenodd" d={bars ? BARS : BARS + LETTERS} /></svg>;
export const Brand = () => <a className="brand" href="/" aria-label={brand.name}><Logo /><span>{brand.beside}</span></a>;
export const Avatar = ({ name }) => { let h = 0; for (const c of name) h = (h * 31 + c.codePointAt(0)) % 360; return <span className="avatar" style={{ background: `hsl(${h} 55% 82%)` }} aria-hidden="true">{[...name][0]?.toUpperCase()}</span>; };

export function when(t) {
  if (!t) return 'Never';
  const min = (Date.now() - t) / 60_000;
  if (min < 2) return 'Just now';
  if (min < 60) return `${Math.floor(min)} min ago`;
  if (min < 60 * 24) { const h = Math.floor(min / 60); return `${h} hour${h > 1 ? 's' : ''} ago`; }
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: min > 60 * 24 * 300 ? 'numeric' : undefined });
}
