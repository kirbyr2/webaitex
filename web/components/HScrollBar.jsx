// A horizontal scroll bar at the bottom of the PDF and DjVu views, so a
// zoomed-in page can be moved sideways with a mouse (macOS hides the native
// bar until scrolling; a middle-button drag is a Note gesture).
//
// - Only when the pages are wider than the view, and never for touch (a
//   finger moves the page). It appears when the pointer comes within 16 px of
//   the view's bottom, while the view moves sideways and while it is dragged;
//   it fades out about a second after the pointer leaves (not while dragged).
// - An overlay over the pages: thin, thicker under the pointer. The thumb is
//   dragged; a click on the track moves one view width toward the click. It
//   follows scrollLeft both ways.
// - The wheel over its band (the bottom 16 px) moves sideways; Shift+wheel
//   anywhere in the view does too (also where the platform doesn't convert it).
//   Ctrl/Cmd+wheel stays the viewer's zoom.
// - The native horizontal bar is hidden: the scroller reaches below the view
//   by that bar's height and the view clips it (.pdf-viewer overflow), so
//   Windows doesn't show two; the vertical bar is the native one as before.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { hint } from '../hint.js';

const BAND = 16;
const HIDE_MS = 1000;
const LINE = 16; // px per line of a line-mode wheel

/** The wheel's vertical movement in pixels. */
const wheelPx = (e, el) => e.deltaY * (e.deltaMode === 1 ? LINE : e.deltaMode === 2 ? el.clientWidth : 1);

export function HScrollBar({ scrollRef }) {
  const [geo, setGeo] = useState({ over: false, left: 0, width: 0, client: 0, vbar: 0 });
  const [shown, setShown] = useState(false);
  const [dragging, setDragging] = useState(false);
  const hideTimer = useRef(null);
  const mouse = useRef(false); // the last pointer was a mouse (not touch or pen)
  const drag = useRef(null);
  const trackRef = useRef(null);
  const geoRef = useRef(geo);
  geoRef.current = geo;

  const show = () => { clearTimeout(hideTimer.current); hideTimer.current = null; setShown(true); };
  const hideSoon = () => {
    if (drag.current || hideTimer.current) return;
    hideTimer.current = setTimeout(() => { hideTimer.current = null; if (!drag.current) setShown(false); }, HIDE_MS);
  };

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    let lastLeft = el.scrollLeft;
    const measure = () => {
      // The native horizontal bar: below the view (clipped), so it takes no room.
      const bar = el.scrollWidth > el.clientWidth + 1 ? Math.max(0, el.offsetHeight - el.clientHeight - (el.clientTop * 2 || 0)) : 0;
      const want = bar ? `${-bar}px` : '';
      if (el.style.marginBottom !== want) el.style.marginBottom = want;
      const next = { over: el.scrollWidth > el.clientWidth + 1, left: el.scrollLeft, width: el.scrollWidth, client: el.clientWidth, vbar: el.offsetWidth - el.clientWidth };
      setGeo((g) => (g.over === next.over && g.left === next.left && g.width === next.width && g.client === next.client && g.vbar === next.vbar ? g : next));
    };
    const onScroll = () => {
      measure();
      if (el.scrollLeft !== lastLeft && mouse.current) { show(); hideSoon(); }
      lastLeft = el.scrollLeft;
    };
    const near = (e) => { const r = el.getBoundingClientRect(); return e.clientY >= r.bottom - (parseFloat(el.style.marginBottom) < 0 ? -parseFloat(el.style.marginBottom) : 0) - BAND && e.clientY <= r.bottom; };
    const onMove = (e) => {
      mouse.current = e.pointerType === 'mouse';
      if (!mouse.current) return;
      if (near(e) && el.scrollWidth > el.clientWidth + 1) show();
      else hideSoon();
    };
    const onDown = (e) => { mouse.current = e.pointerType === 'mouse'; if (!mouse.current) setShown(false); };
    const onLeave = () => hideSoon();
    const onWheel = (e) => {
      if (e.ctrlKey || e.metaKey || !e.deltaY || e.deltaX) return;
      const over = el.scrollWidth > el.clientWidth + 1;
      if (!over) return;
      if (!e.shiftKey && !near(e)) return;
      e.preventDefault();
      el.scrollLeft += wheelPx(e, el);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) { ro.observe(el); if (el.firstElementChild) ro.observe(el.firstElementChild); }
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('pointermove', onMove, { passive: true });
    el.addEventListener('pointerdown', onDown, { passive: true });
    el.addEventListener('pointerleave', onLeave, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      ro?.disconnect();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerleave', onLeave);
      el.removeEventListener('wheel', onWheel);
      el.style.marginBottom = '';
      clearTimeout(hideTimer.current);
    };
  }, [scrollRef.current]);
  useEffect(() => () => clearTimeout(hideTimer.current), []);

  const g = geo;
  if (!g.over) return null;
  const trackW = trackRef.current ? trackRef.current.clientWidth : g.client;
  const thumbW = Math.max(24, (g.client / g.width) * trackW);
  const thumbX = (g.left / Math.max(1, g.width - g.client)) * (trackW - thumbW);
  const el = () => scrollRef.current;

  const onDown = (e) => {
    if (e.button !== 0 || !el()) return;
    e.preventDefault();
    e.stopPropagation();
    const r = trackRef.current.getBoundingClientRect();
    const x = e.clientX - r.left;
    if (x >= thumbX && x <= thumbX + thumbW) {
      drag.current = { x0: e.clientX, left0: el().scrollLeft, ratio: (g.width - g.client) / Math.max(1, trackW - thumbW), pointer: e.pointerId };
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
      show();
    } else {
      el().scrollLeft += (x < thumbX ? -1 : 1) * el().clientWidth;
    }
  };
  const onMove = (e) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    el().scrollLeft = d.left0 + (e.clientX - d.x0) * d.ratio;
  };
  const onUp = (e) => {
    if (!drag.current || drag.current.pointer !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    hideSoon();
  };
  const onWheel = (e) => {
    if (e.ctrlKey || e.metaKey || !el()) return;
    e.preventDefault();
    el().scrollLeft += e.deltaX || wheelPx(e, el());
  };
  return (
    <div class={`hscroll ${shown || dragging ? 'shown' : ''} ${dragging ? 'dragging' : ''}`} data-hscroll style={{ right: `${g.vbar}px` }}
      {...hint(`${t('Drag: {a}', { a: t('move sideways') })}\n${t('Wheel here: {a}', { a: t('move sideways') })}\n${t('Shift+wheel: {a}', { a: t('move sideways anywhere') })}`)}
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') show(); }} onPointerLeave={hideSoon}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel}>
      <div class="hscroll-track" ref={trackRef}>
        <div class="hscroll-thumb" style={{ width: `${thumbW}px`, transform: `translateX(${thumbX}px)` }} />
      </div>
    </div>
  );
}
