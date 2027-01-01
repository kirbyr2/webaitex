// Dragging draft elements (Notes, images, the general Prompt text) with the
// pointer: one drag serves reordering inside a draft, moving into another
// draft (a tab, after 150 ms of hover it is selected and the drag goes on),
// into a new draft (+ or the space right of it), into a Note's attachments,
// and the delete target. The original lists stay intact until the drop;
// Esc or a release outside every target cancels and restores the selected
// draft and the scroll positions.
//
// Elements in the DOM carry data-el-id / data-el-type (and data-el-owner for
// a Note's attachment). Drop zones: [data-draft-id] tabs, [data-drop=plus],
// [data-drop=delete], [data-drop=notes], [data-drop=general] and Note cards
// ([data-note-id]) for images.
import { getState, setState } from './store.js';
import { t } from './i18n.js';
import { storeOf, activeDraftId, writeStore, deleteElements, confirmDialog } from './actions.js';
import { isAttachment } from '../shared/recording.js';
import { effectiveSelection, moveElements, selectDraft, currentSelection, MAX_DRAFTS, locate } from './drafts.js';

export const DRAG_THRESHOLD = 5;
export const HOVER_SELECT_MS = 150;
const EDGE_PX = 44;
const MAX_SPEED = 16;

let drag = null; // the drag in progress (module state; the store mirrors what components render)
export const dragging = () => drag;

/** Pointer down on a draggable element. Returns nothing; the drag starts after the threshold. */
export function pressElement(e, id, { source = null } = {}) {
  if (e.button !== 0 || drag) return;
  if (e.target.closest && e.target.closest('textarea, input, button:not([data-drag-ok]), a, .inline-editor, .quote-word')) return;
  const start = { x: e.clientX, y: e.clientY, id, el: source || e.currentTarget, pointerId: e.pointerId };
  const move = (ev) => {
    if (ev.pointerId !== start.pointerId) return;
    // Esc ended this drag: the rest of the press does nothing (no new drag, no drop).
    if (start.dead) return;
    if (!drag) {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_THRESHOLD) return;
      begin(start, ev);
    }
    if (drag) track(ev);
  };
  const up = (ev) => {
    if (ev.pointerId !== start.pointerId) return;
    cleanup();
    if (start.dead) { suppressClick(); return; }
    if (drag) { suppressClick(); finish(ev); }
  };
  const cancel = () => { cleanup(); if (drag && !start.dead) abort(); };
  const cleanup = () => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', cancel, true);
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel, true);
}

/** A drag ends without the click its release would cause. */
function suppressClick() {
  const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
  window.addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', stop, true), 0);
}

function scrollers() {
  const strip = document.querySelector('.agent-panel .draft-strip');
  const body = document.querySelector('.agent-panel .draft');
  const notes = document.querySelector('.agent-panel .draft-notes');
  return { strip, body, notes };
}

function begin(start, ev) {
  const sel = currentSelection();
  const ids = sel && sel.ids.includes(start.id) ? sel.ids : [start.id];
  const moving = effectiveSelection(ids);
  if (!moving.length) return;
  const st = storeOf();
  const types = moving.map((id) => (locate(st, id) || {}).type);
  const src = start.el;
  const rect = src.getBoundingClientRect();
  const sc = scrollers();
  // The preview: a copy of the element (one item) or a stack with "N items selected".
  const preview = document.createElement('div');
  preview.className = 'el-drag-preview';
  preview.setAttribute('aria-hidden', 'true');
  const copy = src.cloneNode(true);
  copy.removeAttribute('data-el-id');
  copy.querySelectorAll('[data-el-id]').forEach((n) => n.removeAttribute('data-el-id'));
  copy.style.width = `${Math.min(rect.width, 360)}px`;
  copy.style.maxHeight = '160px';
  preview.appendChild(copy);
  if (moving.length > 1) {
    const badge = document.createElement('div');
    badge.className = 'el-drag-count';
    badge.textContent = t('{n} items selected', { n: moving.length });
    preview.appendChild(badge);
  }
  const hint = document.createElement('div');
  hint.className = 'el-drag-hint';
  hint.textContent = t('esc to cancel');
  hint.setAttribute('aria-hidden', 'true');
  preview.appendChild(hint);
  document.body.appendChild(preview);
  drag = {
    press: start,
    ids: moving, types, preview, hint, srcRect: rect,
    offset: { x: start.x - rect.left, y: start.y - rect.top },
    origin: { draftId: activeDraftId(), strip: sc.strip ? sc.strip.scrollLeft : 0, body: sc.body ? sc.body.scrollTop : 0, notes: sc.notes ? sc.notes.scrollTop : 0 },
    hover: { id: null, timer: 0 }, auto: { v: 0, raf: 0 }, target: null,
    ghostHtml: src.outerHTML,
  };
  document.body.classList.add('el-dragging');
  window.addEventListener('keydown', onKey, true);
  setState({ elementDrag: { ids: moving, count: moving.length, target: null, over: null, types } });
  place(ev);
}

