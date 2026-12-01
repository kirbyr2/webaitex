// Where a menu goes, as native menus place theirs. Every context menu and
// button menu uses this one function (ContextMenu.jsx, the document toolbar's
// "…" menu).
//
// At a point (a right-click): down and to the right of the pointer. When the
// menu does not fit below, it opens upward from the pointer; when it does not
// fit to the right, it opens to the left. Only a menu that fits in neither
// direction is shifted, keeping a small margin from the edges, so the pointer
// stays at a corner of the menu whenever possible.
//
// From an element (a button, or a menu opened from the keyboard): below the
// element, aligned with its left edge; above it when it does not fit below;
// aligned with its right edge when it does not fit to the right.
//
// `view`: the visible viewport { x, y, width, height } (window.visualViewport,
// so that an on-screen keyboard and mobile browser bars are taken into
// account). A menu taller than the view keeps its maximum height and scrolls.

export const MENU_MARGIN = 4;

/** The visible part of the window, in client coordinates. */
export function visibleView(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return { x: 0, y: 0, width: 1024, height: 768 };
  const vv = win.visualViewport;
  if (vv) return { x: vv.offsetLeft, y: vv.offsetTop, width: vv.width, height: vv.height };
  return { x: 0, y: 0, width: win.innerWidth, height: win.innerHeight };
}

function axis(start, end, size, lo, hi, margin) {
  // start: preferred edge (the pointer, or the element's near edge) opening forward;
  // end: the edge to open backward from (the pointer again, or the element's far edge).
  if (start + size <= hi - margin) return start;
  if (end - size >= lo + margin) return end - size;
  // Neither: shift, keeping the margin (and the top or left edge visible).
  return Math.max(lo + margin, Math.min(start, hi - margin - size));
}

/**
 * The menu's top-left corner and maximum height.
 *   at:   { x, y } a point, or { rect: { left, top, right, bottom } } an element
 *   size: { width, height } of the menu as rendered
 */
export function placeMenu(at, size, view, margin = MENU_MARGIN) {
  const maxHeight = Math.max(40, view.height - 2 * margin);
  const height = Math.min(size.height, maxHeight);
  const width = Math.min(size.width, Math.max(40, view.width - 2 * margin));
  const loX = view.x;
  const hiX = view.x + view.width;
  const loY = view.y;
  const hiY = view.y + view.height;
  let left;
  let top;
  if (at.rect) {
    const r = at.rect;
    top = r.bottom + height <= hiY - margin ? r.bottom : r.top - height >= loY + margin ? r.top - height : Math.max(loY + margin, Math.min(r.bottom, hiY - margin - height));
    left = axis(r.left, r.right, width, loX, hiX, margin);
  } else {
    top = axis(at.y, at.y, height, loY, hiY, margin);
    left = axis(at.x, at.x, width, loX, hiX, margin);
  }
  return { left: Math.round(left), top: Math.round(top), maxHeight: Math.floor(maxHeight) };
}
