// File-system helpers: directory browsing before a repository is open, the
// repository file tree, reading and writing files, and uploads.
import { HttpError, LOCAL_DIR } from './basics.js';
import { ownWrite } from './ownwrites.js';
import { assertText, assertTextWritable } from './filekind.js';
import { isPrivatePath } from '../shared/explain.js';
import { ENTRY_EXT, MAX_ENTRY_BYTES, isEntryName } from '../shared/links.js';
import { parseFilter } from '../shared/projectfilter.js';
import { topOf } from './git.js';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { detectEncoding, decodeBuffer, encodeText, normalizeEncoding, recordEncoding, setDirectiveEncoding } from './encoding.js';

const execFileP = promisify(execFile);


export { HttpError, LOCAL_DIR };

export function isGitRepo(dir) {
  try { return fs.existsSync(path.join(dir, '.git')); } catch { return false; }
}

export function assertRepo(repo) {
  if (!repo || !path.isAbsolute(repo)) throw new HttpError(400, 'Repository path must be absolute');
  const norm = path.resolve(repo);
  if (!isGitRepo(norm)) throw new HttpError(404, `Not a Git repository: ${norm}`);
  return norm;
}

export function agentDirectory(dir, directoryOnly) {
  if (!directoryOnly) return assertRepo(dir);
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new HttpError(400, 'Choose an absolute working directory');
  let real;
  try { real = fs.realpathSync(dir); } catch { throw new HttpError(404, 'Working directory not found'); }
  if (!fs.statSync(real).isDirectory()) throw new HttpError(400, 'Choose a directory');
  if (!canWrite(real, real)) throw new HttpError(403, 'Working directory is read-only');
  return real;
}

/**
 * Resolve a repo-relative path, as a page, a link or an address names it,
 * without leaving the repository lexically. WebAiTeX's own state is never
 * named, but for the pages in explain/ (shared/explain.js).
 */
export function repoPath(repo, rel) {
  const p = path.resolve(repo, rel || '.');
  if (p !== repo && !p.startsWith(repo + path.sep)) throw new HttpError(400, 'Path escapes the repository');
  if (isPrivatePath(relPath(repo, p))) throw new HttpError(404, 'File not found');
  return p;
}

export function relPath(repo, abs) {
  return path.relative(repo, abs).split(path.sep).join('/');
}

function within(root, p) { return p === root || p.startsWith(root + path.sep); }

/**
 * Whether the workbench may write to this path. Writes are confined to the
 * repository after resolving symlinks, so a symlink to another repository is
 * readable but not writable from here.
 */
export function canWrite(repo, abs) {
  let realRepo;
  try { realRepo = fs.realpathSync(repo); } catch { return false; }
  // The nearest existing folder decides (a file whose folders are missing: Save Again makes them).
  let existing = abs;
  const rest = [];
  for (;;) {
    try { existing = fs.realpathSync(existing); break; } catch {
      const up = path.dirname(existing);
      if (up === existing) return false;
      rest.unshift(path.basename(existing));
      existing = up;
    }
  }
  const target = path.join(existing, ...rest);
  if (!within(realRepo, target)) return false;
  try { fs.accessSync(existing, fs.constants.W_OK); } catch { return false; }
  return true;
}

export function assertWritable(repo, abs) {
  if (!canWrite(repo, abs)) throw new HttpError(403, `Not writable from this repository: ${relPath(repo, abs)}`);
}

// ---------------------------------------------------------------------------
// Directory browsing (before a repository is open).

