// A Note's popup on a document (PDF, DjVu, Markdown, HTML): placed on the side
// of the Note where there is room, decided once when it opens, and always
// shown whole: the popup comes first, the selection may be covered.
//
// - Vertically: below the selection when there is more room below than above
//   in the visible document area, else above (its bottom edge 10 px above the
//   selection, and anchored there: a change of content moves only its top).
// - Across: a Note in the right half lines the popup's right edge up with the
//   selection's; in the left half, left with left. Always inside the visible
//   area, 8 px from its edges.
// - With under 240 px above and below but room beside the selection: to its
//   left or right (the wider side), the top level with the selection, as tall
//   as the area below that.
// - With no room on any side (a selection over most of the view): inside the
//   selection, at its bottom, within the visible area.
// - Its height is limited to the visible area. Taller than the room on its
//   side, it moves toward the selection, over it, just far enough to be whole
//   (fitNotePopup); shorter again, it moves back as far as its height allows.
//   It scrolls inside only when it is taller than the whole area. Measured
//   when its height changes (a ResizeObserver), not on every render.
//
// The side does not change while the popup is open (switching Code/PDF,
// content growing, dragging a handle); scrolling carries it with its Note.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

import { placeNotePopup, fitNotePopup, GAP } from '../notepopup.js';

export { placeNotePopup, fitNotePopup };

/**
 * The popup element. sel: the selection's rectangle { x, y, w, h } in the
 * coordinates of the element the popup is positioned in; areaRef: the
 * scrolling document area.
 */
export function NotePopup({ sel, areaRef, maxWidth = 440, class: cls = '', children, ...rest }) {
  const ref = useRef(null);
  const [place, setPlace] = useState(null);
  const [fit, setFit] = useState(null);
  const selRef = useRef(sel);
  selRef.current = sel;
  /** The selection's client rectangle now. */
  const selClient = (el) => {
    const parent = el.offsetParent || el.parentElement;
    const pr = parent.getBoundingClientRect();
    const s = selRef.current;
    return { left: pr.left + s.x, top: pr.top + s.y, right: pr.left + s.x + s.w, bottom: pr.top + s.y + s.h };
  };
  useLayoutEffect(() => {
    const el = ref.current;
    const area = areaRef && areaRef.current;
    if (!el || !area) return;
    setPlace(placeNotePopup(selClient(el), area.getBoundingClientRect(), maxWidth));
  }, []);
  // Whole: measured when the popup's height changes (and once placed).
  useLayoutEffect(() => {
    const el = ref.current;
    const area = areaRef && areaRef.current;
    if (!el || !area || !place) return undefined;
    const measure = () => {
      if (!el.isConnected) return;
      // The anchor now (the document may have scrolled since the popup opened).
      const s = selClient(el);
      const anchor = place.side === 'below' ? s.bottom + GAP : place.side === 'above' ? s.top - GAP
        : place.side === 'inside' ? s.bottom + place.shiftY : s.top + place.shiftY;
      const next = fitNotePopup({ ...place, anchor }, area.getBoundingClientRect(), el.scrollHeight);
      setFit((f) => (f && f.dy === next.dy && f.maxHeight === next.maxHeight ? f : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    return () => ro.disconnect();
  }, [place]);
  const p = place || { side: 'below', alignRight: false, width: maxWidth, maxHeight: null, shiftX: 0, shiftY: 0 };
  const dy = fit ? fit.dy : 0;
  const maxHeight = fit ? fit.maxHeight : p.maxHeight;
  let left;
  let top;
  if (p.side === 'below' || p.side === 'above' || p.side === 'inside') {
    left = (p.alignRight ? sel.x + sel.w - p.width : sel.x) + p.shiftX;
    top = (p.side === 'below' ? sel.y + sel.h + GAP : p.side === 'above' ? sel.y - GAP : sel.y + sel.h + p.shiftY) + dy;
  } else {
    left = (p.side === 'right' ? sel.x + sel.w + GAP : sel.x - GAP - p.width) + p.shiftX;
    top = sel.y + p.shiftY;
  }
  const style = {
    left: `${left}px`, top: `${top}px`, width: `${p.width}px`,
    ...(p.side === 'above' || p.side === 'inside' ? { transform: 'translateY(-100%)' } : {}),
    ...(maxHeight != null ? { maxHeight: `${maxHeight}px`, overflowY: 'auto' } : {}),
    ...(place && fit ? {} : { visibility: 'hidden' }),
  };
  return (
    <div ref={ref} class={`note-popup ${cls}`.trim()} data-side={p.side} data-align={p.alignRight ? 'right' : 'left'} style={style} {...rest}>
      {children}
    </div>
  );
}
