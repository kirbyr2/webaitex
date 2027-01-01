// Draft tabs of a workspace and the operations on draft elements.
//
// The store (shared/draftmodel.js) keeps the tab order, the selected tab and
// every draft's ordered members. This module manages the tabs (selection,
// creation, closing, reordering, merging, sending in and out of the strip)
// and moves elements: one move operation serves drag-and-drop, the context
// menu's "Move to draft…" and merging a whole draft.
import { AGENT_IDS } from '../shared/activity.js';
import { getState, setState } from './store.js';
import { t } from './i18n.js';
import { skipEnterAnimation, cyclicIndex } from './tabstrip.js';
import { uuid, closeDraftIn, reopenClosedIn } from '../shared/draftmodel.js';
import { storeOf, writeStore, activeDraftId, draftView, isDraftEmpty, toast, dismissToast, scheduleWorkspaceSave } from './actions.js';
import { moveUploads } from './imageuploads.js';
import { finishRecording, recordingIn } from './recorder.js';
import { VOICE_TITLE, isAttachment } from '../shared/recording.js';
import { keepAsOwn } from './draftsync.js';
import { keyBinding, keyLabel } from './prefs.js';
import { touchOnly } from './touch.js';
import { autoFocuses } from './typefocus.js';

/** Drafts per workspace, including the selected one. */
export const MAX_DRAFTS = 11;

/** A tab title from a draft view: its prompt text, a Note's comment or quotation, an image name ('' when empty). */
export function draftTitle(v, max = 22) {
  if (!v) return '';
  const clip = (x) => { const s = String(x || '').replace(/\s+/g, ' ').trim(); return s.length > max ? `${s.slice(0, max)}…` : s; };
  if ((v.text || '').trim()) return clip(v.text);
  for (const n of v.notes || []) {
    if ((n.comment || '').trim()) return clip(n.comment);
    if ((n.quote || '').trim()) return clip(n.quote);
  }
  const img = (v.images || [])[0] || (v.notes || []).flatMap((n) => n.images || [])[0];
  if (img) return clip(img.type === 'audio' ? t(VOICE_TITLE) : img.name || t('Image'));
  for (const n of v.notes || []) if (n.source || n.pdfPath) return clip((n.source ? n.source.file : n.pdfPath).split('/').pop());
  return '';
}
export const tabTitle = (v, max) => draftTitle(v, max) || t('Empty draft');

const inputNow = () => document.querySelector('.agent-panel .draft-body:not(.big) .general-input') || document.querySelector('.general-input');
/** At once, inside the tap: only then does a phone open its keyboard, or keep it open. */
export const focusInputNow = () => inputNow()?.focus();
export const focusInput = () => setTimeout(() => {
  const el = inputNow();
  if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
}, 0);

const resetNoteUi = () => setState({ activeNoteId: null, popupNoteId: null, elementSelection: null });

function atCapacity() {
  toast(t('Up to {n} drafts. Send or close one first; nothing was moved.', { n: MAX_DRAFTS }), 'error', 6000);
  return false;
}

const draftEmptyIn = (st, id) => {
  const d = st.drafts[id];
  return !d || !d.members.some((m) => m.type !== 'prompt' || ((st.elements[m.uuid] || {}).text || '').trim());
};

/** Leaving a draft closes it when it is empty (another draft stays; an image on its way counts). */
function leave(st, fromId, toId) {
  if (fromId === toId || st.order.length <= 1 || !isDraftEmpty(fromId)) return st;
  const drafts = { ...st.drafts };
  delete drafts[fromId];
  return { ...st, drafts, order: st.order.filter((x) => x !== fromId) };
}

/** Select a draft tab. Switching never navigates the document. */
/** Select the previous (-1) or next (+1) draft tab, wrapping around (wheel, swipe and shortcuts). */
export function stepDraftTab(dir) {
  const st = storeOf();
  const cur = activeDraftId();
  const next = st.order[cyclicIndex(st.order.indexOf(cur), st.order.length, dir)];
  if (next && next !== cur) selectDraft(next);
}

export function selectDraft(id, { focus = false, keepNoteUi = false } = {}) {
  const st = storeOf();
  if (activeDraftId() === id || !st.order.includes(id)) { if (focus) focusInput(); return; }
  writeStore((s) => ({ ...leave(s, activeDraftId(), id), active: id }));
  if (!keepNoteUi) resetNoteUi();
  if (focus) focusInput();
}

