// The undo history on disk (undo.js), in .webaitex-local/undo/:
//   files/<hash of the path>.jsonl   one journal per file: a header, then its
//                                    steps and what happened to them, appended
//   blobs/<sha256>.gz                changes and file texts over INLINE bytes,
//                                    compressed, each stored once
// A step holds its change both ways (textdiff.js) and never a whole file; the
// one whole text per file is its latest (the tip), needed to tell what
// changed it while the server was down.
//
// Limits, by what the files really take: one repository, and all of this
// server's repositories together (the sizes are listed in the configuration
// folder). Over a repository's limit its own oldest steps go, over the
// server's the oldest anywhere; always whole steps, from the far end.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { LOCAL_DIR } from './basics.js';
import { CONFIG_DIR, writeJsonAtomic } from './config.js';

const env = (name, dflt) => { const n = Number(process.env[name]); return n > 0 ? n : dflt; };
/** Proposed defaults (update38): 100 MiB per repository, 1 GiB on the server. */
export const limits = { repo: env('WEBAITEX_UNDO_REPO_BYTES', 100 * 1024 ** 2), server: env('WEBAITEX_UNDO_SERVER_BYTES', 1024 ** 3) };
const INLINE = 400;
const TIP_NOW = 64 * 1024; // a smaller tip is written with its step, a larger one after a pause
const TIP_MS = 2000;

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const USAGE = path.join(CONFIG_DIR, 'undo-usage.json');

// ---------------------------------------------------------------------------
// Every repository with a history on this server.

const stores = new Map(); // repo -> HistoryStore (loaded)
let usage = null; // repo -> bytes
function usageMap() {
  if (!usage) {
    usage = new Map();
    try { for (const [r, n] of Object.entries(JSON.parse(fs.readFileSync(USAGE, 'utf8')))) if (Number.isFinite(n)) usage.set(r, n); } catch { /* none yet */ }
  }
  return usage;
}
let usageTimer = null;
function setUsage(repo, bytes) {
  const u = usageMap();
  if (u.get(repo) === bytes) return;
  if (bytes) u.set(repo, bytes); else u.delete(repo);
  if (usageTimer) return;
  usageTimer = setTimeout(() => { usageTimer = null; try { writeJsonAtomic(USAGE, Object.fromEntries(usageMap())); } catch (e) { console.warn(`WebAiTeX: ${USAGE}: ${e.message}`); } }, 500);
  usageTimer.unref();
}
export const serverUsage = () => [...usageMap().values()].reduce((n, b) => n + b, 0);

export function storeOf(repo) {
  let s = stores.get(repo);
  if (!s) { s = new HistoryStore(repo); stores.set(repo, s); }
  return s;
}
export function dropStore(repo) {
  const s = stores.get(repo);
  if (s) s.close();
  stores.delete(repo);
  setUsage(repo, 0);
}

export class HistoryStore {
  constructor(repo) {
    this.repo = repo;
    this.dir = path.join(repo, LOCAL_DIR, 'undo');
    this.files = new Map(); // rel -> { rel, done: [step], undone: [step], tip: blob | null, size: journal bytes, tipTimer }
    this.blobs = new Map(); // hash -> { n: references, size }
    this.bytes = 0;
    this.onEvict = null; // (rel): steps of a file went
    this.ready = this.load();
    this.turn = this.ready; // what writes steps and texts runs one after another
  }

  queued(fn) { const run = this.turn.then(fn); this.turn = run.catch(() => {}); return run; }

  journal(rel) { return path.join(this.dir, 'files', `${sha(rel).slice(0, 32)}.jsonl`); }
  blobFile(h) { return path.join(this.dir, 'blobs', `${h}.gz`); }