function onKey(e) {
  if (e.key === 'Escape' && drag) { e.preventDefault(); e.stopPropagation(); abort(); }
}

function place(ev) {
  const p = drag.preview;
  p.style.transform = `translate(${ev.clientX - drag.offset.x}px, ${ev.clientY - drag.offset.y}px)`;
}

const sameTarget = (a, b) => (a === b) || (a && b && a.kind === b.kind && a.draftId === b.draftId && a.noteId === b.noteId && a.before === b.before);

/** The drop target under the pointer, or null. */
function targetAt(x, y) {
  const el = document.elementFromPoint(x, y);
  if (!el || !el.closest) return null;
  const st = storeOf();
  const active = activeDraftId();
  if (el.closest('[data-drop="delete"]')) return { kind: 'delete' };
  const strip = el.closest('.draft-strip-wrap');
  if (strip) {
    const tab = el.closest('[data-draft-id]');
    const id = tab ? tab.dataset.draftId : null;
    if (id === '+' || id === 'preview' || el.closest('[data-drop="plus"]')) return st.order.length >= MAX_DRAFTS ? null : { kind: 'draft', draftId: '+' };
    if (id && st.drafts[id]) return { kind: 'draft', draftId: id, tab: true };
    // Empty space right of the last tab.
    const tabs = [...strip.querySelectorAll('.draft-tab[data-draft-id]')];
    const last = tabs[tabs.length - 1];
    if (!last || x > last.getBoundingClientRect().right) return st.order.length >= MAX_DRAFTS ? null : { kind: 'draft', draftId: '+' };
    return null;
  }
  const body = el.closest('.agent-panel .draft-body');
  if (!body) return null;
  const onlyImages = drag.types.every(isAttachment);
  const card = el.closest('.note-card[data-note-id]');
  if (card && onlyImages && !drag.ids.includes(card.dataset.noteId)) {
    return { kind: 'draft', draftId: active, noteId: card.dataset.noteId, before: beforeIn(card.querySelectorAll('.attach-chips [data-el-id]'), x, 'x') };
  }
  const notes = el.closest('[data-drop="notes"]');
  if (notes && drag.types.includes('note')) {
    return { kind: 'draft', draftId: active, before: beforeIn(notes.querySelectorAll(':scope > .note-card[data-note-id]'), y, 'y', 'noteId') };
  }
  const general = el.closest('[data-drop="general"]');
  if (general && onlyImages) {
    return { kind: 'draft', draftId: active, before: beforeIn(general.querySelectorAll('.general-images [data-el-id]'), x, 'x') };
  }
  return { kind: 'draft', draftId: active };
}

/** The element (id) before which a drop at `v` along `axis` lands; null at the end. */
function beforeIn(nodes, v, axis, key = 'elId') {
  for (const n of nodes) {
    const r = n.getBoundingClientRect();
    const mid = axis === 'x' ? r.left + r.width / 2 : r.top + r.height / 2;
    if (v < mid && !drag.ids.includes(n.dataset[key])) return n.dataset[key];
  }
  return null;
}

function track(ev) {
  place(ev);
  edgeScroll(ev);
  const tgt = targetAt(ev.clientX, ev.clientY);
  // A drop on the draft the elements already sit in, by its tab, does nothing.
  const valid = tgt && !(tgt.tab && tgt.draftId === activeDraftId() && drag.ids.every((id) => (locate(storeOf(), id) || {}).draftId === tgt.draftId));
  const next = valid ? tgt : null;
  hoverTab(next && next.tab ? next.draftId : null);
  if (sameTarget(drag.target, next)) return;
  drag.target = next;
  const over = next ? (next.kind === 'delete' ? 'delete' : next.tab || next.draftId === '+' ? next.draftId : null) : null;
  setState((s) => ({ elementDrag: s.elementDrag ? { ...s.elementDrag, target: next && !next.tab && next.kind === 'draft' && next.draftId !== '+' ? next : null, over } : s.elementDrag }));
}

