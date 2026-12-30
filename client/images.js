export const toDataURL = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });

/**
 * Excalidraw has already scaled the picture to at most 1440 px. This re-encodes
 * it as WebP and keeps whichever version is smaller.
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
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').trim() || 'Image'}.${ENDINGS[blob.type] ?? 'png'}`;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