export async function listDirectory(dir) {
  const abs = path.resolve(dir);
  let entries;
  try { entries = await fsp.readdir(abs, { withFileTypes: true }); } catch (e) {
    throw new HttpError(e.code === 'ENOENT' ? 404 : 403, `Cannot read ${abs}: ${e.code || e.message}`, { reason: e.code === 'ENOENT' ? 'missing' : 'no-access', path: abs });
  }
  const out = [];
  const repo = isGitRepo(abs);
  for (const e of entries) {
    // A folder without Git has one only for the pages an agent wrote there (explain/): it stays out of the list, as out of a repository's tree.
    if (e.name === LOCAL_DIR && !repo) continue;
    const p = path.join(abs, e.name);
    let isDir = e.isDirectory();
    let link = false;
    if (e.isSymbolicLink()) {
      link = true;
      try { isDir = (await fsp.stat(p)).isDirectory(); } catch { isDir = false; }
    }
    let size = null;
    let mtime = null;
    try { const st = await fsp.stat(p); size = isDir ? null : st.size; mtime = st.mtimeMs; } catch { /* broken link */ }
    out.push({ name: e.name, path: p, isDir, link, isRepo: isDir && isGitRepo(p), size, mtime, ...marks(p, isDir, size) });
  }
  out.sort((a, b) => (b.isDir - a.isDir) || a.name.localeCompare(b.name));
  return { path: abs, parent: path.dirname(abs) !== abs ? path.dirname(abs) : null, isRepo: repo, entries: out };
}

/** Whether a file is name.webaitex with filters of the Projects view in it (shared/projectfilter.js), not a project entry. */
export function isFilterFile(p, size = null) {
  if (!isEntryName(p) || size === 0 || size > MAX_ENTRY_BYTES) return false;
  try { return !!parseFilter(fs.readFileSync(p, 'utf8')); } catch { return false; }
}

/** What the repository browser marks: a project (it has a .webaitex-local/), a filter file. */
export const marks = (p, isDir, size) => (isDir ? { isProject: fs.existsSync(path.join(p, LOCAL_DIR)) } : isFilterFile(p, size) ? { isFilter: true } : {});

export function validName(name) {
  if (!name || typeof name !== 'string') return false;
  if (name === '.' || name === '..' || name.includes('/') || name.includes('\0')) return false;
  return name.length < 256;
}

export async function makeDirectory(parent, name) {
  if (!validName(name)) throw new HttpError(400, 'Invalid folder name');
  const p = path.join(path.resolve(parent), name);
  try { await fsp.mkdir(p); } catch (e) {
    throw new HttpError(e.code === 'EEXIST' ? 409 : 403, `Cannot create ${p}: ${e.code || e.message}`);
  }
  return p;
}

/** The .gitignore and .latexmkrc a folder already has (null when absent). */
export async function initInfo(dir) {
  const abs = path.resolve(dir);
  const read = async (name) => { try { return await fsp.readFile(path.join(abs, name), 'utf8'); } catch { return null; } };
  return { path: abs, isRepo: await isOwnRepo(abs), gitignore: await read('.gitignore'), latexmkrc: await read('.latexmkrc') };
}

/** Whether a folder is a repository itself, as Git says: not an empty .git, not a folder in a larger one. */
const isOwnRepo = async (dir) => { const top = isGitRepo(dir) && await topOf(dir); try { return !!top && fs.realpathSync(top) === fs.realpathSync(dir); } catch { return false; } };

/**
 * Initialize a repository. `gitignore` (string) is written to the root;
 * `latexmkrc` (string) is written only when the folder has none or the user
 * edited its contents (`latexmkrcEdited`).
 */
export async function gitInit(dir, { gitignore = null, latexmkrc = null, latexmkrcEdited = false } = {}) {
  const abs = path.resolve(dir);
  if (!await isOwnRepo(abs)) await execFileP('git', ['init', '-q'], { cwd: abs });
  if (typeof gitignore === 'string') {
    const f = path.join(abs, '.gitignore');
    const cur = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
    if (cur !== gitignore) await fsp.writeFile(f, gitignore);
  }
  if (typeof latexmkrc === 'string') {
    const f = path.join(abs, '.latexmkrc');
    if (!fs.existsSync(f) || latexmkrcEdited) {
      const cur = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
      if (cur !== latexmkrc) await fsp.writeFile(f, latexmkrc);
    }
  }
  return abs;
}

// ---------------------------------------------------------------------------
// Local workspace directory and ignore rules.

/**
 * Git's own exclude file for a folder: that of the repository it is or lies
 * in, or null. In a worktree and a submodule .git is a file that names the
 * place; the worktrees of a repository share one.
 */
