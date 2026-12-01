// Opening projects from the operating system (pure: no Electron here, so it
// can be tested anywhere): folder and project-entry paths from the command
// line, Windows paths for a server inside WSL 2, project entries
// (.webaitex), and the Remote edition's local root.
'use strict';

const path = require('node:path');

// The entry rules live once, in shared/links.js (this app's copy: ./links).
const { ENTRY_EXT, MAX_ENTRY_BYTES, isEntryName, parseEntry } = require('./links');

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
  // Copy WebAiTeX Link (the file manager): the paths after it are not opened.
  if ((argv || []).includes('--copy-webaitex-link')) return [];
  let skipApp = !isPackaged; // `electron . --edition=…`: the app directory comes first
  for (const a of (argv || []).slice(1)) {
    if (typeof a !== 'string' || !a) continue;
    if (a.startsWith('-')) continue; // switches, also macOS's -psn_…
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(a)) { if (skipApp) skipApp = false; continue; } // links (webaitex://) are not paths
    if (skipApp) { skipApp = false; continue; }
    out.push(P.resolve(cwd || '.', a));
  }
  return [...new Set(out)];
}

// ---------------------------------------------------------------------------
// The Remote edition: the local root, the folder on this computer that holds
// the same tree as the server root (kept in sync by some other tool).

/**
 * What to open on the server for a local folder or entry:
 *   { ok: true, rel, open, localRepo }  rel: the repository relative to the local root ('.' for itself)
 *   { ok: false, reason, localRepo? }   reason: no-root, outside-root, or an entry error
 * `entry`: the parsed entry when target is an entry file.
 */
function localTarget({ target, entry = null, localRoot, platform = process.platform }) {
  const P = pathFor(platform);
  if (!localRoot) return { ok: false, reason: 'no-root' };
  let localRepo = target;
  let open = null;
  if (entry) {
    if (!entry.ok) return { ok: false, reason: entry.reason };
    localRepo = P.resolve(P.dirname(target), entry.empty ? '.' : entry.repository.split('/').join(P.sep));
    open = entry.open;
  }
  if (!within(localRoot, localRepo, platform)) return { ok: false, reason: 'outside-root', localRepo };
  const rel = P.relative(P.resolve(localRoot), P.resolve(localRepo)).split(P.sep).filter(Boolean).join('/') || '.';
  return { ok: true, rel, open, localRepo };
}

/**
 * Copy WebAiTeX Link for a file or folder on this computer: its repository
 * (the nearest folder with .git, else the folder itself) and the file within
 * it, both relative to `root` (the local root, or for Local the server root
 * as a path of this computer). null outside the root.
 *   isRepo(dir): whether dir is a Git repository (has .git).
 */
function linkTargetFor({ native, isDir, root, isRepo, platform = process.platform }) {
  const P = pathFor(platform);
  if (!root || !within(root, native, platform)) return null;
  const rootAbs = P.resolve(root);
  let dir = isDir ? P.resolve(native) : P.dirname(P.resolve(native));
  let repo = null;
  for (let d = dir; ; d = P.dirname(d)) {
    if (isRepo(d)) { repo = d; break; }
    if (!within(rootAbs, P.dirname(d), platform) || P.dirname(d) === d || d === rootAbs) break;
  }
  if (!repo) repo = dir;
  const rel = (from, to) => P.relative(from, to).split(P.sep).filter(Boolean).join('/');
  const file = rel(repo, P.resolve(native));
  return { repo: rel(rootAbs, repo) || '.', file: file || '' };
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
  ENTRY_EXT, MAX_ENTRY_BYTES, isEntryName, parseEntry, within, windowsToWsl, toBackendPath, pathsFromArgv, localTarget, linkTargetFor, recentLabels,
};
