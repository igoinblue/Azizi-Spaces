// Draws the stickers into client/stickers: node art/stickers.mjs <Permanent Marker .woff2>
// The emoji are Microsoft's Fluent Emoji (MIT, fluent-emoji.json); everything else is drawn here.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const here = new URL('.', import.meta.url), out = new URL('../client/stickers/', here), emoji = JSON.parse(readFileSync(new URL('fluent-emoji.json', here))), font = readFileSync(process.argv[2]).toString('base64');

const INK = '#1f2430', PAPER = '#fffdf7';
const words = (t, x, y, size, fill = '#fff', more = '') => `<text x="${x}" y="${y}" font-family="Marker" font-size="${size}" fill="${fill}" text-anchor="middle" ${more}>${t}</text>`;
const tilt = (deg, s) => `<g transform="rotate(${deg} 120 120)">${s}</g>`;
const burst = (n, R, r, fill) => `<polygon fill="${fill}" stroke="${fill}" stroke-width="8" stroke-linejoin="round" points="${Array.from({ length: n * 2 }, (_, i) => { const a = i * Math.PI / n - Math.PI / 2, d = i % 2 ? r : R; return `${(120 + d * Math.cos(a)).toFixed(1)},${(120 + d * Math.sin(a)).toFixed(1)}`; })}"/>`;
const bubble = (fill) => `<path fill="${fill}" d="M48 40h144a34 34 0 0 1 34 34v60a34 34 0 0 1-34 34h-66l-48 42 6-42H48a34 34 0 0 1-34-34V74a34 34 0 0 1 34-34z"/>`;
const line = (d, w = 12, c = INK, more = '') => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;
const disc = (fill, r = 92) => `<circle cx="120" cy="120" r="${r}" fill="${fill}"/>`;
const label = (fill, t, size, w, more = '') => `<rect x="${120 - w / 2}" y="76" width="${w}" height="88" rx="22" fill="${fill}"/>${more || ''}${words(t, 120, 120 + size * .36, size)}`;

const drawn = {
  // Votes and status
  approved: tilt(-9, `${burst(14, 108, 94, '#1f8a5b')}<circle cx="120" cy="120" r="78" fill="none" stroke="#fff" stroke-width="4" opacity=".55"/>${line('M92 88l20 20 38-42', 15, '#fff')}${words('APPROVED', 120, 152, 27)}`),
  changes: tilt(-5, label('#e0662b', 'Needs changes', 36, 268)),
  review: tilt(4, label('#2f6fd6', 'In review', 42, 226)),
  hold: tilt(-3, `<rect x="16" y="76" width="208" height="88" rx="22" fill="#f4b63a"/><rect x="40" y="98" width="13" height="44" rx="4" fill="${INK}"/><rect x="62" y="98" width="13" height="44" rx="4" fill="${INK}"/>${words('On hold', 150, 133, 35, INK)}`),
  urgent: tilt(-8, `${burst(16, 118, 88, '#d7263d')}${words('Urgent!', 120, 134, 42)}`),
  final: tilt(6, `<path fill="#27325a" d="M50 74h152a18 18 0 0 1 18 18v56a18 18 0 0 1-18 18H50L12 128a12 12 0 0 1 0-16z"/><circle cx="46" cy="120" r="9" fill="#fff"/>${words('Final', 136, 137, 47)}`),
  question: bubble('#7c4dda') + words('?', 120, 148, 118),
  discuss: bubble('#12808a') + words('Let’s talk', 120, 120, 41),
  love: tilt(-6, `<path fill="#e8447a" d="M120 216C52 168 14 130 14 86a54 54 0 0 1 106-18A54 54 0 0 1 226 86c0 44-38 82-106 130z"/>${words('Love it', 120, 128, 46)}`),
  yes: disc('#1f8a5b') + line('M78 122l30 30 56-62', 24, '#fff'),
  no: disc('#d7263d') + line('M86 86l68 68M154 86l-68 68', 24, '#fff'),
  plus: disc('#7c4dda') + words('+1', 116, 153, 92),
  first: disc('#f4b63a') + words('1', 118, 162, 122, INK), second: disc('#e0662b') + words('2', 118, 162, 122), third: disc('#2f6fd6') + words('3', 118, 162, 122),
  // Architecture and design
  north: `<circle cx="120" cy="136" r="78" fill="${PAPER}" stroke="${INK}" stroke-width="9"/><path fill="${INK}" d="M120 34l44 158-44-28z"/><path fill="${PAPER}" stroke="${INK}" stroke-width="7" stroke-linejoin="round" d="M120 34L76 192l44-28z"/>${words('N', 120, 26, 46, '#d7263d')}`,
  section: `<path fill="${INK}" d="M120 14l106 106H14z"/><circle cx="120" cy="120" r="70" fill="${PAPER}" stroke="${INK}" stroke-width="9"/>${line('M52 120h136', 7)}${words('A', 120, 108, 48, INK)}${words('01', 120, 168, 42, INK)}`,
  revision: `<path fill="#fff1f2" stroke="#d7263d" stroke-width="10" stroke-linecap="round" d="${(() => { const p = [[50, 70], [96, 48], [146, 48], [192, 68], [212, 112], [198, 158], [152, 180], [100, 182], [52, 164], [30, 116]]; return `M${p[0]}` + p.map((_, i) => `A27 27 0 0 1 ${p[(i + 1) % p.length]}`).join(''); })()}"/><path fill="#d7263d" stroke="#d7263d" stroke-width="10" stroke-linejoin="round" d="M120 74l46 78H74z"/>${words('1', 119, 146, 50)}`,
  dimension: `<rect x="4" y="66" width="232" height="108" rx="16" fill="${PAPER}"/>${line('M24 92v62M216 92v62M24 138h192', 7)}${line('M14 148l20-20M206 148l20-20', 10)}${words('2.40 m', 120, 120, 42, '#2f6fd6')}`,
  sun: `${line('M18 176A102 102 0 0 1 222 176', 8, '#f0932b', 'stroke-dasharray="2 19"')}<g transform="translate(104 -4)">${Array.from({ length: 10 }, (_, i) => line('M56 24v-12', 9, '#f0932b', `transform="rotate(${i * 36} 56 66)"`)).join('')}<circle cx="56" cy="66" r="30" fill="#ffcb45" stroke="#f0932b" stroke-width="7"/></g><path fill="#27325a" d="M10 180h220v14H10z"/><path fill="#8b95b8" d="M70 180v-58l34-24 34 24v58z"/><path fill="#ffe7a0" d="M94 180v-34h20v34z"/>`,
  plan: `<rect x="16" y="24" width="208" height="192" rx="12" fill="#2557a7"/>${line('M44 188V52h152v136h-44M112 188H44M44 116h50M124 116h72M124 52v30', 11, '#fff')}${line('M112 188a40 40 0 0 1 40-40v40', 5, '#cfe0ff')}`,
  swatches: ['#c9a27a', '#5f7f63', '#d5cfc4', '#a2492f'].map((c, i) => `<g transform="rotate(${-36 + i * 25} 120 208)"><rect x="88" y="26" width="64" height="196" rx="10" fill="${PAPER}" stroke="${INK}" stroke-width="5"/><rect x="96" y="34" width="48" height="112" rx="4" fill="${c}"/></g>`).join('') + `<circle cx="120" cy="204" r="7" fill="${INK}"/>`,
  visit: `<path fill="#d7263d" d="M120 230C70 164 38 130 38 90a82 82 0 0 1 164 0c0 40-32 74-82 140z"/><circle cx="120" cy="90" r="55" fill="#fff"/><path fill="#f4b63a" d="M86 104a34 34 0 0 1 68 0z"/><path fill="${INK}" d="M78 104h84v10H78z"/><path fill="#d98f12" d="M113 68h14v36h-14z"/>`,
};
const all = { ...Object.fromEntries(Object.entries(emoji).map(([k, body]) => [k, { box: '0 0 32 32', body }])), ...Object.fromEntries(Object.entries(drawn).map(([k, body]) => [k, { box: '-40 -40 320 320', body }])) };

