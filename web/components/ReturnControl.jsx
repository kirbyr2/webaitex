// The floating "Return" button after following an internal link (PDF, source,
// Markdown, HTML, DjVu; workbench and guest share readers), also used as
// "Back to top" after a restored reading position. After a link it is fully
// visible for 30 s, enough to read what the link led to; once it was used,
// and as "Back to top", for 8 s like the chat's ↑ arrow. Then an 8 s fade
// during which it stays clickable. Hovering keeps it fully visible, and
// leaving restarts the time. A Return's time runs only while the document is
// being looked at (update43): not in another tab, window or app, nor while
// another document is shown. When the fade ends it calls onExpire (the saved
// position itself stays: the shortcut still swaps). A new `key` restarts it.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { IconReturn, IconArrowUp } from './icons.jsx';

export const RETURN_SHOW_MS = 30000;
export const BRIEF_SHOW_MS = 8000;
export const RETURN_FADE_MS = 8000;
const TICK_MS = 200;
const LONG_TICK_MS = 1000; // more between two ticks: the page was held up or the computer asleep

const lookedAt = (el) => document.visibilityState === 'visible' && document.hasFocus() && el.getClientRects().length > 0;

/** clock: { swapped, spent }: shown by a swap (briefly), and the time gone, kept there when the button is drawn anew (returnpos.js). */
export function ReturnControl({ onReturn, onExpire, title, label, ariaLabel, kind = 'return', action, clock = null }) {
  const top = kind === 'top';
  const own = useRef({ spent: 0 });
  const time = clock || own.current;
  const show = top || time.swapped ? BRIEF_SHOW_MS : RETURN_SHOW_MS;
  const [fading, setFading] = useState(null); // how far into the fade it was drawn (ms), null: fully visible
  const [paused, setPaused] = useState(false);
  const ref = useRef(null);
  const hovered = useRef(false);
  const expire = useRef(null);
  expire.current = onExpire;
  // (A layout effect: its clock stops as the button goes, not after the next paint.)
  useLayoutEffect(() => {
    // A button that appears under a resting pointer counts as hovered until the pointer leaves.
    hovered.current = !!ref.current?.matches(':hover');
    let last = performance.now();
    let on = false;
    const tick = () => {
      const now = performance.now();
      const was = on;
      on = top || lookedAt(ref.current);
      if (was && on && !hovered.current) time.spent += top ? now - last : Math.min(now - last, LONG_TICK_MS);
      last = now;
      setPaused(!on);
      if (time.spent >= show + RETURN_FADE_MS) { clearInterval(timer); expire.current?.(); } else setFading((f) => (time.spent < show ? null : f ?? time.spent - show));
    };
    const timer = setInterval(tick, TICK_MS);
    const events = [[document, 'visibilitychange'], [window, 'blur'], [window, 'focus']];
    for (const [w, n] of events) w.addEventListener(n, tick);
    tick();
    return () => { clearInterval(timer); for (const [w, n] of events) w.removeEventListener(n, tick); };
  }, []);
  const over = (yes) => { hovered.current = yes; time.spent = 0; setFading(null); };
  return (
    <button ref={ref} class={`pdf-return return-control ${top ? 'back-to-top' : ''} ${fading != null ? 'fading' : ''} ${paused ? 'paused' : ''}`} style={fading ? { animationDelay: `${-Math.round(fading)}ms` } : null} data-action={action || (top ? 'back-to-top' : 'return')}
      title={title || (top ? t('Back to the beginning of the document') : t('Return to where you were before following the link'))}
      aria-label={ariaLabel || (top ? t('Back to top') : t('Return to the previous reading position'))}
      onMouseEnter={() => over(true)} onMouseLeave={() => over(false)} onClick={(e) => onReturn(e)}>
      {top ? <IconArrowUp size={14} /> : <IconReturn size={14} />} {label || (top ? t('Back to top') : t('Return'))}
    </button>
  );
}