function gitExclude(dir) {
  const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
  for (let d = fs.realpathSync(dir); ; d = path.dirname(d)) {
    const st = fs.statSync(path.join(d, '.git'), { throwIfNoEntry: false });
    const named = st && !st.isDirectory() && /^gitdir:\s*(.+?)\s*$/m.exec(read(path.join(d, '.git')));
    const git = st && (named ? path.resolve(d, named[1]) : path.join(d, '.git'));
    if (git && fs.existsSync(path.join(git, 'HEAD'))) { // (an empty or broken .git is none)
      const common = read(path.join(git, 'commondir')).trim();
      return path.join(common ? path.resolve(git, common) : git, 'info', 'exclude');
    }
    if (d === path.dirname(d)) return null;
  }
}

export function ensureLocalDir(repo) {
  const dir = path.join(repo, LOCAL_DIR);
  fs.mkdirSync(dir, { recursive: true });
  // Git: ignored through its own exclude file, at any depth, so the user's .gitignore is untouched.
  try {
    const ex = gitExclude(repo);
    if (ex) {
      fs.mkdirSync(path.dirname(ex), { recursive: true });
      const cur = fs.existsSync(ex) ? fs.readFileSync(ex, 'utf8') : '';
      if (!cur.split('\n').some((l) => [`${LOCAL_DIR}/`, LOCAL_DIR].includes(l.trim()))) fs.appendFileSync(ex, `${cur && !cur.endsWith('\n') ? '\n' : ''}${LOCAL_DIR}/\n`);
    }
  } catch { /* not fatal */ }
  // Syncthing: add a pattern to the .stignore of the enclosing synced folder.
  try {
    let d = repo;
    for (let i = 0; i < 12; i += 1) {
      const st = path.join(d, '.stignore');
      if (fs.existsSync(st) || fs.existsSync(path.join(d, '.stfolder'))) {
        const cur = fs.existsSync(st) ? fs.readFileSync(st, 'utf8') : '';
        if (!cur.includes(LOCAL_DIR)) fs.appendFileSync(st, `${cur && !cur.endsWith('\n') ? '\n' : ''}**/${LOCAL_DIR}\n`);
        break;
      }
      const up = path.dirname(d);
      if (up === d) break;
      d = up;
    }
  } catch { /* not fatal */ }
  return dir;
}

// ---------------------------------------------------------------------------
// Repository tree.

const HIDDEN = new Set(['.git', LOCAL_DIR]);

export async function listRepoDir(repo, rel) {
  const abs = repoPath(repo, rel);
  const entries = await fsp.readdir(abs, { withFileTypes: true }).catch((e) => { throw new HttpError(404, e.message); });
  const out = [];
  for (const e of entries) {
    if (HIDDEN.has(e.name)) continue;
    const p = path.join(abs, e.name);
    let isDir = e.isDirectory();
    let link = null;
    if (e.isSymbolicLink()) {
      try { link = await fsp.readlink(p); } catch { link = '?'; }
      try { isDir = (await fsp.stat(p)).isDirectory(); } catch { isDir = false; }
    }
    let mtime = null;
    try { mtime = (await fsp.stat(p)).mtimeMs; } catch { /* broken link */ }
    out.push({ name: e.name, path: relPath(repo, p), isDir, link, writable: link ? canWrite(repo, p) : undefined, mtime });
  }
  out.sort((a, b) => (b.isDir - a.isDir) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  return out;
}

/** Recursively list files (for search and paper discovery), with limits. */
export async function walkFiles(repo, { exts = null, max = 20000, skipDirs = [] } = {}) {
  const out = [];
  const skip = new Set([...HIDDEN, 'node_modules', ...skipDirs]);
  async function rec(dir, depth) {
    if (out.length >= max || depth > 20) return;
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (skip.has(e.name)) continue;
      const p = path.join(dir, e.name);
      let isDir = e.isDirectory();
      let isFile = e.isFile();
      if (e.isSymbolicLink()) {
        try { const st = await fsp.stat(p); isDir = false; isFile = st.isFile(); } catch { continue; }
      }
      if (isDir) await rec(p, depth + 1);
      else if (isFile && (!exts || exts.includes(path.extname(e.name).toLowerCase()))) out.push(p);
      if (out.length >= max) return;
    }
  }
  await rec(repo, 0);
  return out;
}

