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
