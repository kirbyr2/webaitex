// Images and recordings on their way into a draft or a Note (update38): each shows at once
// from the local file with its own progress, "Processing" while the server
// still works on it (HEIC to JPEG), and can be cancelled; a failed one stays
// with its reason until it is retried or removed. They are state of this page
// (uploads: { id: { owner, name, preview, phase, share, error } }), not of the
// saved draft: an image joins it once the server has it, in the order added.
//
// Sending doesn't wait for them (update39): the images still on their way join
// the draft as they are ({ type, name, pending }), and the message waits for
// them in the server's queue, which this page tells what it still uploads and
// what failed. An upload the connection cut goes on by itself, from its
// beginning, once the connection is back ("lost"); only one that keeps failing,
// or that the server refuses, has failed.
//
// A recording (update46) is in its draft from the start, { type: 'audio',
// name, seconds, pending }, and kept on this device until it is uploaded
// (keptrecordings.js): a lost connection never makes it fail, and its upload
// goes on when WebAiTeX is opened the next time.
import { getState, setState, subscribe } from './store.js';
import { api, live } from './api.js';
import { retryable } from './retry.js';
import { t } from './i18n.js';
import { storeOf, writeStore, activeDraftId, draftBinding, deleteElements, noticeUnsent, ownerOf, toast, PAGE_ID } from './actions.js';
import { locate } from './drafts.js';
import { keepLocal, knownAs, dropLocal } from './pictures.js';
import { keepCopy, keptIsIn } from './keptrecordings.js';
import { finishRecording, moveRecording } from './recorder.js';
import { uuid, imageElement } from '../shared/draftmodel.js';
import { AUDIO_MIME, isAttachment, recordingElement } from '../shared/recording.js';

/** Image formats agents read (update29); HEIC/HEIF is converted to JPEG by the server; others are refused. */
const AGENT_IMAGE = /^image\/(png|jpeg|gif|webp)$/;
const HEIC_NAME = /\.(heic|heif)$/i;
const HEIC_MIME = /^image\/hei[cf](-sequence)?$/;
/** A local image file's MIME type for the upload: 'image/heic' for a .heic without a type; null when it is no image. */
export const imageMimeOf = (f) => { const m = (f.type || '').toLowerCase(); return m.startsWith('image/') ? m : HEIC_NAME.test(f.name || '') ? 'image/heic' : null; };
/** Whether an image (MIME type) can be attached: what agents read, or HEIC/HEIF (converted). */
const attachableImage = (mime) => AGENT_IMAGE.test(mime) || HEIC_MIME.test(mime);
/** Repository files the file tree adds as image attachments (update29: .heic and .heif; not .svg, .bmp, .avif). */
const REPO_IMAGE = /\.(png|jpe?g|gif|webp|heic|heif)$/i;
const OTHER_IMAGE = /\.(svg|bmp|avif|tiff?|ico|jxl)$/i;
const unsupported = () => t('Agents don’t support this image format. Convert it to PNG or JPEG first.');
/** Why an image is not on the server, as pages and the server name it: a code of the server's, 'connection', 'gone' (its page is), or a message. */
const reasonOf = (e) => (e && e.data && e.data.code) || (e && e.message) || 'failed';
/** The same in this language; type: 'audio' for a recording. */
export function reasonText(why, type = 'image') {
  if (why === 'image-unsupported') return unsupported();
  if (why === 'image-not-converted') return t('This image couldn’t be converted. Convert it to PNG or JPEG first.');
  if (why === 'connection') return t('The connection was lost.');
  if (why === 'gone') return t('The page it was added on was closed before it was uploaded.');
  return !why || why === 'failed' ? t(type === 'audio' ? 'The recording could not be uploaded.' : 'The image could not be uploaded.') : why;
}
/** The clipboard held no readable image data: ask for a fresh copy. */
export function unreadableImageToast() {
  toast(t('The pasted image could not be read. Copy the original image again, then paste it.'), 'error', 9000);
}

