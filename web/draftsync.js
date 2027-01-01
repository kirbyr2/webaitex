// The drafts of the open workspace, shared with every device (update44 §14;
// the merging is shared/draftsync.js). This page keeps them as the server last
// had them (the base) and sends what it changed since; the answer, and what
// other pages save, is put together with what was written here meanwhile.
// After a break (a phone that slept, a lost connection) it asks for them anew.
import { getState, setState } from './store.js';
import { api } from './api.js';
import { storeOf, PAGE_ID } from './actions.js';
import { draftUploads, joinUploads, moveDraftUploads } from './imageuploads.js';
import { draftsAreSaved, resumeRecordings } from './keptrecordings.js';
import { noteCalled } from './notekeys.js';
import { normalizeStore } from '../shared/draftmodel.js';
import { draftChanges, moveBase, moveDraft, rebase, snapOf } from '../shared/draftsync.js';

// The workspace that is open: { repo, directoryOnly, base, seen (the number of
// the state the base is), sending (the drafts a save on its way has), held
// (what other pages saved meanwhile), left (the drafts as they were when it was left) }.
let open = null;
let seq = 0; // this page's saves, in order
let saveSoon = () => {};
/** now(): save the workspace at once. */
export function whenDraftsDiffer(now) { saveSoon = now; }

/** A workspace is opened with these drafts. */
export function openDrafts(repo, directoryOnly, store, rev) {
  open = { repo, directoryOnly: !!directoryOnly, base: { store, over: {} }, seen: rev || 0, sending: null, held: [], left: null };
  setTimeout(resumeRecordings, 0);
}
/** It is left: what is still to be saved goes on without the page. */
export function leaveDrafts() {
  if (open) open.left = getState().draftStore;
  open = null;
}

/** The open workspace's drafts, for the saves of it (also those that go out after it was left). */
export const draftsToSave = () => open;
const mineOf = (w) => w.left || getState().draftStore;
/** Whether anything in them is not saved yet. */
export const draftsDiffer = (w) => !!w && !!mineOf(w) && !!draftChanges(w.base, mineOf(w));

/** What a save tells the server of them, or null when nothing changed. Then saved() or notSaved() is called. */
export function draftsBody(w) {
  const mine = mineOf(w);
  const changes = mine && draftChanges(w.base, mine);
  if (!changes) return null;
  w.sending = mine;
  seq += 1;
  return { seq, seen: w.seen, changes };
}
/** The same as the page is closing, at most `budget` characters: the largest drafts give way. */
export function draftsBodyClosing(w, budget) {
  const mine = mineOf(w);
  const changes = mine && draftChanges(w.base, mine);
  if (!changes) return null;
  const sizes = Object.entries(changes.drafts).map(([id, p]) => [id, JSON.stringify(p).length + id.length + 4]).sort((a, b) => a[1] - b[1]);
  let left = budget - JSON.stringify({ ...changes, drafts: {} }).length - 60;
  if (left < 0) return null;
  const drafts = {};
  for (const [id, n] of sizes) { left -= n; if (left < 0) break; drafts[id] = changes.drafts[id]; }
  seq += 1;
  return { seq, seen: w.seen, changes: { ...changes, drafts } };
}

/** The server has the changes; its answer: the drafts as they are now. */
export function draftsSaved(w, answer) {
  const sent = w.sending;
  w.sending = null;
  if (answer) {
    // (A draft this page was about to send is being sent by another device.)
    for (const id of answer.taken || []) for (const x of followed) if (x.draftId === id) x.gone = true;
    take(w, answer, answer.stale ? w.base : { store: sent, over: {} }, { stay: true });
  }
  heldNow(w);
}
export function draftsNotSaved(w) { w.sending = null; heldNow(w); }
function heldNow(w) { for (const msg of w.held.splice(0)) take(w, msg, w.base); }

/** Another page saved the drafts (the server's 'drafts' event). */
export function remoteDrafts(msg) {
  if (!open || msg.page === PAGE_ID) return;
  const m = { store: msg.draftStore, rev: msg.rev, moved: msg.moved };
  if (open.sending) open.held.push(m); else take(open, m, open.base);
}

