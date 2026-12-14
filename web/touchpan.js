// While the Rectangle Note tool is active, a one-finger drag on a document
// draws the rectangle; it must never pan the page (update28). touch-action
// in the style sheet covers browsers that honour it on the scroller and its
// contents; this listener also cancels the touch moves themselves, for
// browsers (iOS Safari, a touch-action region not updated yet) that start
// panning anyway. Two fingers still pinch and scroll.
import { useEffect } from 'preact/hooks';

export function useNoTouchPan(ref, active) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !active) return undefined;
    const stop = (e) => { if (e.touches && e.touches.length === 1 && e.cancelable) e.preventDefault(); };
    el.addEventListener('touchmove', stop, { passive: false });
    return () => el.removeEventListener('touchmove', stop);
  }, [ref.current, active]);
}
