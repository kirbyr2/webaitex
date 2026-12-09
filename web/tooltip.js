// Button tooltips throughout the application: shown 400 ms after the pointer
// enters a button (or another element with data-tip), hidden at once when it
// leaves, and a fresh timer for the next button. The native title tooltip is
// suppressed while the pointer is over the element (its title is restored on
// exit), so the timing is the same everywhere. Clicks and visibility of the
// buttons themselves are unaffected.
export const TOOLTIP_DELAY_MS = 400;

const SELECTOR = '[data-tip], button[title], [role="button"][title], [role="tab"][title], .btn[title], a.btn[title]';
let current = null; // { el, text, timer, observer }
let tipEl = null;

function textOf(el) {
  return el.getAttribute('data-tip') || el.__tipTitle || '';
}

function takeTitle(el) {
  const t0 = el.getAttribute('title');
  if (t0 != null) { el.__tipTitle = t0; el.removeAttribute('title'); el.setAttribute('data-title-taken', ''); }
}

function restoreTitle(el) {
  if (el.__tipTitle != null && !el.hasAttribute('title') && !el.hasAttribute('data-tip')) el.setAttribute('title', el.__tipTitle);
  el.removeAttribute('data-title-taken');
  delete el.__tipTitle;
}

function hideTip() {
  if (tipEl) { tipEl.remove(); tipEl = null; }
}

function place(el) {
  if (!tipEl) return;
  const r = el.getBoundingClientRect();
  const w = tipEl.offsetWidth;
  const h = tipEl.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let top = r.bottom + 6;
  if (top + h > vh - 4) top = Math.max(4, r.top - h - 6);
  const left = Math.max(4, Math.min(vw - w - 4, r.left + r.width / 2 - w / 2));
  tipEl.style.left = `${left}px`;
  tipEl.style.top = `${top}px`;
}

function showTip() {
  if (!current || !current.el.isConnected) return;
  const text = textOf(current.el);
  if (!text.trim()) return;
  hideTip();
  tipEl = document.createElement('div');
  tipEl.className = 'app-tooltip';
  tipEl.setAttribute('role', 'tooltip');
  tipEl.textContent = text;
  document.body.appendChild(tipEl);
  place(current.el);
}

export function leaveTooltip() {
  if (!current) return;
  clearTimeout(current.timer);
  current.observer?.disconnect();
  restoreTitle(current.el);
  current = null;
  hideTip();
}

function enter(el) {
  if (current && current.el === el) return;
  leaveTooltip();
  takeTitle(el);
  current = { el, timer: setTimeout(showTip, TOOLTIP_DELAY_MS), observer: null };
  // A title that changes while hovered (Pin ↔ Unpin) updates the tooltip, not the native one.
  if (typeof MutationObserver !== 'undefined') {
    current.observer = new MutationObserver(() => {
      if (!current || current.el !== el) return;
      takeTitle(el);
      if (tipEl) { tipEl.textContent = textOf(el); place(el); }
    });
    current.observer.observe(el, { attributes: true, attributeFilter: ['title', 'data-tip'] });
  }
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  document.addEventListener('pointerover', (e) => {
    const el = e.target && e.target.closest ? e.target.closest(SELECTOR) : null;
    // A quick hint (hint.js) on the element or nearer than el takes its place.
    const hinted = e.target.closest('[data-hint]');
    if (!el || (hinted && hinted.contains(el) === false)) { leaveTooltip(); return; }
    if (el.closest('[data-no-tip]')) return;
    enter(el);
  }, true);
  document.addEventListener('pointerout', (e) => {
    if (!current) return;
    const to = e.relatedTarget;
    if (to && current.el.contains(to)) return;
    leaveTooltip();
  }, true);
  const dismiss = () => { if (current) clearTimeout(current.timer); hideTip(); };
  window.addEventListener('pointerdown', dismiss, true);
  window.addEventListener('keydown', dismiss, true);
  window.addEventListener('wheel', dismiss, { capture: true, passive: true });
  window.addEventListener('dragstart', dismiss, true);
  window.addEventListener('blur', leaveTooltip);
}