/** Read a text file in its own encoding (the editor's record, a TeX directive, UTF-8 or Latin-1). */
export async function readText(abs, { repo = null } = {}) {
  const st = await fsp.stat(abs).catch(() => null);
  if (!st || !st.isFile()) throw new HttpError(404, 'File not found');
  await assertText(abs, st.size);
  if (st.size > 20 * 1024 * 1024) throw new HttpError(413, 'File too large to edit', { kind: 'large', size: st.size });
  const buf = await fsp.readFile(abs);
  const rel = repo && (abs === repo || abs.startsWith(repo + path.sep)) ? relPath(repo, abs) : null;
  const encoding = detectEncoding(buf, { repo, rel });
  return { text: decodeBuffer(buf, encoding), encoding, mtimeMs: st.mtimeMs, size: st.size };
}

/**
 * Write a text file. `encoding` converts it (default: the file's current
 * encoding); characters the encoding cannot represent are reported (422)
 * before anything is written, and an existing `% !TeX encoding` directive is
 * kept consistent with the conversion. Build output and files that are no
 * text are refused (filekind.js). expectedMtime: the version the editor loaded; the file
 * changed since (409) or was deleted (409, deleted) is not overwritten, so a
 * save never recreates a deleted file by itself. recreate: Save Again, which
 * writes a deleted file back (with its folders). exact: the text as it is, a
 * directive included (an undo).
 */
export async function writeText(repo, abs, text, { expectedMtime, encoding, recreate = false, exact = false } = {}) {
  assertWritable(repo, abs);
  await assertTextWritable(repo, abs);
  const st0 = await fsp.stat(abs).catch(() => null);
  if (expectedMtime != null && !st0 && !recreate) throw new HttpError(409, 'The file was deleted', { deleted: true });
  if (expectedMtime != null && st0 && Math.abs(st0.mtimeMs - expectedMtime) > 1) {
    throw new HttpError(409, 'The file changed on disk', { mtimeMs: st0.mtimeMs });
  }
  if (!st0 && recreate) await fsp.mkdir(path.dirname(abs), { recursive: true });
  const rel = abs.startsWith(repo + path.sep) ? relPath(repo, abs) : null;
  let enc = normalizeEncoding(encoding);
  if (encoding && !enc) throw new HttpError(400, `Unsupported encoding: ${encoding}`);
  if (!enc) enc = st0 ? detectEncoding(await fsp.readFile(abs), { repo, rel }) : 'UTF-8';
  let out = text;
  if (!exact && /\.(tex|ltx|sty|cls)$/i.test(abs)) out = setDirectiveEncoding(out, enc);
  const r = encodeText(out, enc);
  if (r.unrepresentable) {
    const list = r.unrepresentable.slice(0, 8).map((x) => `“${x.char}” (line ${x.line}, column ${x.column})`).join(', ');
    throw new HttpError(422, `${enc} cannot represent ${r.unrepresentable.length >= 50 ? '50 or more characters' : `${r.unrepresentable.length} character(s)`}: ${list}. Nothing was written.`, { unrepresentable: r.unrepresentable, encoding: enc });
  }
  // Write in place (keeps symlinks, permissions and inode for watchers).
  await ownWrite(abs, () => fsp.writeFile(abs, r.buffer));
  if (rel) recordEncoding(repo, rel, enc);
  const st = await fsp.stat(abs);
  return { mtimeMs: st.mtimeMs, encoding: enc, ...(out !== text ? { text: out } : {}) };
}

export function uniqueName(dir, name) {
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  for (let i = 1; i < 1000; i += 1) {
    const cand = `${base} (${i})${ext}`;
    if (!fs.existsSync(path.join(dir, cand))) return cand;
  }
  return `${base}-${Date.now()}${ext}`;
}