function hoverTab(id) {
  const h = drag.hover;
  if (h.id === id) return;
  clearTimeout(h.timer);
  h.id = id;
  h.timer = id && id !== activeDraftId() ? setTimeout(() => {
    if (drag && drag.hover.id === id) selectDraft(id, { keepNoteUi: true });
  }, HOVER_SELECT_MS) : 0;
}

function edgeScroll(ev) {
  const { strip } = scrollers();
  const a = drag.auto;
  if (!strip || strip.scrollWidth <= strip.clientWidth + 1) { stopAuto(); return; }
  const r = strip.getBoundingClientRect();
  let v = 0;
  if (ev.clientY >= r.top - 8 && ev.clientY <= r.bottom + 8) {
    const dl = ev.clientX - r.left;
    const dr = r.right - ev.clientX;
    if (dl < EDGE_PX) v = -Math.ceil(MAX_SPEED * (1 - Math.max(0, dl) / EDGE_PX));
    else if (dr < EDGE_PX) v = Math.ceil(MAX_SPEED * (1 - Math.max(0, dr) / EDGE_PX));
  }
  a.v = v;
  a.x = ev.clientX; a.y = ev.clientY;
  if (!v) { stopAuto(); return; }
  if (a.raf) return;
  const run = () => {
    if (!drag || !drag.auto.v) { stopAuto(); return; }
    const before = strip.scrollLeft;
    strip.scrollLeft += drag.auto.v;
    if (strip.scrollLeft === before) { stopAuto(); return; }
    // Newly revealed tabs under a stationary pointer become targets.
    track({ clientX: drag.auto.x, clientY: drag.auto.y, scrolled: true });
    drag.auto.raf = requestAnimationFrame(run);
  };
  a.raf = requestAnimationFrame(run);
}
function stopAuto() { if (drag) { cancelAnimationFrame(drag.auto.raf); drag.auto.raf = 0; drag.auto.v = 0; } }

function end() {
  if (drag.press) drag.press.dead = true;
  stopAuto();
  clearTimeout(drag.hover.timer);
  window.removeEventListener('keydown', onKey, true);
  document.body.classList.remove('el-dragging');
  drag.hint.remove();
}

async function finish(ev) {
  const d = drag;
  const tgt = d.target || targetAt(ev.clientX, ev.clientY);
  end();
  if (!tgt) { animateBack(d); return; }
  d.preview.remove();
  drag = null;
  setState({ elementDrag: null });
  if (tgt.kind === 'delete') {
    const ok = await confirmDialog(t('Delete'), t('Delete the dragged items from this draft?'), { okLabel: t('Confirm deletion ({n} items)', { n: d.ids.length }) });
    if (ok) { deleteElements(d.ids); setState({ elementSelection: null }); }
    return;
  }
  moveElements(d.ids, { draftId: tgt.draftId, noteId: tgt.noteId || null, before: tgt.before || null }, { select: tgt.draftId === '+' || !!tgt.tab, inPlace: tgt.draftId === '+' });
}

/** Cancel: restore the selected draft and scroll positions, then fly the preview back. */
function abort() {
  const d = drag;
  end();
  animateBack(d);
}

function animateBack(d) {
  if (activeDraftId() !== d.origin.draftId && storeOf().order.includes(d.origin.draftId)) {
    writeStore((s) => ({ ...s, active: d.origin.draftId }));
  }
  setState({ elementDrag: { ...(getState().elementDrag || {}), target: null, over: null, returning: true } });
  requestAnimationFrame(() => {
    const sc = scrollers();
    if (sc.strip) sc.strip.scrollLeft = d.origin.strip;
    if (sc.body) sc.body.scrollTop = d.origin.body;
    if (sc.notes) sc.notes.scrollTop = d.origin.notes;
    const r = d.srcRect;
    d.preview.classList.add('returning');
    d.preview.style.transform = `translate(${r.left}px, ${r.top}px)`;
    const done = () => { d.preview.remove(); if (drag === d) drag = null; setState({ elementDrag: null }); };
    d.preview.addEventListener('transitionend', done, { once: true });
    setTimeout(done, 260);
  });
  drag = d; // until the preview is back
}
