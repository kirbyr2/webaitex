// Images on their way into a draft or a Note (update38): each shows at once
// from the local file with its own progress, "Processing" while the server
// still works on it (HEIC to JPEG), and can be cancelled; a failed one stays
// with its reason until it is retried or removed. They are state of this page
// (uploads: { id: { owner, name, preview, phase, share, error } }), not of the
// saved draft: an image joins it once the server has it, in the order added.
import { getState, setState } from './store.js';
import { api } from './api.js';
import { t } from './i18n.js';
import { storeOf, writeStore, activeDraftId, attachmentUrl, toast } from './actions.js';
import { uuid } from '../shared/draftmodel.js';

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
/** Why an image was not taken, in this language. */
const reasonOf = (e) => {
  const code = e && e.data && e.data.code;
  if (code === 'image-unsupported') return unsupported();
  if (code === 'image-not-converted') return t('This image couldn’t be converted. Convert it to PNG or JPEG first.');
  return (e && e.message) || t('The image could not be uploaded.');
};
/** The clipboard held no readable image data: ask for a fresh copy. */
export function unreadableImageToast() {
  toast(t('The pasted image could not be read. Copy the original image again, then paste it.'), 'error', 9000);
}

const STALL_MS = 30_000; // nothing more sent for this long: the connection is gone (the browser may wait for minutes)
const AT_ONCE = 3; // uploads at a time (the browser keeps few connections to a server)
const jobs = new Map(); // id → { repo, file | rel, mime, body, abort, settle }
const waiting = []; // ids to start
let active = 0;
const order = new Map(); // id → its place among all images added in this page
const previews = new Map(); // id → object URL of the local file, also after the upload (nothing to fetch back)

const uploadOf = (id) => (getState().uploads || {})[id] || null;
const patch = (id, p) => setState((s) => (s.uploads && s.uploads[id] ? { uploads: { ...s.uploads, [id]: { ...s.uploads[id], ...p } } } : null));
const forget = (id) => { jobs.delete(id); setState((s) => { const { [id]: _gone, ...uploads } = s.uploads || {}; return { uploads }; }); };

/** The image to show for an attachment: the local file's, else the server's. */
export const imageSrc = (id) => previews.get(id) || attachmentUrl(id);
/** A local file this browser cannot show (HEIC in Chrome): the server's from now on. */
export function dropPreview(id) { const u = previews.get(id); if (u) { URL.revokeObjectURL(u); previews.delete(id); } }

/** The uploads that belong to a draft, its Notes' included. */
export function draftUploads(draftId, s = getState()) {
  const all = Object.values(s.uploads || {});
  if (!all.length) return all;
  const d = storeOf(s).drafts[draftId];
  const members = new Set(d ? d.members.map((m) => m.uuid) : []);
  return all.filter((u) => (u.owner.noteId ? members.has(u.owner.noteId) : u.owner.draftId === draftId));
}
/** What keeps a draft from being sent: 'uploading', 'failed' (an image to retry or remove) or null. */
export function uploadBlock(draftId, s = getState()) {
  const ups = draftUploads(draftId, s);
  return !ups.length ? null : ups.some((u) => u.phase !== 'failed') ? 'uploading' : 'failed';
}
/** The uploads of one draft (outside its Notes) or of one Note. */
export const uploadsIn = (uploads, owner) => Object.values(uploads || {}).filter((u) => (owner.noteId ? u.owner.noteId === owner.noteId : !u.owner.noteId && u.owner.draftId === owner.draftId));
/** list (items with an id) with x at its place: before the first image added after it. */
export function placeByOrder(list, x, idOf = (y) => y.id) {
  const n = order.get(idOf(x)) ?? Infinity;
  const i = list.findIndex((y) => (order.get(idOf(y)) ?? -1) > n);
  return i < 0 ? [...list, x] : [...list.slice(0, i), x, ...list.slice(i)];
}

/** The draft merged into another: its images on their way go along. */
export function moveUploads(from, to) {
  setState((s) => ({ uploads: Object.fromEntries(Object.entries(s.uploads || {}).map(([id, u]) => [id, u.owner.draftId === from ? { ...u, owner: { draftId: to } } : u])) }));
}

/** × on an image that isn't there yet: its upload ends and it goes. */
export function cancelUpload(id) {
  const job = jobs.get(id);
  forget(id);
  dropPreview(id);
  if (job) { job.abort.abort(); job.settle(null); }
}

export function retryUpload(id) {
  const job = jobs.get(id);
  if (!job || !uploadOf(id) || uploadOf(id).phase !== 'failed') return;
  job.abort = new AbortController();
  patch(id, { phase: 'uploading', share: 0, error: null });
  waiting.push(id);
  next();
}

/** Into its draft or Note; false when that is gone. */
function attach(id, owner, el) {
  let ok = false;
  writeStore((st) => {
    const elements = { ...st.elements, [id]: el };
    const x = { uuid: id, type: 'image' };
    const n = owner.noteId && st.elements[owner.noteId];
    const d = !owner.noteId && st.drafts[owner.draftId];
    if (!n && !d) return null;
    ok = true;
    if (n) { elements[owner.noteId] = { ...n, attachments: placeByOrder(n.attachments || [], x, (a) => a.uuid) }; return { ...st, elements }; }
    return { ...st, elements, drafts: { ...st.drafts, [owner.draftId]: { ...d, members: placeByOrder(d.members, x, (a) => a.uuid) } } };
  });
  return ok;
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
      } catch (e) { throw cut.lost() ? new Error(t('The connection was lost.')) : e; } finally { cut.end(); }
    }
    if (gone()) return;
    const { owner, name } = uploadOf(id);
    // A converted HEIC is a JPEG: its name says so.
    const el = { type: 'image', name: job.rel ? res.name : name ? (res.ext === 'jpg' ? name.replace(HEIC_NAME, '.jpg') : name) : `pasted-image.${res.ext}`, mime: res.mime || mime, ext: res.ext };
    const same = getState().repo && getState().repo.path === r.path;
    const ok = same && attach(id, owner, el);
    forget(id);
    if (!ok) dropPreview(id);
    job.settle(ok ? id : null);
  } catch (e) {
    if (gone()) return;
    patch(id, { phase: 'failed', error: reasonOf(e) });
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
 * Resolves with the ids attached once each is in, has failed or is cancelled.
 */
export async function addImages(owner, { files = [], repoPaths = [] } = {}) {
  const r = getState().repo;
  if (!r) return [];
  const st = storeOf();
  for (const id of [...previews.keys()]) if (!st.elements[id] && !uploadOf(id)) dropPreview(id);
  const to = owner.noteId ? { noteId: owner.noteId } : { draftId: owner.draftId || activeDraftId() };
  let refused = false;
  const uploads = {};
  const add = (job, name, preview) => {
    const id = uuid();
    if (job.file) previews.set(id, preview);
    order.set(id, order.size);
    const done = new Promise((settle) => { jobs.set(id, { ...job, repo: r, abort: new AbortController(), settle }); });
    uploads[id] = { id, owner: to, name, preview, phase: 'uploading', share: 0, error: null };
    waiting.push(id);
    return done;
  };
  const all = [];
  for (const f of files) {
    const mime = imageMimeOf(f);
    if (!mime) continue;
    if (!attachableImage(mime)) { refused = true; continue; }
    all.push(add({ file: f, mime }, f.name || '', URL.createObjectURL(f)));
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