  async load() {
    let names = [];
    try { names = await fsp.readdir(path.join(this.dir, 'files')); } catch { /* none yet */ }
    const sizes = new Map();
    try { for (const n of await fsp.readdir(path.join(this.dir, 'blobs'))) sizes.set(n.replace(/\.gz$/, ''), (await fsp.stat(path.join(this.dir, 'blobs', n))).size); } catch { /* none yet */ }
    for (const n of names) {
      const file = path.join(this.dir, 'files', n);
      const text = await fsp.readFile(file, 'utf8').catch(() => '');
      let f = null;
      let broken = false;
      for (const line of text.split('\n')) {
        if (!line) continue;
        let op;
        try { op = JSON.parse(line); } catch { broken = true; break; } // cut short by a crash: the rest is lost
        if (!f) { if (op.v !== 1 || typeof op.path !== 'string') break; f = { rel: op.path, done: [], undone: [], tip: null, size: 0, tipTimer: null }; continue; }
        if (op.s) { f.done.push(op.s); f.undone = []; } else if (op.j) f.done[f.done.length - 1] = op.j;
        else if (op.x) f.done.pop();
        else if (op.u && f.done.length) { f.undone.push({ ...f.done.pop(), closed: true }); } else if (op.r && f.undone.length) f.done.push(f.undone.pop());
        else if (op.e) f.done.splice(0, op.e);
        else if (op.f) f.undone.splice(0, op.f);
        else if (op.t) f.tip = op.t;
      }
      const missing = f && [...f.done, ...f.undone].some((s) => s.b && !sizes.has(s.b));
      if (!f || missing || (!f.done.length && !f.undone.length)) { await fsp.rm(file, { force: true }); continue; }
      if (f.tip && !sizes.has(f.tip)) f.tip = null;
      this.files.set(f.rel, f);
      for (const h of this.refs(f)) { const b = this.blobs.get(h); if (b) b.n += 1; else this.blobs.set(h, { n: 1, size: sizes.get(h) }); }
      f.size = Buffer.byteLength(text);
      if (broken) this.compact(f);
    }
    for (const h of sizes.keys()) if (!this.blobs.has(h)) await fsp.rm(this.blobFile(h), { force: true });
    this.count();
  }

  refs(f) { return [...f.done, ...f.undone].filter((s) => s.b).map((s) => s.b).concat(f.tip ? [f.tip] : []); }

  /** What it takes on disk. */
  count() {
    let n = 0;
    for (const f of this.files.values()) n += f.size;
    for (const b of this.blobs.values()) n += b.size;
    this.bytes = n;
    setUsage(this.repo, n);
    return n;
  }

