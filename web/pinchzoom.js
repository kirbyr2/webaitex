// Zoom gestures of a computer (update39): a trackpad's pinch, which browsers
// report as a wheel with Ctrl (Safari as gesture events of its own), and
// Ctrl/Cmd + wheel. zoom(factor, x, y): times factor, around the pointer.

/**
 * How much a wheel event with Ctrl/Cmd zooms: a pinch follows the fingers, a
 * wheel's notch is a step. (Told apart by size: Chrome gives a pinch's events
 * the wheelDelta of a whole notch.)
 */
export function wheelFactor(e) {
  const px = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
  return Math.exp(-Math.max(-200, Math.min(200, px)) * (e.deltaMode || Math.abs(px) >= 50 ? 0.0025 : 0.01));
}

/** Whether a wheel event is a zoom. */
export const isZoomWheel = (e) => e.ctrlKey || e.metaKey;

/** Listen on an element (or a document); returns the function that ends it. */
export function onZoomGesture(el, zoom) {
  let last = 1;
  let touching = false;
  const wheel = (e) => { if (!isZoomWheel(e)) return; e.preventDefault(); e.stopPropagation(); if (e.deltaY) zoom(wheelFactor(e), e.clientX, e.clientY); };
  // (On an iPhone or iPad the same events come with touches, which belong to whoever handles those.)
  const touch = (e) => { touching = e.touches.length > 0; };
  const start = (e) => { if (touching) return; e.preventDefault(); last = 1; };
  const change = (e) => { if (touching) return; e.preventDefault(); if (!(e.scale > 0)) return; zoom(e.scale / last, e.clientX, e.clientY); last = e.scale; };
  const list = [['wheel', wheel], ['gesturestart', start], ['gesturechange', change], ['gestureend', start], ['touchstart', touch], ['touchend', touch], ['touchcancel', touch]];
  for (const [n, fn] of list) el.addEventListener(n, fn, { passive: n.startsWith('touch') });
  return () => { for (const [n, fn] of list) el.removeEventListener(n, fn); };
}
