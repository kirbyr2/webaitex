// File operations of the repository browser (before a repository is open):
// downloads (one file, or several as one streamed ZIP), moving server files,
// deleting, and extracting ZIP, 7z, RAR and tar.gz archives.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { HttpError, validName, isGitRepo, marks, LOCAL_DIR } from './files.js';
import { writeZip } from './zipstream.js';
import { indexFor } from './fileindex.js';

const abs = (p) => {
  if (typeof p !== 'string' || !path.isAbsolute(p)) throw new HttpError(400, 'Absolute path required');
  return path.resolve(p);
};
const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };

/** A name that does not exist yet in `dir` ("a (1).txt", "paper (2)/"). */
export function availableName(dir, name, taken = new Set()) {
  const free = (n) => !exists(path.join(dir, n)) && !taken.has(n);
  if (free(name)) return name;
  const m = /^(.*?)((?:\.tar)?\.[^.]+)?$/.exec(name);
  const base = m[1] || name;
  const ext = m[2] || '';
  for (let i = 1; i < 10000; i += 1) { const c = `${base} (${i})${ext}`; if (free(c)) return c; }
  return `${base}-${Date.now()}${ext}`;
}

// ---------------------------------------------------------------------------
// Downloads.

async function walk(root, rel, out, skip = null) {
  const p = path.join(root, rel);
  if (skip && skip.has(p)) return;
  const st = await fsp.lstat(p);
  if (st.isSymbolicLink()) {
    let real;
    try { real = await fsp.stat(p); } catch { return; }
    if (real.isFile()) out.push({ name: rel, abs: p, mtime: real.mtime });
    return; // linked directories are not followed
  }
  if (st.isDirectory()) {
    out.push({ name: rel, dir: true, mtime: st.mtime });
    for (const n of (await fsp.readdir(p)).sort()) await walk(root, path.posix.join(rel, n), out, skip);
  } else if (st.isFile()) out.push({ name: rel, abs: p, mtime: st.mtime });
}

/** The nearest folder containing every path (for one path: its parent). */
export function commonParent(paths) {
  let base = path.dirname(paths[0]);
  for (const p of paths.slice(1)) {
    while (base !== path.dirname(base) && !(path.dirname(p) === base || p.startsWith(base + path.sep))) base = path.dirname(base);
  }
  return base;
}

/**
 * Stream one file under its own name, or several entries (folders included)
 * as one ZIP. Stops reading and closes the sources when the client goes away.
 */
export async function download(req, res, paths, streamFile) {
  const list = paths.map(abs);
  if (!list.length) throw new HttpError(400, 'Nothing selected');
  if (list.length === 1) {
    const st = await fsp.stat(list[0]).catch(() => null);
    if (!st) throw new HttpError(404, 'File not found');
    if (st.isFile()) { await streamFile(req, res, list[0], { download: true, contentType: 'application/octet-stream' }); return; }
  }
  // Paths inside the ZIP are relative to the entries' nearest common parent
  // folder (also named after it), so equal names in different folders stay apart.
  const unique = [...new Set(list)].filter((p) => !list.some((q) => q !== p && p.startsWith(q + path.sep)));
  const base = commonParent(unique);
  const entries = [];
  const dirs = new Set();
  for (const p of unique) {
    if (!exists(p)) throw new HttpError(404, `Not found: ${path.basename(p)}`);
    // The folders between the common parent and the entry come first.
    const rel = path.relative(base, p).split(path.sep).join('/');
    const parts = rel.split('/');
    for (let i = 1; i < parts.length; i += 1) {
      const d = parts.slice(0, i).join('/');
      if (dirs.has(d)) continue;
      dirs.add(d);
      entries.push({ name: d, dir: true, mtime: (await fsp.stat(path.join(base, d))).mtime });
    }
    // A whole Git repository leaves out its root's WebAiTeX state (.webaitex-local/).
    const skip = isGitRepo(p) ? new Set([path.join(p, LOCAL_DIR)]) : null;
    await walk(base, rel, entries, skip);
  }
  const name = unique.length === 1 ? `${path.basename(unique[0])}.zip` : `${path.basename(base) || 'files'}.zip`;
  res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    'Cache-Control': 'no-store',
  });
  const ac = new AbortController();
  const stop = () => ac.abort();
  req.on('close', stop);
  res.on('close', stop);
  try { await writeZip(res, entries, { signal: ac.signal }); res.end(); } catch { res.destroy(); } finally { req.off('close', stop); res.off('close', stop); }
}

