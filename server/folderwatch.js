// Watches .webaitex-local/explain/, the interactive pages agents write
// (update46), so that an open page follows its file: in a repository (repos.js)
// and in a folder without Git while it is open in a browser or an agent works
// there. Such a folder gets its .webaitex-local/ only with the first page; as
// soon as it is there, it is kept out of Syncthing (and Git) like a repository's.
import fs from 'node:fs';
import path from 'node:path';
import { EXPLAIN_DIR, LOCAL_NAME, isExplainPage } from '../shared/explain.js';
import { ensureLocalDir } from './files.js';

/** changed(paths): pages written, changed or deleted, a moment after it happened. Returns { close() }. appeared(): the folder itself came. */
export function watchPages(dir, changed, appeared = null) {
  const watchers = new Map(); // folder (relative; '' for dir) → watcher
  const pending = new Set();
  let timer = null;
  const tell = (rel) => {
    if (!isExplainPage(rel)) return;
    pending.add(rel);
    clearTimeout(timer);
    timer = setTimeout(() => { const list = [...pending]; pending.clear(); changed(list); }, 200);
  };
  const drop = (rel) => { const w = watchers.get(rel); if (w) { watchers.delete(rel); try { w.close(); } catch { /* closed */ } } };
  const isDir = (rel) => { try { return fs.lstatSync(path.join(dir, rel)).isDirectory(); } catch { return false; } };
  /** Watch a folder; what it has already is told when it has just come. */
  const watch = (rel, fresh = false) => {
    if (watchers.has(rel) || !isDir(rel)) return;
    let w;
    try { w = fs.watch(path.join(dir, rel), { persistent: false }, (_ev, name) => seen(rel, name && String(name))); } catch { return; }
    watchers.set(rel, w);
    w.on('error', () => drop(rel));
    if (rel !== LOCAL_NAME) for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) if (e.isDirectory()) watch(`${rel}/${e.name}`, fresh); else if (fresh) tell(`${rel}/${e.name}`);
  };
  const seen = (rel, name) => {
    if (!rel) { if (name === LOCAL_NAME && isDir(LOCAL_NAME)) { appeared?.(); drop(LOCAL_NAME); watch(LOCAL_NAME); watch(EXPLAIN_DIR, true); } return; }
    if (!isDir(rel)) { drop(rel); return; }
    if (!name || (rel === LOCAL_NAME && name !== 'explain')) return;
    const child = `${rel}/${name}`;
    if (isDir(child)) { drop(child); watch(child, true); } else tell(child);
  };
  if (appeared) try { const w = fs.watch(dir, { persistent: false }, (_ev, name) => seen('', name && String(name))); w.on('error', () => drop('')); watchers.set('', w); } catch { /* not watched */ }
  watch(LOCAL_NAME);
  watch(EXPLAIN_DIR);
  return { close() { clearTimeout(timer); for (const rel of [...watchers.keys()]) drop(rel); } };
}

const held = new Map(); // folder without Git → { count, tasks, pages }

/** Watch a folder without Git: for an open page (each holds it once), or for an agent's task. */
export function holdFolder(dir, changed, task = null) {
  let h = held.get(dir);
  if (!h) {
    const kept = () => { try { if (fs.existsSync(path.join(dir, LOCAL_NAME))) ensureLocalDir(dir); } catch { /* read-only */ } };
    kept();
    h = { count: 0, tasks: new Set(), pages: watchPages(dir, (paths) => changed(dir, paths), kept) };
    held.set(dir, h);
  }
  if (task) h.tasks.add(task); else h.count += 1;
}
export function releaseFolder(dir, task = null) {
  const h = held.get(dir);
  if (!h) return;
  if (task) h.tasks.delete(task); else h.count -= 1;
  if (h.count > 0 || h.tasks.size) return;
  held.delete(dir);
  h.pages.close();
}
