// A frame's background color and corner radius. Excalidraw has neither, so both
// are kept in the frame's customData, and vite.config.js adds calls to
// window.frameLook where Excalidraw draws frames, on screen and in exports.
const HEX = /^#[0-9a-f]{6}$/i;

/** Checked here, because it may come from someone else's browser. */
export function look(frame) {
  const { fill, radius } = frame.customData ?? {};
  return {
    fill: HEX.test(fill) ? fill : null,
    radius: Number.isFinite(radius) ? Math.min(Math.max(0, radius), Math.abs(frame.width) / 2, Math.abs(frame.height) / 2) : null,
  };
}

window.frameLook = {
  /** `usual` is Excalidraw's own radius, for frames nobody has changed. */
  radius: (frame, usual) => look(frame).radius ?? usual,
  /** Under everything else on the board, because Excalidraw draws a frame after what is inside it. */
  paint(elements, context, app) {
    if (!app.frameRendering.enabled) return;
    for (const f of elements) {
      const { fill, radius } = look(f);
      if (f.type !== 'frame' || f.isDeleted || !fill) continue;
      context.save(); context.globalAlpha = f.opacity / 100; context.fillStyle = fill; context.beginPath();
      context.roundRect(f.x + app.scrollX, f.y + app.scrollY, f.width, f.height, radius ?? 8 / app.zoom.value);
      context.fill(); context.restore();
    }
  },
  svg(elements, root, config) {
    if (!config.frameRendering.enabled) return;
    for (const f of elements) {
      const { fill, radius } = look(f);
      if (f.type !== 'frame' || f.isDeleted || !fill) continue;
      const r = root.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'rect');
      for (const [k, v] of Object.entries({ x: f.x + config.offsetX, y: f.y + config.offsetY, width: f.width, height: f.height, rx: radius ?? 8, fill, 'fill-opacity': f.opacity / 100 })) r.setAttribute(k, v);
      root.appendChild(r);
    }
  },
};