/** "+": keep the current draft and open a new empty one, immediately before +, with its input focused. */
export function newBlankDraft({ focus = true } = {}) {
  dropClosedNotice();
  const st = storeOf();
  if (st.order.length >= MAX_DRAFTS && !isDraftEmpty(activeDraftId())) return atCapacity();
  const id = uuid();
  writeStore((s) => {
    const base = leave(s, activeDraftId(), id);
    return { ...base, order: [...base.order, id], active: id, drafts: { ...base.drafts, [id]: { members: [] } } };
  });
  resetNoteUi();
  if (focus) focusInput();
  return id;
}

/** A new draft holding `text`, selected (foreground) or in the background. Returns its id, or false at the limit. */
export function newDraftWithText(text, { foreground = true, focus = foreground } = {}) {
  if (storeOf().order.length >= MAX_DRAFTS) return atCapacity();
  const id = uuid();
  const pid = uuid();
  writeStore((s) => {
    const base = foreground ? leave(s, activeDraftId(), id) : s;
    return {
      ...base, order: [...base.order, id], active: foreground ? id : base.active,
      drafts: { ...base.drafts, [id]: { members: [{ uuid: pid, type: 'prompt' }] } },
      elements: { ...base.elements, [pid]: { type: 'prompt', text } },
    };
  });
  if (foreground) { resetNoteUi(); if (focus) focusInput(); }
  return id;
}

/** Delete a draft tab with its elements (no confirmation). The last draft leaves one blank, editable draft. */
export function removeDraft(id) {
  writeStore((s) => {
    const i = s.order.indexOf(id);
    const drafts = { ...s.drafts };
    delete drafts[id];
    let order = s.order.filter((x) => x !== id);
    let active = s.active;
    if (!order.length) { const nid = uuid(); drafts[nid] = { members: [] }; order = [nid]; active = nid; }
    else if (s.active === id || !order.includes(active)) active = order[Math.min(Math.max(0, i), order.length - 1)];
    return { ...s, drafts, order, active };
  });
  setState((s) => ({ elementSelection: s.elementSelection && s.elementSelection.draftId === id ? null : s.elementSelection }));
}

// The "Draft closed" notice (update30): one at a time, gone after a few seconds or at the next draft action.
let closedNotice = null;
const dropClosedNotice = () => { if (closedNotice) { dismissToast(closedNotice); closedNotice = null; } };

/**
 * × or middle-click on a tab, and Delete current draft: the draft closes at
 * once, without asking (update30). One with content goes to the recently
 * closed drafts (kept with the store, reopened with Reopen closed tab) and a
 * notice offers Reopen; an empty one simply goes.
 */
export function closeDraft(id) {
  if (!storeOf().order.includes(id)) return;
  dropClosedNotice();
  if (recordingIn(id)) finishRecording();
  const kept = !isDraftEmpty(id);
  writeStore((s) => closeDraftIn(s, id, { keepEmpty: kept })); // (kept also with only images on their way)
  setState((s) => ({ elementSelection: s.elementSelection && s.elementSelection.draftId === id ? null : s.elementSelection, activeNoteId: null, popupNoteId: null }));
  if (kept) noticeClosed();
}
function noticeClosed() {
  dropClosedNotice();
  const k = keyBinding('reopenPromptTab');
  closedNotice = toast(k ? t('Draft closed ({k} reopens it)', { k: keyLabel(k) }) : t('Draft closed'), 'info', 5000,
    { action: { name: 'reopen-draft', label: t('Reopen'), onClick: () => reopenClosedDraft() } });
}

/** Reopen closed tab (update30): the most recently closed draft, at its place, selected, its prompt focused. */
export function reopenClosedDraft() {
  dropClosedNotice();
  const st = storeOf();
  if (!(st.closed || []).length) return false;
  const r = reopenClosedIn(st, { max: MAX_DRAFTS });
  if (r.full) return atCapacity();
  if (!r.id) return false;
  writeStore(() => r.store);
  resetNoteUi();
  focusInput();
  return r.id;
}

/**
 * ⌘T / ⌘⇧T (update30): wherever the focus is, in the current agent panel;
 * with another panel shown, the last-used agent's (else Claude's), and an
 * auto-hidden sidebar shows itself. The new or reopened tab is selected
 * and its prompt field takes the focus.
 */
function inAgentPanel() {
  const s = getState();
  if (!AGENT_IDS.includes(s.activity)) {
    const agent = AGENT_IDS.includes(s.lastAgent) ? s.lastAgent : 'claude';
    setState({ activity: agent, lastAgent: agent });
  }
  if (getState().sidebarAutoHide) setState({ sidebarPeek: true });
}
/** The prompt field of the selected draft, once the panel shows it. */
function focusPromptSoon(n = 12) {
  requestAnimationFrame(() => {
    const panel = document.querySelector(`.agent-panel[data-agent="${getState().activity}"]`);
    const el = panel && panel.querySelector('.draft-body:not(.big) .general-input');
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } else if (n > 0) focusPromptSoon(n - 1);
  });
}
export function newDraftTab() {
  inAgentPanel();
  if (newBlankDraft({ focus: false })) focusPromptSoon();
}
export function reopenDraftTab() {
  if (!canReopenDraft(getState())) return;
  inAgentPanel();
  if (reopenClosedDraft()) focusPromptSoon();
}

