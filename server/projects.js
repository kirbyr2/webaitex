// The Projects view of the repository browser (update46): the projects below a
// folder (found by projectscan.js, in a process of its own), what a folder is
// when it is opened, making folders projects, and the filter files.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HttpError, ensureLocalDir } from './files.js';
import { topOf } from './git.js';
import { uniqueEntryName, entryFileName } from './entries.js';
import { isProject, peekNotes, setOpened } from './projectnotes.js';
import { peekType } from './repotype.js';
import { filterText, parseFilter } from '../shared/projectfilter.js';
import { ENTRY_EXT, MAX_ENTRY_BYTES } from '../shared/links.js';

const SCAN = fileURLToPath(new URL('./projectscan.js', import.meta.url));
const lists = new Map(); // folder → the last list, for as long as the server runs
const LISTS_MAX = 20;
const running = new Map(); // folder → { promise, waiting, child, changed }

/** macOS asks for each of the user's folders; Projects never looks into ~/Library. */
const skipped = () => (process.platform === 'darwin' ? [path.join(os.homedir(), 'Library')] : []);

/** The last list of a folder, or null: shown until the new one is there. */
export const lastProjects = (dir) => lists.get(dir) || null;

function scan(dir) {
  let job = running.get(dir);
  if (job) return job;
  const child = fork(SCAN, [], { env: { ...process.env, UV_THREADPOOL_SIZE: '8', GIT_OPTIONAL_LOCKS: '0' }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  job = { waiting: 0, child, changed: new Set() };
  job.promise = new Promise((resolve, reject) => {
    child.once('message', resolve);
    child.once('error', reject);
    child.once('exit', () => reject(new HttpError(500, 'The list of projects could not be read')));
    child.send({ root: dir, skip: skipped() });
  }).then((r) => {
    if (r.error) throw new HttpError(500, r.error);
    // What changed here while it was looking.
    for (const p of r.projects) if (job.changed.has(p.path)) Object.assign(p, now(p));
    lists.delete(dir);
    lists.set(dir, r);
    if (lists.size > LISTS_MAX) lists.delete(lists.keys().next().value);
    return r;
  }).finally(() => { running.delete(dir); });
  job.promise.catch(() => {});
  running.set(dir, job);
  return job;
}
const now = (p) => ({ ...peekNotes(p.path), type: peekType(p.path) || p.type });

/** The projects below a folder: { projects, unreadable }. When nobody waits for it any more, the search ends. */
export async function listProjects(dir, req = null) {
  const abs = path.resolve(dir);
  try { await fsp.access(abs, fs.constants.R_OK | fs.constants.X_OK); await (await fsp.opendir(abs)).close(); } catch (e) { throw new HttpError(e.code === 'ENOENT' ? 404 : 403, `Cannot read ${abs}: ${e.code || e.message}`, { reason: e.code === 'ENOENT' ? 'missing' : 'no-access', path: abs }); }
  const job = scan(abs);
  job.waiting += 1;
  let gone = false;
  // (A page that asks again after a dropped connection finds it still looking.)
  const left = () => { if (gone) return; gone = true; job.waiting -= 1; setTimeout(() => { if (!job.waiting) job.child.kill(); }, 10000).unref(); };
  req?.on('close', left);
  try { return await job.promise; } finally { req?.off('close', left); }
}

/** Something WebAiTeX keeps of projects changed (tags, type, last opened): the lists at hand follow; returns what the pages need. */
export function projectsChanged(dirs) {
  for (const job of running.values()) for (const d of dirs) job.changed.add(d);
  for (const l of lists.values()) for (const p of l.projects) if (dirs.includes(p.path)) Object.assign(p, now(p));
  return dirs.map((d) => ({ path: d, ...peekNotes(d), type: peekType(d) }));
}

/** Make WebAiTeX Project: a folder that isn't one yet gets its .webaitex-local/, nothing else; returns those that did. */
export function makeProjects(dirs) {
  for (const d of dirs) if (!fs.statSync(d, { throwIfNoEntry: false })?.isDirectory()) throw new HttpError(404, `Folder not found: ${d}`);
  const made = dirs.filter((d) => !isProject(d));
  for (const d of made) try { ensureLocalDir(d); } catch (e) { throw new HttpError(403, `Cannot write in ${d}: ${e.code || e.message}`); }
  return made;
}

/**
 * What opening a folder opens; Git decides (an empty or broken .git doesn't
 * count): { kind: 'repo', path }, { kind: 'inside', repo, dir } (in a larger
 * repository) or { kind: 'folder', path, writable }.
 */
export async function folderKind(dir) {
  const abs = path.resolve(dir);
  const fail = (status, reason, message) => { throw new HttpError(status, message, { reason, path: abs }); };
  let st = null;
  try { st = await fsp.stat(abs); } catch { fail(404, 'missing', `Folder not found: ${abs}`); }
  if (!st.isDirectory()) fail(400, 'not-dir', `Not a folder: ${abs}`);
  try { await fsp.access(abs, fs.constants.R_OK | fs.constants.X_OK); } catch { fail(403, 'no-access', `The WebAiTeX server cannot read ${abs}`); }
  const top = await topOf(abs);
  if (top) {
    // Git names the real folder; the way it was written is kept, so that links and the recent list name it as before.
    const rel = path.relative(top, fs.realpathSync(abs)).split(path.sep).join('/');
    if (!rel) return { kind: 'repo', path: abs };
    const repo = abs.endsWith(`/${rel}`) ? abs.slice(0, -rel.length - 1) || '/' : top;
    return { kind: 'inside', repo, dir: rel };
  }
  let writable = true;
  try { await fsp.access(abs, fs.constants.W_OK); } catch { writable = false; }
  return { kind: 'folder', path: abs, writable };
}

/** A project was opened: its own time (a folder that is none gets nothing). */
export function projectOpened(dir) { if (isProject(dir)) { try { setOpened(dir); return true; } catch { /* read-only */ } } return false; }

// ---------------------------------------------------------------------------
// Filter files: name.webaitex with { "projects": … } (shared/projectfilter.js).

/** The filter in a file, or null when the file is none (a project entry). */
export async function readFilter(file) {
  let st;
  try { st = await fsp.stat(file); } catch { throw new HttpError(404, `File not found: ${file}`, { reason: 'entry-missing', entry: file }); }
  if (!st.isFile() || st.size > MAX_ENTRY_BYTES) return null;
  const f = parseFilter(await fsp.readFile(file, 'utf8').catch(() => ''));
  return f && { path: file, name: path.basename(file).slice(0, -ENTRY_EXT.length), ...f };
}

/** Save Filter…: a new file, never in the place of another (409 with a free name). */
export async function createFilter(dir, name, filter) {
  const fileName = entryFileName(name);
  if (!fileName) throw new HttpError(400, 'Invalid file name');
  const file = path.join(dir, fileName);
  try { await fsp.writeFile(file, filterText(filter), { flag: 'wx', mode: 0o644 }); } catch (e) {
    if (e.code === 'EEXIST') throw new HttpError(409, `${fileName} already exists in ${dir}`, { reason: 'exists', suggestion: uniqueEntryName(dir, fileName).slice(0, -ENTRY_EXT.length) });
    throw new HttpError(403, `Cannot create ${file}: ${e.code || e.message}`);
  }
  return readFilter(file);
}

/** Save: into a filter file only. */
export async function saveFilter(file, filter) {
  if (!(await readFilter(file))) throw new HttpError(400, 'This file is not a filter');
  const real = fs.realpathSync(file); // (a link to it stays one)
  const tmp = `${real}.${process.pid}.tmp`;
  try { await fsp.writeFile(tmp, filterText(filter), { mode: 0o644 }); await fsp.rename(tmp, real); } catch (e) { await fsp.rm(tmp, { force: true }); throw new HttpError(403, `Cannot write ${file}: ${e.code || e.message}`); }
  return readFilter(file);
}
