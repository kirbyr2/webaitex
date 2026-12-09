// "Expand…": the floating button that shows the hidden document workspace.
// Lower-right by default (moved up when it would cover the agent's Send or
// Stop); it can be dragged anywhere in the window and stays inside it. A press
// that moves less than a few pixels is a click; a drag never restores.
// The position is kept for this browser (offsets from the lower-right corner).
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { setDocHidden } from '../layoutmodes.js';
import { IconMaximize } from './icons.jsx';
import { hint } from '../hint.js';

const KEY = 'webaitex.expandButton';
const MARGIN = 8;
const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v && Number.isFinite(v.right) && Number.isFinite(v.bottom) ? v : null; } catch { return null; } };
const save = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* storage blocked */ } };

/** The default spot: the lower-right corner, above the composer's Send / Stop when they are there. */
function defaultSpot(el) {
  const spot = { right: 16, bottom: 16 };
  const b = el.getBoundingClientRect();
  const at = { left: window.innerWidth - spot.right - b.width, top: window.innerHeight - spot.bottom - b.height };
  for (const n of document.querySelectorAll('.agent-panel .composer-row, .agent-panel .send-split, .agent-panel [data-action="stop"]')) {
    const r = n.getBoundingClientRect();
    if (!r.width) continue;
    if (r.left < at.left + b.width && r.right > at.left && r.top < at.top + b.height && r.bottom > at.top) spot.bottom = Math.max(spot.bottom, window.innerHeight - r.top + 10);
  }
  return spot;
}

/** Keep the button inside the window. */
function clamp(v, el) {
  const b = el.getBoundingClientRect();
  return {
    right: Math.min(Math.max(MARGIN, v.right), Math.max(MARGIN, window.innerWidth - b.width - MARGIN)),
    bottom: Math.min(Math.max(MARGIN, v.bottom), Math.max(MARGIN, window.innerHeight - b.height - MARGIN)),
  };
}

export function ExpandButton() {
  const ref = useRef();
  const [pos, setPos] = useState(null);
  const [dragging, setDragging] = useState(false);
  useLayoutEffect(() => {
    const place = () => { if (ref.current) setPos((p) => clamp(p && p.user ? p : { ...(read() || defaultSpot(ref.current)), user: !!read() }, ref.current)); };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, []);
  const down = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = ref.current;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const start = pos || { right: 16, bottom: 16 };
    let moved = false;
    el.setPointerCapture?.(e.pointerId);
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      if (!moved) { moved = true; setDragging(true); }
      setPos({ ...clamp({ right: start.right - (ev.clientX - x0), bottom: start.bottom - (ev.clientY - y0) }, el), user: true });
    };
    const up = (ev) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      setDragging(false);
      if (!moved) { if (ev.type === 'pointerup') setDocHidden(false); return; }
      const v = clamp({ right: start.right - (ev.clientX - x0), bottom: start.bottom - (ev.clientY - y0) }, el);
      save(v);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };
  return (
    <button ref={ref} class={`expand-doc-btn ${dragging ? 'dragging' : ''}`} data-action="show-doc"
      {...hint(`${t('Show the document workspace')}\n${t('Drag: {a}', { a: t('move this button') })}`)} aria-label={t('Show document workspace')}
      style={pos ? { right: `${pos.right}px`, bottom: `${pos.bottom}px` } : { right: '16px', bottom: '16px', visibility: 'hidden' }}
      onPointerDown={down}
      onClick={(e) => { if (e.detail === 0) setDocHidden(false); /* keyboard */ }}>
      <IconMaximize size={13} /> {t('Expand…')}
    </button>
  );
}