// ---------------------------------------------------------------------------
// Moving, renaming, copying, undoing a move, and deleting.

/** What a moved entry looks like right after the move (undo checks it is unchanged). */
async function signature(p) {
  const st = await fsp.lstat(p);
  return { ino: st.ino, mtimeMs: Math.round(st.mtimeMs), size: st.isDirectory() ? null : st.size };
}
const sameSignature = (a, b) => !!a && !!b && a.ino === b.ino && a.mtimeMs === b.mtimeMs && a.size === b.size;

async function renameOrCopy(s, to) {
  try { await fsp.rename(s, to); } catch (e) {
    if (e.code !== 'EXDEV') throw new HttpError(403, `Cannot move ${path.basename(s)}: ${e.code || e.message}`);
    await fsp.cp(s, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true });
    await fsp.rm(s, { recursive: true });
  }
}

/**
 * Move `sources` into `dest`. Conflicting names are reported first (409 with
 * { conflicts }) unless `resolution` says what to do with them:
 * 'replace' | 'rename' | 'skip'.
 */
export async function moveInto(sources, dest, resolution = null) {
  const d = abs(dest);
  if (!fs.statSync(d, { throwIfNoEntry: false })?.isDirectory()) throw new HttpError(404, 'Destination folder not found');
  const list = sources.map(abs);
  for (const s of list) {
    if (!exists(s)) throw new HttpError(404, `Not found: ${s}`);
    if (d === s || d.startsWith(s + path.sep)) throw new HttpError(400, `Cannot move a folder into itself: ${path.basename(s)}`);
  }
  const conflicts = list.filter((s) => path.dirname(s) !== d && exists(path.join(d, path.basename(s)))).map((s) => path.basename(s));
  if (conflicts.length && !resolution) throw new HttpError(409, 'Some names already exist in the destination', { conflicts });
  const moved = [];
  const taken = new Set();
  let replaced = 0;
  for (const s of list) {
    if (path.dirname(s) === d) continue;
    let name = path.basename(s);
    if (exists(path.join(d, name))) {
      if (resolution === 'skip') continue;
      if (resolution === 'rename') name = availableName(d, name, taken);
      else { await fsp.rm(path.join(d, name), { recursive: true, force: true }); replaced += 1; }
    }
    taken.add(name);
    const to = path.join(d, name);
    await renameOrCopy(s, to);
    moved.push({ from: s, to, sig: await signature(to) });
  }
  // A move that replaced files cannot be undone safely (the replaced files are gone).
  return { moved, replaced };
}

/** Rename one entry in its folder; an existing name is never replaced. */
export async function renameEntry(p0, name) {
  const p = abs(p0);
  if (!exists(p)) throw new HttpError(404, `Not found: ${path.basename(p)}`);
  if (!validName(name)) throw new HttpError(400, 'Invalid name');
  const to = path.join(path.dirname(p), name);
  if (to === p) return { from: p, to, sig: await signature(p), unchanged: true };
  if (exists(to)) throw new HttpError(409, `“${name}” already exists in this folder`);
  await fsp.rename(p, to);
  return { from: p, to, sig: await signature(to) };
}

/**
 * Copy `sources` (files and folders, recursively, structure kept) into
 * `dest` in one operation; conflicts as for moves. The originals stay.
 */
