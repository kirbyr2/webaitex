// The trash: deleting in WebAiTeX moves the entry here, and it can be
// restored. A Git repository's deletions go to its own .webaitex-local/trash/
// (the same disk, so the move is a rename; it travels with the repository);
// anything else (outside a repository, a whole repository, a folder
// workspace's files) to the server's trash/ in the configuration directory.
//
//   trash/
//     20261206T113512-k3f9/   deletion time + a random suffix (sorted by time, never colliding)
//       meta.json             { path, type, deletedAt, size, by?, title? }: path relative to
//                             the repository (absolute in the server's trash); the only
//                             record. by: 'claude' | 'codex' | 'antigravity' for a file an agent deleted
//                             (written from the content its task's snapshot held), with
//                             the conversation's title
//       content/<name>        the deleted file or folder under its own name
//
// No index and no global list: each item describes itself. An item is made
// in this order: its folder, meta.json, then the entry moved into content/;
// one left without content (a crash) is removed by the next cleanup, and one
// whose meta.json cannot be read is set aside in trash/discarded/, never
// trusted. Cleanup (cleanTrash) removes items 30 days after deletedAt and
// keeps each trash under 1 GB (oldest first); the server runs it at start,
// daily over the recent repositories, and when a repository is opened.
import { AGENT_IDS } from '../shared/activity.js';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { HttpError, LOCAL_DIR, isGitRepo } from './files.js';
import { isObject } from './localstate.js';

export const MAX_AGE_MS = 30 * 24 * 3600 * 1000;
export const MAX_BYTES = 1024 ** 3;
const GRACE_MS = 60 * 1000; // an item being made is not "interrupted"
const ID = /^\d{8}T\d{6}-[a-z0-9]{4,8}$/;

/** A repository's trash folder. */
export const repoTrash = (repo) => path.join(repo, LOCAL_DIR, 'trash');

/** The Git repository an absolute path is inside (not the repository itself), or null. */
export function repoOfPath(abs) {
  let dir = path.dirname(abs);
  while (dir !== path.dirname(dir)) {
    if (isGitRepo(dir)) return dir;
    dir = path.dirname(dir);
  }
  return null;
}

/**
 * Where an absolute path's deletion goes: { dir, base } (base: the repository
 * the item's path is relative to; null in the server's trash), or
 * { permanent: true } for an entry inside a trash itself.
 */
export function trashFor(abs, serverTrash) {
  const repo = repoOfPath(abs);
  const inside = (a, b) => a === b || a.startsWith(b + path.sep);
  if (inside(abs, serverTrash)) return { permanent: true };
  if (repo && inside(abs, repoTrash(repo))) return { permanent: true };
  // The trash cannot hold its own folder (.webaitex-local itself): the server's trash takes it.
  if (repo && !inside(repoTrash(repo), abs)) return { dir: repoTrash(repo), base: repo };
  return { dir: serverTrash, base: null };
}

const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '');

/** The size of a file or folder in bytes (symlinks count as themselves), stopping once over `stop`. */
export async function entrySize(abs, stop = Infinity) {
  let total = 0;
  const walk = async (p) => {
    if (total > stop) return;
    const st = await fsp.lstat(p);
    if (!st.isDirectory()) { total += st.size; return; }
    for (const name of await fsp.readdir(p)) await walk(path.join(p, name));
  };
  await walk(abs);
  return total;
}

/** Move across disks: copy, then delete. */
async function moveEntry(from, to) {
  try { await fsp.rename(from, to); } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    await fsp.cp(from, to, { recursive: true, preserveTimestamps: true, verbatimSymlinks: true, errorOnExist: true, force: false });
    await fsp.rm(from, { recursive: true, force: true });
  }
}

/**
 * Move an entry to a trash. dir: the trash; base: the repository (null: the
 * server's trash, path absolute). An entry larger than maxBytes is refused
 * (413, tooLarge): the user is asked whether to delete it permanently.
 * Returns { id, path, type, deletedAt, size }.
 */
