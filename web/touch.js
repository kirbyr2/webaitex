// A screen that is touched and has no mouse, trackpad or pen that can hover
// (update41): a phone, a tablet. Follows a mouse that comes or goes.
import { useEffect, useState } from 'preact/hooks';
import { getState, useStore } from './store.js';

const hovers = typeof matchMedia === 'function' ? matchMedia('(any-hover: hover)') : null;
// (Some phones say they can hover: the phone layout on a touch screen counts too.)
export const touchOnly = () => (navigator.maxTouchPoints || 0) > 0 && (!!getState().mobile || !(hovers && hovers.matches));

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
