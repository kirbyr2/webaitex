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
import { applyChanges, moveChanges, validChanges } from '../shared/draftsync.js';
import { buildMessage } from '../shared/message.js';
import { contentName } from './convpage.js';
import { rememberNames } from './imagenames.js';
import { imageClass, heicToJpeg, unsupportedImage, HEIC_EXTS, AGENT_IMAGE_EXT } from './heic.js';

const MAX_IMAGE_BYTES = 40 * 1024 * 1024;
// An upload is saved before the workspace that references it: keep young
// unreferenced files for a while.
const GRACE_MS = 10 * 60_000;
// The images of a sent draft stay longer: a device that was away may have
// written on in that draft, which then becomes one of its own (update44).
const KEEP_SENT_MS = 7 * 24 * 3600_000;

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

/**
 * Where a phone read each document, into what is saved: the later place of each.
 * The page zoom in it is the computers' (a phone has its own, web/phonezoom.js):
 * a phone that loaded the workspace earlier must not bring an older one back.
 */
export function positionsFromPhone(saved, sent) {
  const out = { ...(saved || {}) };
  for (const [key, rec] of Object.entries(sent || {})) {
    const was = out[key];
    if (!rec || typeof rec !== 'object' || (was && (was.at || 0) > (rec.at || 0))) continue;
    const { pageZoom, ...rest } = rec;
    out[key] = was && was.pageZoom != null ? { ...rest, pageZoom: was.pageZoom } : rest;
  }
  return out;
}

export function writeWorkspace(local, ws) {
  writeJsonAtomic(wsFile(local), Object.fromEntries(WORKSPACE_KEYS.filter((k) => ws && ws[k] !== undefined).map((k) => [k, ws[k]])), 0o644);
}

// The drafts on several devices (update44, shared/draftsync.js): each state of
// a workspace's drafts has a number, and what the pages may not have heard yet
// is remembered (in memory: after a restart they ask anew).
const shared = new Map(); // local directory → { rev, pages: { page → { seq, had } }, moved: [{ rev, page, from, to, mine, ids }] }
const PAGES = 50;
const MOVED = 100;
function sharedOf(local) {
  if (!shared.has(local)) shared.set(local, { rev: Date.now(), pages: new Map(), moved: [] });
  return shared.get(local);
}
/** The number of the drafts as they are saved now. */
export const draftsRev = (local) => sharedOf(local).rev;
/** The drafts were changed: their next number (also above those of before a restart). */
export function draftsChanged(local) { const s = sharedOf(local); s.rev = Math.max(s.rev + 1, Date.now()); return s.rev; }
/** A page's drafts that go on under another id since the state it has seen. */
const movedFor = (s, page, seen) => s.moved.filter((x) => x.rev > seen && (x.mine ? x.page === page : x.page !== page)).map(({ from, to, ids }) => ({ from, to, ids }));

/** The drafts for a page that was away or in the background: { store, rev, moved }. */
export function currentDrafts(local, { page = null, seen = 0, sent = [] } = {}) {
  const ws = readWorkspace(local) || {};
  const store = withArrived(local, withoutDrafts(normalizeStore(ws.draftStore), sent));
  if (JSON.stringify(store) !== JSON.stringify(ws.draftStore)) { writeWorkspace(local, { ...ws, draftStore: store }); draftsChanged(local); }
  const s = sharedOf(local);
  return { store, rev: s.rev, moved: movedFor(s, page, seen) };
}

/**
 * What a page changed in the drafts goes into the saved ones (update44): body
 * { page, seq (its saves, in order), seen (the number of the state it changed),
 * changes }. Returns { store, rev, moved, taken } for that page and, as
 * others, what the other pages hear; stale: a later save of the page was here
 * before, and has all of it. The caller writes the store.
 */
