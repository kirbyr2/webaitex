// The margin drag's hit area at a page's edges (PDF reader). A page break is
// the gap between two pages; the sides are the page's left and right edges.
// Pointer mode: the gap and 4 px into the page (10 px on touch, plus wider
// sides). Text Note and Rectangle Note modes (update29, `narrow`): only about
// 2 px around the line in the middle of the gap and 3 px outside each side,
// never inside the page, so a drag from the first line draws a Note.

/**
 * The edge of a page box r ({ left, right, top, bottom }) at a client point:
 * 'top', 'bottom', 'left', 'right', null (near the page but on no edge), or
 * undefined (not near this page). gap: the space between pages; sides: whether
 * the left and right edges count (an unrotated page).
 */
export function edgeHit(r, x, y, { touch = false, narrow = false, gap = 12, sides = true } = {}) {
  if (narrow) {
    const mid = gap / 2;
    const band = 2;
    const sideOut = 3;
    if (x < r.left - sideOut || x > r.right + sideOut || y < r.top - mid - band || y > r.bottom + mid + band) return undefined;
    if (Math.abs(y - (r.top - mid)) <= band) return 'top';
    if (Math.abs(y - (r.bottom + mid)) <= band) return 'bottom';
    if (y < r.top || y > r.bottom) return null;
    if (sides && x >= r.left - sideOut && x < r.left) return 'left';
    if (sides && x > r.right && x <= r.right + sideOut) return 'right';
    return null;
  }
  const out = touch ? 14 : 6;
  const inn = touch ? 10 : 4;
  const g = gap / 2 + 1;
  if (x < r.left - out || x > r.right + out || y < r.top - g || y > r.bottom + g) return undefined;
  if (y <= r.top + inn) return 'top';
  if (y >= r.bottom - inn) return 'bottom';
  if (!sides) return null;
  if (x <= r.left + inn) return 'left';
  if (x >= r.right - inn) return 'right';
  return null;
}
