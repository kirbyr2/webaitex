// The recordings this device keeps until they are uploaded (update46; where:
// recstore.js). One goes when its upload is in, or when the server knows that
// it, or its Note or draft, was deleted. WebAiTeX opened again goes on with
// those a page left behind: one that was in the drafts is uploaded at once,
// whatever repository is open, and a message that waits for it goes out; one
// the server never heard of is put into its draft when its repository opens.
import { getState, subscribe } from './store.js';
import { storeOf, activeDraftId } from './actions.js';
import { live } from './api.js';
import { draftsToSave } from './draftsync.js';
import { addRecording, recordingGone, recordingStored } from './imageuploads.js';
import { beginStored, patchStored, readStored, removeStored, storedRecordings, storeSamples } from './recstore.js';
import { uuid } from '../shared/draftmodel.js';
import { samplesIn } from '../shared/recording.js';

const kept = new Map(); // id → { repo (its path), ready (it is written), saved, gone }, of this page
const PAGE = uuid();
const ANSWER_MS = 300; // for this browser's other pages to say which are theirs

/** It is no longer needed here (once what is still being written of it is). */
function drop(id) { const k = kept.get(id); kept.delete(id); Promise.resolve(k && k.ready).then(() => removeStored(id)); }
/** This page has a recording the device keeps; ready: resolves when it is written, to whether it could be. */
export function keepHere(id, repo, { ready = null, saved = false, gone = false } = {}) {
  kept.set(id, { repo, ready, saved, gone });
  if (ready) ready.then((ok) => recordingStored(id, ok));
}
/** A recording that goes on under another name as well (its draft was sent by another device). */
export function keepCopy(r) {
  const ready = (async () => await beginStored({ id: r.id, repo: r.repo.path, directoryOnly: !!r.repo.directoryOnly, owner: r.owner, name: r.name, at: Date.now(), seconds: r.seconds, saved: false, gone: false }) && storeSamples(r.id, 1, samplesIn(await r.blob.arrayBuffer())))();
  addRecording({ ...r, stored: false });
  keepHere(r.id, r.repo.path, { ready });
}
/** Its upload is in. */
export const keptIsIn = (id) => { if (kept.has(id)) drop(id); };

/** The server has the drafts of a repository as they are in `store`: what became of its recordings. */
export function draftsAreSaved(repo, store) {
  for (const [id, k] of kept) {
    if (k.repo !== repo) continue;
    if (store.elements[id]) { if (!k.saved) { k.saved = true; patchStored(id, { saved: true }); } continue; }
    const here = getState().repo && getState().repo.path === repo && storeOf().elements[id];
    if (!here && (k.saved || k.gone)) { recordingGone(id); drop(id); }
  }
}
// Deleted here (or back again): noted at once, should the page close before the server knows.
let seen = null;
subscribe(() => {
  const { draftStore, repo } = getState();
  if (!kept.size || draftStore === seen || !draftStore || !repo) return;
  seen = draftStore;
  for (const [id, k] of kept) {
    const gone = k.repo === repo.path && !draftStore.elements[id];
    if (k.repo !== repo.path || gone === k.gone) continue;
    k.gone = gone;
    patchStored(id, { gone });
  }
});

// ---------------------------------------------------------------------------
// What an earlier page left behind.

const bus = typeof document !== 'undefined' && typeof BroadcastChannel === 'function' ? new BroadcastChannel('webaitex-recordings') : null;
const mine = () => [...kept.keys(), ...(getState().recording ? [getState().recording.id] : [])];
/** Those of `ids` no other page of this browser has. */
async function leftBehind(ids) {
  if (!bus) return ids;
  const theirs = new Set();
  const hear = (e) => { if (e.data.mine && e.data.to === PAGE) for (const id of e.data.mine) theirs.add(id); };
  bus.addEventListener('message', hear);
  bus.postMessage({ whose: ids, page: PAGE });
  await new Promise((r) => { setTimeout(r, ANSWER_MS); });
  bus.removeEventListener('message', hear);
  return ids.filter((id) => !theirs.has(id));
}

let going = null;
/** A repository was opened, or the server can be reached: go on with them. */
export function resumeRecordings() {
  going = (going || Promise.resolve()).then(resume).catch((e) => console.error('recordings', e));
  return going;
}
async function resume() {
  const all = (await storedRecordings()).filter((r) => !mine().includes(r.id));
  if (!all.length) return;
  const free = new Set(await leftBehind(all.map((r) => r.id)));
  for (const r of all) {
    if (!free.has(r.id) || mine().includes(r.id)) continue;
    const file = await readStored(r.id);
    const s = getState();
    const open = !!s.repo && s.repo.path === r.repo && !!s.draftStore && (draftsToSave() || {}).repo === r.repo;
    const el = open ? storeOf(s).elements[r.id] : null;
    if (!file || (open && (el ? !el.pending : r.saved || r.gone))) { removeStored(r.id); continue; }
    if (!open && (!r.saved || r.gone)) continue; // (when its repository opens)
    const st = storeOf(s);
    const there = r.owner.noteId ? st.elements[r.owner.noteId] : st.drafts[r.owner.draftId];
    keepHere(r.id, r.repo, { saved: r.saved, gone: false });
    addRecording({ id: r.id, owner: there || !open ? r.owner : { draftId: activeDraftId(s) }, name: r.name, seconds: r.seconds || file.seconds, blob: file.blob, repo: open ? s.repo : { path: r.repo, directoryOnly: r.directoryOnly }, stored: true });
  }
}

if (typeof window !== 'undefined') {
  live.on((msg) => { if (msg.type === 'connected') resumeRecordings(); });
  if (bus) {
    bus.addEventListener('message', (e) => {
      if (e.data.whose) { const ids = e.data.whose.filter((id) => mine().includes(id)); if (ids.length) bus.postMessage({ mine: ids, to: e.data.page }); }
      if (e.data.left) resumeRecordings(); // (another page of this browser closed with one)
    });
    window.addEventListener('pagehide', () => { if (mine().length) bus.postMessage({ left: true }); });
  }
}
