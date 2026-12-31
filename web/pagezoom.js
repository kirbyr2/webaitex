// The page zoom of a Markdown or HTML preview (update39): the page as a whole
// larger or smaller, with every line breaking where it did, apart from the
// text size (tab.mdZoom), which breaks the lines anew.
//
// The page is laid out at its own width and drawn scaled (a CSS transform), in
// a frame that has the scaled size, so that the preview scrolls over it. What
// lies on it (Note marks, popups) is in the frame, not scaled: placed at the
// scaled positions.
//
// A trackpad's pinch or Ctrl/Cmd + wheel zooms around the pointer, two fingers
// on the screen around the point between them (update44); moved together they
// scroll. The document keeps the zoom once the gesture ends: in tab.pageZoom,
// on a phone in one of its own (phonezoom.js), where the page is never smaller
// than the screen's width.
//
// While fingers zoom, what is drawn already follows them as a CSS transform,
// always where the page can be scrolled to; on release it is drawn at its new
// size, sharp, in the same place.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { onTwoFingers, onZoomGesture } from './pinchzoom.js';
import { onPhone } from './midpos.js';
import { getState, useStore } from './store.js';
import { readingKey, updateTab } from './actions.js';
import { keepPhoneZoom, phoneZoomOf } from './phonezoom.js';

export const MIN_PAGE_ZOOM = 0.5;
export const MAX_PAGE_ZOOM = 3;
const IDLE_MS = 250; // the gesture has ended
const SHOWN_MS = 900; // the percentage stays

const within = (v, min, max) => Math.min(Math.max(min, max), Math.max(min, v));
const clampZoom = (k) => within(k, onPhone() ? 1 : MIN_PAGE_ZOOM, MAX_PAGE_ZOOM);
const settled = (k) => (Math.abs(k - 1) < 0.02 ? 1 : Math.round(k * 1000) / 1000);

/** A document's page zoom on this device. */
export const pageZoomOf = (tab, s = getState()) => (tab.readOnly ? 1 : onPhone() ? phoneZoomOf(s.repo && s.repo.path, readingKey(tab)) : tab.pageZoom || 1);
export function setPageZoom(tab, k) {
  if (onPhone()) keepPhoneZoom(getState().repo.path, readingKey(tab), k);
  else updateTab(tab.id, { pageZoom: k === 1 ? null : k });
}

/**
 * tab, scrollRef (the scroller), frameRef (the frame of the scaled page).
 * fit(): gives the frame its size at the zoom just drawn. onScrolled(): called
 * before the zoom scrolls the preview. leftOf(width, view): how far from the
 * scroller's left a frame that wide begins (centred). onPinch(): two fingers
 * are down, which ends what the first one began.
 * Returns { k: the zoom to draw at, badge: the percentage shown while zooming (PageZoomBadge),
 * step(factor, x, y): zoom around a point of the window, fingers: what
 * onTwoFingers calls, in points of the window, seen(): the reader scrolled,
 * place(), goTo(place): where the view is, at any zoom }.
 */
