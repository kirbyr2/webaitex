// Prompt drafts on the server: where a workspace's draft store and its image
// attachments live, attachment upload and copy, garbage collection, and the
// message of a draft at send time.
//
// A repository keeps them in <repo>/.webaitex-local (workspace.json and
// attachments/<uuid>.<ext>). A folder opened without a Git repository (a
// directory workspace) keeps them under the configuration directory,
// folders/<hash of its path>/, with the same layout.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { CONFIG_DIR, writeJsonAtomic } from './config.js';
import { readStateFile } from './localstate.js';
import { HttpError, LOCAL_DIR, ensureLocalDir, repoPath, agentDirectory } from './files.js';
import { isUuid, extForMime, imageElement, normalizeStore, recoverPending, pruneElements, referencedFiles, resolveDraft } from '../shared/draftmodel.js';
import { buildMessage } from '../shared/message.js';
import { contentName } from './convpage.js';
import { imageClass, heicToJpeg, unsupportedImage, HEIC_EXTS, AGENT_IMAGE_EXT } from './heic.js';

const MAX_IMAGE_BYTES = 40 * 1024 * 1024;
// An upload is saved before the workspace that references it: keep young
// unreferenced files for a while.
const GRACE_MS = 10 * 60_000;

/** The local state directory of a workspace (created on demand). */
export function localDir(dir, directoryOnly) {
  if (!directoryOnly) { ensureLocalDir(dir); return path.join(dir, LOCAL_DIR); }
  const h = crypto.createHash('sha256').update(dir).digest('hex').slice(0, 24);
  const d = path.join(CONFIG_DIR, 'folders', h);
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
}

const wsFile = (local) => path.join(local, 'workspace.json');
const attachDir = (local) => path.join(local, 'attachments');

/**
 * What workspace.json holds (the web app's WS_KEYS): open tabs and layout,
 * conversation selection and settings, the file tree's state, the draft
 * store, suggestions and reading positions. A folder workspace keeps only its
 * draft store.
 */
export const WORKSPACE_KEYS = ['tabs', 'activeTabId', 'docSplit', 'layout', 'activity', 'conversations', 'agentSettings', 'expandedDirs', 'selectedDir', 'draftStore', 'suggestions', 'readingPositions'];

/**
 * The saved workspace, its known keys only (null when missing). An unreadable
 * file is moved to discarded/ and the workspace starts fresh.
 */
export function readWorkspace(local) {
  return readStateFile(wsFile(local), { fields: WORKSPACE_KEYS, localDir: local });
}

export function writeWorkspace(local, ws) {
  writeJsonAtomic(wsFile(local), Object.fromEntries(WORKSPACE_KEYS.filter((k) => ws && ws[k] !== undefined).map((k) => [k, ws[k]])), 0o644);
}

/**
 * Opening a workspace: drafts left in flight come back as tabs, then element
 * records and attachment files nothing references are removed.
 */
export function openWorkspace(local, { queued = [], sent = [] } = {}) {
  const cur = readWorkspace(local) || {};
  const store = withArrived(local, pruneElements(recoverPending(withoutDrafts(normalizeStore(cur.draftStore), sent), queued)));
  const next = { ...cur, draftStore: store };
  if (JSON.stringify(next) !== JSON.stringify(cur)) writeWorkspace(local, next);
  gcAttachments(local, store);
  return { workspace: next, cleaned: true };
}

/** Which images of a draft store are not on the server, of those sent while they were uploading (`pending`, update39). */
export const missingImages = (local, ids) => { const have = new Set(attachmentNames(local).map((n) => n.replace(/\.[^.]+$/, ''))); return ids.filter((id) => !have.has(id)); };
/** The store with the images that were on their way and are here now as any other (the page that uploads one may be gone, or show another repository). */
export function withArrived(local, store) {
  const ids = Object.keys((store && store.elements) || {}).filter((id) => store.elements[id] && store.elements[id].type === 'image' && store.elements[id].pending && isUuid(id));
  if (!ids.length) return store;
  const elements = { ...store.elements };
  for (const name of attachmentNames(local)) {
    const [id, ext] = name.split('.');
    if (ids.includes(id) && MIME_BY_EXT[ext]) elements[id] = imageElement(elements[id].name, { ext, mime: MIME_BY_EXT[ext], sha: contentName(fs.readFileSync(path.join(attachDir(local), name))) });
  }
  return ids.some((id) => !elements[id].pending) ? { ...store, elements } : store;
}
/** An image that was on its way is saved: the saved drafts have it (the new draft store), or null when none waits for it. */
export function imageArrived(local, id) {
  const ws = readWorkspace(local);
  const el = ws && ws.draftStore && ws.draftStore.elements && ws.draftStore.elements[id];
  if (!el || !el.pending) return null;
  const store = withArrived(local, normalizeStore(ws.draftStore));
  writeWorkspace(local, { ...ws, draftStore: store });
  return store;
}