/** Whether a closed draft can be reopened. */
export const canReopenDraft = (s) => ((storeOf(s).closed || []).length > 0);

/** Move a draft tab before another (null: to the end, before +). Only its position changes. */
export function reorderDrafts(id, beforeId) {
  writeStore((s) => {
    if (!s.order.includes(id) || id === beforeId) return null;
    const order = s.order.filter((x) => x !== id);
    const i = beforeId ? order.indexOf(beforeId) : order.length;
    order.splice(i < 0 ? order.length : i, 0, id);
    return order.join() === s.order.join() ? null : { ...s, order };
  });
}

let sentAt = 0;
/** A draft was sent a moment ago: Enter pressed twice meets the new empty draft. */
export const justSent = () => Date.now() - sentAt < 1500;

/**
 * Sending: the draft leaves the strip (its record stays until the agent takes
 * it, with the tabs as they were, for its way back). Was it the selected one,
 * an empty draft is selected, the one there is or a new one at the end, with
 * the cursor in its input (unless Settings keep the focus where it is); the
 * others stay closed (update43).
 */
export function takeOutDraft(id) {
  const selected = activeDraftId() === id;
  // A touch screen's keyboard stays as it is: open only if it was.
  const touch = touchOnly();
  if (selected && touch && document.activeElement?.matches?.('.agent-panel .draft-body :is(textarea, input)')) focusInputNow();
  writeStore((s, st) => {
    if (!s.order.includes(id)) return null;
    let order = s.order.filter((x) => x !== id);
    const drafts = { ...s.drafts, [id]: { ...s.drafts[id], sending: { order: s.order } } };
    let active = selected ? order.find((x) => isDraftEmpty(x, st)) : s.active;
    if (!active) { active = uuid(); drafts[active] = { members: [] }; order = [...order, active]; }
    return { ...s, drafts, order, active };
  });
  if (!selected) return;
  sentAt = Date.now();
  if (!touch && autoFocuses()) focusInput();
}

/** Where a draft that was sent goes back in: beside those it stood between (was: the tabs then). */
function oldPlace(order, id, was) {
  const i = was.indexOf(id);
  if (i < 0) return order.length;
  const next = was.slice(i + 1).find((x) => order.includes(x));
  if (next) return order.indexOf(next);
  const before = was.slice(0, i).findLast((x) => order.includes(x));
  return before ? order.indexOf(before) + 1 : 0;
}

/** A draft that was sent or queued comes back as the selected tab, at its old place (a failed send, or ×). The selected empty draft gives way. */
export function restoreDraftTab(id) {
  writeStore((s, st) => {
    if (!s.drafts[id]) return null;
    const { sending, ...rec } = s.drafts[id];
    let order = s.order.filter((x) => x !== id);
    const drafts = { ...s.drafts, [id]: rec };
    const cur = s.active;
    if (order.includes(cur) && isDraftEmpty(cur, st)) {
      order = order.filter((x) => x !== cur);
      delete drafts[cur];
    }
    order.splice(oldPlace(order, id, (sending && sending.order) || []), 0, id);
    return { ...s, drafts, order, active: id };
  });
}

/** A draft the server refused to send as gone (draftsync.js): its text stays, as a draft of this page's own (snap: it as it was sent, should it have gone here meanwhile). */
export function restoreRefused(id, snap) {
  keepAsOwn(id);
  if (snap) writeStore((s) => (s.drafts[id] ? null : { ...s, drafts: { ...s.drafts, [id]: snap.d }, elements: { ...s.elements, ...snap.elements } }));
  restoreDraftTab(id);
}

/** A draft that was sent or queued is removed instead: closed, as from its tab (Reopen closed tab brings it back). */
export function discardDraft(id) {
  writeStore((s) => {
    if (!s.drafts[id]) return null;
    const { sending, ...rec } = s.drafts[id];
    const closed = closeDraftIn({ ...s, drafts: { ...s.drafts, [id]: rec }, order: [...s.order.filter((x) => x !== id), id] }, id, { keepEmpty: true });
    return { ...closed, active: s.active };
  });
  noticeClosed();
}

