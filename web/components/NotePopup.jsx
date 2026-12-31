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
// content growing, dragging a handle); scrolling carries it with its Note,
// except that a popup over its selection (no room when it was fitted)
// slides off it as the document scrolls to make room: on each scroll, at
// most once a frame, it is fitted again to the selection where it is now, but
// only ever back toward its place, never further over the selection
// (slideNotePopup); at its place it goes with its Note again. Its own height
// growing can still move it over the selection.
//
// One Note's popup can be resized (its edges and corners, a grip at the
// bottom right) and moved (its header), inside the visible area and at least
// 280 × 160 px. From then on that Note's popup keeps that size and position
// relative to its Note (closed and opened again too) and is no longer placed
// automatically; other Notes are unaffected. Kept in memory for this page
// only: a reload brings back automatic placement. Not on phones.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

import { placeNotePopup, fitNotePopup, slideNotePopup, adjustNotePopup, GAP, POPUP_WIDTH } from '../notepopup.js';
import { useStore } from '../store.js';
import { noteKey } from '../notekeys.js';
import { t } from '../i18n.js';
import { hint } from '../hint.js';

/** Note id → { x, y, w, h }: the popup's offset from its selection and its size, in the parent's px. */
const adjusted = new Map();
const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
// Header parts with their own click (a header press on anything else moves the popup).
const OWN_CLICK = 'button, input, textarea, select, a, [role=button], [role=radio], .quote-as';
const MOVE_THRESHOLD = 4;

export { placeNotePopup, fitNotePopup };

/**
 * The popup element. sel: the selection's rectangle { x, y, w, h } in the
 * coordinates of the element the popup is positioned in, with the gap between
 * its parts when it has two ({ y, h } from its top); areaRef: the scrolling
 * document area.
 */
