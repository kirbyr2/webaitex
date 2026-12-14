// Where a dragged file-tree row may go (update28, update29), without the
// page's state: the entries a move takes, whether a folder may receive them
// and why not, and the folder a drop on an element stands for.

export const parentOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.');
const within = (dir, p) => dir === p || dir.startsWith(`${p}/`);

/** The entries a move takes: a folder once, without its own descendants also picked. */
export function topLevel(paths) {
  const set = [...new Set(paths)];
  return set.filter((p) => !set.some((q) => q !== p && p.startsWith(`${q}/`)));
}

/** Whether `paths` (repository-relative) may move into `dir` ('.' is the root). */
export function canMoveInto(dir, paths) {
  return dropVerdict(dir, paths).ok;
}

/**
 * Whether `paths` may be dropped into `dir`, and why not: { ok, reason }
 * with reason 'itself' (the folder dragged, or one of its subfolders) or
 * 'already' (every item is already in that folder).
 */
export function dropVerdict(dir, paths) {
  if (!paths || !paths.length || !dir) return { ok: false, reason: null };
  const top = topLevel(paths);
  if (top.some((p) => within(dir, p))) return { ok: false, reason: 'itself' };
  if (top.every((p) => parentOf(p) === dir)) return { ok: false, reason: 'already' };
  return { ok: true, reason: null };
}

/** The folder a drop on `el` goes into: a folder's row is that folder; anything else is in the folder box around it, else the root. */
export function dropTargetOf(el) {
  const row = el && el.closest ? el.closest('.tree-row[data-path]') : null;
  if (row && row.dataset.dir === 'yes') return row.dataset.path;
  const box = el && el.closest ? el.closest('[data-dir-box]') : null;
  return box ? box.dataset.dirBox : '.';
}


/** The label's height (px) and the room above it inside the box (update30). */
export const LABEL_H = 16;
export const LABEL_GAP = 3;

/**
 * The top of the drop hint, in the tree's content coordinates (update30): at
 * the top right of the box, or at the top of the visible tree when the box's
 * top has scrolled above it, never below the box's bottom.
 */
export function dropLabelTop({ top, height, scrollTop }) {
  const want = Math.max(top, scrollTop) + LABEL_GAP;
  return Math.max(top + LABEL_GAP, Math.min(want, top + height - LABEL_H - LABEL_GAP));
}

/** Auto-scroll while dragging near the tree's top or bottom edge: px per frame, negative upwards (update30). */
export const EDGE_PX = 32;
export const EDGE_MAX_SPEED = 14;
export function edgeScrollSpeed(y, top, bottom, { edge = EDGE_PX, max = EDGE_MAX_SPEED } = {}) {
  if (y < top + edge) return -Math.ceil(max * Math.min(1, (top + edge - y) / edge));
  if (y > bottom - edge) return Math.ceil(max * Math.min(1, (y - (bottom - edge)) / edge));
  return 0;
}
