// Phones (update29): the page itself never zooms, only the document in it does; and the
// interface is always laid out to the height the browser reports as visible
// (update37).
//
// - Pinching and double-tapping never zoom the page: the viewport says so
//   (Android Chrome), and iOS Safari, which ignores that, has its gesture
//   events and two-finger moves cancelled outside the document, plus
//   touch-action: manipulation against double-tap zoom (styles.css).
// - Fields use text of at least 16px on phones (styles.css), so iOS doesn't
//   zoom into a focused field.
// - The interface's box is the visual viewport's (--vv-h, --vv-top), whatever
//   covers the rest: a keyboard, its candidate bar, another input method. No
//   guess whether a keyboard is open. Android Chrome also resizes the layout
//   itself (interactive-widget=resizes-content).
// - The field being typed in, with its row of buttons, is kept visible.
// - While typing, a finger drag where nothing else scrolls moves the whole
//   interface (--vv-pan), in case the reported height is late or wrong; it
//   goes back with the next report and when typing ends.

import { handoff } from '../pdf/pinch.js';

const PHONE_VIEWPORT = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, interactive-widget=resizes-content';
const DEFAULT_VIEWPORT = 'width=device-width, initial-scale=1';
// The desktop layout chosen on a phone: as wide as a small desktop window, zoomed by the browser.
const DESKTOP_ON_PHONE = 'width=1100';

/** The viewport meta content for a phone layout or not (small: on a phone's screen). */
export const viewportContent = (phone, small = false) => (phone ? PHONE_VIEWPORT : small ? DESKTOP_ON_PHONE : DEFAULT_VIEWPORT);

/** The interface's box from the visual viewport: { height, top } in layout pixels (a page zoom left out). */
export function visibleBox({ innerHeight, vvHeight, vvTop = 0, scale = 1 }) {
  if (!vvHeight) return { height: innerHeight || 0, top: 0 };
  if (scale > 1.01) return { height: Math.round(vvHeight * scale), top: 0 };
  return { height: Math.round(vvHeight), top: Math.max(0, Math.round(vvTop)) };
}

/** How far a drag may move the interface while typing: { min, max } (px). */
export const panLimits = (innerHeight) => ({ min: -Math.round(innerHeight * 0.6), max: Math.round(innerHeight * 0.3) });

/** Whether a two-finger touch move at `target` may go on: only on a PDF, a Markdown or an HTML preview, which zoom themselves. */
export const pinchAllowedAt = (target) => !!(target && target.closest && target.closest('.pdf-scroll, .md-scroll'));

const NOT_TEXT = /^(?:checkbox|radio|range|button|submit|reset|file|color|image)$/;
/** Whether an element takes typed text (a keyboard shows for it). */
export const isTextField = (el) => !!(el && el.tagName && ((el.tagName === 'INPUT' && !NOT_TEXT.test(el.type)) || el.tagName === 'TEXTAREA' || el.isContentEditable));

/** The scrollers between an element and the page that really scroll (not hidden overflow). */
function* scrollers(el, win) {
  for (let p = el; p && p !== win.document.documentElement; p = p.parentElement) {
    if (p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(win.getComputedStyle(p).overflowY)) yield p;
  }
}

/** Scroll an element's scrollers just enough to show it; hidden overflow is never moved. */
export function reveal(el, win = window) {
  for (const s of scrollers(el.parentElement, win)) {
    const r = el.getBoundingClientRect();
    const box = s.getBoundingClientRect();
    if (r.bottom > box.bottom) s.scrollTop += Math.min(r.bottom - box.bottom, Math.max(0, r.top - box.top));
    else if (r.top < box.top) s.scrollTop -= box.top - r.top;
  }
}

// Below this height the layout is the compact one (styles.css), whatever the reason.
const SHORT = 440;

let installed = null;

