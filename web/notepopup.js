// Where a Note's popup goes (components/NotePopup.jsx): the side, and how far
// it moves over its selection to be shown whole. Pure, for the unit tests.

/**
 * A popup's default width (update24): wide enough for a line of the quote and a
 * short label such as “Lines 270–271” on one line. Never wider than the
 * document pane less its margins, so the − and × of its title bar stay visible.
 */
export const POPUP_WIDTH = 580;
const MARGIN = 8;
export const GAP = 10;
const MIN_ROOM = 240;
const NO_ROOM = 60; // less than this above and below (and no room beside): inside the selection

/**
 * Where a popup goes, from the selection's and the visible area's client
 * rectangles: { side: 'below' | 'above' | 'left' | 'right' | 'between' | 'inside', alignRight,
 * width, maxHeight, shiftX, shiftY, anchor }.
 * shiftX/shiftY: how far it was moved to stay inside the area. anchor: the
 * client y of its top (below, left, right) or bottom (above, inside) next to
 * the selection, before fitNotePopup moves it. A selection in two parts with
 * a page's margins between them has sel.gap, { y, h } from its top: the popup
 * goes there ('between') rather than over a part.
 */
export function placeNotePopup(sel, area, maxWidth = POPUP_WIDTH) {
  const width0 = Math.max(0, Math.min(maxWidth, area.right - area.left - 2 * MARGIN));
  const below = area.bottom - MARGIN - (sel.bottom + GAP);
  const above = sel.top - GAP - (area.top + MARGIN);
  // What is shown of the gap in it.
  const gapTop = sel.gap ? sel.top + sel.gap.y : 0;
  const gap = sel.gap && gapTop >= area.top ? Math.min(gapTop + sel.gap.h, area.bottom) - gapTop : 0;
  let side = below >= above ? 'below' : 'above';
  let width = width0;
  if (Math.max(below, above) < MIN_ROOM) {
    const left = sel.left - GAP - (area.left + MARGIN);
    const right = area.right - MARGIN - (sel.right + GAP);
    const room = Math.max(left, right);
    if (room >= Math.min(width0, MIN_ROOM)) { side = right >= left ? 'right' : 'left'; width = Math.min(width0, room); }
    else if (gap && gap >= MIN_ROOM + 2 * GAP) side = 'between';
    else if (Math.max(below, above) < NO_ROOM) side = 'inside';
  }
  const alignRight = (sel.left + sel.right) / 2 > (area.left + area.right) / 2;
  const full = area.bottom - area.top - 2 * MARGIN;
  let x;
  let maxHeight = full;
  let shiftY = 0;
  let anchor;
  if (side !== 'left' && side !== 'right') {
    x = alignRight ? sel.right - width : sel.left;
    if (side === 'below') anchor = sel.bottom + GAP;
    else if (side === 'between') anchor = gapTop + GAP;
    else if (side === 'above') anchor = sel.top - GAP;
    else {
      // The selection's bottom, or the area's when the selection goes past it.
      anchor = Math.min(sel.bottom, area.bottom) - MARGIN;
      shiftY = anchor - sel.bottom;
    }
  } else {
    x = side === 'right' ? sel.right + GAP : sel.left - GAP - width;
    const top = Math.max(area.top + MARGIN, Math.min(sel.top, area.bottom - MARGIN - 40));
    shiftY = top - sel.top;
    maxHeight = area.bottom - MARGIN - top;
    anchor = top;
  }
  const clamped = Math.max(area.left + MARGIN, Math.min(x, area.right - MARGIN - width));
  return { side, alignRight, width, maxHeight: Math.max(0, Math.floor(maxHeight)), shiftX: clamped - x, shiftY, anchor };
}

/**
 * How far a placed popup of this height moves to be whole (dy, client px) and
 * its height limit. place: placeNotePopup's (with anchor); area: { top, bottom }.
 * Below: its top rises, never above the area; above or inside: its bottom
 * drops, never below the area. Beside: unchanged (already as tall as it can be).
 */
export function fitNotePopup(place, area, height) {
  if (place.side === 'left' || place.side === 'right') return { dy: 0, maxHeight: place.maxHeight };
  const lo = area.top + MARGIN, hi = area.bottom - MARGIN;
  const maxHeight = Math.max(0, Math.floor(hi - lo));
  const h = Math.min(height, maxHeight);
  if (place.side === 'below' || place.side === 'between') {
    const top = Math.max(lo, Math.min(place.anchor, hi - h));
    return { dy: top - place.anchor, maxHeight };
  }
  const bottom = Math.min(hi, Math.max(place.anchor, lo + h));
  return { dy: bottom - place.anchor, maxHeight };
}

/**
 * A scroll of the document area (update23 §2): a popup that covers its
 * selection because there was no room only moves back toward its place,
 * never further over it. The fit with the selection where it is now, unless
 * that covers more than `prevDy` did: the covered amount is the smaller of
 * the two. Below: dy ≤ 0, the larger wins; above: dy ≥ 0, the smaller wins.
 * Beside or inside the selection: unchanged.
 */
export function slideNotePopup(place, area, height, prevDy) {
  const next = fitNotePopup(place, area, height);
  if (place.side === 'below') return { ...next, dy: Math.max(prevDy, next.dy) };
  if (place.side === 'above') return { ...next, dy: Math.min(prevDy, next.dy) };
  return { ...next, dy: prevDy };
}

/** The smallest size a popup can be resized to (update19 §3). */
export const MIN_WIDTH = 280;
export const MIN_HEIGHT = 160;
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/**
 * A popup moved (dir 'move') or resized (dir: the edges dragged, e.g. 'se',
 * 'w') by dx, dy from its client rectangle r at the press: its new client
 * { left, top, width, height }. It stays inside the visible area (8 px from
 * its edges) and at least MIN_WIDTH × MIN_HEIGHT.
 */
export function adjustNotePopup(r, dx, dy, dir, area) {
  const L = area.left + MARGIN, R = area.right - MARGIN, T = area.top + MARGIN, B = area.bottom - MARGIN;
  let { left, top, right, bottom } = r;
  if (dir === 'move') {
    const w = right - left, h = bottom - top;
    left = clamp(left + dx, L, Math.max(L, R - w));
    top = clamp(top + dy, T, Math.max(T, B - h));
    return { left, top, width: w, height: h };
  }
  if (dir.includes('e')) right = clamp(right + dx, left + MIN_WIDTH, Math.max(left + MIN_WIDTH, R));
  if (dir.includes('w')) left = clamp(left + dx, Math.min(L, right - MIN_WIDTH), right - MIN_WIDTH);
  if (dir.includes('s')) bottom = clamp(bottom + dy, top + MIN_HEIGHT, Math.max(top + MIN_HEIGHT, B));
  if (dir.includes('n')) top = clamp(top + dy, Math.min(T, bottom - MIN_HEIGHT), bottom - MIN_HEIGHT);
  return { left, top, width: right - left, height: bottom - top };
}