const browser = await chromium.launch({ executablePath: process.env.CHROME }), page = await browser.newPage();
await page.setContent('<p style="font-family:Marker">x</p>');
rmSync(out, { recursive: true, force: true }); mkdirSync(out);
let total = 0;
for (const [name, { box, body }] of Object.entries(all)) {
  const data = await page.evaluate(async ({ box, body, font }) => {
    const big = 960, pad = 60, svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${box}" width="${big}" height="${big}"><style>@font-face{font-family:Marker;src:url(data:font/woff2;base64,${font})}</style>${body}</svg>`;
    const img = new Image(); img.src = `data:image/svg+xml,${encodeURIComponent(svg)}`; await img.decode(); await new Promise((r) => setTimeout(r, 60));
    const make = (w, h = w) => { const c = new OffscreenCanvas(w, h); return [c, c.getContext('2d', { willReadFrequently: true })]; };
    const trim = (c, x) => { const { data, width, height } = x.getImageData(0, 0, c.width, c.height); let a = width, b = height, r = 0, d = 0; for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) if (data[(j * width + i) * 4 + 3] > 8) { a = Math.min(a, i); r = Math.max(r, i); b = Math.min(b, j); d = Math.max(d, j); } return [a, b, r - a + 1, d - b + 1]; };
    const [c, x] = make(big); x.drawImage(img, 0, 0); const [l, t, w, h] = trim(c, x);
    // The same size for every sticker, then a white edge all around, as if cut out of paper.
    const k = 440 / Math.max(w, h), W = Math.round(w * k), H = Math.round(h * k), edge = 13;
    const [art, ax] = make(W + 2 * pad, H + 2 * pad); ax.imageSmoothingQuality = 'high'; ax.drawImage(c, l, t, w, h, pad, pad, W, H);
    const [white, wx] = make(art.width, art.height); for (let i = 0; i < 48; i++) wx.drawImage(art, edge * Math.cos(i * Math.PI / 24), edge * Math.sin(i * Math.PI / 24)); wx.drawImage(art, 0, 0); wx.globalCompositeOperation = 'source-in'; wx.fillStyle = '#fff'; wx.fillRect(0, 0, art.width, art.height);
    const [all, fx] = make(art.width, art.height); fx.shadowColor = 'rgba(25,30,45,.38)'; fx.shadowBlur = 9; fx.shadowOffsetY = 3; fx.drawImage(white, 0, 0); fx.shadowColor = 'transparent'; fx.drawImage(art, 0, 0);
    const [a, b, tw, th] = trim(all, fx), [end, ex] = make(tw, th); ex.drawImage(all, a, b, tw, th, 0, 0, tw, th);
    const blob = await end.convertToBlob({ type: 'image/webp', quality: .86 }); return { w: tw, h: th, bytes: [...new Uint8Array(await blob.arrayBuffer())] };
  }, { box, body, font });
  writeFileSync(new URL(`${name}.webp`, out), Buffer.from(data.bytes)); total += data.bytes.length;
}
console.log(Object.keys(all).length, 'stickers,', Math.round(total / 1024), 'KB');
await browser.close();
