// Zoom gestures over a preview. Of a computer (update39): a trackpad's pinch,
// which browsers report as a wheel with Ctrl (Safari as gesture events of its
// own), and Ctrl/Cmd + wheel; zoom(factor, x, y): times factor, around the
// pointer. Two fingers on the screen (update44): onTwoFingers.
import { handoff, pinchDirection } from './pdf/pinch.js';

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
  // On an iPhone or iPad the same events come with touches, which onTwoFingers follows: here they only
  // must not zoom the interface. (An inward pinch it leaves to Safari goes on: its tab overview.)
  const touch = (e) => { touching = e.touches.length > 0; };
  const fingers = (e) => { if (!(handoff.on && (e.scale == null || e.scale <= 1))) e.preventDefault(); };
  const start = (e) => { if (touching) { fingers(e); return; } e.preventDefault(); last = 1; };
  const change = (e) => { if (touching) { fingers(e); return; } e.preventDefault(); if (!(e.scale > 0)) return; zoom(e.scale / last, e.clientX, e.clientY); last = e.scale; };
  const list = [['wheel', wheel], ['gesturestart', start], ['gesturechange', change], ['gestureend', start], ['touchstart', touch], ['touchend', touch], ['touchcancel', touch]];
  for (const [n, fn] of list) el.addEventListener(n, fn, { passive: n.startsWith('touch') });
  return () => { for (const [n, fn] of list) el.removeEventListener(n, fn); };
}

/**
 * Two fingers on an element (or a document). start(points): the second one is
 * down; true: the page is as small as it gets, so an inward pinch from there is
 * the browser's (handoff). move(points), end(): then on, until one is lifted.
 * at(x, y): where a point of the element's document is in the window.
 * Returns the function that stops listening.
 */
export function onTwoFingers(el, { start, move, end }, at = (x, y) => ({ x, y })) {
  let first = null;
  const points = (e) => [0, 1].map((i) => at(e.touches[i].clientX, e.touches[i].clientY));
  const over = () => { if (first) { first = null; end(); } };
  const down = (e) => {
    if (e.touches.length !== 2) { over(); return; }
    first = points(e);
    handoff.on = start(first);
  };
  const moved = (e) => {
    if (!first || e.touches.length !== 2) return;
    const now = points(e);
    if (handoff.on) {
      const dir = pinchDirection(first, now);
      if (dir === 'in') { over(); return; }
      if (!dir) return;
      handoff.on = false;
    }
    if (e.cancelable) e.preventDefault();
    move(now);
  };
  const up = (e) => { if (e.touches.length < 2) { over(); handoff.on = false; } };
  const list = [['touchstart', down, true], ['touchmove', moved, false], ['touchend', up, true], ['touchcancel', up, true]];
  for (const [n, fn, passive] of list) el.addEventListener(n, fn, { passive });
  return () => { over(); for (const [n, fn] of list) el.removeEventListener(n, fn); };
}