const STALL_MS = 30_000; // nothing more sent for this long: the connection is gone (the browser may wait for minutes)
const AT_ONCE = 3; // uploads at a time (the browser keeps few connections to a server)
const LOST_MAX = 5; // tries that ended with a lost connection, before the image counts as failed
const AGAIN_MS = 4000; // a lost upload is tried again this much later while the connection works …
const AGAIN_MAX = 60_000; // … and a recording, which is tried until it is in, later each time up to this
const jobs = new Map(); // id → { repo, file | rel | sent | audio, mime, body, abort, settle, tries }
const waiting = []; // ids to start
let active = 0;
const order = new Map(); // id → its place among all images added in this page
const sizes = new Map(); // id → its bytes to send (0: from the repository), for the images added in this page

const uploadOf = (id) => (getState().uploads || {})[id] || null;
const patch = (id, p) => setState((s) => (s.uploads && s.uploads[id] ? { uploads: { ...s.uploads, [id]: { ...s.uploads[id], ...p } } } : null));
const forget = (id) => { jobs.delete(id); setState((s) => { const { [id]: _gone, ...uploads } = s.uploads || {}; return { uploads }; }); };

/**
 * How far this page is with a message's images (all: every one of it; needs:
 * those the server hasn't yet): { of, in: on the server, percent of all their
 * bytes, sent: nothing is left to send }. null: it uploads none of them.
 */
export function uploadProgress(all, needs, s = getState()) {
  const ups = s.uploads || {};
  if (!needs.some((id) => sizes.has(id))) return null;
  const ids = [...new Set([...all, ...needs])];
  // (No upload any more: it is in, the queue just hasn't heard.)
  const share = (id) => (!needs.includes(id) ? 1 : ups[id] ? (ups[id].phase === 'processing' ? 1 : ups[id].share) : sizes.has(id) ? 1 : 0);
  const known = ids.filter((id) => sizes.has(id));
  const usual = known.reduce((n, id) => n + sizes.get(id), 0) / known.length; // (one added elsewhere: like the others)
  const size = (id) => (sizes.has(id) ? sizes.get(id) : usual);
  const total = ids.reduce((n, id) => n + size(id), 0);
  const sent = ids.every((id) => share(id) === 1);
  const percent = total ? Math.round((ids.reduce((n, id) => n + size(id) * share(id), 0) / total) * 100) : 0;
  return { of: ids.length, in: ids.filter((id) => !needs.includes(id) || (!ups[id] && sizes.has(id))).length, percent: sent ? 100 : Math.min(99, percent), sent };
}

/** The uploads that belong to a draft, its Notes' included. */
export function draftUploads(draftId, s = getState()) {
  const all = Object.values(s.uploads || {});
  if (!all.length) return all;
  const d = storeOf(s).drafts[draftId];
  const members = new Set(d ? d.members.map((m) => m.uuid) : []);
  return all.filter((u) => (u.joined ? (ownerOf(u.id, s) || {}).draftId === draftId : u.owner.noteId ? members.has(u.owner.noteId) : u.owner.draftId === draftId));
}
/**
 * What keeps a draft from being sent: 'failed' (an image to retry, add again
 * or remove; 'failed-recording': a recording), 'uploading' (only where the
 * message can't wait in the queue: it rewrites an earlier one; or
 * 'uploading-recording') or null.
 */
export function uploadBlock(draftId, s = getState()) {
  const ups = draftUploads(draftId, s);
  const waits = pendingIn(storeOf(s), draftId);
  const isAudio = (id) => (storeOf(s).elements[id] || {}).type === 'audio';
  const failed = ups.filter((u) => u.phase === 'failed');
  // (A recording this page doesn't upload comes from the device that has it.)
  if (failed.some((u) => u.type !== 'audio') || waits.some((id) => !isAudio(id) && !(s.uploads || {})[id])) return 'failed';
  if (failed.length) return 'failed-recording';
  const binding = draftBinding(draftId, s);
  if (!binding || binding.rewound || !(ups.length || waits.length)) return null;
  return [...ups.map((u) => u.id), ...waits].every(isAudio) ? 'uploading-recording' : 'uploading';
}
/** The uploads of one draft (outside its Notes) or of one Note that aren't in it yet; a recording is (joined), wherever it is moved. */
export const uploadsIn = (uploads, owner) => Object.values(uploads || {}).filter((u) => !u.joined && (owner.noteId ? u.owner.noteId === owner.noteId : !u.owner.noteId && u.owner.draftId === owner.draftId));
/** The images and recordings of a draft, its Notes' included, that are in it and aren't on the server yet. */
function pendingIn(store, draftId) {
  const waits = (id) => !!(store.elements[id] && store.elements[id].pending);
  return ((store.drafts[draftId] || {}).members || []).flatMap((m) => (isAttachment(m.type) ? [m.uuid] : m.type === 'note' ? ((store.elements[m.uuid] || {}).attachments || []).map((a) => a.uuid) : [])).filter(waits);
}
/** list (items with an id) with x at its place: before the first image added after it. */
export function placeByOrder(list, x, idOf = (y) => y.id) {
  const n = order.get(idOf(x)) ?? Infinity;
  const i = list.findIndex((y) => (order.get(idOf(y)) ?? -1) > n);
  return i < 0 ? [...list, x] : [...list.slice(0, i), x, ...list.slice(i)];
}