export async function copyInto(sources, dest, resolution = null) {
  const d = abs(dest);
  if (!fs.statSync(d, { throwIfNoEntry: false })?.isDirectory()) throw new HttpError(404, 'Destination folder not found');
  const list = sources.map(abs);
  for (const s of list) {
    if (!exists(s)) throw new HttpError(404, `Not found: ${s}`);
    if (d === s || d.startsWith(s + path.sep)) throw new HttpError(400, `Cannot copy a folder into itself: ${path.basename(s)}`);
  }
  const conflicts = list.filter((s) => exists(path.join(d, path.basename(s)))).map((s) => path.basename(s));
  if (conflicts.length && !resolution) throw new HttpError(409, 'Some names already exist in the destination', { conflicts });
  const copied = [];
  const taken = new Set();
  for (const s of list) {
    let name = path.basename(s);
    if (exists(path.join(d, name)) || taken.has(name)) {
      if (resolution === 'skip') continue;
      if (resolution === 'rename' || path.dirname(s) === d) name = availableName(d, name, taken);
      else await fsp.rm(path.join(d, name), { recursive: true, force: true });
    }
    taken.add(name);
    const to = path.join(d, name);
    await fsp.cp(s, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true });
    copied.push({ from: s, to });
  }
  return { copied };
}

/**
 * Undo moves or renames ([{ from, to, sig }]): every entry must still be at
 * `to`, unchanged since the operation, and `from` must be free in a folder
 * that still exists. Otherwise nothing is moved (409 { reasons }).
 */
export async function undoMoves(moves) {
  if (!Array.isArray(moves) || !moves.length) throw new HttpError(400, 'Nothing to undo');
  const list = moves.map((m) => ({ from: abs(m.from), to: abs(m.to), sig: m.sig || null }));
  const reasons = [];
  const back = new Set();
  for (const m of list) {
    const name = path.basename(m.to);
    if (!exists(m.to)) { reasons.push(`${name} is no longer in ${path.dirname(m.to)}`); continue; }
    if (!sameSignature(await signature(m.to), m.sig)) reasons.push(`${name} has changed since the operation`);
    if (exists(m.from) || back.has(m.from)) reasons.push(`${path.basename(m.from)} already exists in ${path.dirname(m.from)}`);
    if (!fs.statSync(path.dirname(m.from), { throwIfNoEntry: false })?.isDirectory()) reasons.push(`The folder ${path.dirname(m.from)} no longer exists`);
    back.add(m.from);
  }
  if (reasons.length) throw new HttpError(409, 'The operation cannot be undone safely', { reasons });
  const restored = [];
  for (const m of [...list].reverse()) {
    if (exists(m.from)) throw new HttpError(409, 'The operation cannot be undone safely', { reasons: [`${path.basename(m.from)} already exists in ${path.dirname(m.from)}`], restored });
    await renameOrCopy(m.to, m.from);
    restored.push({ from: m.to, to: m.from });
  }
  return { restored };
}

/**
 * Filename search below `dir` (case-insensitive; every space-separated word
 * must occur in the name). Breadth-first, .git skipped, linked folders not
 * followed; at most `limit` results and `budget` visited entries.
 */