/** A draft store without these drafts (sent by the server's queue). */
export function withoutDrafts(store, ids) {
  if (!store || !store.drafts || !ids || !ids.length) return store;
  const gone = new Set(ids.filter((id) => store.drafts[id]));
  if (!gone.size) return store;
  const drafts = { ...store.drafts };
  for (const id of gone) delete drafts[id];
  return pruneElements(normalizeStore({ ...store, drafts, order: (store.order || []).filter((id) => !gone.has(id)) }));
}

/** The server's queue sent a draft: it leaves the saved workspace (its attachments with it). Returns the saved drafts, or null when it was not among them. */
export function releaseSavedDraft(local, draftId) {
  const ws = readWorkspace(local);
  if (!ws || !ws.draftStore) return null;
  const store = normalizeStore(ws.draftStore);
  if (!store.drafts[draftId]) return null;
  const next = withoutDrafts(store, [draftId]);
  writeWorkspace(local, { ...ws, draftStore: next });
  gcAttachments(local, next);
  return next;
}

// Attachments an operation is still reading (a send between resolution and
// the agent's acknowledgement), by local directory.
const inflight = new Map();
function hold(local, ids) {
  const set = inflight.get(local) || new Map();
  inflight.set(local, set);
  for (const id of ids) set.set(id, (set.get(id) || 0) + 1);
  return () => { for (const id of ids) { const n = (set.get(id) || 1) - 1; if (n > 0) set.set(id, n); else set.delete(id); } };
}

/** Delete attachment files that no draft, queued draft or running operation references. */
export function gcAttachments(local, store) {
  const dir = attachDir(local);
  let names;
  try { names = fs.readdirSync(dir); } catch { return 0; }
  const keep = referencedFiles(store);
  const busy = inflight.get(local) || new Map();
  const now = Date.now();
  let removed = 0;
  for (const name of names) {
    const id = name.replace(/\.[^.]+$/, '');
    if (keep.has(id) || busy.has(id)) continue;
    const f = path.join(dir, name);
    try {
      const st = fs.statSync(f);
      if (now - st.mtimeMs < GRACE_MS) continue;
      fs.unlinkSync(f);
      removed += 1;
    } catch { /* gone */ }
  }
  return removed;
}

/** After a workspace save: remove what the saved drafts no longer reference. */
export function afterSave(local, ws) {
  if (!ws || typeof ws !== 'object' || !ws.draftStore) return;
  try { gcAttachments(local, normalizeStore(ws.draftStore)); } catch { /* best effort */ }
}

function attachmentFile(local, id, ext) {
  if (!isUuid(id)) throw new HttpError(400, 'Invalid attachment id');
  if (!/^[a-z0-9]{1,5}$/.test(ext || '')) throw new HttpError(400, 'Invalid attachment type');
  return path.join(attachDir(local), `${id}.${ext}`);
}

/**
 * Save an uploaded image (the request body) as attachment `id`: PNG, JPEG, GIF
 * and WebP as they are; HEIC/HEIF converted to JPEG first (update29); anything
 * else refused. Each of these answers with the content's name, `sha`, by which
 * the conversation's history knows the image (convpage.js, update39).
 */
export async function saveAttachment(local, id, mime, req, { convert = null } = {}) {
  const cls = imageClass(mime);
  if (!cls) { req.resume(); throw unsupportedImage(); }
  if (cls === 'heic') {
    const chunks = [];
    let total = 0;
    await new Promise((resolve, reject) => {
      req.on('data', (c) => { total += c.length; if (total > MAX_IMAGE_BYTES) { req.destroy(); reject(new HttpError(413, 'The image is too large')); } else chunks.push(c); });
      req.on('end', resolve);
      req.on('error', reject);
    });
    const jpeg = await heicToJpeg(Buffer.concat(chunks), { convert });
    return writeAttachment(local, id, jpeg, 'image/jpeg');
  }
  const ext = AGENT_IMAGE_EXT[String(mime).toLowerCase()];
  const file = attachmentFile(local, id, ext);
  fs.mkdirSync(attachDir(local), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  let size = 0;
  const sum = crypto.createHash('sha256');
  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(tmp, { mode: 0o644 });
    req.on('data', (c) => { size += c.length; if (size > MAX_IMAGE_BYTES) { req.destroy(); out.destroy(); reject(new HttpError(413, 'The image is too large')); } else sum.update(c); });
    req.pipe(out);
    out.on('finish', resolve);
    out.on('error', reject);
    req.on('error', reject);
  }).catch(async (e) => { await fsp.rm(tmp, { force: true }); throw e; });
  await fsp.rename(tmp, file);
  return { id, ext, mime, size, sha: sum.digest('hex') };
}

