// Opening projects from the operating system (pure: no Electron here, so it
// can be tested anywhere): folder and project-entry paths from the command
// line, the request a server resolves (server/desktopresolve.js), Copy
// WebAiTeX Link, and labels for Open Recent.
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
 * Folder and entry paths among command-line arguments (the app's own
 * arguments and Chromium switches are skipped; relative paths are resolved
 * against the directory the command ran in).
 */
function pathsFromArgv(argv, { isPackaged, cwd, platform = process.platform }) {
  const P = pathFor(platform);
  const out = [];
  // Copy WebAiTeX Link (the file manager): the paths after it are not opened.
  if ((argv || []).includes('--copy-webaitex-link')) return [];
  let skipApp = !isPackaged; // `electron .`: the app directory comes first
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
// The request: the server resolves it, taking the step that fits its kind.

/**
 * What the app sends a server for a folder or entry of this computer:
 * { native, rel, isEntry, entry, kind }. kind: the server's ('local': the
 * native path is used; 'remote': only an entry, through the local root);
 * rel: for Another server, the path relative to its local root when it lies
 * inside it ('.' for the root itself), else null; entry: the entry's content
 * (read here; null for a folder or when unreadable).
 */
function openRequest({ native, isEntry = false, entryText = null, kind = 'local', localRoot = null, platform = process.platform }) {
  const P = pathFor(platform);
  let rel = null;
  if (kind === 'remote' && localRoot && within(localRoot, native, platform)) {
    rel = P.relative(P.resolve(localRoot), P.resolve(native)).split(P.sep).filter(Boolean).join('/') || '.';
  }
  return { native, rel, isEntry: !!isEntry, entry: isEntry && typeof entryText === 'string' && entryText.length <= MAX_ENTRY_BYTES ? entryText : null, kind: kind === 'remote' ? 'remote' : 'local' };
}

/**
 * Copy WebAiTeX Link for a file or folder on this computer: its repository
 * (the nearest folder with .git, else the folder itself) and the file within
 * it, both relative to `root` (the server's local root, which is the server
 * root for a server on this computer). null outside the root.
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
  ENTRY_EXT, MAX_ENTRY_BYTES, isEntryName, parseEntry, within, pathsFromArgv, openRequest, linkTargetFor, recentLabels,
};
