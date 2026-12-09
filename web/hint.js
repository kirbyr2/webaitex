// Quick hints for hidden actions (right-click menus, drags, middle-click):
// one tooltip in WebAiTeX's own style that replaces the browser's slow
// `title` where it is the only way to learn such an action. Plain button
// names keep `title`.
//
// - An element gets data-hint="…" (and the same text as aria-description);
//   one set of document listeners shows it. A place without an element (the
//   PDF viewer's page edges, found by a hit test) calls hintAt / clearHint.
// - It shows about 300 ms after the pointer rests there, at once when the
//   pointer comes straight from another hint, and on keyboard focus
//   (:focus-visible). It goes when the pointer leaves, on any press, key,
//   scroll, wheel or drag start. Never for touch.
// - Below and right of the pointer (on focus, below the element), inside the
//   window. Each \n starts a line; on each line the part up to the first colon
//   is bold ("Left-click: build this paper").

const DELAY = 300;
const GRACE = 400; // ms after a hint left during which the next one shows at once

/** A hint's lines: [{ label, text }], label being the part up to and including the first colon (or ''). */
export function hintLines(text) {
  return String(text || '').split('\n').filter((l) => l.trim()).map((line) => {
    const m = /^([^:：]{1,60}?\s?[:：])(\s*)(.*)$/.exec(line);
    return m && m[3] ? { label: m[1], text: `${m[2]}${m[3]}` } : { label: '', text: line };
  });
}

let tip = null; // the element
let owner = null; // the element or hit-test key the hint is for
let shown = false;
let timer = null;
let lastHidden = 0;
let suppressed = null; // an owner pressed on: no hint again until the pointer leaves it
const pointer = { x: 0, y: 0 };

function tipEl() {
  if (tip && tip.isConnected) return tip;
  tip = document.createElement('div');
  tip.className = 'quote-tip hint-tip';
  tip.setAttribute('role', 'tooltip');
  tip.setAttribute('aria-hidden', 'true');
  tip.dataset.hint = '';
  tip.hidden = true;
  document.body.append(tip);
  return tip;
}

function render(text, place) {
  const el = tipEl();
  el.replaceChildren(...hintLines(text).map((l) => {
    const line = document.createElement('div');
    if (l.label) { const b = document.createElement('b'); b.textContent = l.label; line.append(b); }
    line.append(document.createTextNode(l.text));
    return line;
  }));
  el.dataset.text = text;
  el.hidden = false;
  el.style.left = '-9999px';
  el.style.top = '0px';
  const w = el.offsetWidth, h = el.offsetHeight;
  const vw = window.innerWidth, vh = window.innerHeight;
  let left, top;
  if (place.rect) {
    left = place.rect.left;
    top = place.rect.bottom + 6;
    if (top + h > vh - 8) top = place.rect.top - h - 6;
  } else {
    left = place.x + 12;
    top = place.y + 20;
    if (top + h > vh - 8) top = place.y - h - 10;
  }
  left = Math.max(8, Math.min(left, vw - w - 8));
  top = Math.max(8, Math.min(top, vh - h - 8));
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  shown = true;
}

/** Hide the hint now (and forget what it was for). */
export function hideHint() {
  clearTimeout(timer);
  timer = null;
  if (shown) lastHidden = performance.now();
  shown = false;
  owner = null;
  if (tip) tip.hidden = true;
}

/**
 * Show text as the hint of `key` (an element or a string naming a place):
 * after the delay, or at once when a hint is showing or just left. place: a
 * client point { x, y } (the pointer) or { rect } (below an element). The
 * same key and text again changes nothing.
 */
export function hintAt(key, text, place = null) {
  if (!text) { clearHint(key); return; }
  if (key === suppressed) return;
  const at = place || { x: pointer.x, y: pointer.y };
  if (owner === key && tip && tip.dataset.text === text && (shown || timer)) return;
  const now = shown || performance.now() - lastHidden < GRACE;
  clearTimeout(timer);
  timer = null;
  owner = key;
  if (now) { render(text, at); return; }
  if (tip) tip.hidden = true;
  shown = false;
  timer = setTimeout(() => { timer = null; if (owner === key) render(text, place || { x: pointer.x, y: pointer.y }); }, DELAY);
}

/** Hide the hint if it is for key. */
export function clearHint(key) {
  if (owner === key) hideHint();
  if (suppressed === key) suppressed = null;
}

/** Whether a hint is showing now (tests). */
export const hintShown = () => shown;

function install() {
  // The nearest element with a hint or a tooltip of its own decides (as native titles do): a
  // hint on a container (the activity bar's empty part) is not shown over its titled buttons.
  const hinted = (t) => {
    const el = t && t.closest ? t.closest('[data-hint], [title], [data-tip], [data-title-taken]') : null;
    return el && el.hasAttribute('data-hint') ? el : null;
  };
  document.addEventListener('pointermove', (e) => { pointer.x = e.clientX; pointer.y = e.clientY; }, { capture: true, passive: true });
  document.addEventListener('pointerover', (e) => {
    pointer.x = e.clientX; pointer.y = e.clientY;
    if (e.pointerType === 'touch') { hideHint(); return; }
    const el = hinted(e.target);
    if (suppressed instanceof Element && suppressed !== el) suppressed = null;
    if (el && el !== tip && el.dataset.hint) hintAt(el, el.dataset.hint);
    else if (owner instanceof Element) hideHint();
  }, true);
  document.addEventListener('pointerout', (e) => {
    if (!(owner instanceof Element)) return;
    const to = e.relatedTarget;
    if (!to || !owner.contains(to)) hideHint();
  }, true);
  let pressed = -1e9; // when the last press was (a focus right after it is not from the keyboard)
  const off = (e) => {
    if (e.type === 'pointerdown') { pressed = performance.now(); if (owner) suppressed = owner; }
    hideHint();
  };
  for (const ev of ['pointerdown', 'keydown', 'wheel', 'dragstart']) document.addEventListener(ev, off, { capture: true, passive: true });
  document.addEventListener('scroll', () => { if (shown || timer) hideHint(); }, { capture: true, passive: true });
  window.addEventListener('blur', hideHint);
  document.addEventListener('focusin', (e) => {
    const el = e.target;
    if (!el || !el.dataset || !el.dataset.hint) return;
    // Keyboard focus only (a text field matches :focus-visible also when clicked or tapped).
    if (performance.now() - pressed < 800) return;
    let visible = false;
    try { visible = el.matches(':focus-visible'); } catch { /* old browser */ }
    if (visible) hintAt(el, el.dataset.hint, { rect: el.getBoundingClientRect() });
  });
  document.addEventListener('focusout', (e) => { if (owner === e.target) hideHint(); });
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') install();

/** The attributes of an element with a quick hint: <button {...hint(text)}>. */
export const hint = (text) => (text ? { 'data-hint': text, 'aria-description': text } : {});