export async function moveToTrash(dir, base, abs, { now = new Date(), maxBytes = MAX_BYTES } = {}) {
  const lst = await fsp.lstat(abs);
  const size = await entrySize(abs, maxBytes);
  if (size > maxBytes) throw new HttpError(413, `${path.basename(abs)} is larger than the trash (${Math.round(maxBytes / 1024 ** 2)} MB)`, { tooLarge: true, path: abs });
  const id = `${stamp(now)}-${crypto.randomBytes(4).toString('hex').slice(0, 4)}`;
  const item = path.join(dir, id);
  const meta = { path: base ? path.relative(base, abs).split(path.sep).join('/') : abs, type: lst.isDirectory() ? 'dir' : 'file', deletedAt: now.getTime(), size };
  await fsp.mkdir(path.join(item, 'content'), { recursive: true });
  await fsp.writeFile(path.join(item, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`, { mode: 0o644 });
  await moveEntry(abs, path.join(item, 'content', path.basename(abs)));
  return { id, ...meta };
}

/**
 * A file an agent deleted, written to the trash from the text a snapshot held
 * at the task's start (mdrounds.js, review.js): no file is read for it.
 * Returns { id, path, type, deletedAt, size, by, title }.
 */
export async function addDeletedText(dir, base, abs, text, { now = new Date(), by, title = '' } = {}) {
  const buf = Buffer.from(String(text), 'utf8');
  const id = `${stamp(now)}-${crypto.randomBytes(4).toString('hex').slice(0, 4)}`;
  const item = path.join(dir, id);
  const meta = { path: base ? path.relative(base, abs).split(path.sep).join('/') : abs, type: 'file', deletedAt: now.getTime(), size: buf.length, by, title: String(title || '').slice(0, 200) };
  await fsp.mkdir(path.join(item, 'content'), { recursive: true });
  await fsp.writeFile(path.join(item, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`, { mode: 0o644 });
  await fsp.writeFile(path.join(item, 'content', path.basename(abs)), buf);
  return { id, ...meta };
}

/** Remove an agent's trash items for a path deleted since `since` (the user rejected that deletion in the review). */
export async function purgeAgentItems(dir, relOrAbs, { since = 0 } = {}) {
  const ids = (await listTrash(dir)).filter((it) => it.by && it.path === relOrAbs && it.deletedAt >= since).map((it) => it.id);
  if (ids.length) await purgeItems(dir, ids);
  return ids;
}

const AGENTS = AGENT_IDS;
const validMeta = (m) => isObject(m) && typeof m.path === 'string' && m.path && ['file', 'dir'].includes(m.type)
  && Number.isFinite(m.deletedAt) && Number.isFinite(m.size) && m.size >= 0;

/** Set an unreadable item aside (trash/discarded/<id>), to be recovered by hand. */
async function setAside(dir, id) {
  const dest = path.join(dir, 'discarded', id);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.rename(path.join(dir, id), dest).catch(() => {});
  console.warn(`WebAiTeX: the trash item ${path.join(dir, id)} could not be read; set aside in ${dest}`);
}

/** One item: { id, path, type, deletedAt, size, name, content } or null (interrupted), 'bad' (unreadable). */
async function readItem(dir, id) {
  const item = path.join(dir, id);
  let meta;
  try { meta = JSON.parse(await fsp.readFile(path.join(item, 'meta.json'), 'utf8')); } catch (e) {
    if (e.code === 'ENOENT') {
      // Made but nothing written yet (a crash), or a stray folder.
      const names = await fsp.readdir(item).catch(() => []);
      const content = await fsp.readdir(path.join(item, 'content')).catch(() => []);
      return names.every((n) => n === 'content') && !content.length ? null : 'bad';
    }
    return 'bad';
  }
  if (!validMeta(meta)) return 'bad';
  const name = path.basename(meta.path);
  const content = path.join(item, 'content', name);
  if (!fs.existsSync(content) && !(await fsp.lstat(content).catch(() => null))) return { id, ...meta, name, content: null };
  const who = AGENTS.includes(meta.by) ? { by: meta.by, title: typeof meta.title === 'string' ? meta.title : '' } : {};
  return { id, path: meta.path, type: meta.type, deletedAt: meta.deletedAt, size: meta.size, ...who, name, content };
}

/** The items of a trash, newest first (unreadable ones set aside, interrupted ones left out). */
export async function listTrash(dir) {
  let ids;
  try { ids = (await fsp.readdir(dir)).filter((n) => ID.test(n)).sort().reverse(); } catch { return []; }
  const items = [];
  for (const id of ids) {
    const it = await readItem(dir, id);
    if (it === 'bad') { await setAside(dir, id); continue; }
    if (it && it.content) items.push(it);
  }
  return items.map(({ content, ...rest }) => rest);
}

/** " (restored)" before the extension, then " (restored 2)", …: a free name beside the original. */
export function restoredName(target) {
  const dir = path.dirname(target);
  const ext = path.extname(target);
  const stem = path.basename(target, ext);
  for (let i = 1; i < 1000; i++) {
    const cand = path.join(dir, `${stem} (restored${i > 1 ? ` ${i}` : ''})${ext}`);
    if (!fs.existsSync(cand)) return cand;
  }
  throw new HttpError(409, 'No free name to restore to');
}

/**
 * Restore items to their paths (missing folders are made). Something already
 * there: 409 { conflict: path, id } unless resolution says what to do:
 * 'replace' (the existing entry goes to the trash first) or 'keep' (Keep
 * Both: " (restored)" added). base: the repository (null: absolute paths).
 * Returns { restored: [{ id, path }] } (paths as in meta.json).
 */
export async function restoreItems(dir, base, ids, { resolution = null, trashExisting = null } = {}) {
  const restored = [];
  for (const id of ids) {
    if (!ID.test(id)) throw new HttpError(400, 'Not a trash item');
    const it = await readItem(dir, id);
    if (!it || it === 'bad' || !it.content) throw new HttpError(404, 'This item is no longer in the trash');
    let target = base ? path.resolve(base, it.path) : it.path;
    if (!path.isAbsolute(target) || (base && !target.startsWith(base + path.sep))) throw new HttpError(400, 'Not a valid path');
    if (fs.existsSync(target) || (await fsp.lstat(target).catch(() => null))) {
      if (resolution === 'replace') {
        if (trashExisting) await trashExisting(target); else await fsp.rm(target, { recursive: true, force: true });
      } else if (resolution === 'keep') target = restoredName(target);
      else throw new HttpError(409, `${it.path} already exists`, { conflict: it.path, id });
    }
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await moveEntry(it.content, target);
    await fsp.rm(path.join(dir, id), { recursive: true, force: true });
    restored.push({ id, path: base ? path.relative(base, target).split(path.sep).join('/') : target, original: it.path, ...(it.by ? { by: it.by } : {}) });
  }
  return { restored };
}

/** Delete items permanently. */
export async function purgeItems(dir, ids) {
  for (const id of ids) {
    if (!ID.test(id)) throw new HttpError(400, 'Not a trash item');
    await fsp.rm(path.join(dir, id), { recursive: true, force: true });
  }
  return { deleted: ids };
}

/** Empty Trash: every item (set-aside ones stay). */
export async function emptyTrash(dir) {
  let ids;
  try { ids = (await fsp.readdir(dir)).filter((n) => ID.test(n)); } catch { return { deleted: [] }; }
  return purgeItems(dir, ids);
}

/** The trashes cleanup visits: the server's and the recent repositories' (each only when it has a trash/ folder). */
export function trashesToClean(serverTrash, recentRepositories = []) {
  return [serverTrash, ...recentRepositories.map(repoTrash)].filter((d) => fs.existsSync(d));
}

/**
 * Clean a trash: interrupted items go, items go 30 days after deletedAt (never
 * judged by the files' own times), then the oldest until the rest is under
 * maxBytes. Returns the ids removed.
 */
export async function cleanTrash(dir, { now = Date.now(), maxAgeMs = MAX_AGE_MS, maxBytes = MAX_BYTES } = {}) {
  let ids;
  try { ids = (await fsp.readdir(dir)).filter((n) => ID.test(n)).sort(); } catch { return []; }
  const removed = [];
  const keep = [];
  const rm = async (id) => { await fsp.rm(path.join(dir, id), { recursive: true, force: true }); removed.push(id); };
  for (const id of ids) {
    const it = await readItem(dir, id);
    if (it === 'bad') { await setAside(dir, id); continue; }
    const made = it ? it.deletedAt : (await fsp.stat(path.join(dir, id)).catch(() => ({ mtimeMs: 0 }))).mtimeMs;
    if (!it || !it.content) { if (now - made > GRACE_MS) await rm(id); continue; }
    if (now - it.deletedAt > maxAgeMs) { await rm(id); continue; }
    keep.push(it);
  }
  // Oldest first (ids sort by deletion time) until the rest fits.
  let total = keep.reduce((n, it) => n + it.size, 0);
  for (const it of keep) {
    if (total <= maxBytes) break;
    await rm(it.id);
    total -= it.size;
  }
  return removed;
}
