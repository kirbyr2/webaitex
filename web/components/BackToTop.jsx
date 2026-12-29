// "Back to top" after a document reopened where it was left: only when the
// view really stands below the top there, whatever the trimming, the zoom and
// the size (update41), looked at once the restored place has settled; gone as
// soon as the reader is at the top. scroller(): what scrolls; ready(): its
// content is there; moved(): the reader has scrolled it.
import { useEffect, useRef, useState } from 'preact/hooks';
import { ReturnControl } from './ReturnControl.jsx';

const TOP = 16; // the margin above the first page
const SETTLE_MS = 350;
const GIVE_UP_MS = 3000; // at the top all this time: it stays there
const INPUT = ['wheel', 'touchstart', 'pointerdown', 'keydown'];

export function BackToTop({ scroller, ready = () => true, moved = () => false, onTop, onDone }) {
  const [shown, setShown] = useState(false);
  const live = useRef({});
  live.current = { scroller, ready, moved, onDone };
  useEffect(() => {
    let raf = 0;
    let at = null; // the place seen last, and since when
    let since = 0;
    let decided = false;
    const done = () => { decided = true; cancelAnimationFrame(raf); live.current.onDone(); };
    const show = () => { decided = true; setShown(true); };
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const el = live.current.scroller();
      if (!el || !el.clientHeight || !live.current.ready()) return;
      const y = el.scrollTop;
      if (!decided && at != null && live.current.moved()) { if (at > TOP) show(); else done(); return; }
      if (decided) { if (y <= TOP) done(); return; }
      const now = performance.now();
      if (at == null || Math.abs(y - at) > 1) { at = y; since = now; } else if (y > TOP ? now - since > SETTLE_MS : now - since > GIVE_UP_MS) { if (y > TOP) show(); else done(); }
    };
    // The reader moves before that: where it stands now counts.
    const input = (e) => { const el = live.current.scroller(); if (!decided && el && at != null && el.contains(e.target)) { if (el.scrollTop > TOP) show(); else done(); } };
    INPUT.forEach((k) => window.addEventListener(k, input, { capture: true, passive: true }));
    tick();
    return () => { cancelAnimationFrame(raf); INPUT.forEach((k) => window.removeEventListener(k, input, { capture: true })); };
  }, []);
  return shown ? <ReturnControl kind="top" onReturn={onTop} onExpire={onDone} /> : null;
}
