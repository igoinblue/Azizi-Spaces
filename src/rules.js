// What a board accepts from its visitors, and which of two versions of an
// element wins. The winner rule must match Excalidraw's reconcileElements.
const TYPES = new Set(['rectangle', 'diamond', 'ellipse', 'arrow', 'line', 'freedraw', 'text', 'image', 'frame', 'embeddable']);
// 'iframe' and 'magicframe' are left out on purpose: they carry raw HTML that
// would run in other visitors' browsers.
export const MAX_ELEMENT = 300_000;
export const FILE_ID = /^[A-Za-z0-9_-]{8,64}$/;
export const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'image/bmp', 'image/svg+xml', 'image/x-icon']);
export const MAX_FILE = 10 * 1024 * 1024; // what boards show; vite.config.js gives Excalidraw the same limit
export const MAX_ORIGINAL = 50 * 1024 * 1024; // what Download gives back
export const MAX_STICKER = 200_000, MOST_STICKERS = 100; // a person's own stickers

const finite = (...v) => v.every(Number.isFinite);

export function accepts(e) {
  return !!e && typeof e === 'object' && typeof e.id === 'string' && e.id.length > 0 && e.id.length <= 64
    && TYPES.has(e.type) && finite(e.x, e.y, e.width, e.height)
    && Number.isInteger(e.version) && e.version > 0 && e.version < 1e9 && Number.isInteger(e.versionNonce)
    && (e.type !== 'image' || e.fileId == null || FILE_ID.test(e.fileId))
    && (!['arrow', 'line', 'freedraw'].includes(e.type) || (Array.isArray(e.points) && e.points.every((p) => Array.isArray(p) && finite(p[0], p[1]))))
    && (e.type !== 'text' || typeof e.text === 'string');
}

export const beats = (a, b) => !b || a.version > b.version || (a.version === b.version && a.versionNonce < b.versionNonce);

/** The looks people can choose. Their colors are in client/space.css. */
export const LOOK = { mode: ['light', 'dark', 'device'], dark: ['violet', 'iris', 'amber', 'white'], light: ['ochre', 'terracotta', 'sienna', 'clay'] };
