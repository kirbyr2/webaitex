// Rotating a phone keeps the passage in the middle of the visible document in
// the middle (update38 §10): for rendered Markdown and HTML, the block there
// and how far down it. (PDFs: pdf/PdfViewer.jsx.) The passage is the one last
// scrolled to, so a keyboard opened and closed meanwhile, or several turns,
// don't move it bit by bit.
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

/** Keep the middle of `scrollRef` through rotations. rootOf(): the rendered document; restored(): about to scroll. */
export function useMidKept(scrollRef, rootOf, blockTop, zoom, restored, ready) {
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
    let timers = [];
    const later = (list, fn) => { timers.forEach(clearTimeout); timers = list.map((ms) => setTimeout(fn, ms)); };
    const capture = () => { if (!kept && onPhone() && el.isConnected && el.clientHeight) mid = captureMid(now.current.rootOf(), el, now.current.blockTop, now.current.zoom); };
    const restore = () => {
      const y = midScrollTop(now.current.rootOf(), mid, el, now.current.blockTop, now.current.zoom);
      if (y == null || Math.abs(y - el.scrollTop) < 1) return;
      ours = performance.now() + 250;
      now.current.restored();
      el.scrollTop = y;
    };
    const touch = () => { ours = 0; if (kept) { timers.forEach(clearTimeout); kept = false; } };
    const scroll = () => { if (performance.now() > ours) { kept = false; capture(); } };
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width && el.clientHeight === height) return;
      const turned = Math.abs(el.clientWidth - width) > 40;
      width = el.clientWidth;
      height = el.clientHeight;
      if (!width || !height || !onPhone()) return;
      if (turned && mid) kept = true;
      ours = performance.now() + 250;
      // Fonts, formulas and an HTML page's own height follow a little later.
      if (kept) { restore(); later([60, 200, 500], restore); }
    });
    ro.observe(el);
    el.addEventListener('scroll', scroll, { passive: true });
    el.addEventListener('touchmove', touch, { passive: true });
    later([300, 1200], capture);
    return () => { timers.forEach(clearTimeout); ro.disconnect(); el.removeEventListener('scroll', scroll); el.removeEventListener('touchmove', touch); };
  }, [scrollRef.current, ready]);
}
