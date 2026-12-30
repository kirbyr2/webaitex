// The column of a scroll bar with a navigation rail's button at its top
// (update43): the button as wide as the bar, the bar's track below it
// (scrollstep.js). It is a child of the pane whose first scroller it stands
// on, and lies over that one's own bar.
import { useLayoutEffect, useRef } from 'preact/hooks';
import { useStore } from '../store.js';
import { inStep } from '../scrollstep.js';

const SCROLLER = '.pdf-scroll, .md-scroll, .cm-scroller, .messages';
const BUTTON_H = 24;

/** onScrolled(): the reader moves the bar. */
export function BarColumn({ children, onScrolled }) {
  const ref = useRef(null);
  const track = useRef(null);
  const fill = useRef(null);
  const moved = useRef(null);
  moved.current = onScrolled;
  const place = useRef(() => {});
  const revealed = useStore((s) => !!s.docBarsRevealed); // full screen: the bars laid over the top
  useLayoutEffect(() => {
    const col = ref.current;
    const bar = track.current;
    const pane = col.parentElement;
    let main = null;
    let step = null;
    const put = () => {
      const host = col.offsetParent;
      if (!host) return;
      const h = host.getBoundingClientRect();
      const m = (main || pane).getBoundingClientRect();
      const from = main ? m.top : h.top;
      // The row above a paper's source holds the button, so that it stands where it does beside the PDF.
      const head = pane.querySelector('.tex-head');
      let top = head ? head.getBoundingClientRect().top : from;
      const over = col.closest('.doc-area.revealed');
      if (over) for (const b of over.querySelectorAll('.tabrow, .doc-pane .toolbar')) { const r = b.getBoundingClientRect(); if (r.height && r.left < m.right && r.right > m.right - 2) top = Math.max(top, r.bottom); }
      col.style.top = `${top - h.top}px`;
      col.style.right = `${h.right - m.right}px`;
      const begin = Math.max(top + BUTTON_H, from);
      col.style.height = `${main ? Math.max(BUTTON_H, m.top + main.clientHeight - top) : BUTTON_H}px`;
      bar.style.top = `${begin - top}px`;
      bar.style.display = main ? '' : 'none';
      step?.measure();
    };
    const ro = new ResizeObserver(put);
    const release = () => { step?.off(); step = null; if (main) main.style.scrollbarGutter = ''; };
    const link = () => {
      const now = pane.querySelector(SCROLLER);
      if (now !== main) {
        release();
        main = now;
        ro.disconnect();
        ro.observe(pane);
        if (main) {
          main.style.scrollbarGutter = 'stable'; // the column stays when nothing scrolls
          ro.observe(main);
          step = inStep(main, bar, fill.current, () => moved.current?.());
        }
      }
      put();
    };
    // The wheel over the column is the content's: its zoom with Ctrl or Cmd, its scrolling.
    const wheel = (e) => {
      if (!main) return;
      const taken = !main.dispatchEvent(new WheelEvent('wheel', e));
      if (!taken && e.target.closest('.bar-track')) return; // (natively)
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? main.clientHeight : 1;
      if (!taken) main.scrollBy({ left: e.deltaX * unit, top: e.deltaY * unit });
    };
    // Pressing a scroll bar gives the content the focus, and with it its keys.
    const focus = () => main?.focus({ preventScroll: true });
    col.addEventListener('wheel', wheel, { passive: false });
    bar.addEventListener('focus', focus);
    pane.addEventListener('scrollerready', link); // an editor begun anew: another file
    place.current = link;
    link();
    return () => { ro.disconnect(); release(); pane.removeEventListener('scrollerready', link); col.removeEventListener('wheel', wheel); bar.removeEventListener('focus', focus); };
  }, []);
  useLayoutEffect(() => { place.current(); });
  useLayoutEffect(() => { const f = requestAnimationFrame(() => place.current()); return () => cancelAnimationFrame(f); }, [revealed]);
  return (
    <div class="bar-col" ref={ref}>
      {children}
      <div class="bar-track" ref={track} tabIndex={-1} aria-hidden="true"><div ref={fill} /></div>
    </div>
  );
}