export async function searchNames(dir, query, { limit = 300, budget = 200000 } = {}) {
  const root = abs(dir);
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return { path: root, results: [], truncated: false };
  const results = [];
  let visited = 0;
  let truncated = false;
  // Inside a repository a workbench has open: its file index, no walk.
  const ix = indexFor(root);
  if (ix) {
    const prefix = root + path.sep;
    const hits = [];
    for (const [p, isDir] of await ix.all()) {
      if (!p.startsWith(prefix)) continue;
      const lower = path.basename(p).toLowerCase();
      if (words.every((w) => lower.includes(w))) hits.push([p, isDir]);
    }
    hits.sort((a, b) => a[0].split(path.sep).length - b[0].split(path.sep).length || a[0].localeCompare(b[0]));
    for (const [p, isDir] of hits.slice(0, limit)) {
      let size = null; let mtime = null; let link = false;
      try { const l = await fsp.lstat(p); link = l.isSymbolicLink(); const st = await fsp.stat(p); size = isDir ? null : st.size; mtime = st.mtimeMs; } catch { continue; }
      results.push({ name: path.basename(p), path: p, rel: path.relative(root, p), isDir, link, isRepo: isDir && isGitRepo(p), size, mtime, ...marks(p, isDir, size) });
    }
    return { path: root, results, truncated: hits.length > limit, indexed: true };
  }
  const queue = [root];
  while (queue.length) {
    const d = queue.shift();
    let ents;
    try { ents = await fsp.readdir(d, { withFileTypes: true }); } catch { continue; }
    ents.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of ents) {
      if (e.name === LOCAL_DIR) continue; // (WebAiTeX's own)
      visited += 1;
      if (visited > budget) { truncated = true; queue.length = 0; break; }
      const p = path.join(d, e.name);
      let isDir = e.isDirectory();
      if (e.isSymbolicLink()) { try { isDir = (await fsp.stat(p)).isDirectory(); } catch { isDir = false; } }
      const lower = e.name.toLowerCase();
      if (words.every((w) => lower.includes(w))) {
        let size = null; let mtime = null;
        try { const st = await fsp.stat(p); size = isDir ? null : st.size; mtime = st.mtimeMs; } catch { /* broken link */ }
        results.push({ name: e.name, path: p, rel: path.relative(root, p), isDir, link: e.isSymbolicLink(), isRepo: isDir && isGitRepo(p), size, mtime, ...marks(p, isDir, size) });
        if (results.length >= limit) { truncated = true; queue.length = 0; break; }
      }
      if (e.isDirectory() && e.name !== '.git') queue.push(p);
    }
  }
  return { path: root, results, truncated };
}

/** Delete entries; remove(p): how (server.js: to the trash), its results in `results`. */
export async function removeEntries(paths, remove = (p) => fsp.rm(p, { recursive: true, force: false })) {
  const list = paths.map(abs);
  for (const p of list) {
    if (p === '/' || isGitRepo(p) && p.split(path.sep).length <= 2) throw new HttpError(400, `Refusing to delete ${p}`);
    if (!exists(p)) throw new HttpError(404, `Not found: ${path.basename(p)}`);
  }
  const results = [];
  for (const p of list) results.push(await remove(p));
  return { removed: list, results };
}

// ---------------------------------------------------------------------------
// Archives.

const run = (cmd, args, opts = {}) => new Promise((resolve, reject) => {
  execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, ...opts }, (e, stdout, stderr) => {
    if (e) reject(new HttpError(422, `${cmd} failed: ${String(stderr || e.message).trim().split('\n').slice(-3).join(' ')}`));
    else resolve(stdout);
  });
});

export function archiveKind(name) {
  const n = name.toLowerCase();
  if (n.endsWith('.zip')) return 'zip';
  if (n.endsWith('.7z')) return '7z';
  if (n.endsWith('.rar')) return 'rar';
  if (n.endsWith('.tar.gz') || n.endsWith('.tgz')) return 'tgz';
  return null;
}
/** "paper.tar.gz" → "paper". */
export const archiveStem = (name) => name.replace(/(\.tar\.gz|\.tgz|\.zip|\.7z|\.rar)$/i, '') || 'archive';

