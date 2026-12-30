// The mouse wheel zooms toward the pointer. Two fingers on a trackpad still move the board, and a pinch still zooms.
// Excalidraw asks window.wheelZoom first (see "spots" in vite.config.js); false leaves the event to Excalidraw.
const STEP = 1.15, NOTCH = 120, PAUSE = 200, EASE = 60;
let last = -Infinity, mouse = false, run = null;

/** Browsers do not say which device scrolled. A wheel moves in whole notches, straight up or down; fingers hardly ever do. */
export function fromMouse({ deltaX, wheelDeltaY, timeStamp }) {
  const notches = deltaX === 0 && wheelDeltaY !== 0 && wheelDeltaY % NOTCH === 0;
  mouse = timeStamp - last < PAUSE ? mouse && notches : notches; last = timeStamp;
  return mouse;
}

window.wheelZoom = (event, app, zoomAt, limit) => {
  // Browsers report a pinch as Ctrl and a wheel, one whole notch at a time however small. Excalidraw handles it well.
  if (event.shiftKey || event.ctrlKey || event.metaKey || !fromMouse(event)) { run = null; return false; }
  const now = app.state.zoom.value, notches = Math.max(-4, Math.min(4, event.wheelDeltaY / NOTCH));
  const going = run?.app === app && run.zoom === now;
  const next = { app, zoom: now, to: limit((going ? run.to : now) * STEP ** notches), x: event.clientX, y: event.clientY, at: performance.now() };
  if (going) { next.at = run.at; Object.assign(run, next); return true; }
  run = next;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const frame = (time) => {
    // Something else zoomed, or the board closed: leave it there.
    if (run !== next || app.unmounted || app.state.zoom.value !== next.zoom) { if (run === next) run = null; return; }
    const part = still ? 1 : 1 - Math.exp(-Math.max(8, time - next.at) / EASE), left = Math.log(next.to / next.zoom);
    next.at = time; next.zoom = Math.abs(left) * (1 - part) < 0.002 ? next.to : next.zoom * Math.exp(left * part);
    app.translateCanvas((state) => ({ ...zoomAt({ viewportX: next.x, viewportY: next.y, nextZoom: next.zoom }, state), shouldCacheIgnoreZoom: true }));
    app.resetShouldCacheIgnoreZoomDebounced();
    if (next.zoom === next.to) run = null; else requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return true;
};
