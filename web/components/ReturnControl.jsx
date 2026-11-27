// The floating "Return" button after following an internal link (PDF,
// Markdown; workbench and guest share readers), also used as "Back to top"
// after a restored reading position. It follows the chat ↑ arrow's timing:
// fully visible for 8 s, then an 8 s fade during which it stays clickable;
// hovering keeps it fully visible and leaving restarts the timer. When the
// fade ends it calls onExpire (the saved position itself stays: the shortcut
// still swaps). A new `key` restarts it.
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { IconReturn, IconArrowUp } from './icons.jsx';

export const RETURN_SHOW_MS = 8000;
export const RETURN_FADE_MS = 8000;

export function ReturnControl({ onReturn, onExpire, title, label, ariaLabel, kind = 'return', action }) {
  const [fading, setFading] = useState(false);
  const timers = useRef([]);
  const clear = () => { timers.current.forEach(clearTimeout); timers.current = []; };
  const run = () => {
    clear();
    setFading(false);
    timers.current.push(setTimeout(() => setFading(true), RETURN_SHOW_MS));
    timers.current.push(setTimeout(() => onExpire && onExpire(), RETURN_SHOW_MS + RETURN_FADE_MS));
  };
  const ref = useRef(null);
  // A button that appears under a resting pointer counts as hovered until the pointer leaves.
  useEffect(() => { if (!(ref.current && ref.current.matches(':hover'))) run(); return clear; }, []);
  const top = kind === 'top';
  return (
    <button ref={ref} class={`pdf-return return-control ${top ? 'back-to-top' : ''} ${fading ? 'fading' : ''}`} data-action={action || (top ? 'back-to-top' : 'return')}
      title={title || (top ? t('Back to the beginning of the document') : t('Return to where you were before following the link'))}
      aria-label={ariaLabel || (top ? t('Back to top') : t('Return to the previous reading position'))}
      onMouseEnter={() => { clear(); setFading(false); }} onMouseLeave={run} onClick={(e) => onReturn(e)}>
      {top ? <IconArrowUp size={14} /> : <IconReturn size={14} />} {label || (top ? t('Back to top') : t('Return'))}
    </button>
  );
}