export function usePageZoom({ tab, scrollRef, frameRef, fit, onScrolled, leftOf = (w, view) => Math.max(0, (view - w) / 2), onPinch }) {
  const [live, setLive] = useState(null); // while a gesture runs (kept for a document without a tab of its own)
  const own = useStore((s) => pageZoomOf(tab, s));
  const k = clampZoom(live || own);
  const g = useRef({ want: k, at: null, mid: null, frame: 0, idle: null, hide: null, touch: null, land: null, badge: { value: null, draw: null } }).current;
  const shown = useRef(k); // as drawn last
  const calls = useRef({});
  calls.current = { fit, onScrolled, tab, leftOf, onPinch };

  /** The point of the page (its own pixels) in the middle of the view: what a reset keeps there. */
  const seen = () => {
    const el = scrollRef.current; const f = frameRef.current;
    if (!el || !f || g.touch) return;
    const e = el.getBoundingClientRect(); const r = f.getBoundingClientRect();
    g.mid = { x: (e.left + el.clientWidth / 2 - r.left) / shown.current, y: (e.top + el.clientHeight / 2 - r.top) / shown.current };
  };

  // (Only the percentage is drawn anew as it changes, not the page.)
  const setPercent = (v) => { if (g.badge.value !== v) { g.badge.value = v; g.badge.draw?.(); } };
  const show = (z) => { clearTimeout(g.hide); setPercent(Math.round(z * 100)); };
  /** The gesture is over, at zoom z. */
  const keep = (z) => {
    const { tab: now } = calls.current;
    show(z);
    if (now.readOnly) setLive(z); else { setPageZoom(now, z); setLive(null); }
    g.hide = setTimeout(() => setPercent(null), SHOWN_MS);
  };

  const step = (factor, x, y) => {
    if (!frameRef.current || g.touch) return;
    if (!g.at || Math.hypot(g.at.cx - x, g.at.cy - y) > 3) {
      // The point under the pointer, once per gesture: it stays there without drifting.
      const r = frameRef.current.getBoundingClientRect();
      g.at = { cx: x, cy: y, x: (x - r.left) / shown.current, y: (y - r.top) / shown.current };
    }
    g.want = clampZoom((g.idle ? g.want : shown.current) * factor);
    if (!g.frame) g.frame = requestAnimationFrame(() => { g.frame = 0; setLive(g.want); show(g.want); });
    clearTimeout(g.idle);
    g.idle = setTimeout(() => {
      g.idle = null;
      setTimeout(() => { if (!g.idle) g.at = null; }, 100); // (after the last drawing)
      keep(settled(g.want));
    }, IDLE_MS);
  };
  useEffect(() => () => { cancelAnimationFrame(g.frame); clearTimeout(g.idle); clearTimeout(g.hide); }, []);

  // ---- two fingers

  const between = ([a, b]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const apart = ([a, b]) => Math.hypot(a.x - b.x, a.y - b.y) || 1;
  /** At zoom z, with the content that lay between the fingers now at m: where the frame begins in the scroller, and how far that is scrolled (never past its ends). */
  const landing = (t, z, m) => {
    const w = t.w * z; const h = t.h * z;
    const left = calls.current.leftOf(w, t.view.w);
    return {
      left, top: t.top,
      x: within(left - (m.x - t.view.x - t.x * z), 0, left + w - t.view.w),
      y: within(t.top - (m.y - t.view.y - t.y * z), 0, t.top + h + t.below - t.view.h),
    };
  };
  const zoomTo = (t, now) => { const z = clampZoom(t.k * (apart(now) / t.apart)); return Math.abs(z / t.k - 1) < 0.02 ? t.k : z; }; // (moved together, they scroll)
  const draw = () => {
    const t = g.touch; const el = scrollRef.current; const f = frameRef.current;
    if (!t || !t.now || !el || !f) return;
    const z = zoomTo(t, t.now);
    const to = landing(t, z, between(t.now));
    f.style.transformOrigin = '0 0';
    f.style.transform = `translate(${to.left - to.x - (t.left - el.scrollLeft)}px, ${to.top - to.y - (t.top - el.scrollTop)}px) scale(${z / t.k})`;
    if (z !== t.k || t.shown) { t.shown = true; show(z); }
  };
  const lift = () => { const s = frameRef.current && frameRef.current.style; if (s) { s.transform = ''; s.transformOrigin = ''; s.willChange = ''; } };
  const scrollBy = (dx, dy) => { const el = scrollRef.current; calls.current.onScrolled(); el.scrollLeft += dx; el.scrollTop += dy; };
  const fingers = {
    start(points) {
      const el = scrollRef.current; const f = frameRef.current;
      if (!el || !f) return false;
      calls.current.onPinch?.();
      clearTimeout(g.idle);
      cancelAnimationFrame(g.frame);
      Object.assign(g, { idle: null, frame: 0, at: null, land: null });
      lift();
      const z = shown.current; const e = el.getBoundingClientRect(); const r = f.getBoundingClientRect(); const m = between(points);
      const top = r.top - e.top + el.scrollTop;
      g.touch = {
        k: z, apart: apart(points), now: null, x: (m.x - r.left) / z, y: (m.y - r.top) / z, w: r.width / z, h: r.height / z,
        left: r.left - e.left + el.scrollLeft, top, below: el.scrollHeight > el.clientHeight ? Math.max(0, el.scrollHeight - top - r.height) : 0,
        view: { x: e.left, y: e.top, w: el.clientWidth, h: el.clientHeight },
      };
      f.style.willChange = 'transform';
      return onPhone() && z <= 1.005;
    },
    move(points) {
      if (!g.touch) return;
      g.touch.now = points;
      if (!g.frame) g.frame = requestAnimationFrame(() => { g.frame = 0; draw(); });
    },
    end() {
      const t = g.touch;
      g.touch = null;
      if (!t || !t.now) { lift(); return; }
      const z = zoomTo(t, t.now);
      const end = z === t.k ? z : settled(z);
      const m = between(t.now);
      if (end !== shown.current) g.land = { t, m };
      else {
        lift();
        const to = landing(t, end, m);
        scrollBy(to.x - scrollRef.current.scrollLeft, to.y - scrollRef.current.scrollTop);
      }
      if (t.shown || live) keep(end); // (live: a trackpad's zoom not kept yet)
    },
  };

  // After the page is drawn at another zoom: the same point under the pointer or the fingers, or in the middle.
  useLayoutEffect(() => {
    const el = scrollRef.current; const f = frameRef.current;
    if (!el || !f) return;
    if (shown.current === k) { seen(); return; }
    const { land } = g;
    g.land = null;
    if (land) lift();
    calls.current.fit();
    shown.current = k;
    if (land) {
      const to = landing(land.t, k, land.m);
      scrollBy(to.x - el.scrollLeft, to.y - el.scrollTop);
      seen();
      return;
    }
    const e = el.getBoundingClientRect(); const r = f.getBoundingClientRect();
    const to = g.at || (g.mid && { x: g.mid.x, y: g.mid.y, cx: e.left + el.clientWidth / 2, cy: e.top + el.clientHeight / 2 });
    if (!to) return;
    scrollBy(r.left + to.x * k - to.cx, r.top + to.y * k - to.cy);
    seen();
  });

  const place = () => {
    const el = scrollRef.current; const e = el.getBoundingClientRect(); const r = frameRef.current.getBoundingClientRect();
    const z = shown.current;
    return { top: el.scrollTop, left: el.scrollLeft, k: z, x: (e.left + el.clientWidth / 2 - r.left) / z, y: (e.top - r.top) / z };
  };
  const goTo = (p) => {
    const el = scrollRef.current;
    const z = shown.current;
    if (p.k === z) { el.scrollTop = p.top; el.scrollLeft = p.left; return; }
    const e = el.getBoundingClientRect(); const r = frameRef.current.getBoundingClientRect();
    el.scrollTop += r.top + p.y * z - e.top;
    el.scrollLeft += r.left + p.x * z - e.left - el.clientWidth / 2;
  };

  // Over the preview; an HTML preview adds its frame's document.
  const now = useRef({});
  now.current = { step, fingers };
  const [same] = useState(() => ({ step: (...a) => now.current.step(...a), fingers: { start: (p) => now.current.fingers.start(p), move: (p) => now.current.fingers.move(p), end: () => now.current.fingers.end() } }));
  useEffect(() => {
    if (!scrollRef.current) return undefined;
    const off = [onZoomGesture(scrollRef.current, same.step), onTwoFingers(scrollRef.current, same.fingers)];
    return () => off.forEach((f) => f());
  }, []);
  return { k, badge: g.badge, ...same, seen, place, goTo };
}