/** The draft merged into another: its images on their way, and a recording that runs in it, go along. */
export function moveUploads(from, to) {
  moveRecording(from, to);
  setState((s) => ({ uploads: Object.fromEntries(Object.entries(s.uploads || {}).map(([id, u]) => [id, u.owner.draftId === from ? { ...u, owner: { draftId: to } } : u])) }));
}

/** A draft goes on under another id (draftsync.js); now(id): what an element of it is called now. */
export function moveDraftUploads(from, to, now) {
  moveRecording(from, to, now);
  const { uploads } = getState();
  if (!uploads || !Object.keys(uploads).length) return;
  const ownerNow = (o) => (o.noteId ? { noteId: now(o.noteId) } : { draftId: o.draftId === from ? to : o.draftId });
  setState({ uploads: Object.fromEntries(Object.entries(uploads).map(([id, u]) => [id, { ...u, owner: ownerNow(u.owner) }])) });
  // A recording whose draft another device has sent: both have it, each under its own name.
  for (const u of Object.values(uploads)) {
    const job = jobs.get(u.id);
    if (job && job.audio && now(u.id) !== u.id) keepCopy({ ...job.audio, id: now(u.id), owner: ownerNow(u.owner), repo: job.repo });
  }
}

/** × on an image that isn't there yet: its upload ends and it goes. */
export function cancelUpload(id) {
  const job = jobs.get(id);
  forget(id);
  if (!job || !job.audio) dropLocal(id);
  if (job) { job.abort.abort(); job.settle(null); }
  if ((storeOf().elements[id] || {}).pending) deleteElements([id]);
}

export function retryUpload(id, { counted = false } = {}) {
  const job = jobs.get(id);
  if (!job || !uploadOf(id) || !['failed', 'lost'].includes(uploadOf(id).phase)) return;
  job.abort = new AbortController();
  if (!counted) job.tries = 0;
  patch(id, { phase: 'uploading', share: 0, error: null });
  waiting.push(id);
  next();
}
/** Whether this page has the file of an image that could not be uploaded (else it can only be added again). */
export const canRetryUpload = (id) => jobs.has(id);

/** The uploads the connection cut go on: it is back, or the page is in front again. */
function resumeLost() {
  for (const u of Object.values(getState().uploads || {})) if (u.phase === 'lost') retryUpload(u.id);
}

/** These images are on the server, though this page never got the answer that said so: nothing is left to upload. */
export function imagesIn(ids) {
  for (const id of ids) {
    const job = jobs.get(id);
    if (!job) continue;
    forget(id);
    job.abort.abort();
    job.settle(id);
    if (job.audio) keptIsIn(id);
  }
}

/** An image that never reached the server (its page was closed) is chosen again: it takes its old place. */
export function addAgain(id, file) {
  const s = getState();
  const mime = imageMimeOf(file);
  const at = locate(storeOf(s), id);
  if (!s.repo || !at || !mime) return;
  if (!attachableImage(mime)) { toast(unsupported(), 'error', 9000); return; }
  order.set(id, order.size);
  sizes.set(id, file.size);
  jobs.set(id, { file, mime, joined: true, repo: s.repo, abort: new AbortController(), settle: () => {} });
  const up = { id, owner: at.noteId ? { noteId: at.noteId } : { draftId: at.draftId }, name: file.name || '', preview: keepLocal(id, file), phase: 'uploading', share: 0, error: null };
  setState((st) => ({ uploads: { ...(st.uploads || {}), [id]: up } }));
  waiting.push(id);
  next();
}

