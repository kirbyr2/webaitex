// The TeX index of a repository (update37): which files a paper loads and
// which papers load a file, macro definitions with their scopes, labels,
// \bibitem and BibTeX keys, each paper's build numbers (.aux) and the places
// of references in its PDF (page and coordinates). The chat's rendering,
// hover previews and clicks all use it.
//
//  - Each entry carries the version (mtime and size) of what it was read
//    from and is checked against it before use, also after a restart. An
//    entry that is missing or stale is made again for the question at hand;
//    nothing waits for a rebuild.
//  - The whole index is built in batches while the user is idle, refreshed
//    for changed files, and gone through again from time to time in case a
//    change was missed. Work pauses when the user does something or a build
//    runs. A rebuild replaces the index only once it is complete, after
//    looking again at the files that changed meanwhile.
//  - It is kept in .webaitex-local/tex-index.json: rebuildable data only, no
//    PDFs, source copies or pictures; deleting it at any time is fine. The
//    limits (20 MiB per repository, 200 MiB for all of the server's) are its
//    own; the least recently used entries go first.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CONFIG_DIR, loadConfig, writeJsonAtomic } from './config.js';
import { LOCAL_DIR, relPath } from './files.js';
import { repoFiles } from './fileindex.js';
import { scanTex, macrosOf, parseAux } from '../shared/texdisplay.js';

const FORMAT = 1;
const FILE = 'tex-index.json';
const MIB = 1024 * 1024;
const MAX_SOURCE = 4 * MIB; // a larger .tex, .sty or .bib is not read
const BATCH = 25;
export const IDLE_MS = 4000;
const REBUILD_MS = 30 * 60_000;
const SAVE_MS = 5000;

const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const stamp = (abs) => { try { const st = fs.statSync(abs); return st.isFile() ? `${Math.round(st.mtimeMs)}:${st.size}` : null; } catch { return null; } };

let lastActivity = 0;
/** The user did something (a request of the workbench): background work waits. */
export function texIndexActivity() { lastActivity = Date.now(); }

/** The limits in bytes: { repository, server }. */
export function indexLimits() {
  const c = (loadConfig() || {}).texIndexMiB || {};
  const of = (v, d) => (Number.isFinite(v) && v > 0 ? v : d) * MIB;
  return { repository: of(c.repository, 20), server: of(c.server, 200) };
}

const sizeOf = (key, e) => { if (e.bytes == null) e.bytes = Buffer.byteLength(JSON.stringify(key)) + Buffer.byteLength(JSON.stringify(e.data)) + 60; return e.bytes; };
/** Drop the least recently used entries until the rest fits: the bytes left. */
function prune(entries, limit) {
  let total = 0;
  for (const [k, e] of entries) total += sizeOf(k, e);
  if (total <= limit) return total;
  for (const [k, e] of [...entries].sort((a, b) => a[1].at - b[1].at)) {
    entries.delete(k);
    total -= e.bytes;
    if (total <= limit) break;
  }
  return total;
}

const live = new Set(); // every index in use, for the server's limit

export class TexIndex {
  /**
   * repo: its folder. idle(): whether background work may run now;
   * background: false for a one-off use (tests, a repository that isn't open).
   */
  constructor(repo, { background = false, idle = null, building = () => false, limits = indexLimits, registry = path.join(CONFIG_DIR, 'tex-index.json'), rebuildMs = REBUILD_MS, pollMs = 1000 } = {}) {
    Object.assign(this, { repo, building, limits, registry, rebuildMs, pollMs });
    this.idle = idle || (() => Date.now() - lastActivity > IDLE_MS);
    this.file = path.join(repo, LOCAL_DIR, FILE);
    this.entries = new Map(); // key → { v, at, data }; keys: f:<file>, a:<root>, r:<root>\n<kind>\n<key>
    this.graph = null; // { roots, files: Map(root → Set(file)) }, or null: made again when asked for
    this.stale = new Set();
    this.stats = { scans: 0, parses: 0, regions: 0, rebuilds: 0, pauses: 0 };
    this.closed = false;
    this.dirty = false;
    this.timers = new Set();
    this.asking = new Map(); // the same question asked twice at once is answered once
    this.load();
    live.add(this);
    if (background) { this.background = true; this.later(() => this.rebuild(), IDLE_MS); }
  }

  abs(rel) { return path.isAbsolute(rel) ? rel : path.join(this.repo, rel); }

