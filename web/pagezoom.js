// The page zoom of a Markdown or HTML preview (update39): the page as a whole
// larger or smaller, with every line breaking where it did, apart from the
// text size (tab.mdZoom), which breaks the lines anew.
//
// The page is laid out at its own width and drawn scaled (a CSS transform), in
// a frame that has the scaled size, so that the preview scrolls over it. What
// lies on it (Note marks, popups) is in the frame, not scaled: placed at the
// scaled positions.
//
// A trackpad's pinch or Ctrl/Cmd + wheel zooms around the pointer; the tab
// keeps the zoom once the gesture ends (tab.pageZoom). Not on phones, where
// the page always has its own size.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { onZoomGesture } from './pinchzoom.js';
import { onPhone } from './midpos.js';
import { updateTab } from './actions.js';

export const MIN_PAGE_ZOOM = 0.5;
export const MAX_PAGE_ZOOM = 3;
const IDLE_MS = 250; // the gesture has ended
const SHOWN_MS = 900; // the percentage stays

const clampZoom = (k) => Math.min(MAX_PAGE_ZOOM, Math.max(MIN_PAGE_ZOOM, k));

/**
 * tab, scrollRef (the scroller), frameRef (the frame of the scaled page).
 * fit(): gives the frame its size at the zoom just drawn. onScrolled(): called
 * before the zoom scrolls the preview.
 * Returns { k: the zoom to draw at, percent: shown while zooming or null,
 * step(factor, x, y): zoom around a point of the window, seen(): the reader
 * scrolled }.
 */
export function usePageZoom({ tab, scrollRef, frameRef, fit, onScrolled }) {
  const [live, setLive] = useState(null); // while a gesture runs (kept for a document without a tab of its own)
  const [percent, setPercent] = useState(null);
  const k = onPhone() ? 1 : clampZoom(live || tab.pageZoom || 1);
  const g = useRef({ k, want: k, at: null, mid: null, frame: 0, idle: null, hide: null }).current;
  const shown = useRef(k); // as drawn last
  const calls = useRef({});
  calls.current = { fit, onScrolled, tab };

  /** The point of the page (its own pixels) in the middle of the view: what a reset keeps there. */
  const seen = () => {
    const el = scrollRef.current; const f = frameRef.current;
    if (!el || !f) return;
    const e = el.getBoundingClientRect(); const r = f.getBoundingClientRect();
    g.mid = { x: (e.left + el.clientWidth / 2 - r.left) / shown.current, y: (e.top + el.clientHeight / 2 - r.top) / shown.current };
  };

  const step = (factor, x, y) => {
    if (onPhone() || !frameRef.current) return;
    if (!g.at || Math.hypot(g.at.cx - x, g.at.cy - y) > 3) {
      // The point under the pointer, once per gesture: it stays there without drifting.
      const r = frameRef.current.getBoundingClientRect();
      g.at = { cx: x, cy: y, x: (x - r.left) / shown.current, y: (y - r.top) / shown.current };
    }
    g.want = clampZoom((g.idle ? g.want : shown.current) * factor);
    if (!g.frame) g.frame = requestAnimationFrame(() => { g.frame = 0; setLive(g.want); setPercent(Math.round(g.want * 100)); });
    clearTimeout(g.idle);
    clearTimeout(g.hide);
    g.idle = setTimeout(() => {
      g.idle = null;
      const end = Math.abs(g.want - 1) < 0.02 ? 1 : Math.round(g.want * 1000) / 1000;
      const { tab: now } = calls.current;
      setPercent(Math.round(end * 100));
      setTimeout(() => { if (!g.idle) g.at = null; }, 100); // (after the last drawing)
      if (now.readOnly) setLive(end);
      else { updateTab(now.id, { pageZoom: end === 1 ? null : end }); setLive(null); }
      g.hide = setTimeout(() => setPercent(null), SHOWN_MS);
    }, IDLE_MS);
  };
  useEffect(() => () => { cancelAnimationFrame(g.frame); clearTimeout(g.idle); clearTimeout(g.hide); }, []);

  // After the page is drawn at another zoom: the same point under the pointer, or in the middle.
  useLayoutEffect(() => {
    const el = scrollRef.current; const f = frameRef.current;
    if (!el || !f) return;
    if (shown.current === k) { seen(); return; }
    calls.current.fit();
    shown.current = k;
    const e = el.getBoundingClientRect(); const r = f.getBoundingClientRect();
    const to = g.at || (g.mid && { x: g.mid.x, y: g.mid.y, cx: e.left + el.clientWidth / 2, cy: e.top + el.clientHeight / 2 });
    if (!to) return;
    calls.current.onScrolled();
    el.scrollLeft += r.left + to.x * k - to.cx;
    el.scrollTop += r.top + to.y * k - to.cy;
    seen();
  });

  // Over the preview; an HTML preview adds its frame's document.
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => (scrollRef.current ? onZoomGesture(scrollRef.current, (...a) => stepRef.current(...a)) : undefined), []);
  return { k, percent, step: (...a) => stepRef.current(...a), seen };
}