/** Into its draft or Note, at its place among the images added; false when that is gone. */
function attach(job, id, owner, el) {
  let ok = false;
  writeStore((st) => {
    if (job.joined && !st.elements[id]) return null; // (removed meanwhile, or its message is with the agent)
    if (st.elements[id]) { ok = true; return { ...st, elements: { ...st.elements, [id]: el } }; } // it has its place
    const next = placed(st, id, owner, el);
    ok = !!next;
    return next;
  });
  return ok;
}
function placed(st, id, owner, el) {
  const elements = { ...st.elements, [id]: el };
  const x = { uuid: id, type: el.type };
  const n = owner.noteId && st.elements[owner.noteId];
  const d = !owner.noteId && st.drafts[owner.draftId];
  if (n) { elements[owner.noteId] = { ...n, attachments: placeByOrder(n.attachments || [], x, (a) => a.uuid) }; return { ...st, elements }; }
  return d ? { ...st, elements, drafts: { ...st.drafts, [owner.draftId]: { ...d, members: placeByOrder(d.members, x, (a) => a.uuid) } } } : null;
}
/** Images still on their way join their drafts as they are: the server has the rest once they are in, whatever this page shows then. */
function join(ups) {
  const waits = ups.filter((u) => !storeOf().elements[u.id]);
  for (const u of ups) if (jobs.has(u.id)) jobs.get(u.id).joined = true;
  if (waits.length) writeStore((st) => waits.reduce((all, u) => placed(all, u.id, u.owner, { type: 'image', name: u.name, pending: true }) || all, st));
}
/** A draft is sent with images still on their way. The images its message (to { agent, conversation }) waits for, or []. */
export function joinUploads(draftId, message) {
  const ups = draftUploads(draftId);
  join(ups);
  for (const u of ups) if (jobs.has(u.id)) jobs.get(u.id).message = message;
  return pendingIn(storeOf(), draftId);
}
/** The repository is left: its images go on uploading, into their drafts. */
export function leaveUploads(repo) {
  finishRecording();
  join(Object.values(getState().uploads || {}).filter((u) => (jobs.get(u.id) || {}).repo?.path === repo.path));
}
/** A signal that aborts with `outer`, when the browser goes offline, and when nothing more is sent for STALL_MS: { signal, alive(allSent), lost(), end() }. */
function cutOff(outer) {
  const c = new AbortController();
  let lost = false;
  let timer = 0;
  const stop = () => c.abort();
  const cut = () => { lost = true; c.abort(); };
  const alive = (allSent) => { clearTimeout(timer); if (!allSent) timer = setTimeout(cut, STALL_MS); };
  outer.addEventListener('abort', stop);
  window.addEventListener('offline', cut);
  alive(false);
  return { signal: c.signal, alive, lost: () => lost, end: () => { clearTimeout(timer); outer.removeEventListener('abort', stop); window.removeEventListener('offline', cut); } };
}

