// Opening projects from the operating system (pure: no Electron here, so it
// can be tested anywhere): folder and project-entry paths from the command
// line, Windows paths for a server inside WSL 2, project entries
// (.webaitex), and the Remote edition's paired folders.
'use strict';

const path = require('node:path');

const ENTRY_EXT = '.webaitex';
const MAX_ENTRY_BYTES = 64 * 1024;

const isEntryName = (name) => typeof name === 'string' && name.toLowerCase().endsWith(ENTRY_EXT);

// ---------------------------------------------------------------------------
// Project entries. The same rules as server/entries.js (a test compares them).

const isAbsoluteAnywhere = (p) => p.startsWith('/') || p.startsWith('\\') || /^[A-Za-z]:/.test(p);

function relativeField(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/\\/g, '/');
  if (!s) return '.';
  if (isAbsoluteAnywhere(s) || s.includes('\0')) return null;
  return path.posix.normalize(s).replace(/\/+$/, '') || '.';
}

/** { ok: true, empty, repository, open } or { ok: false, reason }. */
function parseEntry(text) {
  const s = String(text == null ? '' : text).replace(/^\uFEFF/, '');
  if (!s.trim()) return { ok: true, empty: true, repository: null, open: null };
  let j;
  try { j = JSON.parse(s); } catch { return { ok: false, reason: 'invalid-json' }; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, reason: 'not-object' };
  const hasRepo = j.repository !== undefined && j.repository !== null;
  const hasOpen = j.open !== undefined && j.open !== null && j.open !== '';
  if (hasOpen && !hasRepo) return { ok: false, reason: 'open-without-repository' };
  const repository = hasRepo ? relativeField(j.repository) : '.';
  if (repository === null) return { ok: false, reason: 'invalid-repository' };
  let open = null;
  if (hasOpen) {
    open = relativeField(j.open);
    if (open === null || open === '.') return { ok: false, reason: 'invalid-open' };
  }
  return { ok: true, empty: false, repository, open };
}

// ---------------------------------------------------------------------------
// Paths.

const pathFor = (platform) => (platform === 'win32' ? path.win32 : path.posix);
/** File systems that ignore case by default (Windows, macOS). */
const foldCase = (platform) => platform === 'win32' || platform === 'darwin';

/** Whether `p` is `root` or inside it. */
function within(root, p, platform = process.platform) {
  const P = pathFor(platform);
  let a = P.resolve(root);
  let b = P.resolve(p);
  if (foldCase(platform)) { a = a.toLowerCase(); b = b.toLowerCase(); }
  if (a === b) return true;
  const sep = P.sep;
  return b.startsWith(a.endsWith(sep) ? a : a + sep);
}

/**
 * A path chosen on Windows, as a path inside WSL 2:
 *   \\wsl.localhost\Ubuntu\home\mei\p  or  \\wsl$\Ubuntu\home\mei\p  -> { path: '/home/mei/p', distro: 'Ubuntu' }
 *   C:\Users\mei\Papers                                             -> { path: '/mnt/c/Users/mei/Papers', distro: null }
 * Other network paths: null (WSL cannot reach them by these rules).
 */
function windowsToWsl(native, { automount = '/mnt/' } = {}) {
  if (typeof native !== 'string' || !native) return null;
  const s = native.replace(/\//g, '\\');
  const unc = /^\\\\(?:\?\\UNC\\)?(wsl\.localhost|wsl\$)\\([^\\]+)(\\.*)?$/i.exec(s);
  if (unc) {
    const rest = (unc[3] || '\\').replace(/\\+/g, '/');
    return { path: path.posix.normalize(rest).replace(/(.)\/$/, '$1'), distro: unc[2] };
  }
  const drive = /^(?:\\\\\?\\)?([A-Za-z]):(\\.*)?$/.exec(s);
  if (drive) {
    const rest = (drive[2] || '').replace(/\\+/g, '/');
    const root = automount.endsWith('/') ? automount : `${automount}/`;
    return { path: path.posix.normalize(`${root}${drive[1].toLowerCase()}${rest}`).replace(/(.)\/$/, '$1'), distro: null };
  }
  return null;
}

/** A local path as the Local edition's server sees it: { path, distro } or null. */
function toBackendPath(native, platform = process.platform) {
  if (platform === 'win32') return windowsToWsl(native);
  return typeof native === 'string' && native.startsWith('/') ? { path: path.posix.normalize(native).replace(/(.)\/$/, '$1'), distro: null } : null;
}

/**
 * Folder and entry paths among command-line arguments (the app's own
 * arguments and Chromium switches are skipped; relative paths are resolved
 * against the directory the command ran in).
 */
function pathsFromArgv(argv, { isPackaged, cwd, platform = process.platform }) {
  const P = pathFor(platform);
  const out = [];
  let skipApp = !isPackaged; // `electron . --edition=…`: the app directory comes first
  for (const a of (argv || []).slice(1)) {
    if (typeof a !== 'string' || !a) continue;
    if (a.startsWith('-')) continue; // switches, also macOS's -psn_…
    if (skipApp) { skipApp = false; continue; }
    out.push(P.resolve(cwd || '.', a));
  }
  return [...new Set(out)];
}

// ---------------------------------------------------------------------------
// The Remote edition: a local folder paired with the server's starting
// directory (the folders are kept in sync by some other tool).

/**
 * What to open on the server for a local folder or entry:
 *   { ok: true, rel, open, localRepo }  rel: the repository relative to the paired local folder ('.' for itself)
 *   { ok: false, reason, localRepo? }   reason: no-mapping, outside-mapping, or an entry error
 * `entry`: the parsed entry when target is an entry file.
 */
function mappedTarget({ target, entry = null, mapping, platform = process.platform }) {
  const P = pathFor(platform);
  if (!mapping || !mapping.localRoot || !mapping.remoteRoot) return { ok: false, reason: 'no-mapping' };
  let localRepo = target;
  let open = null;
  if (entry) {
    if (!entry.ok) return { ok: false, reason: entry.reason };
    localRepo = P.resolve(P.dirname(target), entry.empty ? '.' : entry.repository.split('/').join(P.sep));
    open = entry.open;
  }
  if (!within(mapping.localRoot, localRepo, platform)) return { ok: false, reason: 'outside-mapping', localRepo };
  const rel = P.relative(P.resolve(mapping.localRoot), P.resolve(localRepo)).split(P.sep).filter(Boolean).join('/') || '.';
  return { ok: true, rel, open, localRepo };
}

/** Menu labels for recent repositories: the folder name, with its parent where two names collide. */
function recentLabels(paths) {
  const name = (p) => p.split('/').filter(Boolean).pop() || '/';
  const counts = new Map();
  for (const p of paths) counts.set(name(p), (counts.get(name(p)) || 0) + 1);
  return paths.map((p) => {
    const n = name(p);
    const parent = p.split('/').filter(Boolean).slice(-2, -1)[0];
    return counts.get(n) > 1 && parent ? `${n} (${parent})` : n;
  });
}

module.exports = {
  ENTRY_EXT, MAX_ENTRY_BYTES, isEntryName, parseEntry, within, windowsToWsl, toBackendPath, pathsFromArgv, mappedTarget, recentLabels,
};
