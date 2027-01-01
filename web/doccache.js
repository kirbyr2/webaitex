// Browser memory cache of document previews (Markdown and HTML text, PDF and
// DjVu documents with their page sizes and rendered pages), keyed by
// repository, path and version.
//  - A file's version changes when the server reports it changed (the live
//    'fs' events; a rebuilt PDF has its own build version) and, for every
//    file, after a reconnect (events may have been missed). A tab shown again
//    asks for its file by version: unchanged files come from memory, changed
//    ones are fetched again — background tabs refresh when next shown.
//  - The entries of a file are released when the last tab showing it closes.
import { api } from './api.js';
import { getState } from './store.js';
import { dropDocuments } from './pdf/pdf.js';
import { dropDjvu } from './djvu/engine.js';

const versions = new Map(); // `${repo}\n${path}` -> number
let epoch = 1;
const text = new Map(); // key -> { version, promise }
// The last text read of each file: a tab of a file deleted meanwhile still shows it (with its bar).
const lastText = new Map(); // key -> the resolved value
const key = (repo, path) => `${repo}\n${path}`;

/** The current version of a file (stable until it changes). */
export function docVersion(repo, path) {
  return `${epoch}.${versions.get(key(repo, path)) || 0}`;
}

/** Files changed on the server (repository-relative paths). */
export function filesChanged(repo, paths) {
  for (const p of paths || []) {
    const k = key(repo, p);
    versions.set(k, (versions.get(k) || 0) + 1);
    text.delete(k);
  }
}

/** After a reconnect: any file may have changed meanwhile. */
export function everythingChanged() {
  epoch += 1;
  text.clear();
}

/** GET /api/repo/file's parameters for a file of what is open (a folder without Git has its interactive pages: update46). */
export const fileParams = (repo, path) => { const r = getState().repo; return { repo, path, ...(r && r.path === repo && r.directoryOnly ? { directoryOnly: 'true' } : {}) }; };

/** A text file's { text, mtime, ... } (GET /api/repo/file), from memory when unchanged. */
export function loadText(repo, path) {
  const k = key(repo, path);
  const v = docVersion(repo, path);
  const e = text.get(k);
  if (e && e.version === v) return e.promise;
  const promise = api.get('/api/repo/file', fileParams(repo, path)).then((r) => { lastText.set(k, r); return r; }, (e) => {
    if (e.status === 404 && lastText.has(k)) return lastText.get(k);
    throw e;
  });
  text.set(k, { version: v, promise });
  promise.catch(() => { if (text.get(k) && text.get(k).promise === promise) text.delete(k); });
  return promise;
}

/** The last text read of a file ({ text, encoding, ... }), also after it was deleted; or null. */
export const lastKnownText = (repo, path) => lastText.get(key(repo, path)) || null;

/** The last tab showing a file closed: free its text, documents and rendered pages. */
export function releaseFile(repo, path) {
  text.delete(key(repo, path));
  lastText.delete(key(repo, path));
  const match = (url) => {
    try {
      const q = new URL(url, location.href).searchParams;
      return q.get('repo') === repo && (q.get('path') === path || q.get('root') === path);
    } catch { return false; }
  };
  dropDocuments(match);
  dropDjvu(match);
}

/** Tabs closed: release the files no remaining tab shows. */
export function releaseClosedTabs(repo, before, after) {
  if (!repo) return;
  const still = new Set();
  for (const t of after || []) { if (t.path) still.add(t.path); if (t.root) still.add(t.root); }
  for (const t of before || []) {
    for (const p of [t.path, t.root]) if (p && !still.has(p)) releaseFile(repo, p);
  }
}
