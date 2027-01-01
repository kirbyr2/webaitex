// Where the bubbles of a reply's marks stand, and the explanation one opens
// (update46, item 7). Pure geometry, in pixels.

const hit = (a, b, gap) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/**
 * Bubbles beside their lines, none over another or over a Note's number.
 *   list   [{ id, x, y, side, at }]: where each belongs (its top left
 *          corner), which margin it is in, and where its words begin in the line
 *   taken  [{ x, y, w, h }]: what is there already
 *   min, max: the leftmost and rightmost x there is room for
 * Those that would cover one go outward, and below when there is no room.
 * Returns id → { x, y }.
 */
export function placeBubbles(list, { size, taken = [], min = -Infinity, max = Infinity, gap = 2 }) {
  const out = new Map();
  const put = taken.map((r) => ({ ...r }));
  const row = (b) => Math.round(b.y / (size / 2));
  for (const b of [...list].sort((a, c) => row(a) - row(c) || a.at - c.at)) {
    const x0 = Math.max(min, Math.min(max, b.x));
    const step = (size + gap) * (b.side === 'left' ? -1 : 1);
    let place = null;
    for (let down = 0; !place; down += 1) {
      for (let k = 0; k < 4 && !place; k += 1) {
        const at = { x: x0 + k * step, y: b.y + down * (size + gap) / 2, w: size, h: size };
        if (k && (at.x < min || at.x > max)) break;
        if (!put.some((r) => hit(at, r, gap - 0.5))) place = at;
      }
      if (down > 400) place = { x: x0, y: b.y, w: size, h: size };
    }
    put.push(place);
    out.set(b.id, { x: place.x, y: place.y });
  }
  return out;
}

const GAP = 8;
const EDGE = 8;
const LEAST = 84; // with less room on both sides it stands over the lines, at the bottom

/**
 * Where an open explanation stands: below the lines it explains when it fits
 * there, else above, else on the side with more room, where it scrolls.
 *   area   what is visible of the document: { left, top, right, bottom }
 *   keep   the lines and the bubble, which stay visible
 *   across { left, right } of the bubble, side: the margin it is in
 */
export function placeExplanation({ area, keep, across, side = 'right', width, height }) {
  const top = area.top + EDGE;
  const bottom = area.bottom - EDGE;
  const below = bottom - Math.max(keep.bottom + GAP, top);
  const above = Math.min(keep.top - GAP, bottom) - top;
  const x = Math.max(area.left + EDGE, Math.min(area.right - EDGE - width, side === 'left' ? across.left : across.right - width));
  if (height <= below) return { side: 'below', x, y: Math.max(keep.bottom + GAP, top), max: below };
  if (height <= above) return { side: 'above', x, y: Math.min(keep.top - GAP, bottom) - height, max: above };
  if (Math.max(above, below) < LEAST) { const max = Math.max(LEAST, (bottom - top) * 0.45); return { side: 'over', x, y: bottom - Math.min(max, height), max }; }
  return below >= above ? { side: 'below', x, y: Math.max(keep.bottom + GAP, top), max: below } : { side: 'above', x, y: top, max: above };
}