async function run(id) {
  const job = jobs.get(id);
  if (!job) return;
  const { repo: r, mime, abort } = job;
  const gone = () => jobs.get(id) !== job || abort.signal.aborted;
  const params = { repo: r.path, directoryOnly: r.directoryOnly ? 'true' : '', id };
  try {
    let res;
    if (job.rel) {
      patch(id, { phase: 'processing' });
      res = await api.post('/api/drafts/attachment/copy', { repo: r.path, path: job.rel, id });
    } else if (job.sent) {
      patch(id, { phase: 'processing' });
      res = await api.post('/api/drafts/attachment/sent', { repo: r.path, directoryOnly: r.directoryOnly || undefined, id, ...job.sent });
    } else {
      // Read the bytes first: a pasted file can be a reference whose data the
      // browser cannot read (an image picked from a clipboard history), which
      // would otherwise fail the upload with "Failed to fetch".
      if (!job.body) {
        try {
          const body = new Blob([await job.file.arrayBuffer()], { type: mime });
          if (!body.size) throw new Error('empty');
          job.body = body;
        } catch { if (!gone()) { cancelUpload(id); unreadableImageToast(); } return; }
        if (gone()) return;
      }
      const size = job.body.size;
      const cut = cutOff(abort.signal);
      try {
        res = await api.putRawProgress('/api/drafts/attachment', { ...params, mime }, job.body, {
          signal: cut.signal,
          // All of it sent: the server still works on it.
          onProgress: (n) => { if (gone()) return; cut.alive(n >= size); patch(id, n >= size ? { phase: 'processing', share: 1 } : { phase: 'uploading', share: n / size }); },
        });
      } catch (e) { throw cut.lost() ? Object.assign(new Error('connection'), { status: 0 }) : e; } finally { cut.end(); }
    }
    if (gone()) return;
    const { owner, name, type, seconds } = uploadOf(id);
    const el = type === 'audio' ? recordingElement(name, { sha: res.sha, seconds: res.seconds || seconds }) : imageElement(name, { ext: res.ext, mime: res.mime || mime, sha: res.sha });
    if (job.audio) keptIsIn(id);
    const same = getState().repo && getState().repo.path === r.path;
    knownAs(id, res.sha);
    const ok = same && attach(job, id, owner, el);
    forget(id);
    if (!ok && !job.joined) dropLocal(id); // (its message may be with the agent already, or in another repository's queue)
    job.settle(ok ? id : null);
  } catch (e) {
    if (gone()) return;
    job.tries = (job.tries || 0) + 1;
    // (Signed out: a recording waits for the next sign-in.)
    if (job.audio ? retryable(e.status) || e.status === 401 : retryable(e.status) && job.tries < LOST_MAX) {
      patch(id, { phase: 'lost', share: 0, error: 'connection' });
      // The connection may work again without having told: another try, unless the page knows it is offline.
      setTimeout(() => { if (jobs.get(id) === job && (uploadOf(id) || {}).phase === 'lost' && navigator.onLine !== false && live.state === 'connected') retryUpload(id, { counted: true }); }, Math.min(AGAIN_MS * (job.audio ? job.tries : 1), AGAIN_MAX));
      return;
    }
    patch(id, { phase: 'failed', error: retryable(e.status) ? 'connection' : reasonOf(e) });
    // Its message can't go: said here when another repository is shown (else the queue says it, actions.js).
    if (job.message && (getState().repo || {}).path !== r.path) noticeUnsent({ ...job.message, repo: r, audio: !!job.audio });
    job.settle(null);
  }
}

function next() {
  while (active < AT_ONCE && waiting.length) {
    active += 1;
    run(waiting.shift()).finally(() => { active -= 1; next(); });
  }
}

/**
 * Add images to a draft (owner { draftId }) or to a Note (owner { noteId }),
 * in the given order: local files are uploaded, repository images (paths)
 * copied, so later changes to the original leave the attachment intact.
 * Anything that is not an image is skipped; an image agents can't read (SVG,
 * BMP, AVIF, …) isn't attached and says so; HEIC/HEIF becomes a JPEG.
 * items: { file } and { sent: a recording of a message that was sent ({ agent,
 * sessionId, of: { name, sha, seconds } }), which the server takes from the
 * conversation } together, in this order.
 * Resolves with the ids attached once each is in, has failed or is cancelled.
 */
