// Light or dark, and the accent, of every page except the boards. Each person's
// choice is kept with their account, and in this browser so pages open in it at once.
import { prefs } from './ui.js';

export const START = { mode: 'dark', dark: 'violet', light: 'ochre' };
const day = matchMedia('(prefers-color-scheme: light)'), root = document.documentElement;
let worn = null;
export const shade = (look) => (look.mode === 'device' ? (day.matches ? 'light' : 'dark') : look.mode);
function show() {
  root.classList.toggle('space', !!worn); if (!worn) return;
  const mode = shade(worn); root.dataset.mode = mode; root.dataset.accent = worn[mode];
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--canvas').trim());
}
export const current = () => ({ ...START, ...prefs.get('look', {}) });
export function wear(look) { worn = { ...START, ...look }; prefs.set('look', worn); show(); }
/** The pages for people who are not signed in have a look of their own. */
export function undress() { worn = null; show(); }
day.addEventListener('change', show);
