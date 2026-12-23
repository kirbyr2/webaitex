// The repository file index: one path list per open repository, shared by
// full-text search, TeX and Markdown discovery, review snapshots and the
// file browser's filename search. Each user applies its own filters; full-
// text search still reads the current contents of its candidate files.
//  - Built on first use while a workbench has the repository open, then kept
//    up to date from the repository watcher (creation, deletion, rename, move).
//  - Released when the last workbench using the repository closes it.
// Without an open workbench, callers walk the tree as before.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { LOCAL_DIR } from './basics.js';
import { walkFiles } from './files.js';

const SKIP = new Set(['.git', LOCAL_DIR, 'node_modules']);
const MAX_ENTRIES = 100000;
const holders = new Map(); // repo -> number of workbenches
const indexes = new Map(); // repo -> FileIndex

class FileIndex {
  constructor(repo) {
    this.repo = repo;
    this.entries = null; // Map abs -> isDir
    this.loading = null;
    this.pending = [];
    this.builds = 0;
  }

  async scan(dir, out, depth = 0) {
    if (out.size >= MAX_ENTRIES || depth > 20) return;
    let ents;
    try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (SKIP.has(e.name)) continue;
      const p = path.join(dir, e.name);
      let isDir = e.isDirectory();
      let isFile = e.isFile();
      if (e.isSymbolicLink()) { try { const st = await fsp.stat(p); isDir = false; isFile = st.isFile(); } catch { continue; } } // linked folders are not followed
      if (isDir) { out.set(p, true); await this.scan(p, out, depth + 1); } else if (isFile) out.set(p, false);
      if (out.size >= MAX_ENTRIES) return;
    }
  }

  async all() {
    if (this.entries) return this.entries;
    if (!this.loading) {
      this.loading = (async () => {
        const m = new Map();
        await this.scan(this.repo, m);
        this.builds += 1;
        this.entries = m;
        this.loading = null;
        const queued = this.pending; this.pending = [];
        if (queued.length) await this.apply(queued);
        return m;
      })();
    }
    return this.loading;
  }

  /** Repository-relative paths reported by the watcher. */
  async apply(rels) {
    if (!this.entries) { if (this.loading) this.pending.push(...rels); return; }
    for (const rel of rels) {
      const segs = rel.split('/');
      if (segs.some((s) => SKIP.has(s))) continue;
      const abs = path.join(this.repo, ...segs);
      let st = null;
      try { st = await fsp.lstat(abs); } catch { /* gone */ }
      if (!st) {
        this.entries.delete(abs);
        const prefix = abs + path.sep;
        for (const k of [...this.entries.keys()]) if (k.startsWith(prefix)) this.entries.delete(k);
        continue;
      }
      if (st.isDirectory()) { this.entries.set(abs, true); await this.scan(abs, this.entries); continue; }
      let isFile = st.isFile();
      if (st.isSymbolicLink()) { try { isFile = (await fsp.stat(abs)).isFile(); } catch { isFile = false; } }
      if (isFile) this.entries.set(abs, false); else this.entries.delete(abs);
    }
  }
}

/** A workbench opened (holds) or left (releases) a repository. */
export function holdIndex(repo) { holders.set(repo, (holders.get(repo) || 0) + 1); }
export function releaseIndex(repo) {
  const n = (holders.get(repo) || 0) - 1;
  if (n > 0) { holders.set(repo, n); return; }
  holders.delete(repo);
  indexes.delete(repo);
}

/** The index of an open repository (null when no workbench has it open). */
export function repoIndex(repo) {
  if (!holders.get(repo)) return null;
  let ix = indexes.get(repo);
  if (!ix) { ix = new FileIndex(repo); indexes.set(repo, ix); }
  return ix;
}

/** Watcher events of a repository: keep its index current. */
export function indexChanged(repo, rels) {
  const ix = indexes.get(repo);
  if (ix) ix.apply(rels).catch(() => {});
}

/** The files of a repository (like walkFiles), from its index when it is open. */
export async function repoFiles(repo, { exts = null, max = 20000 } = {}) {
  const ix = repoIndex(repo);
  if (!ix) return walkFiles(repo, { exts, max });
  const out = [];
  for (const [p, isDir] of await ix.all()) {
    if (isDir || (exts && !exts.includes(path.extname(p).toLowerCase()))) continue;
    out.push(p);
    if (out.length >= max) break;
  }
  return out;
}

/** The open repository containing `dir`, with its index (for filename search below `dir`). */
export function indexFor(dir) {
  for (const repo of holders.keys()) if (dir === repo || dir.startsWith(repo + path.sep)) return repoIndex(repo);
  return null;
}

/** For tests and diagnostics. */
export function indexStats(repo) { const ix = indexes.get(repo); return ix ? { builds: ix.builds, size: ix.entries ? ix.entries.size : 0, holders: holders.get(repo) || 0 } : null; }