export async function addImages(owner, { files = [], repoPaths = [], items = [] } = {}) {
  const r = getState().repo;
  if (!r) return [];
  const to = owner.noteId ? { noteId: owner.noteId } : { draftId: owner.draftId || activeDraftId() };
  let refused = false;
  const uploads = {};
  const add = (job, name, address, more = {}) => {
    const id = uuid();
    const preview = job.file ? keepLocal(id, job.file) : address;
    order.set(id, order.size);
    sizes.set(id, job.file ? job.file.size : 0);
    const done = new Promise((settle) => { jobs.set(id, { ...job, repo: r, abort: new AbortController(), settle }); });
    uploads[id] = { id, owner: to, name, preview, phase: 'uploading', share: 0, error: null, ...more };
    waiting.push(id);
    return done;
  };
  const all = [];
  for (const { file: f, sent } of [...files.map((file) => ({ file })), ...items]) {
    if (sent) { all.push(add({ sent: { agent: sent.agent, sessionId: sent.sessionId, sha: sent.of.sha } }, sent.of.name || '', null, { type: 'audio', seconds: sent.of.seconds })); continue; }
    const mime = imageMimeOf(f);
    if (!mime) continue;
    if (!attachableImage(mime)) { refused = true; continue; }
    all.push(add({ file: f, mime }, f.name || ''));
  }
  for (const rel of repoPaths) {
    if (!REPO_IMAGE.test(rel)) { if (OTHER_IMAGE.test(rel)) refused = true; continue; }
    all.push(add({ rel }, rel.split('/').pop(), api.rawUrl({ repo: r.path, path: rel })));
  }
  if (refused) toast(unsupported(), 'error', 9000);
  if (!all.length) return [];
  setState((s) => ({ uploads: { ...(s.uploads || {}), ...uploads } }));
  next();
  return (await Promise.all(all)).filter(Boolean);
}

/**
 * A recording made on this device: { id, owner, blob (WAV), name, seconds,
 * repo ({ path, directoryOnly }), stored (the device keeps it until it is
 * uploaded) }. It stands in its draft or Note at once, if that repository is
 * open, and is uploaded in any case.
 */
export function addRecording({ id, owner, blob, name, seconds, repo, stored }) {
  if (jobs.has(id)) return;
  keepLocal(id, blob);
  order.set(id, order.size);
  sizes.set(id, blob.size);
  jobs.set(id, { audio: { blob, name, seconds, stored }, body: blob, mime: AUDIO_MIME, joined: true, repo, abort: new AbortController(), settle: () => {} });
  setState((s) => ({ uploads: { ...(s.uploads || {}), [id]: { id, type: 'audio', joined: true, owner, name, seconds, preview: null, phase: 'uploading', share: 0, error: null } } }));
  if ((getState().repo || {}).path === repo.path) writeStore((st) => (st.elements[id] ? null : placed(st, id, owner, recordingElement(name, { seconds, pending: true }))));
  waiting.push(id);
  next();
}
/** Whether the device keeps a recording that is being uploaded (else closing the page asks first). */
export function recordingStored(id, stored) { const job = jobs.get(id); if (job && job.audio) job.audio.stored = stored; }
/** A recording was deleted with its draft or Note: nothing is left to upload. Its local copy stays, should it come back. */
export function recordingGone(id) {
  const job = jobs.get(id);
  if (!job) return;
  forget(id);
  job.abort.abort();
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', resumeLost);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resumeLost(); });
  live.on((msg) => { if (msg.type === 'connected') resumeLost(); });
  // The files are only here until they are uploaded: leaving the page meanwhile asks first (where the browser does).
  window.addEventListener('beforeunload', (e) => {
    if (!Object.values(getState().uploads || {}).some((u) => { const j = jobs.get(u.id) || {}; return j.audio ? !j.audio.stored : u.phase !== 'failed' && j.file; })) return;
    e.preventDefault();
    e.returnValue = '';
  });
  // The server hears what this page uploads and what failed: the messages that wait for these images show it on every device.
  let told = '[]';
  let seen = null;
  subscribe(() => {
    const { uploads, draftStore } = getState();
    if (seen && seen[0] === uploads && seen[1] === draftStore) return;
    seen = [uploads, draftStore];
    imagesIn(Object.values(uploads || {}).filter((u) => u.phase === 'lost' && draftStore && draftStore.elements[u.id] && !draftStore.elements[u.id].pending).map((u) => u.id));
    const images = Object.values(getState().uploads || {}).map((u) => ({ id: u.id, error: u.phase === 'failed' ? u.error : null }));
    const now = JSON.stringify(images);
    if (now !== told) { told = now; live.setUploads(PAGE_ID, images); }
  });
  // The page is left or reloaded with images on their way: also by a request that outlives it (the connection may break before it has said so).
  window.addEventListener('pagehide', () => {
    if (told !== '[]') fetch('/api/agents/queue/left', { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page: PAGE_ID }) }).catch(() => {});
  });
}
