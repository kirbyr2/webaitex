// Two-finger pinch on the PDF (update29, phones): it zooms around the
// midpoint of the fingers, keeping the content under them in place; moving
// both fingers scrolls. During the gesture the pages follow the fingers as a
// CSS transform; on release the PDF is rendered again at the new zoom.

/** The zoom range of the toolbar's zoom buttons and Ctrl+wheel. */
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 6;

const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Where a pinch is now: from the two fingers at the start ([a, b]) and now,
 * at `scale`: { next (the new zoom, in range), k (next / scale), mid (now),
 * dx, dy (how far the midpoint moved) }.
 */
export function pinchAt(start, now, scale, min = MIN_ZOOM) {
  const m0 = mid(start[0], start[1]);
  const m = mid(now[0], now[1]);
  const d0 = dist(start[0], start[1]) || 1;
  const raw = scale * (dist(now[0], now[1]) / d0);
  const next = Math.round(Math.min(MAX_ZOOM, Math.max(Math.min(min, scale), raw)) * 1000) / 1000;
  return { next, k: next / scale, mid: m, start: m0, dx: m.x - m0.x, dy: m.y - m0.y };
}

/** Whether a pinch changed the zoom enough to render again (else it was a two-finger scroll). */
export const zoomed = (p) => Math.abs(p.k - 1) >= 0.02;

/** The CSS transform of the pages during a pinch: origin at the start midpoint (in the pages' own box). */
export function pinchTransform(p, pagesRect) {
  return {
    origin: `${p.start.x - pagesRect.left}px ${p.start.y - pagesRect.top}px`,
    transform: `translate(${p.dx}px, ${p.dy}px) scale(${p.k})`,
  };
}

// A page shown whole does not shrink further (update38 §10): the pinch that got
// there stops, and a new inward one is the browser's (Safari's tab overview).
// The PDF then leaves the touches alone, and mobile/viewport.js the gesture events.
export const handoff = { on: false };

/** Whether the fingers moved together (inward), apart (outward), or not yet either way. */
export function pinchDirection(start, now, slack = 0.5) {
  const d = dist(now[0], now[1]) - dist(start[0], start[1]);
  return d <= -slack ? 'in' : d >= slack ? 'out' : null;
}