  hold(h, gz) {
    const b = this.blobs.get(h);
    if (b) { b.n += 1; return; }
    fs.mkdirSync(path.join(this.dir, 'blobs'), { recursive: true });
    const tmp = `${this.blobFile(h)}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, gz, { mode: 0o600 });
    fs.renameSync(tmp, this.blobFile(h));
    this.blobs.set(h, { n: 1, size: gz.length });
  }

  release(h) {
    const b = h && this.blobs.get(h);
    if (!b) return;
    b.n -= 1;
    if (b.n > 0) return;
    this.blobs.delete(h);
    fs.rmSync(this.blobFile(h), { force: true });
  }

  readBlob(h) { return zlib.gunzipSync(fs.readFileSync(this.blobFile(h))).toString('utf8'); }

  file(rel) {
    let f = this.files.get(rel);
    if (!f) { f = { rel, done: [], undone: [], tip: null, size: 0, tipTimer: null }; this.files.set(rel, f); }
    return f;
  }

  append(f, op) {
    const file = this.journal(f.rel);
    let line = `${JSON.stringify(op)}\n`;
    if (!f.size) { fs.mkdirSync(path.dirname(file), { recursive: true }); line = `${JSON.stringify({ v: 1, path: f.rel })}\n${line}`; }
    fs.appendFileSync(file, line, { mode: 0o600 });
    f.size += Buffer.byteLength(line);
    // Steps undone for good, replaced or evicted: written anew once they are most of it.
    if (f.size > 64 * 1024 && f.size > 3 * this.live(f)) this.compact(f);
  }

  live(f) { return Buffer.byteLength(this.journalText(f)); }

  journalText(f) {
    const ops = [{ v: 1, path: f.rel }, ...f.done.map((s) => ({ s })), ...f.undone.slice().reverse().map((s) => ({ s })), ...f.undone.map(() => ({ u: 1 })), ...(f.tip ? [{ t: f.tip }] : [])];
    return ops.map((o) => `${JSON.stringify(o)}\n`).join('');
  }

  compact(f) {
    const text = this.journalText(f);
    const file = this.journal(f.rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
    f.size = Buffer.byteLength(text);
  }

  /** A step's change, in the text before it. */
  hunks(step) { return step.b ? JSON.parse(this.readBlob(step.b)) : step.d || []; }

  /**
   * Add a step (join: it replaces the top one, which it continues). `text`:
   * the file's text after it. False: it has no room, even with every other
   * step gone, and nothing is stored.
   */
  push(rel, step, hunks, text, opts = {}) { return this.queued(() => this.add(rel, step, hunks, text, opts)); }

  async add(rel, step, hunks, text, { join = false }) {
    const json = JSON.stringify(hunks);
    const s = { ...step };
    let gz = null;
    if (json.length <= INLINE) s.d = hunks;
    else { s.b = sha(json); gz = this.blobs.has(s.b) ? null : zlib.gzipSync(json); }
    const need = (gz ? gz.length : 0) + JSON.stringify(s).length + 200;
    const old = join ? this.file(rel).done.at(-1) : null;
    // (A little stays free for what undoing and redoing write.)
    if (!await this.room(need, { keep: old, spare: Math.min(4096, limits.repo / 50) })) return false;
    const f = this.file(rel); // (making room may have taken its older steps)
    if (s.b) this.hold(s.b, gz || zlib.gzipSync(json));
    if (join) { f.done[f.done.length - 1] = s; if (old) this.release(old.b); } else {
      for (const u of f.undone) this.release(u.b);
      f.undone = [];
      f.done.push(s);
    }
    this.append(f, join ? { j: s } : { s });
    await this.setTip(f, text);
    this.count();
    return true;
  }

  /** The top step comes to nothing (the agent wrote back what was there). */
  dropTop(rel) {
    const f = this.file(rel);
    const s = f.done.pop();
    if (s) this.release(s.b);
    this.append(f, { x: 1 });
    this.settle(f);
  }

  /** dir 'undo' | 'redo': the step moves to the other side. */
  move(rel, dir, text) { return this.queued(() => this.swap(rel, dir, text)); }

  async swap(rel, dir, text) {
    await this.room(20, { keep: this.file(rel)[dir === 'undo' ? 'done' : 'undone'].at(-1) });
    const f = this.file(rel);
    if (dir === 'undo') { const s = f.done.pop(); f.undone.push({ ...s, closed: true }); this.append(f, { u: 1 }); } else { f.done.push(f.undone.pop()); this.append(f, { r: 1 }); }
    await this.setTip(f, text, { evict: false }); // (no step is given up for it)
    this.count();
  }

  /** The latest text of a file with steps: for finding, after a restart, what changed it meanwhile. */
  async setTip(f, text, { now = false, evict = true } = {}) {
    clearTimeout(f.tipTimer);
    f.tipTimer = null;
    if (text == null) return;
    if (!now && text.length > TIP_NOW * 4) {
      f.tipText = text;
      f.tipTimer = setTimeout(() => { const t = f.tipText; f.tipText = null; this.queued(async () => { if (this.files.get(f.rel) !== f) return; await this.setTip(f, t, { now: true }); this.count(); }).catch(() => {}); }, TIP_MS);
      f.tipTimer.unref();
      return;
    }
    const h = sha(text);
    if (f.tip === h) return;
    const gz = this.blobs.has(h) ? null : zlib.gzipSync(text);
    // The old one goes first: the file itself has this text, so nothing is lost in between.
    if (f.tip) { this.release(f.tip); f.tip = null; this.count(); }
    if (gz && !await this.room(gz.length + 90, { keep: f.done.at(-1) || f.undone.at(-1) || null, evict })) return;
    if (this.files.get(f.rel) !== f) return;
    this.hold(h, gz || zlib.gzipSync(text));
    f.tip = h;
    this.append(f, { t: h });
  }
  tipText(rel) {
    const f = this.files.get(rel);
    if (!f) return null;
    if (f.tipText != null) return f.tipText;
    if (!f.tip) return null;
    try { return this.readBlob(f.tip); } catch { return null; }
  }

  /** Forget a file's steps (a boundary, or no source file any more). */
  forget(rel) {
    const f = this.files.get(rel);
    if (!f) return;
    clearTimeout(f.tipTimer);
    this.files.delete(rel);
    for (const h of this.refs(f)) this.release(h);
    fs.rmSync(this.journal(rel), { force: true });
    this.count();
  }

  /** A file without steps left needs no journal. */
  settle(f) { if (!f.done.length && !f.undone.length) this.forget(f.rel); else this.count(); }

  /** A file or folder was renamed in WebAiTeX: its steps go with it. */
  renamed(from, to) {
    for (const f of [...this.files.values()]) {
      if (f.rel !== from && !f.rel.startsWith(`${from}/`)) continue;
      const next = to + f.rel.slice(from.length);
      this.forget(next);
      fs.rmSync(this.journal(f.rel), { force: true });
      this.files.delete(f.rel);
      f.rel = next;
      this.files.set(next, f);
      this.compact(f);
    }
    this.count();
  }

  /** The oldest step that may go: { f, side, at }. */
  oldest(keep = null) {
    let best = null;
    for (const f of this.files.values()) {
      const c = f.done.length ? { f, side: 'done', s: f.done[0] } : f.undone.length ? { f, side: 'undone', s: f.undone[0] } : null;
      if (c && c.s !== keep && (!best || c.s.at < best.s.at)) best = c;
    }
    return best;
  }

  evict({ f, side }) {
    const s = f[side].shift();
    this.release(s.b);
    if (!f.done.length && !f.undone.length) this.forget(f.rel);
    else {
      this.append(f, side === 'done' ? { e: 1 } : { f: 1 });
      if (f.size > 2 * this.live(f)) this.compact(f);
    }
    this.count();
    if (this.onEvict) this.onEvict(f.rel);
  }

  /** Make room for `need` more bytes within both limits. */
  async room(need, { keep = null, spare = 0, evict = true } = {}) {
    if (need > limits.repo - spare || need > limits.server) return false;
    while (this.bytes + need > limits.repo - spare) {
      // What only waits to be written anew goes before any step.
      const slack = [...this.files.values()].find((f) => f.size > this.live(f));
      if (slack) { this.compact(slack); this.count(); continue; }
      const o = evict && this.oldest(keep);
      if (!o) return false;
      this.evict(o);
    }
    while (serverUsage() + need > limits.server) {
      for (const repo of [...usageMap().keys()]) {
        if (repo !== this.repo && !fs.existsSync(path.join(repo, LOCAL_DIR, 'undo'))) { setUsage(repo, 0); stores.delete(repo); }
      }
      if (serverUsage() + need <= limits.server) break;
      if (!evict) return false;
      let best = null;
      for (const repo of [...usageMap().keys()]) {
        const st = storeOf(repo);
        await st.ready;
        const o = st.oldest(keep);
        if (o && (!best || o.s.at < best.o.s.at)) best = { st, o };
      }
      if (!best) return false;
      best.st.evict(best.o);
    }
    return true;
  }

  close() { for (const f of this.files.values()) clearTimeout(f.tipTimer); }
}
