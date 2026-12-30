import { MAX_ORIGINAL, MAX_STICKER } from '../src/rules.js';

export const toDataURL = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });

const PREVIEW = 1920, LIGHT = 300_000; // boards show at most this many pixels a side; files under this many bytes are left as they are
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const encode = (c, type, quality) => new Promise((ok) => c.toBlob(ok, type, quality));

/** Photos added here whose full-size file still has to go to the server: id -> File. */
export const originals = new Map();
/** Ids of pictures already made light, or light enough, which must not be re-encoded. */
export const ready = new Set();
const ids = new WeakMap();

/** Excalidraw asks this for every image added, before shrinking it. Same ids as its own, so a photo added twice is stored once. */
export async function fileId(file) {
  const id = [...new Uint8Array(await crypto.subtle.digest('SHA-1', await file.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');
  ids.set(file, id);
  if (file.size > LIGHT && file.type !== 'image/svg+xml') originals.set(id, file); // also gives a photo from before originals were kept its original
  return id;
}

/** The light copy a board shows. The browser decodes and scales it in the background. Null: let Excalidraw do it. */
window.previewImage = async (file, max = PREVIEW) => {
  if (file.type === 'image/svg+xml') return max === PREVIEW ? file : null;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
    const w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, max / Math.max(w, h)), id = ids.get(file);
    const hidden = file.size <= LIGHT && /Exif|eXIf|EXIF|xmp|XMP/.test(new TextDecoder('latin1').decode(await file.arrayBuffer())); // may say where it was taken: only for people who can edit
    if (max === PREVIEW && k === 1 && file.size <= LIGHT && !hidden) { originals.delete(id); ready.add(id); return file; }
    const size = { resizeWidth: Math.max(1, Math.round(w * k)), resizeHeight: Math.max(1, Math.round(h * k)), resizeQuality: 'high' };
    const bmp = await createImageBitmap(file, size), c = canvas(size.resizeWidth, size.resizeHeight);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
    if (max !== PREVIEW) return new File([await encode(c, 'image/png')], 'cursor.png', { type: 'image/png' });
    let small = await encode(c, 'image/webp', 0.85);
    if (small?.type !== 'image/webp' && file.type === 'image/jpeg') small = await encode(c, 'image/jpeg', 0.85); // Safari cannot make WebP
    if (!small) return null;
    if (k === 1 && small.size >= file.size && !hidden) { originals.delete(id); ready.add(id); return file; }
    if (id) { originals.set(id, file); ready.add(id); }
    return new File([small], file.name, { type: small.type });
  } catch { return null; } finally { URL.revokeObjectURL(url); }
};

/**
 * For pictures that came another way, such as from a board file. Re-encodes
 * them as WebP and keeps whichever version is smaller.
 */
export async function shrink(file) {
  const original = await (await fetch(file.dataURL)).blob();
  if (!/^image\/(png|jpeg|bmp|avif|webp)$/.test(original.type) || original.size < 30_000) return original; // leaves SVGs and animations alone
  try {
    const bmp = await createImageBitmap(original), k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const small = await new Promise((ok) => c.toBlob(ok, 'image/webp', 0.85));
    return small && small.type === 'image/webp' && small.size < original.size ? small : original;
  } catch { return original; }
}

const ENDINGS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/bmp': 'bmp', 'image/svg+xml': 'svg', 'image/x-icon': 'ico' };
/** Saves the picture as it is kept here. WebP, which many programs cannot open, becomes PNG; nothing is lost by that. */
export async function download(dataURL, name) {
  let blob = await (await fetch(dataURL)).blob();
  if (blob.type === 'image/webp') try {
    const bmp = await createImageBitmap(blob), c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    blob = (await new Promise((ok) => c.toBlob(ok, 'image/png'))) ?? blob;
  } catch { /* save it as it is */ }
  saveBlob(blob, `${name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').trim() || 'Image'}.${ENDINGS[blob.type] ?? 'png'}`);
}
const click = (href, name) => { const a = document.createElement('a'); a.href = href; a.download = name; document.body.append(a); a.click(); a.remove(); };
function saveBlob(blob, name) { const url = URL.createObjectURL(blob); click(url, name); setTimeout(() => URL.revokeObjectURL(url), 60_000); }

/** Saves the photo exactly as it was added. False if the server does not have it. */
export async function downloadOriginal(url, id) {
  if (originals.has(id)) { const file = originals.get(id); saveBlob(file, file.name); return true; } // still on its way to the server
  const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
  if (res.status === 204) return false;
  if (!res.ok) throw new Error('The server did not answer. Try again in a moment.');
  const name = /filename\*=UTF-8''(\S+)/.exec(res.headers.get('content-disposition'))?.[1];
  click(url, name ? decodeURIComponent(name) : 'Photo'); return true;
}
/** Whether this is a copy that was made smaller. */
export const wasShrunk = async (dataURL) => { try { const b = await createImageBitmap(await (await fetch(dataURL)).blob()); return [1440, PREVIEW].includes(Math.max(b.width, b.height)) && `${b.width} × ${b.height}`; } catch { return false; } };

/** Sends one original. Returns what to tell the person if it can never be kept. */
export async function sendOriginal(url, file) {
  if (file.size > MAX_ORIGINAL) return `Photos over ${MAX_ORIGINAL >> 20} MB keep only the lighter copy on the board.`;
  const there = await fetch(url, { method: 'HEAD', cache: 'no-store' });
  if (there.status === 200) return null;
  if (there.status !== 204) throw new Error();
  const res = await fetch(url, { method: 'PUT', headers: { 'content-type': file.type, 'x-wb-name': encodeURIComponent(file.name.slice(-150)) }, body: file });
  if (res.ok) return null;
  if (res.status === 507) return 'The space for original photos is full. This photo keeps only the lighter copy on the board.';
  if ([403, 413, 415].includes(res.status)) return 'The original of that photo could not be stored. The board keeps the lighter copy.';
  throw new Error();
}

/** A small copy for the list of boards, cut to its shape from the middle of the picture. */
export async function coverOf(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
    const W = 240, H = 160, w = img.naturalWidth || W, h = img.naturalHeight || H, k = Math.max(W / w, H / h), c = canvas(W, H), x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.imageSmoothingQuality = 'high';
    x.drawImage(img, (W - w * k) / 2, (H - h * k) / 2, w * k, h * k);
    const small = await encode(c, 'image/webp', 0.85);
    return small?.type === 'image/webp' ? small : await encode(c, 'image/jpeg', 0.85);
  } catch { throw new Error('That file could not be read as a picture.'); } finally { URL.revokeObjectURL(url); }
}

/** A person's own picture as a sticker: small, and still see-through where it was. */
export async function stickerOf(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
    const w = img.naturalWidth || 480, h = img.naturalHeight || 480; let blob;
    for (const max of [480, 320, 200]) { // Safari cannot make WebP, and its PNG may come out too big
      const k = file.type === 'image/svg+xml' ? max / Math.max(w, h) : Math.min(1, max / Math.max(w, h)), c = canvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))), x = c.getContext('2d');
      x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height); blob = await encode(c, 'image/webp', 0.88);
      if (blob.size <= MAX_STICKER) return new File([blob], 'sticker', { type: blob.type });
    }
    throw new Error();
  } catch { throw new Error('That file could not be read as a picture.'); } finally { URL.revokeObjectURL(url); }
}
