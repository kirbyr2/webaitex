// A Note's popup on a document (PDF, DjVu, Markdown, HTML): placed on the side
// of the Note where there is room, decided once when it opens.
//
// - Vertically: below the selection when there is more room below than above
//   in the visible document area, else above (its bottom edge 10 px above the
//   selection, and anchored there: a change of content moves only its top).
// - Across: a Note in the right half lines the popup's right edge up with the
//   selection's; in the left half, left with left. Always inside the visible
//   area, 8 px from its edges.
// - With under 240 px above and below but room beside the selection: to its
//   left or right (the wider side), the top level with the selection.
// - Its height is limited to the room on that side; the rest scrolls inside.
//
// The side does not change while the popup is open (switching Code/PDF,
// content growing, dragging a handle); scrolling carries it with its Note.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

const MARGIN = 8;
const GAP = 10;
const MIN_ROOM = 240;

/**
 * Where a popup goes, from the selection's and the visible area's client
 * rectangles: { side: 'below' | 'above' | 'left' | 'right', width, maxHeight, shiftX, shiftY }.
 * shiftX/shiftY: how far it was moved to stay inside the area.
 */
export function placeNotePopup(sel, area, maxWidth = 440) {
  const width0 = Math.max(0, Math.min(maxWidth, area.right - area.left - 2 * MARGIN));
  const below = area.bottom - MARGIN - (sel.bottom + GAP);
  const above = sel.top - GAP - (area.top + MARGIN);
  let side = below >= above ? 'below' : 'above';
  let width = width0;
  if (Math.max(below, above) < MIN_ROOM) {
    const left = sel.left - GAP - (area.left + MARGIN);
    const right = area.right - MARGIN - (sel.right + GAP);
    const room = Math.max(left, right);
    if (room >= Math.min(width0, MIN_ROOM)) { side = right >= left ? 'right' : 'left'; width = Math.min(width0, room); }
  }
  const alignRight = (sel.left + sel.right) / 2 > (area.left + area.right) / 2;
  let x;
  let maxHeight;
  let shiftY = 0;
  if (side === 'below' || side === 'above') {
    x = alignRight ? sel.right - width : sel.left;
    maxHeight = side === 'below' ? below : above;
  } else {
    x = side === 'right' ? sel.right + GAP : sel.left - GAP - width;
    const top = Math.max(area.top + MARGIN, Math.min(sel.top, area.bottom - MARGIN - 40));
    shiftY = top - sel.top;
    maxHeight = area.bottom - MARGIN - top;
  }
  const clamped = Math.max(area.left + MARGIN, Math.min(x, area.right - MARGIN - width));
  return { side, alignRight, width, maxHeight: Math.max(0, Math.floor(maxHeight)), shiftX: clamped - x, shiftY };
}

/**
 * The popup element. sel: the selection's rectangle { x, y, w, h } in the
 * coordinates of the element the popup is positioned in; areaRef: the
 * scrolling document area.
 */
export function NotePopup({ sel, areaRef, maxWidth = 440, class: cls = '', children, ...rest }) {
  const ref = useRef(null);
  const [place, setPlace] = useState(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const area = areaRef && areaRef.current;
    if (!el || !area) return;
    const parent = el.offsetParent || el.parentElement;
    const pr = parent.getBoundingClientRect();
    const s = { left: pr.left + sel.x, top: pr.top + sel.y, right: pr.left + sel.x + sel.w, bottom: pr.top + sel.y + sel.h };
    setPlace(placeNotePopup(s, area.getBoundingClientRect(), maxWidth));
  }, []);
  const p = place || { side: 'below', alignRight: false, width: maxWidth, maxHeight: null, shiftX: 0, shiftY: 0 };
  let left;
  let top;
  if (p.side === 'below' || p.side === 'above') {
    left = (p.alignRight ? sel.x + sel.w - p.width : sel.x) + p.shiftX;
    top = p.side === 'below' ? sel.y + sel.h + GAP : sel.y - GAP;
  } else {
    left = (p.side === 'right' ? sel.x + sel.w + GAP : sel.x - GAP - p.width) + p.shiftX;
    top = sel.y + p.shiftY;
  }
  const style = {
    left: `${left}px`, top: `${top}px`, width: `${p.width}px`,
    ...(p.side === 'above' ? { transform: 'translateY(-100%)' } : {}),
    ...(p.maxHeight != null ? { maxHeight: `${p.maxHeight}px`, overflowY: 'auto' } : {}),
    ...(place ? {} : { visibility: 'hidden' }),
  };
  return (
    <div ref={ref} class={`note-popup ${cls}`.trim()} data-side={p.side} data-align={p.alignRight ? 'right' : 'left'} style={style} {...rest}>
      {children}
    </div>
  );
}