export function NotePopup({ sel, areaRef, maxWidth = POPUP_WIDTH, noteId = null, class: cls = '', children, onPointerDown, ...rest }) {
  const ref = useRef(null);
  const bodyRef = useRef(null);
  const mobile = useStore((s) => !!s.mobile);
  const adjustable = !mobile && noteId != null;
  const [adj, setAdj] = useState(() => (adjustable && adjusted.get(noteKey(noteId))) || null);
  const [place, setPlace] = useState(null);
  const [fit, setFit] = useState(null);
  const selRef = useRef(sel);
  selRef.current = sel;
  /** The selection's client rectangle now. */
  const selClient = (el) => {
    const parent = el.offsetParent || el.parentElement;
    const pr = parent.getBoundingClientRect();
    const s = selRef.current;
    return { left: pr.left + s.x, top: pr.top + s.y, right: pr.left + s.x + s.w, bottom: pr.top + s.y + s.h, gap: s.gap };
  };
  useLayoutEffect(() => {
    const el = ref.current;
    const area = areaRef && areaRef.current;
    if (!el || !area) return;
    setPlace(placeNotePopup(selClient(el), area.getBoundingClientRect(), maxWidth));
  }, []);
  // Whole: measured when the popup's height changes (and once placed).
  const fitRef = useRef(null);
  fitRef.current = fit;
  useLayoutEffect(() => {
    const el = ref.current;
    const area = areaRef && areaRef.current;
    if (!el || !area || !place) return undefined;
    /** The placement with the anchor where the selection is now (the document may have scrolled). */
    const now = () => {
      const s = selClient(el);
      const anchor = place.side === 'below' ? s.bottom + GAP : place.side === 'above' ? s.top - GAP
        : place.side === 'between' && s.gap ? s.top + s.gap.y + GAP
        : place.side === 'inside' ? s.bottom + place.shiftY : s.top + place.shiftY;
      return { ...place, anchor };
    };
    const apply = (next) => setFit((f) => (f && f.dy === next.dy && f.maxHeight === next.maxHeight ? f : next));
    const measure = () => {
      if (!el.isConnected) return;
      apply(fitNotePopup(now(), area.getBoundingClientRect(), (bodyRef.current || el).scrollHeight));
    };
    measure();
    // Scrolling: over the selection, it slides back toward its place (never further over it).
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const f = fitRef.current;
        if (!el.isConnected || !f || !f.dy || (place.side !== 'below' && place.side !== 'above')) return;
        apply(slideNotePopup(now(), area.getBoundingClientRect(), (bodyRef.current || el).scrollHeight, f.dy));
      });
    };
    area.addEventListener('scroll', onScroll, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (ro) {
      ro.observe(el);
      for (const c of (bodyRef.current || el).children) ro.observe(c);
    }
    return () => { area.removeEventListener('scroll', onScroll); if (frame) cancelAnimationFrame(frame); if (ro) ro.disconnect(); };
  }, [place]);
  const p = place || { side: 'below', alignRight: false, width: maxWidth, maxHeight: null, shiftX: 0, shiftY: 0 };
  const dy = fit ? fit.dy : 0;
  const maxHeight = fit ? fit.maxHeight : p.maxHeight;
  let left;
  let top;
  if (p.side !== 'left' && p.side !== 'right') {
    left = (p.alignRight ? sel.x + sel.w - p.width : sel.x) + p.shiftX;
    top = (p.side === 'below' ? sel.y + sel.h + GAP : p.side === 'above' ? sel.y - GAP : p.side === 'between' && sel.gap ? sel.y + sel.gap.y + GAP : sel.y + sel.h + p.shiftY) + dy;
  } else {
    left = (p.side === 'right' ? sel.x + sel.w + GAP : sel.x - GAP - p.width) + p.shiftX;
    top = sel.y + p.shiftY;
  }
  /**
   * A press that moves (dir 'move') or resizes the popup. A move starts after
   * a few pixels, and its release then does not click the header.
   */
  const press = (e, dir) => {
    const el = ref.current;
    const area = areaRef && areaRef.current;
    if (!el || !area || e.button !== 0) return;
    e.stopPropagation();
    if (dir !== 'move') e.preventDefault();
    const r0 = el.getBoundingClientRect();
    const x0 = e.clientX, y0 = e.clientY, id = e.pointerId;
    let live = dir !== 'move';
    const move = (ev) => {
      if (ev.pointerId !== id) return;
      if (!live) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < MOVE_THRESHOLD) return;
        live = true;
        el.classList.add('adjusting');
      }
      ev.preventDefault();
      const n = adjustNotePopup(r0, ev.clientX - x0, ev.clientY - y0, dir, area.getBoundingClientRect());
      const pr = (el.offsetParent || el.parentElement).getBoundingClientRect();
      const s0 = selRef.current;
      const next = { x: n.left - pr.left - s0.x, y: n.top - pr.top - s0.y, w: n.width, h: n.height };
      adjusted.set(noteKey(noteId), next);
      setAdj(next);
    };
    const up = (ev) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      el.classList.remove('adjusting');
      if (live && dir === 'move') {
        const stop = (c) => { c.stopPropagation(); c.preventDefault(); };
        window.addEventListener('click', stop, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', stop, true), 0);
      }
    };
    if (dir !== 'move') el.classList.add('adjusting');
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
  };
  const down = (e) => {
    if (onPointerDown) onPointerDown(e);
    if (!adjustable || !e.target.closest) return;
    const head = e.target.closest('.note-head');
    if (head && ref.current && ref.current.contains(head) && !e.target.closest(OWN_CLICK)) press(e, 'move');
  };
  const style = adj ? {
    left: `${sel.x + adj.x}px`, top: `${sel.y + adj.y}px`, width: `${adj.w}px`, height: `${adj.h}px`,
  } : {
    left: `${left}px`, top: `${top}px`, width: `${p.width}px`,
    ...(p.side === 'above' || p.side === 'inside' ? { transform: 'translateY(-100%)' } : {}),
    ...(place && fit ? {} : { visibility: 'hidden' }),
  };
  const bodyStyle = adj ? { height: '100%', overflowY: 'auto' } : maxHeight != null ? { maxHeight: `${maxHeight}px`, overflowY: 'auto' } : {};
  return (
    <div ref={ref} class={`note-popup ${adj ? 'adjusted' : ''} ${cls}`.trim()} data-side={adj ? 'adjusted' : p.side} data-align={p.alignRight ? 'right' : 'left'} data-note-popup={noteId ?? undefined} style={style} onPointerDown={down} {...rest}>
      <div ref={bodyRef} class="note-popup-body" style={bodyStyle}>{children}</div>
      {adjustable && EDGES.map((d) => <div key={d} class={`np-resize np-${d}`} data-resize={d} aria-hidden="true" onPointerDown={(e) => press(e, d)} />)}
      {adjustable && <div class="np-grip" data-resize="se" {...hint(t('Drag: {a}', { a: t('resize this popup') }))} onPointerDown={(e) => press(e, 'se')} />}
    </div>
  );
}
