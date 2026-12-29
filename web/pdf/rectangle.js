// Rectangle gestures are measured in PDF page coordinates (before zoom).
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export function rectangleHandle(rect, point, tolerance) {
  const { x, y, w, h } = rect;
  const dx = point.x - x, dy = point.y - y;
  if (dx < -tolerance || dx > w + tolerance || dy < -tolerance || dy > h + tolerance) return null;
  const edgeX = Math.min(tolerance, w / 3);
  const edgeY = Math.min(tolerance, h / 3);
  const ew = dx <= edgeX ? 'w' : dx >= w - edgeX ? 'e' : '';
  const ns = dy <= edgeY ? 'n' : dy >= h - edgeY ? 's' : '';
  return ns + ew || 'move';
}

export function dragRectangle(start, end, size, original, handle) {
  const dx = end.x - start.x, dy = end.y - start.y;
  if (!original) {
    const x = clamp(end.x, 0, size.w), y = clamp(end.y, 0, size.h);
    return { x: Math.min(start.x, x), y: Math.min(start.y, y), w: Math.abs(x - start.x), h: Math.abs(y - start.y) };
  }
  if (handle === 'move') return { ...original, x: clamp(original.x + dx, 0, size.w - original.w), y: clamp(original.y + dy, 0, size.h - original.h) };
  let { x, y } = original;
  let right = x + original.w, bottom = y + original.h;
  if (handle.includes('w')) x = clamp(x + dx, 0, right - 1);
  if (handle.includes('e')) right = clamp(right + dx, x + 1, size.w);
  if (handle.includes('n')) y = clamp(y + dy, 0, bottom - 1);
  if (handle.includes('s')) bottom = clamp(bottom + dy, y + 1, size.h);
  return { x, y, w: right - x, h: bottom - y };
}

// ---- A box over several pages (update40 §5). One frame, in pixels over the
// pages as they are shown: pages: [{ page, x, y, w, h }], top to bottom.

/** The part of a frame on each page, in pixels from the page's corner. A sliver under `min` at either end is no part. */
export function framePages(f, pages, min) {
  const out = [];
  for (const p of pages) {
    const x = Math.max(f.x, p.x), y = Math.max(f.y, p.y);
    const w = Math.min(f.x + f.w, p.x + p.w) - x, h = Math.min(f.y + f.h, p.y + p.h) - y;
    if (w > 0 && h > 0) out.push({ page: p.page, x: x - p.x, y: y - p.y, w, h });
  }
  while (out.length > 1 && out[0].h < min) out.shift();
  while (out.length > 1 && out[out.length - 1].h < min) out.pop();
  return out;
}

/** A moved frame keeps its height: with an edge in a gap or just past it, it moves back to that page's edge. */
export function settleFrame(f, pages, min) {
  let { y } = f;
  for (let i = 1; i < pages.length; i += 1) {
    const end = pages[i - 1].y + pages[i - 1].h;
    const start = pages[i].y;
    if (y + f.h > end && y + f.h < start + min) y = end - f.h;
    else if (y > end - min && y < start) y = start;
  }
  return { ...f, y };
}