/** The agent took a sent draft: its record, elements and attachments go away. */
export function releaseDraft(id) {
  if (!storeOf().drafts[id]) return;
  writeStore((s) => {
    const drafts = { ...s.drafts };
    delete drafts[id];
    let order = s.order.filter((x) => x !== id);
    let active = s.active;
    if (!order.length) { const nid = uuid(); drafts[nid] = { members: [] }; order = [nid]; active = nid; }
    if (!order.includes(active)) active = order[0];
    return { ...s, drafts, order, active };
  });
}

// ---------------------------------------------------------------------------
// Moving draft elements.

/** Where an element lives: { draftId, noteId } (noteId for a Note's attachment). */
export function locate(st, id) {
  for (const [did, d] of Object.entries(st.drafts)) {
    for (const m of d.members) {
      if (m.uuid === id) return { draftId: did, noteId: null, type: m.type };
      const el = st.elements[m.uuid];
      if (el && el.type === 'note' && (el.attachments || []).some((a) => a.uuid === id)) return { draftId: did, noteId: m.uuid, type: (st.elements[id] || {}).type || 'image' };
    }
  }
  return null;
}

/**
 * The elements a selection actually moves, in draft order: a Note's selected
 * attachments are counted once with their selected Note.
 */
export function effectiveSelection(ids, st = storeOf()) {
  const set = new Set(ids);
  const out = [];
  const pushIf = (id) => { if (set.has(id) && !out.includes(id)) out.push(id); };
  for (const id of st.order.concat(Object.keys(st.drafts).filter((x) => !st.order.includes(x)))) {
    const d = st.drafts[id];
    if (!d) continue;
    for (const m of d.members) {
      pushIf(m.uuid);
      const el = st.elements[m.uuid];
      if (el && el.type === 'note' && !set.has(m.uuid)) for (const a of el.attachments || []) pushIf(a.uuid);
    }
  }
  return out;
}

/**
 * Move elements (Notes with their attachments, images and recordings, the prompt text).
 *   dest: { draftId } — a draft, or '+' for a new draft before +;
 *         { draftId, noteId } — images into a Note's attachments;
 *         before: the element id to insert before (null: after the last
 *         element of the same kind).
 * Placement: a Note goes into the draft's members (never into a Note); an
 * image goes into a Note's attachments or the draft's general attachments;
 * prompt text moves with its uuid into an empty destination input, or is
 * appended below the destination text as a new paragraph (the destination
 * keeps its uuid). A source draft emptied by the move closes.
 * Returns the destination draft id, or false when nothing moved.
 */
export function moveElements(ids, dest0, { select = false, inPlace = false } = {}) {
  let dest = { ...dest0 };
  const st0 = storeOf();
  const moving = effectiveSelection(ids, st0);
  if (!moving.length) return false;
  if (dest.draftId === '+' && st0.order.length >= MAX_DRAFTS) return atCapacity();
  const destId = dest.draftId === '+' ? uuid() : dest.draftId;
  if (dest.draftId !== '+' && !st0.drafts[destId]) return false;
  // A drop on +: the translucent preview tab becomes this tab where it stands.
  if (dest.draftId === '+' && inPlace) skipEnterAnimation(destId);
  let moved = false;
  writeStore((s) => {
    const drafts = { ...s.drafts };
    const elements = { ...s.elements };
    let order = s.order;
    if (dest.draftId === '+') { drafts[destId] = { members: [] }; order = [...order, destId]; }
    const sources = new Set();
    // Take the elements out of their current places.
    const taken = [];
    for (const id of moving) {
      const at = locate({ ...s, drafts, elements }, id);
      if (!at) continue;
      sources.add(at.draftId);
      if (at.noteId) {
        const n = elements[at.noteId];
        elements[at.noteId] = { ...n, attachments: n.attachments.filter((a) => a.uuid !== id) };
      } else {
        drafts[at.draftId] = { ...drafts[at.draftId], members: drafts[at.draftId].members.filter((m) => m.uuid !== id) };
      }
      taken.push({ uuid: id, type: at.type, from: at });
    }
    if (!taken.length) return null;
    // Place them: before `dest.before` when it is in the list, else after the
    // last element of the same kind (a Note after the Notes, an image after the
    // images), else at the end.
    let d = { ...drafts[destId] };
    const members = [...d.members];
    const intoNote = dest.noteId && elements[dest.noteId] ? dest.noteId : null;
    const noteAtt = intoNote ? [...(elements[intoNote].attachments || [])] : null;
    const insertMember = (m) => {
      let i = dest.before ? members.findIndex((x) => x.uuid === dest.before) : -1;
      if (i < 0) {
        let last = -1;
        members.forEach((x, k) => { if (x.type === m.type || (isAttachment(x.type) && isAttachment(m.type))) last = k; });
        i = last >= 0 ? last + 1 : members.length;
      }
      members.splice(i, 0, m);
    };
    for (const x of taken) {
      if (x.type === 'prompt') {
        const src = elements[x.uuid];
        const existing = members.find((m) => m.type === 'prompt');
        const destText = existing ? (elements[existing.uuid] || {}).text || '' : '';
        if (existing && destText.trim()) {
          if ((src.text || '').trim()) elements[existing.uuid] = { ...elements[existing.uuid], text: `${destText.replace(/\s+$/, '')}\n\n${src.text}` };
          delete elements[x.uuid];
        } else {
          if (existing) { members.splice(members.indexOf(existing), 1); delete elements[existing.uuid]; }
          insertMember({ uuid: x.uuid, type: 'prompt' });
        }
      } else if (isAttachment(x.type) && noteAtt) {
        const i = dest.before ? noteAtt.findIndex((a) => a.uuid === dest.before) : -1;
        noteAtt.splice(i < 0 ? noteAtt.length : i, 0, { uuid: x.uuid, type: x.type });
      } else insertMember({ uuid: x.uuid, type: x.type });
    }
    d = { ...d, members };
    drafts[destId] = d;
    if (noteAtt) elements[intoNote] = { ...elements[intoNote], attachments: noteAtt };
    // Emptied source drafts close (another draft stays).
    let active = select ? destId : s.active;
    for (const sid of sources) {
      if (sid === destId || !order.includes(sid) || order.length <= 1) continue;
      if (draftEmptyIn({ drafts, elements }, sid)) {
        delete drafts[sid];
        order = order.filter((x) => x !== sid);
        if (active === sid) active = destId;
      }
    }
    if (!order.includes(active)) active = order[0];
    moved = true;
    return { ...s, drafts, elements, order, active };
  });
  if (!moved) return false;
  setState({ elementSelection: null });
  return destId;
}