/**
 * Save an uploaded file. conflict: 'fail' | 'rename' | 'overwrite' | 'skip'.
 * Streams the request body to disk.
 */
export async function saveUpload(repo, relDir, name, conflict, req) {
  if (!validName(name)) throw new HttpError(400, 'Invalid file name');
  const dir = repoPath(repo, relDir);
  assertWritable(repo, path.join(dir, name));
  let finalName = name;
  const exists = fs.existsSync(path.join(dir, name));
  if (exists) {
    if (conflict === 'skip') { req.resume(); return { skipped: true, name }; }
    if (conflict === 'rename') finalName = uniqueName(dir, name);
    else if (conflict !== 'overwrite') {
      req.resume();
      let kind = 'file';
      try { if (fs.statSync(path.join(dir, name)).isDirectory()) kind = 'folder'; } catch { /* gone */ }
      throw new HttpError(409, kind === 'folder' ? 'A folder with this name already exists' : 'A file with this name already exists', { conflict: true, kind, suggestion: uniqueName(dir, name) });
    }
  }
  const dest = path.join(dir, finalName);
  const tmp = path.join(dir, `.${finalName}.upload-${process.pid}-${Date.now()}`);
  try {
    await new Promise((resolve, reject) => {
      const ws = fs.createWriteStream(tmp);
      let done = false;
      const fail = (e) => { if (done) return; done = true; req.unpipe(ws); ws.destroy(); reject(e); };
      req.pipe(ws);
      ws.on('finish', () => {
        if (done) return;
        done = true;
        // A body cut short (canceled upload, dropped connection) is not a file.
        if (!req.complete) reject(new HttpError(400, 'Upload incomplete')); else resolve();
      });
      ws.on('error', fail);
      req.on('error', fail);
      req.on('aborted', () => fail(new HttpError(400, 'Upload canceled')));
      req.on('close', () => { if (!req.complete) fail(new HttpError(400, 'Upload canceled')); });
    });
    await ownWrite(dest, () => fsp.rename(tmp, dest));
  } catch (e) {
    // An incomplete upload leaves nothing behind.
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
  return { name: finalName, path: relPath(repo, dest) };
}

export async function createEntry(repo, rel, type, content = '', { encoding = null } = {}) {
  const abs = repoPath(repo, rel);
  if (!validName(path.basename(abs))) throw new HttpError(400, 'Invalid name');
  assertWritable(repo, abs);
  if (fs.existsSync(abs)) throw new HttpError(409, 'Already exists');
  if (type === 'dir') await fsp.mkdir(abs, { recursive: false });
  else {
    const enc = encoding ? normalizeEncoding(encoding) : 'UTF-8';
    if (!enc) throw new HttpError(400, `Unsupported encoding: ${encoding}`);
    const r = encodeText(content, enc);
    if (r.unrepresentable) throw new HttpError(422, `${enc} cannot represent the initial text`);
    await ownWrite(abs, () => fsp.writeFile(abs, r.buffer, { flag: 'wx' }));
    recordEncoding(repo, relPath(repo, abs), enc);
  }
  return relPath(repo, abs);
}

export async function renameEntry(repo, from, to) {
  const a = repoPath(repo, from);
  const b = repoPath(repo, to);
  assertWritable(repo, a);
  assertWritable(repo, b);
  if (fs.existsSync(b)) throw new HttpError(409, 'Target exists');
  await ownWrite([a, b], () => fsp.rename(a, b));
  return relPath(repo, b);
}

/** Delete an entry of a repository; remove(abs): how (server.js: to the trash). */
export async function deleteEntry(repo, rel, remove = (abs) => fsp.rm(abs, { recursive: true, force: false })) {
  const abs = repoPath(repo, rel);
  if (abs === repo) throw new HttpError(400, 'Refusing to delete the repository');
  // Deleting a symlink removes the link only.
  const lst = await fsp.lstat(abs);
  if (!lst.isSymbolicLink()) assertWritable(repo, abs);
  return ownWrite(abs, () => remove(abs));
}