/** Turn the phone behavior on or off (watchMobile, when the layout switches). */
export function phoneViewport(on, win = window, { small = false } = {}) {
  const doc = win.document;
  const meta = doc.querySelector('meta[name=viewport]');
  if (meta && meta.getAttribute('content') !== viewportContent(on, small)) meta.setAttribute('content', viewportContent(on, small));
  doc.documentElement.classList.toggle('phone', on);
  if (!on) { if (installed) { installed(); installed = null; } return; }
  if (installed) return;
  const cancel = (e) => { if (e.cancelable) e.preventDefault(); };
  // iOS Safari's own page zoom gestures: never (the documents zoom through their touch events),
  // except an inward pinch on a page already as small as it gets: Safari's tab overview (pdf/pinch.js).
  const gesture = (e) => { if (!(handoff.on && (e.scale == null || e.scale <= 1))) cancel(e); };
  const root = doc.documentElement;
  const vv = win.visualViewport;
  let pan = 0;
  let box = null;
  let drag = null; // { x, y, at, from, own }
  const setPan = (v) => { if (v === pan) return; pan = v; root.style.setProperty('--vv-pan', `${v}px`); };
  const typing = () => (isTextField(doc.activeElement) ? doc.activeElement : null);
  // The browser may have scrolled the frame itself to show the field: the frame never scrolls.
  const settle = () => {
    if (win.scrollY) win.scrollTo(0, 0);
    for (const el of doc.querySelectorAll('body, #app, .mobile-app, .m-workbench, .m-doc, .m-drawer-back, .m-drawer, .m-drawer-body, .m-sheet, .m-sheet-body')) if (el.scrollTop) el.scrollTop = 0;
  };
  const showField = () => {
    const a = typing();
    if (!a) return;
    const area = a.closest('.draft, .note-popup, .note-card, form, .modal');
    const row = area && area.querySelector('.composer-row, .note-send, .modal-actions');
    if (row && !row.contains(a)) reveal(row, win);
    reveal(a, win);
  };
  const follow = () => {
    if (!vv) return;
    const next = visibleBox({ innerHeight: win.innerHeight, vvHeight: vv.height, vvTop: vv.offsetTop, scale: vv.scale });
    if (box && box.height === next.height && box.top === next.top) return;
    box = next;
    root.style.setProperty('--vv-h', `${box.height}px`);
    root.style.setProperty('--vv-top', `${box.top}px`);
    root.classList.toggle('vv-short', box.height < SHORT);
    if (!drag || !drag.own) setPan(0);
    settle();
    win.requestAnimationFrame(showField);
  };
  // The report may come after the focus, late or in steps: look again for a second.
  let timers = [];
  const watch = () => {
    timers.forEach((id) => win.clearTimeout(id));
    timers = [60, 200, 400, 700, 1000].map((ms) => win.setTimeout(follow, ms));
  };
  const focusin = () => { if (typing()) { watch(); win.requestAnimationFrame(showField); } };
  const focusout = () => { win.setTimeout(() => { if (!typing()) { setPan(0); settle(); } }, 0); watch(); };

  const touchstart = (e) => {
    const p = e.touches && e.touches.length === 1 ? e.touches[0] : null;
    drag = p && typing() && !(e.target.closest && e.target.closest('.pdf-scroll')) ? { x: p.clientX, y: p.clientY, at: Date.now(), from: pan, target: e.target, own: null } : null;
  };
  const touchmove = (e) => {
    if (e.touches && e.touches.length > 1) { drag = null; if (!pinchAllowedAt(e.target)) cancel(e); return; }
    if (!drag || drag.own === false) return;
    const p = e.touches[0];
    const dx = p.clientX - drag.x;
    const dy = p.clientY - drag.y;
    if (drag.own == null) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      // Sideways, a long press (selecting text), or something here scrolls that way: not the interface's.
      const scrolls = () => { for (const s of scrollers(drag.target, win)) if (dy < 0 ? s.scrollTop + s.clientHeight < s.scrollHeight - 1 : s.scrollTop > 0) return true; return false; };
      drag.own = Math.abs(dy) > Math.abs(dx) && Date.now() - drag.at < 400 && !(drag.target.closest && drag.target.closest('input[type=range], .composer-resize, [draggable=true]')) && !scrolls();
      if (!drag.own) return;
      drag.y = p.clientY;
      drag.from = pan;
      cancel(e);
      return;
    }
    cancel(e);
    const { min, max } = panLimits(win.innerHeight);
    setPan(Math.round(Math.min(max, Math.max(min, drag.from + dy))));
  };
  const touchend = () => { drag = null; };

  const docEvents = [['gesturestart', gesture], ['gesturechange', gesture], ['gestureend', gesture], ['touchmove', touchmove], ['touchstart', touchstart, { passive: true }], ['touchend', touchend, { passive: true }], ['touchcancel', touchend, { passive: true }], ['focusin', focusin], ['focusout', focusout]];
  for (const [t, fn, o] of docEvents) doc.addEventListener(t, fn, o || { passive: false });
  if (vv) { vv.addEventListener('resize', follow); vv.addEventListener('scroll', follow); }
  win.addEventListener('resize', follow);
  follow();
  installed = () => {
    timers.forEach((id) => win.clearTimeout(id));
    for (const [t, fn] of docEvents) doc.removeEventListener(t, fn);
    if (vv) { vv.removeEventListener('resize', follow); vv.removeEventListener('scroll', follow); }
    win.removeEventListener('resize', follow);
    for (const p of ['--vv-h', '--vv-top', '--vv-pan']) root.style.removeProperty(p);
    root.classList.remove('vv-short');
  };
}