/** Drafts other than `id` that hold something (merge targets), in tab order. */
export function mergeTargets(id) {
  const st = storeOf();
  return st.order.filter((x) => x !== id && !isDraftEmpty(x));
}

/**
 * Merge a whole draft into another: its Notes (with their attachments) after
 * the target's Notes in order, its standalone images after the target's,
 * its text below the target's text. The source tab closes and the combined
 * draft is selected with its input focused.
 */
export function mergeDraft(srcId, destId) {
  const st = storeOf();
  const src = st.drafts[srcId];
  if (!src || !st.drafts[destId] || srcId === destId) return false;
  const notes = src.members.filter((m) => m.type === 'note').map((m) => m.uuid);
  const images = src.members.filter((m) => isAttachment(m.type)).map((m) => m.uuid);
  const prompt = src.members.filter((m) => m.type === 'prompt').map((m) => m.uuid);
  if (notes.length) moveElements(notes, { draftId: destId });
  if (images.length) moveElements(images, { draftId: destId });
  if (prompt.length) moveElements(prompt, { draftId: destId });
  moveUploads(srcId, destId);
  if (storeOf().drafts[srcId]) removeDraft(srcId);
  writeStore((s) => (s.order.includes(destId) ? { ...s, active: destId } : null));
  resetNoteUi();
  focusInput();
  return destId;
}

// ---------------------------------------------------------------------------
// Multiple selection of draft elements (Cmd/Ctrl-click; then plain clicks toggle).

export function toggleElementSelection(id, { enter = false } = {}) {
  const draftId = activeDraftId();
  setState((s) => {
    const cur = s.elementSelection && s.elementSelection.draftId === draftId ? s.elementSelection : null;
    if (!cur && !enter) return null;
    const ids = cur ? (cur.ids.includes(id) ? cur.ids.filter((x) => x !== id) : [...cur.ids, id]) : [id];
    if (!ids.length) return { elementSelection: null };
    return { elementSelection: { draftId, ids, since: cur ? cur.since : Date.now() } };
  });
}

export const clearElementSelection = () => { if (getState().elementSelection) setState({ elementSelection: null }); };

/** The selection of the selected draft (ids) or null. */
export function currentSelection(s = getState()) {
  const sel = s.elementSelection;
  return sel && sel.draftId === activeDraftId(s) && sel.ids.length ? sel : null;
}

/** Persist now (used after a drop, which may be followed by a page change). */
export const saveDrafts = () => scheduleWorkspaceSave();

/** The draft view of a tab (for titles and previews). */
export const viewOf = (id) => draftView(getState(), id);