export function mergeDrafts(local, saved, { page, seq, seen, changes: raw }, { sent = [] } = {}) {
  let changes = validChanges(raw);
  if (!changes || typeof page !== 'string' || !Number.isInteger(seq) || typeof seen !== 'number') throw new HttpError(400, 'Invalid drafts');
  const s = sharedOf(local);
  const p = s.pages.get(page) || { seq: 0, had: new Map() };
  s.pages.delete(page);
  s.pages.set(page, p); // (the last one used at the end)
  while (s.pages.size > PAGES) s.pages.delete(s.pages.keys().next().value);
  if (seq <= p.seq) return { stale: true, store: saved ? normalizeStore(saved) : null, rev: s.rev, moved: movedFor(s, page, seen), taken: [] };
  p.seq = seq;
  // A page that got no answer to an earlier save: it goes on from what it sent then.
  for (const m of movedFor(s, page, seen)) changes = moveChanges(changes, m);
  for (const [id, h] of p.had) if (h.rev <= seen) p.had.delete(id); else if (changes.drafts[id]) changes.drafts[id][0] = h.snap;
  const r = applyChanges(saved ? normalizeStore(saved) : null, changes, { sent: new Set(sent) });
  for (const [from, to] of r.files) copyAttachment(local, from, to);
  const rev = draftsChanged(local);
  s.moved = [...s.moved, ...r.moved.map((m) => ({ ...m, rev, page }))].slice(-MOVED);
  const now = r.moved.filter((m) => m.mine).reduce(moveChanges, changes);
  for (const [id, [, snap]] of Object.entries(now.drafts)) if (snap && !r.taken.includes(id)) p.had.set(id, { rev, snap });
  return { store: withArrived(local, r.store), rev, moved: movedFor(s, page, seen), others: r.moved.filter((m) => !m.mine).map(({ from, to, ids }) => ({ from, to, ids })), taken: r.taken };
}

/** An image that is in two drafts now has a file for each. */
function copyAttachment(local, from, to) {
  const name = attachmentNames(local).find((n) => n.startsWith(`${from}.`));
  if (!name) return;
  try { fs.copyFileSync(path.join(attachDir(local), name), path.join(attachDir(local), `${to}${name.slice(name.indexOf('.'))}`)); } catch (e) { console.error('attachment', e.message); }
}

/**
 * Opening a workspace: drafts left in flight come back as tabs, then element
 * records and attachment files nothing references are removed.
 */
export function openWorkspace(local, { queued = [], sent = [] } = {}) {
  const cur = readWorkspace(local) || {};
  const store = withArrived(local, pruneElements(recoverPending(withoutDrafts(normalizeStore(cur.draftStore), sent), queued)));
  const next = { ...cur, draftStore: store };
  if (JSON.stringify(next) !== JSON.stringify(cur)) { writeWorkspace(local, next); draftsChanged(local); }
  gcAttachments(local, store);
  return { workspace: next, draftsRev: draftsRev(local), cleaned: true };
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
  draftsChanged(local);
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
  draftsChanged(local);
  const until = new Date(Date.now() + KEEP_SENT_MS - GRACE_MS);
  for (const id of referencedFiles({ ...store, drafts: { [draftId]: store.drafts[draftId] } }).keys()) {
    const name = attachmentNames(local).find((n) => n.startsWith(`${id}.`));
    if (name) try { fs.utimesSync(path.join(attachDir(local), name), new Date(), until); } catch { /* gone */ }
  }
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

/** The refusal of a draft that was sent, or is being sent, already: its page keeps the text as a draft of its own (update44). */
export const draftGone = () => new HttpError(409, 'This draft no longer exists; it may have been sent already.', { code: 'draft-gone' });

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
  if (!store.drafts[draftId]) throw draftGone();
  const view = resolveDraft(store, draftId);
  const msg = buildMessage(view);
  const ids = msg.images.map((img) => img.id);
  const release = hold(local, ids);
  try {
    const parts = [];
    const sent = [];
    if (msg.text != null) parts.push({ type: 'text', text: msg.text });
    for (const img of msg.images) {
      let file;
      try { file = attachmentPath(local, img.id); } catch { throw new HttpError(409, `An image of this draft is missing (${img.name || img.id}).`); }
      const bytes = await fsp.readFile(file);
      sent.push({ sha: contentName(bytes), name: img.name });
      const data = bytes.toString('base64');
      parts.push({ type: 'image', mime: img.mime || MIME_BY_EXT[path.extname(file).slice(1)] || 'image/png', name: img.name || path.basename(file), data });
    }
    if (!parts.length) throw new HttpError(400, 'The draft is empty');
    rememberNames(sent);
    return { parts, text: msg.text, imageCount: msg.images.length, release };
  } catch (e) { release(); throw e; }
}

/** Resolve the workspace directory of a request body ({ repo, directoryOnly }). */
export function workspaceDir(body) {
  const directoryOnly = body.directoryOnly === true || body.directoryOnly === 'true';
  return { dir: agentDirectory(body.repo, directoryOnly), directoryOnly };
}
