// Where a zoomed image lies (update39, components/ImageZoom.jsx). img: its own
// size { w, h }; box: the space { w, h } it is shown in, with what stays free
// around the fitted image { x, top, bottom } (the bar at the bottom).
//
// A view is null (fitted) or { scale, u, v }: the zoom (1: one image pixel per
// CSS pixel) and the point of the image, as fractions, at the middle of the
// box; so it keeps its place when the box changes (a window, a turned phone).
//
// A zoomed image always covers the place it had when fitted: every edge can be
// moved into sight, a zoom around a point keeps that point where it is, and
// zooming out ends exactly at the fitted place.

export const MAX_IMAGE_ZOOM = 8;
const STEP = 1.25;

const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

/** The fitted image: whole, and never larger than it is. */
function fitted(img, box) {
  const scale = Math.max(0.001, Math.min(1, (box.w - 2 * box.x) / img.w, (box.h - box.top - box.bottom) / img.h));
  const w = img.w * scale; const h = img.h * scale;
  return { scale, w, h, left: (box.w - w) / 2, top: box.top + (box.h - box.top - box.bottom - h) / 2 };
}

/** The image as shown: { scale, left, top, w, h, fit, min }. */
export function placed(img, box, view) {
  const f = fitted(img, box);
  if (!view || view.scale <= f.scale) return { ...f, fit: true, min: f.scale };
  const w = img.w * view.scale; const h = img.h * view.scale;
  return {
    scale: view.scale, w, h, fit: false, min: f.scale,
    left: clamp(box.w / 2 - view.u * w, f.left + f.w - w, f.left),
    top: clamp(box.h / 2 - view.v * h, f.top + f.h - h, f.top),
  };
}

/** The view with the image's point (fx, fy) at (x, y) of the box, at this zoom; null when that is no larger than fitted. */
export function putPoint(img, box, scale, fx, fy, x, y) {
  const s = Math.min(MAX_IMAGE_ZOOM, scale);
  const f = fitted(img, box);
  if (s <= f.scale * 1.0005) return null;
  const w = img.w * s; const h = img.h * s;
  const at = placed(img, box, { scale: s, u: (box.w / 2 - (x - fx * w)) / w, v: (box.h / 2 - (y - fy * h)) / h });
  return { scale: s, u: (box.w / 2 - at.left) / w, v: (box.h / 2 - at.top) / h };
}

/** The point of the image, as fractions, that is shown at (x, y) of the box. */
export function pointAt(at, x, y) {
  return { fx: clamp((x - at.left) / at.w, 0, 1), fy: clamp((y - at.top) / at.h, 0, 1) };
}

/** Zoomed to `scale` around a point of the box (default: its middle). */
export function zoomTo(img, box, view, scale, x = box.w / 2, y = box.h / 2) {
  const at = placed(img, box, view);
  const { fx, fy } = pointAt(at, x, y);
  return putPoint(img, box, scale, fx, fy, at.left + fx * at.w, at.top + fy * at.h);
}

/** Moved by (dx, dy). */
export function panBy(img, box, view, dx, dy) {
  const at = placed(img, box, view);
  return at.fit ? null : putPoint(img, box, at.scale, 0, 0, at.left + dx, at.top + dy);
}

/** The zoom after a press of + (1) or − (-1): the actual size is not jumped over. */
export function stepZoom(scale, dir) {
  const next = dir > 0 ? scale * STEP : scale / STEP;
  return (scale - 1) * (next - 1) < -1e-9 ? 1 : next;
}

/** What a double-click zooms to: fitted when zoomed (null), else the actual size, or twice that if that is what fits. */
export function toggleZoom(at) {
  if (!at.fit) return null;
  return at.scale < 0.999 ? 1 : 2;
}
