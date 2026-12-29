// Every Note's mark in a Markdown or HTML preview and the source view
// (update29): the current Note keeps its style, the others are lighter, and
// numbers at about the same height are offset one after another.

/**
 * The offset index of each number: [{ id, y }] (px, the same scale as `gap`)
 * → Map(id → k), k = 0 for the first number of a row, 1 for the next…
 * Numbers within `gap` of a row's first number join that row.
 */
export function markerStacks(list, gap = 22) {
  const out = new Map();
  const sorted = [...list].sort((a, b) => a.y - b.y);
  let rowY = null;
  let k = 0;
  for (const m of sorted) {
    if (rowY == null || m.y - rowY >= gap) { rowY = m.y; k = 0; } else k += 1;
    out.set(m.id, k);
  }
  return out;
}

/**
 * Where to move the numbers so that none covers another: id → the variables
 * of its style. --stack: one after another to the left; --spread: beside a
 * navigation rail, where there is no room for that, below each other.
 */
export function markerOffsets(list, gap = 22) {
  const stacks = markerStacks(list, gap);
  const spread = new Map();
  let end = -Infinity;
  for (const m of [...list].sort((a, b) => a.y - b.y)) { const y = Math.max(m.y, end); spread.set(m.id, y - m.y); end = y + gap + 1; }
  return (id) => ({ '--stack': stacks.get(id) || 0, '--spread': `${spread.get(id) || 0}px` });
}