  rel(abs) { return abs.startsWith(this.repo + path.sep) ? relPath(this.repo, abs) : abs; }

  later(fn, ms) {
    if (this.closed) return null;
    const id = setTimeout(() => { this.timers.delete(id); if (!this.closed) Promise.resolve().then(fn).catch(() => {}); }, ms);
    id.unref?.();
    this.timers.add(id);
    return id;
  }

  // ---- the cache file

  load() {
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (j.format !== FORMAT || !Array.isArray(j.entries)) return;
      for (const [k, v, at, data] of j.entries) if (typeof k === 'string' && typeof v === 'string' && data) this.entries.set(k, { v, at: Number(at) || 0, data });
    } catch { /* none, or not usable: rebuilt */ }
  }

  save() {
    if (this.closed || !this.dirty || !fs.existsSync(path.dirname(this.file))) return;
    this.dirty = false;
    const bytes = prune(this.entries, this.limits().repository);
    this.write(bytes);
    pruneServer(this.registry, this.limits().server);
  }

  write(bytes) {
    try {
      const tmp = `${this.file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ format: FORMAT, entries: [...this.entries].map(([k, e]) => [k, e.v, e.at, e.data]) }));
      fs.renameSync(tmp, this.file);
      record(this.registry, this.repo, bytes);
    } catch { /* a cache: the next save tries again */ }
  }

  put(key, v, data) {
    this.entries.set(key, { v, at: Date.now(), data });
    this.dirty = true;
    if (!this.saving) { this.saving = this.later(() => { this.saving = null; this.save(); }, SAVE_MS); }
    return data;
  }

  get(key, v) {
    const e = this.entries.get(key);
    if (!e || e.v !== v) return null;
    e.at = Date.now();
    return e.data;
  }

  // ---- files

  /** What a source file holds (shared/texdisplay.js scanTex), or null when it can't be read. */
  info(rel) {
    if (!rel) return null;
    const abs = this.abs(rel);
    const v = stamp(abs);
    if (!v) { if (this.entries.delete(`f:${rel}`)) this.dirty = true; return null; }
    const known = this.get(`f:${rel}`, v);
    if (known) return known;
    if (Number(v.split(':')[1]) > MAX_SOURCE) return null;
    let text;
    try { text = fs.readFileSync(abs, 'utf8'); } catch { return null; }
    this.stats.parses += 1;
    const data = /\.bib$/i.test(rel) ? { keys: [...text.matchAll(/^\s*@(?!comment|string|preamble)[a-zA-Z]+\s*[{(]\s*([^,\s{}()]+)\s*,/gim)].map((m) => m[1]) } : scanTex(text);
    return this.put(`f:${rel}`, v, data);
  }

  /** The file a \input, \usepackage or \documentclass names, seen from a file of a paper; null outside the repository. */
  loaded(root, from, kind, name) {
    const ext = `.${kind}`;
    const base = kind === 'tex' ? (path.extname(name) ? name : `${name}.tex`) : name.endsWith(ext) ? name : `${name}${ext}`;
    const main = path.dirname(this.abs(root));
    const here = path.dirname(this.abs(from));
    for (const d of kind === 'tex' ? [main, here, this.repo] : [here, main, this.repo]) {
      const f = path.resolve(d, base);
      if (f.startsWith(this.repo + path.sep) && stamp(f)) return this.rel(f);
      if (kind === 'tex' && path.extname(name) && f.startsWith(this.repo + path.sep) && stamp(`${f}.tex`)) return this.rel(`${f}.tex`);
    }
    return null;
  }

  /** The files of a paper: its root, then everything it loads, in loading order. */
  filesOf(root) {
    const out = new Set();
    const go = (rel) => {
      if (out.has(rel) || out.size > 2000) return;
      const i = this.info(rel);
      if (!i) return;
      out.add(rel);
      for (const e of i.events || []) if (e[0] === 'l') { const f = this.loaded(root, rel, e[2], e[3]); if (f) go(f); }
    };
    go(root);
    return out;
  }

  // ---- the whole repository

  /** Every paper and its files. Made once; afterwards only changed files are looked at. */
  async papers() {
    while (this.graph && this.stale.size) this.refresh();
    if (this.graph) return this.graph;
    if (!this.scanning) {
      this.scanning = (async () => {
        this.stats.scans += 1;
        for (let go = true; go;) {
          this.stale.clear();
          const list = await repoFiles(this.repo, { exts: ['.tex'], max: 5000 });
          for (let i = 0; i < list.length; i += 1) {
            this.info(this.rel(list[i]));
            if (i % BATCH === BATCH - 1) await new Promise((r) => setImmediate(r));
          }
          this.known = new Set(list.map((f) => this.rel(f)));
          go = this.stale.size > 0;
        }
        this.graph = this.graphOf(this.known);
        return this.graph;
      })().finally(() => { this.scanning = null; });
    }
    return this.scanning;
  }

  graphOf(rels) {
    const roots = [...rels].filter((r) => (this.info(r) || {}).root).sort();
    return { roots, files: new Map(roots.map((r) => [r, this.filesOf(r)])) };
  }

  /** Changed files: only they are read, and only the papers they belong to are walked again. */
  refresh() {
    const rels = [...this.stale];
    this.stale.clear();
    const g = this.graph;
    let all = false;
    for (const rel of rels) {
      if (/\.(?:tex|sty|cls)$/i.test(rel)) {
        const i = this.info(rel);
        if (i && /\.tex$/i.test(rel)) { if (!this.known.has(rel)) { this.known.add(rel); all = true; } } else if (this.known.delete(rel) || !i) all = true;
        const isRoot = g.roots.includes(rel);
        if (/\.tex$/i.test(rel) && !!(i && i.root) !== isRoot) {
          if (isRoot) { g.roots = g.roots.filter((r) => r !== rel); g.files.delete(rel); } else { g.roots = [...g.roots, rel].sort(); g.files.set(rel, new Set()); }
        }
        for (const r of g.roots) if (!g.files.get(r).size || g.files.get(r).has(rel)) g.files.set(r, this.filesOf(r));
      } else if (!path.extname(rel) && !stamp(this.abs(rel))) { this.graph = null; return; } // a folder came or went
    }
    // A file that appeared or went may be one another names.
    if (all) for (const r of g.roots) g.files.set(r, this.filesOf(r));
  }

  /** Files changed (the watcher): refreshed when asked for, or when the user is idle. */
  changed(rels) {
    let any = false;
    for (const r of rels) if (/\.(?:tex|sty|cls|bib)$/i.test(r) || !path.extname(r)) { this.stale.add(r); any = true; if (this.during) this.during.add(r); }
    if (any && this.background && !this.refreshing) {
      this.refreshing = true;
      this.later(async () => { try { await this.turn(); if (this.graph) this.refresh(); } finally { this.refreshing = false; } }, IDLE_MS);
    }
  }

  /** A build of a paper finished: its numbers and places in the PDF are looked up again. */
  built(root) {
    for (const k of [...this.entries.keys()]) if (k.startsWith(`r:${root}\n`)) { this.entries.delete(k); this.dirty = true; }
    if (this.background && this.paperOf) this.later(async () => { await this.turn(); const p = this.paperOf(root); if (p) this.aux(p); }, IDLE_MS);
  }

  /** Wait until background work may go on. */
  async turn() {
    let waited = false;
    while (!this.closed && (!this.idle() || this.building())) {
      if (!waited) { waited = true; this.stats.pauses += 1; }
      await new Promise((r) => { const id = setTimeout(() => { this.timers.delete(id); r(); }, this.pollMs); id.unref?.(); this.timers.add(id); });
    }
    if (this.closed) throw new Error('closed');
  }

  /** The whole index again, in batches while idle; it replaces the current one when complete. */
  async rebuild() {
    if (this.rebuilding || this.closed) return;
    this.rebuilding = true;
    this.during = new Set();
    try {
      await this.turn();
      const list = await repoFiles(this.repo, { exts: ['.tex'], max: 5000 });
      const next = new TexIndex.Draft(this);
      for (let i = 0; i < list.length; i += 1) {
        if (i % BATCH === 0) await this.turn();
        next.info(this.rel(list[i]));
      }
      const rels = new Set(list.map((f) => this.rel(f)));
      const roots = [...rels].filter((r) => (next.info(r) || {}).root).sort();
      const files = new Map();
      for (const r of roots) { await this.turn(); files.set(r, next.filesOf(r)); }
      // Changed while this ran: looked at again before it is used.
      const again = [...this.during];
      for (const [k, e] of next.entries) this.entries.set(k, e);
      const loaded = new Set([...files.values()].flatMap((s) => [...s]));
      for (const k of [...this.entries.keys()]) if (k.startsWith('f:') && !/\.bib$/i.test(k) && !rels.has(k.slice(2)) && !loaded.has(k.slice(2))) this.entries.delete(k);
      const isRoot = new Set(roots);
      for (const k of [...this.entries.keys()]) if ((k.startsWith('a:') || k.startsWith('r:')) && !isRoot.has(k.slice(2).split('\n')[0])) this.entries.delete(k);
      this.known = rels;
      this.graph = { roots, files };
      for (const r of again) this.stale.add(r);
      this.refresh();
      this.stats.rebuilds += 1;
      this.dirty = true;
      this.save();
    } finally {
      this.rebuilding = false;
      this.during = null;
      if (this.background) this.later(() => this.rebuild(), this.rebuildMs);
    }
  }

  // ---- questions

  /**
   * The papers a file belongs to: { roots, by }. An explicit `% !TeX root`
   * alone; else every paper that loads it (also as its last build saw it).
   * deps(rel): roots of opened papers whose build read the file.
   */
  async rootsOf(rel, { deps = () => [] } = {}) {
    const i = this.info(rel);
    if (!i || !i.events) return { roots: [], by: null };
    if (i.root) return { roots: [rel], by: 'self' };
    if (i.magic) {
      const f = path.resolve(path.dirname(this.abs(rel)), i.magic);
      for (const c of [f, `${f}.tex`]) if (c.startsWith(this.repo + path.sep) && stamp(c)) return { roots: [this.rel(c)], by: 'magic' };
    }
    const g = await this.papers();
    const roots = g.roots.filter((r) => g.files.get(r).has(rel));
    for (const r of deps(rel)) if (!roots.includes(r)) roots.push(r);
    return { roots, by: roots.length ? 'graph' : null };
  }

  /** The macros of a paper, where a file's lines are ({ file, start, end }) or in general. */
  macros(root, at = null) {
    const files = new Set();
    const r = macrosOf(root, {
      visit: (rel) => { const i = this.info(rel); if (i) files.add(rel); return i; },
      load: (from, kind, name) => this.loaded(root, from, kind, name),
    }, at && { id: at.file, start: at.start, end: at.end });
    return { ...r, files: [...files], version: hash(JSON.stringify([r.defs, r.packages])) };
  }

  /** Labels and citation keys of a paper's sources, for what its build doesn't know: { labels: { key: [file, line] }, cites }. */
  keys(root) {
    const labels = {};
    const cites = {};
    for (const rel of this.filesOf(root)) {
      const i = this.info(rel);
      for (const [k, line] of i.labels || []) if (!(k in labels)) labels[k] = [rel, line];
      for (const [k, line] of i.items || []) if (!(k in cites)) cites[k] = [rel, line];
      for (const b of i.bibs || []) {
        const f = [path.dirname(this.abs(root)), path.dirname(this.abs(rel))].map((d) => path.resolve(d, b)).find((x) => x.startsWith(this.repo + path.sep) && stamp(x));
        const bib = f && this.info(this.rel(f));
        for (const k of (bib && bib.keys) || []) if (!(k in cites)) cites[k] = [this.rel(f), 0];
      }
    }
    return { labels, cites };
  }

  /** The numbers of a paper's build: { labels, cites, version }. p: { root, auxDir, jobname }. */
  aux(p) {
    const key = `a:${p.root}`;
    const main = path.join(p.auxDir, `${p.jobname}.aux`);
    const e = this.entries.get(key);
    const vOf = (files) => files.map((f) => `${f}=${stamp(f)}`).join('|');
    if (e && e.data.files[0] === main && e.v === vOf(e.data.files)) { e.at = Date.now(); return e.data; }
    const files = [];
    const texts = [];
    const read = (f) => {
      if (files.includes(f) || files.length > 200) return;
      files.push(f);
      let t;
      try { t = fs.readFileSync(f, 'utf8'); } catch { return; }
      texts.push(t);
      for (const m of t.matchAll(/\\@input\{([^}]+)\}/g)) read(path.resolve(p.auxDir, m[1]));
    };
    read(main);
    const v = vOf(files);
    const { labels, cites } = parseAux(texts.join('\n'));
    return this.put(key, v, { files, labels, cites, version: hash(JSON.stringify([labels, cites])) });
  }

  /**
   * The first of the repository's papers (in order, `skip` left out) that has
   * each name: { labels: { key: root }, cites, macros }. From the sources
   * alone; no paper is opened for it.
   */
  async find({ labels = [], cites = [], macros = [], skip = [] }) {
    const g = await this.papers();
    const out = { labels: {}, cites: {}, macros: {} };
    const left = { labels: new Set(labels), cites: new Set(cites), macros: new Set(macros) };
    const seen = new Set(skip);
    for (const root of g.roots) {
      if (seen.has(root)) continue;
      if (left.labels.size || left.cites.size) {
        const k = this.keys(root);
        for (const what of ['labels', 'cites']) for (const x of [...left[what]]) if (Object.hasOwn(k[what], x)) { out[what][x] = root; left[what].delete(x); }
      }
      if (left.macros.size) for (const d of this.macros(root).defs) if (left.macros.delete(d.name)) out.macros[d.name] = root;
      if (!left.labels.size && !left.cites.size && !left.macros.size) break;
    }
    return out;
  }

  /**
   * A reference's place (texrefpreview.js refPreview), kept while its source
   * file, the build and the PDF are the same. make() → the preview.
   */
  async place(p, kind, key, make) {
    const k = `r:${p.root}\n${kind}\n${key}`;
    const base = `${p.pdfVersion()}|${this.aux(p).version}`;
    const e = this.entries.get(k);
    if (e && e.data.source && e.v === `${base}|${stamp(this.abs(e.data.source.file))}`) { e.at = Date.now(); return e.data; }
    if (this.asking.has(k)) return this.asking.get(k);
    const job = (async () => {
      this.stats.regions += 1;
      const r = await make();
      if (r && r.found && r.source) this.put(k, `${base}|${stamp(this.abs(r.source.file))}`, r);
      else if (this.entries.delete(k)) this.dirty = true;
      return r;
    })().finally(() => this.asking.delete(k));
    this.asking.set(k, job);
    return job;
  }

  close() {
    if (this.closed) return;
    this.save();
    this.closed = true;
    live.delete(this);
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
  }
}

/** A rebuild's own entries: read apart from the index in use, taking what is still valid there. */
TexIndex.Draft = class {
  constructor(ix) { this.ix = ix; this.repo = ix.repo; this.entries = new Map(); this.stats = ix.stats; }

  abs(rel) { return this.ix.abs(rel); }

  rel(abs) { return this.ix.rel(abs); }

  get(key, v) {
    const own = this.entries.get(key);
    if (own) return own.v === v ? own.data : null;
    const e = this.ix.entries.get(key);
    if (!e || e.v !== v) return null;
    this.entries.set(key, e);
    return e.data;
  }

  put(key, v, data) { this.entries.set(key, { v, at: Date.now(), data }); return data; }
};
for (const m of ['info', 'loaded', 'filesOf']) TexIndex.Draft.prototype[m] = TexIndex.prototype[m];

// ---- the server's limit: the size of every repository's cache, kept beside the configuration

function readRegistry(file) { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && typeof j.repos === 'object' && j.repos ? j.repos : {}; } catch { return {}; } }
function record(file, repo, bytes) {
  const repos = readRegistry(file);
  if (repos[repo] === bytes) return;
  repos[repo] = bytes;
  writeJsonAtomic(file, { repos });
}

/** Over the server's limit: the least recently used entries of all repositories go. */
export function pruneServer(registry, limit) {
  const repos = readRegistry(registry);
  const total = () => Object.values(repos).reduce((n, b) => n + b, 0);
  if (total() <= limit) return;
  const open = new Map([...live].filter((x) => x.registry === registry).map((x) => [x.repo, x]));
  const all = [];
  const caches = new Map();
  for (const repo of Object.keys(repos)) {
    let ix = open.get(repo);
    if (!ix) {
      const file = path.join(repo, LOCAL_DIR, FILE);
      if (!fs.existsSync(file)) { delete repos[repo]; continue; } // cleared
      ix = Object.assign(Object.create(TexIndex.prototype), { repo, file, registry, entries: new Map() });
      ix.load();
    }
    caches.set(repo, ix);
    let n = 0;
    for (const [k, e] of ix.entries) { n += sizeOf(k, e); all.push([ix, k, e]); }
    repos[repo] = n;
  }
  let sum = total();
  const touched = new Set();
  all.sort((a, b) => a[2].at - b[2].at);
  for (const [ix, k, e] of all) {
    if (sum <= limit) break;
    ix.entries.delete(k);
    sum -= e.bytes;
    repos[ix.repo] -= e.bytes;
    touched.add(ix);
  }
  writeJsonAtomic(registry, { repos });
  for (const ix of touched) ix.write(repos[ix.repo]);
}