const MIME_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

/** Write bytes as an attachment (atomically): { id, ext, mime, size, sha }. */
async function writeAttachment(local, id, buf, mime) {
  const ext = extForMime(mime);
  const file = attachmentFile(local, id, ext);
  fs.mkdirSync(attachDir(local), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, buf, { mode: 0o644 });
  await fsp.rename(tmp, file);
  return { id, ext, mime, size: buf.length, sha: contentName(buf) };
}

/**
 * Copy an image file of the repository (dropped from the file browser) into
 * the attachments: later edits, moves or deletion of the original leave the
 * attachment as it was.
 */
export async function copyRepoImage(local, repo, rel, id, { convert = null } = {}) {
  const abs = repoPath(repo, rel);
  const ext0 = path.extname(abs).slice(1).toLowerCase();
  const mime = MIME_BY_EXT[ext0];
  const heic = HEIC_EXTS.has(ext0);
  if (!mime && !heic) throw unsupportedImage();
  const st = await fsp.stat(abs).catch(() => null);
  if (!st || !st.isFile()) throw new HttpError(404, 'File not found');
  if (st.size > MAX_IMAGE_BYTES) throw new HttpError(413, 'The image is too large');
  // A HEIC/HEIF photo of the repository: its JPEG (update29); the name says .jpg.
  if (heic) {
    const r = await writeAttachment(local, id, await heicToJpeg(await fsp.readFile(abs), { convert }), 'image/jpeg');
    return { ...r, name: `${path.basename(abs, path.extname(abs))}.jpg` };
  }
  const ext = extForMime(mime);
  const file = attachmentFile(local, id, ext);
  fs.mkdirSync(attachDir(local), { recursive: true });
  await fsp.copyFile(abs, file);
  return { id, ext, mime, name: path.basename(abs), size: st.size, sha: contentName(await fsp.readFile(file)) };
}

/** The files of the attachments that are saved in full. */
function attachmentNames(local) {
  try { return fs.readdirSync(attachDir(local)).filter((n) => !n.endsWith('.tmp')); } catch { return []; }
}
/** The file of an attachment, for thumbnails and previews. */
export function attachmentPath(local, id) {
  if (!isUuid(id)) throw new HttpError(400, 'Invalid attachment id');
  const name = attachmentNames(local).find((n) => n.startsWith(`${id}.`));
  if (!name) throw new HttpError(404, 'The attachment is no longer available');
  return path.join(attachDir(local), name);
}

/**
 * The message of a saved draft, frozen at this moment: its Markdown body and
 * its images read from the attachment originals and encoded in memory.
 * Returns { parts, text, imageCount, release } — call release() once the
 * agent has acknowledged (or refused) the submission.
 */
export async function draftMessage(dir, directoryOnly, draftId) {
  if (!isUuid(draftId)) throw new HttpError(400, 'Unknown draft');
  const local = localDir(dir, directoryOnly);
  const ws = readWorkspace(local);
  if (!ws || !ws.draftStore) throw new HttpError(409, 'The draft is not saved yet. Try again.');
  const store = normalizeStore(ws.draftStore);
  if (!store.drafts[draftId]) throw new HttpError(409, 'This draft no longer exists; it may have been sent already.');
  const view = resolveDraft(store, draftId);
  const msg = buildMessage(view);
  const ids = msg.images.map((img) => img.id);
  const release = hold(local, ids);
  try {
    const parts = [];
    if (msg.text != null) parts.push({ type: 'text', text: msg.text });
    for (const img of msg.images) {
      let file;
      try { file = attachmentPath(local, img.id); } catch { throw new HttpError(409, `An image of this draft is missing (${img.name || img.id}).`); }
      const data = (await fsp.readFile(file)).toString('base64');
      parts.push({ type: 'image', mime: img.mime || MIME_BY_EXT[path.extname(file).slice(1)] || 'image/png', name: img.name || path.basename(file), data });
    }
    if (!parts.length) throw new HttpError(400, 'The draft is empty');
    return { parts, text: msg.text, imageCount: msg.images.length, release };
  } catch (e) { release(); throw e; }
}

/** Resolve the workspace directory of a request body ({ repo, directoryOnly }). */
export function workspaceDir(body) {
  const directoryOnly = body.directoryOnly === true || body.directoryOnly === 'true';
  return { dir: agentDirectory(body.repo, directoryOnly), directoryOnly };
}