/**
 * Connected again, or back in front: the drafts as they are now, at once.
 * Offline it is left to the next time (the connection says when it is back).
 */
export async function refreshDrafts() {
  const w = open;
  if (!w) return;
  let r;
  try { r = await api.get('/api/drafts', { repo: w.repo, directoryOnly: w.directoryOnly ? 'true' : '', page: PAGE_ID, seen: w.seen }); } catch { return; }
  if (open !== w) return;
  if (w.sending) w.held.push(r); else take(w, r, w.base);
}

/** The user is writing in a draft here: another tab chosen elsewhere doesn't take its place. */
function writing() {
  const el = document.activeElement;
  return document.hasFocus() && !!el && el.matches('.draft-body textarea, .draft-body input, .note-popup textarea, .note-popup input, .note-popup [contenteditable]');
}

/** The drafts as the server has them (msg: { store, rev, moved }) with what was written here since `base`. */
function take(w, msg, base, { stay = false } = {}) {
  if (!(msg.rev > w.seen)) return;
  const theirs = normalizeStore(msg.store);
  if (w === open) keepUploads(base, theirs);
  let mine = mineOf(w);
  let from = base;
  for (const m of msg.moved || []) { mine = moveDraft(mine, m); from = moveBase(from, m); }
  const r = rebase(from, mine, theirs, { stay: stay || (w === open && (writing() || !!draftUploads(mine.active).length)) });
  if (!r) { if (w === open) saveSoon(); return; } // (the server tells them apart; until then nothing changes here)
  w.base = r.base;
  w.seen = msg.rev;
  draftsAreSaved(w.repo, theirs);
  if (w.left) { w.left = r.store; return; }
  for (const m of msg.moved || []) movedHere(m);
  if (r.store !== getState().draftStore) setState({ draftStore: r.store });
  if (draftsDiffer(w)) saveSoon();
}
/** Images on their way are only on this page: a draft that would go has them, so it was written in. */
function keepUploads(base, theirs) {
  const { uploads } = getState();
  if (!uploads || !Object.keys(uploads).length) return;
  const mine = getState().draftStore;
  for (const id of mine.order) if (draftUploads(id).length && (snapOf(theirs, id) || { at: 'out' }).at !== 'tab' && snapOf(base.store, id)) joinUploads(id, null);
}

// ---------------------------------------------------------------------------
// A draft that goes on under another id: what this page holds of it by its id.

const followed = new Set();
/**
 * item ({ draftId, images, needs }, as it is sent) stays right while its draft
 * is saved: when the draft goes on under another id, so does the item; gone:
 * the draft was sent, or is being sent, by another device; snap: the draft as
 * it was sent here. Returns the item; unfollow(item) when it is sent.
 */
export function followDraft(item) {
  followed.add(item);
  if (item.draftId) item.snap = snapOf(storeOf(), item.draftId);
  return item;
}
export function unfollow(item) { followed.delete(item); }

function movedHere({ from, to, ids = {} }) {
  const x = (id) => ids[id] || id;
  for (const [was, now] of Object.entries(ids)) noteCalled(was, now);
  for (const i of followed) {
    if (i.draftId !== from) continue;
    i.draftId = to;
    if (i.needs) i.needs = i.needs.map(x);
    if (i.images) i.images = i.images.map((img) => (ids[img.id] ? { ...img, id: x(img.id), ...(img.url ? { url: img.url.replace(img.id, x(img.id)) } : {}) } : img));
  }
  moveDraftUploads(from, to, x);
  setState((s) => ({
    popupNoteId: x(s.popupNoteId), activeNoteId: x(s.activeNoteId), focusNoteId: x(s.focusNoteId), focusCardId: x(s.focusCardId),
    elementSelection: s.elementSelection && s.elementSelection.draftId === from ? { ...s.elementSelection, draftId: to, ids: s.elementSelection.ids.map(x) } : s.elementSelection,
  }));
}

/** A draft the server refused to send as gone: it is this page's own from now on, saved under another id. */
export function keepAsOwn(id) {
  if (open) open.base = { ...open.base, over: { ...open.base.over, [id]: null } };
}
