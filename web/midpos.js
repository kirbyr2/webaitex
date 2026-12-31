// Turning a phone or a tablet keeps the passage in the middle of the visible
// document in the middle (update38 §10, update44 §11): for rendered Markdown
// and HTML, the block there and how far down it, and how far across the page
// when that is wider than the view. (PDFs: pdf/PdfViewer.jsx.) The passage is
// the one last scrolled to, so a keyboard opened and closed meanwhile, or
// several turns, don't move it bit by bit.
import { useEffect, useRef } from 'preact/hooks';
import { blocks } from './readpos.js';

export const onPhone = () => typeof document !== 'undefined' && document.documentElement.classList.contains('phone');

/** The innermost block at the middle of the scroller: { i, f (how far down it, 0 to 1) }. */
export function captureMid(root, el, top, zoom = 1) {
  const list = blocks(root);
  const mid = el.scrollTop + el.clientHeight / 2;
  let best = null;
  for (let i = 0; i < list.length; i += 1) {
    const h = list[i].getBoundingClientRect().height * (list[i].ownerDocument === document ? 1 : zoom);
    if (!h) continue;
    const t = top(list[i]);
    const d = mid < t ? t - mid : mid > t + h ? mid - t - h : 0;
    if (!best || d <= best.d) best = { i, f: (mid - t) / h, d };
    if (t > mid) break;
  }
  return best && { i: best.i, f: best.f };
}

/** The scrollTop that puts it in the middle again. */
export function midScrollTop(root, pos, el, top, zoom = 1) {
  const b = pos && blocks(root)[pos.i];
  if (!b) return null;
  const h = b.getBoundingClientRect().height * (b.ownerDocument === document ? 1 : zoom);
  return Math.max(0, top(b) + pos.f * h - el.clientHeight / 2);
}

const turns = () => onPhone() || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0);

/** Keep the middle of `scrollRef` through rotations. frameRef: the page in it; rootOf(): the rendered document; restored(): about to scroll. */
export function useMidKept(scrollRef, frameRef, rootOf, blockTop, zoom, restored, ready) {
  const now = useRef({});
  now.current = { rootOf, blockTop, zoom, restored };
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !ready) return undefined;
    let mid = null;
    let width = el.clientWidth;
    let height = el.clientHeight;
    let kept = false; // rotated since the reader last scrolled
    let ours = 0;
    let resized = 0; // when, and when the device said that it was turned (a window made wider is no turn)
    let turned = -1e9;
    let timers = [];
    const later = (list, fn) => { timers.forEach(clearTimeout); timers = list.map((ms) => setTimeout(fn, ms)); };
    const across = () => { const f = frameRef.current.getBoundingClientRect(); return { left: f.left - el.getBoundingClientRect().left + el.scrollLeft, w: f.width || 1 }; };
    const capture = () => {
      if (kept || !turns() || !el.isConnected || !el.clientHeight) return;
      const was = captureMid(now.current.rootOf(), el, now.current.blockTop, now.current.zoom);
      const f = across();
      mid = was && { ...was, x: (el.scrollLeft + el.clientWidth / 2 - f.left) / f.w };
    };
    const restore = () => {
      const y = midScrollTop(now.current.rootOf(), mid, el, now.current.blockTop, now.current.zoom);
      if (y == null) return;
      const f = across();
      const x = Math.min(el.scrollWidth - el.clientWidth, Math.max(0, f.left + mid.x * f.w - el.clientWidth / 2));
      if (Math.abs(y - el.scrollTop) < 1 && Math.abs(x - el.scrollLeft) < 1) return;
      ours = performance.now() + 250;
      now.current.restored();
      el.scrollTop = y;
      el.scrollLeft = x;
    };
    // Fonts, formulas and an HTML page's own height follow a little later.
    const keep = () => { kept = true; restore(); later([60, 200, 500], restore); };
    const touch = () => { ours = 0; if (kept) { timers.forEach(clearTimeout); kept = false; } };
    const scroll = () => { if (performance.now() > ours) { kept = false; capture(); } };
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width && el.clientHeight === height) return;
      const other = Math.abs(el.clientWidth - width) > 40;
      width = el.clientWidth;
      height = el.clientHeight;
      if (!width || !height || !turns()) return;
      resized = performance.now();
      ours = resized + 250;
      if (kept || (mid && other && (onPhone() || resized - turned < 1000))) keep();
    });
    ro.observe(el);
    // A tablet says so, before or after its window has the new size.
    const turn = () => { turned = performance.now(); if (mid && !onPhone() && turned - resized < 1000) keep(); };
    const o = window.screen && window.screen.orientation;
    o?.addEventListener?.('change', turn);
    window.addEventListener('orientationchange', turn);
    el.addEventListener('scroll', scroll, { passive: true });
    el.addEventListener('touchmove', touch, { passive: true });
    later([300, 1200], capture);
    return () => { timers.forEach(clearTimeout); ro.disconnect(); o?.removeEventListener?.('change', turn); window.removeEventListener('orientationchange', turn); el.removeEventListener('scroll', scroll); el.removeEventListener('touchmove', touch); };
  }, [scrollRef.current, ready]);
}
