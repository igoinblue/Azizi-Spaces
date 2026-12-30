// The dots behind a board. They move with it, and are only on the screen:
// never in exports, and nothing snaps to them. vite.config.js adds a call to
// window.boardDots where Excalidraw has just painted the background.
const GAP = 22, NEAR = 16, SIZE = 1.1; // board units between dots; screen pixels between them at least; radius on the screen
let row = null, made = '';

/** Dark dots on a light background, and the other way round. Dark mode turns both. */
function color(background) {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})/i.exec(background)?.[1]; if (!hex) return '#1c2b2a38';
  const [r, g, b] = (hex.length === 3 ? [...hex].map((c) => c + c) : hex.match(/../g)).map((c) => parseInt(c, 16));
  return r * 0.3 + g * 0.59 + b * 0.11 > 110 ? '#1c2b2a38' : '#ffffff40';
}

/** `gap` is kept between NEAR and twice that by leaving dots out when zoomed out, and adding some when zoomed in. */
export function spacing(zoom) { let gap = GAP * zoom; while (gap < NEAR) gap *= 2; while (gap >= NEAR * 2) gap /= 2; return gap; }

window.boardDots = (context, app, width, height, exporting) => {
  if (exporting || app.gridModeEnabled) return;
  const gap = spacing(app.zoom.value), { a: scale } = context.getTransform(), fill = color(app.viewBackgroundColor), across = Math.ceil(width + 2 * gap), high = Math.ceil(2 * SIZE + 1);
  const whole = (v) => Math.round(v * scale) / scale; // whole pixels keep the dots sharp and alike
  // One row is drawn once per zoom level, then copied down the board. That is much quicker than drawing thousands of dots.
  const want = [gap, scale, fill, across].join();
  if (made !== want) {
    made = want; row ??= document.createElement('canvas'); row.width = Math.ceil(across * scale); row.height = Math.ceil(high * scale);
    const r = row.getContext('2d'); r.scale(scale, scale); r.fillStyle = fill; r.beginPath();
    for (let x = gap / 2; x < across; x += gap) { const at = whole(x); r.moveTo(at + SIZE, high / 2); r.arc(at, high / 2, SIZE, 0, 7); }
    r.fill();
  }
  const from = (scroll) => ((scroll * app.zoom.value) % gap + gap) % gap - gap, left = whole(from(app.scrollX) - gap / 2);
  for (let y = from(app.scrollY); y < height + high; y += gap) context.drawImage(row, left, whole(y - high / 2), row.width / scale, row.height / scale);
};
