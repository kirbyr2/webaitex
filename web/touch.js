// A screen that is touched and has no mouse, trackpad or pen that can hover
// (update41): a phone, a tablet. Follows a mouse that comes or goes.
import { useEffect, useState } from 'preact/hooks';
import { getState, useStore } from './store.js';

const hovers = typeof matchMedia === 'function' ? matchMedia('(any-hover: hover)') : null;
// (Some phones say they can hover: the phone layout on a touch screen counts too.)
export const touchOnly = () => (navigator.maxTouchPoints || 0) > 0 && (!!getState().mobile || !(hovers && hovers.matches));

// html.finger: a finger was used last (or nothing yet, on a touch screen). The
// dividers reach further then (styles.css); for a mouse they are where they look.
if (typeof document !== 'undefined') {
  const finger = (on) => document.documentElement.classList.toggle('finger', on);
  finger((navigator.maxTouchPoints || 0) > 0);
  window.addEventListener('pointerdown', (e) => finger(e.pointerType === 'touch'), true);
  window.addEventListener('pointermove', (e) => { if (e.pointerType !== 'touch') finger(false); }, { capture: true, passive: true });
}

export function useTouchOnly() {
  useStore((s) => !!s.mobile);
  const [, force] = useState(0);
  useEffect(() => {
    const on = () => force((x) => x + 1);
    hovers?.addEventListener?.('change', on);
    return () => hovers?.removeEventListener?.('change', on);
  }, []);
  return touchOnly();
}
