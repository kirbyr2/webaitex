// Phones (update29): the page itself never zooms, only the PDF does.
//
// - Pinching and double-tapping never zoom the page: the viewport says so
//   (Android Chrome), and iOS Safari, which ignores that, has its gesture
//   events and two-finger moves cancelled outside the PDF, plus
//   touch-action: manipulation against double-tap zoom (styles.css).
// - Fields use text of at least 16px on phones (styles.css), so iOS doesn't
//   zoom into a focused field.
// - When the keyboard opens, the interface takes the visible area above it:
//   its height and top follow the visual viewport (--vv-h, --vv-top), and the
//   field being typed in is scrolled into view. Android Chrome also resizes
//   the layout itself (interactive-widget=resizes-content).

const PHONE_VIEWPORT = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, interactive-widget=resizes-content';
const DEFAULT_VIEWPORT = 'width=device-width, initial-scale=1';

/** The viewport meta content for a phone layout or not. */
export const viewportContent = (phone) => (phone ? PHONE_VIEWPORT : DEFAULT_VIEWPORT);

/**
 * The interface's box from the window and its visual viewport: { height, top,
 * keyboard } (keyboard: the visible area is clearly shorter than the window,
 * an on-screen keyboard most likely).
 */
export function visibleBox({ innerHeight, vvHeight, vvTop = 0 }) {
  if (!vvHeight || !innerHeight) return { height: innerHeight || 0, top: 0, keyboard: false };
  const height = Math.round(Math.min(vvHeight, innerHeight));
  return { height, top: Math.max(0, Math.round(vvTop)), keyboard: height < innerHeight * 0.85 };
}

/** Whether a two-finger touch move at `target` may go on: only on the PDF, which zooms itself. */
export const pinchAllowedAt = (target) => !!(target && target.closest && target.closest('.pdf-scroll'));

let installed = null;

/** Turn the phone behavior on or off (watchMobile, when the layout switches). */
export function phoneViewport(on, win = window) {
  const doc = win.document;
  const meta = doc.querySelector('meta[name=viewport]');
  if (meta) meta.setAttribute('content', viewportContent(on));
  doc.documentElement.classList.toggle('phone', on);
  if (!on) { if (installed) { installed(); installed = null; } return; }
  if (installed) return;
  const cancel = (e) => { if (e.cancelable) e.preventDefault(); };
  // iOS Safari's own page zoom gestures: never (the PDF zooms through its touch events).
  const gesture = cancel;
  const touchmove = (e) => { if (e.touches && e.touches.length > 1 && !pinchAllowedAt(e.target)) cancel(e); };
  const root = doc.documentElement;
  const vv = win.visualViewport;
  let wasKeyboard = false;
  const follow = () => {
    if (!vv) return;
    const box = visibleBox({ innerHeight: win.innerHeight, vvHeight: vv.height, vvTop: vv.offsetTop });
    root.style.setProperty('--vv-h', `${box.height}px`);
    root.style.setProperty('--vv-top', `${box.top}px`);
    if (box.keyboard) {
      // The field being typed in sits right above the keyboard, fully visible.
      const a = doc.activeElement;
      if (a && a !== doc.body && a.scrollIntoView) requestAnimationFrame(() => a.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    } else if (wasKeyboard && win.scrollY) win.scrollTo(0, 0);
    wasKeyboard = box.keyboard;
  };
  for (const t of ['gesturestart', 'gesturechange', 'gestureend']) doc.addEventListener(t, gesture, { passive: false });
  doc.addEventListener('touchmove', touchmove, { passive: false });
  if (vv) { vv.addEventListener('resize', follow); vv.addEventListener('scroll', follow); }
  follow();
  installed = () => {
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) doc.removeEventListener(t, gesture);
    doc.removeEventListener('touchmove', touchmove);
    if (vv) { vv.removeEventListener('resize', follow); vv.removeEventListener('scroll', follow); }
    root.style.removeProperty('--vv-h');
    root.style.removeProperty('--vv-top');
  };
}