/** The entry paths of an archive (no extraction). */
async function listArchive(file, kind) {
  let names;
  if (kind === 'zip') names = (await run('unzip', ['-Z1', file])).split('\n');
  else if (kind === 'tgz') names = (await run('tar', ['-tzf', file])).split('\n');
  else {
    const out = await run('7z', ['l', '-slt', '-ba', '--', file]);
    names = out.split('\n').filter((l) => l.startsWith('Path = ')).map((l) => l.slice(7));
  }
  return names.map((n) => n.replace(/\\/g, '/').replace(/^\.\//, '')).filter((n) => n && n !== '.' && n !== './');
}

/** Distinct top-level names; every path must stay inside the destination. */
function topLevel(names) {
  const top = new Set();
  for (const n of names) {
    if (n.startsWith('/') || /^[A-Za-z]:/.test(n) || n.split('/').some((s) => s === '..')) throw new HttpError(422, `The archive contains an unsafe path: ${n}`);
    const first = n.split('/').filter(Boolean)[0];
    if (first) top.add(first);
  }
  return [...top];
}

const TMP_PREFIX = '.webaitex-extract-';

/**
 * Inspect an archive against a destination folder:
 * { kind, top: [names], occupied, conflicts: [names], needsChoice, suggestion }.
 * The archive itself and this operation's temporary folders do not occupy it.
 */
export async function inspectArchive(archive, dest) {
  const a = abs(archive);
  const d = abs(dest);
  const kind = archiveKind(a);
  if (!kind) throw new HttpError(400, 'Unsupported archive type (ZIP, 7z, RAR or tar.gz)');
  const top = topLevel(await listArchive(a, kind));
  if (!top.length) throw new HttpError(422, 'The archive is empty');
  const present = (await fsp.readdir(d)).filter((n) => path.join(d, n) !== a && !n.startsWith(TMP_PREFIX) && !/^\..+\.upload-\d+-\d+$/.test(n));
  const occupied = present.length > 0;
  const conflicts = top.filter((n) => present.includes(n));
  return { kind, top, occupied, conflicts, needsChoice: top.length > 1 && occupied, suggestion: availableName(d, archiveStem(path.basename(a))) };
}

async function assertContained(root) {
  const real = await fsp.realpath(root);
  const check = async (p) => {
    const st = await fsp.lstat(p);
    if (st.isSymbolicLink()) {
      const target = path.resolve(path.dirname(p), await fsp.readlink(p));
      if (target !== real && !target.startsWith(real + path.sep)) throw new HttpError(422, `The archive contains a link outside the destination: ${path.relative(root, p)}`);
      return;
    }
    if (st.isDirectory()) for (const n of await fsp.readdir(p)) await check(path.join(p, n));
  };
  await check(root);
}

/**
 * Extract an archive. mode: 'auto' (direct when allowed), 'folder' (into a
 * new folder named after the archive) or 'here'. Conflicting top-level names
 * need `resolution` ('replace' | 'rename' | 'skip'), else 409 { conflicts }.
 * With `deleteArchive`, the archive is removed after a complete extraction.
 */
export async function extract(archive, dest, { mode = 'auto', resolution = null, folder = null, deleteArchive = false } = {}) {
  const a = abs(archive);
  const d0 = abs(dest);
  const info = await inspectArchive(a, d0);
  if (mode === 'auto' && info.needsChoice) throw new HttpError(409, 'Choose where to extract', { needsChoice: true, suggestion: info.suggestion, top: info.top });
  let d = d0;
  if (mode === 'folder') {
    const name = folder && validName(folder) ? availableName(d0, folder) : info.suggestion;
    d = path.join(d0, name);
  }
  const conflicts = mode === 'folder' ? [] : info.conflicts;
  if (conflicts.length && !resolution) throw new HttpError(409, 'Some names already exist in the destination', { conflicts });
  const tmp = await fsp.mkdtemp(path.join(d0, TMP_PREFIX));
  try {
    if (info.kind === 'zip') await run('unzip', ['-q', '-o', a, '-d', tmp]);
    else if (info.kind === 'tgz') await run('tar', ['-xzf', a, '-C', tmp, '--no-same-owner', '--no-same-permissions']);
    else await run('7z', ['x', '-y', '-bd', `-o${tmp}`, '--', a]);
    await assertContained(tmp);
    if (mode === 'folder') await fsp.mkdir(d);
    const taken = new Set();
    for (const n of await fsp.readdir(tmp)) {
      let name = n;
      if (exists(path.join(d, n))) {
        if (resolution === 'skip') continue;
        if (resolution === 'rename') name = availableName(d, n, taken);
        else await fsp.rm(path.join(d, n), { recursive: true, force: true });
      }
      taken.add(name);
      await fsp.rename(path.join(tmp, n), path.join(d, name));
    }
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
  if (deleteArchive) await fsp.rm(a, { force: true });
  return { dest: d };
}
