// Undo and redo kept by the server (update38): one timeline per source file,
// with a person's edits, the agents' and any other program's in the order they
// happened, for every device and across restarts. Undo always takes back the
// newest step, whoever made it.
//
// Where a change comes from:
//  - Saves, rejected review changes, Replace All … go through write() / own():
//    a person's. The browser sends its step boundaries with the save.
//  - Everything else is seen on the disk (the repository's watcher, touched())
//    and compared with the text known before. An agent's own editing tools
//    name the file in their tool calls; its shell commands (and tools that may
//    write anything) claim what changes while they run. Several that may have
//    written it: unclear. None: an outside program.
// An agent's changes to a file in one turn are one step until another step
// lands on it; unclear and outside changes are a step each.
//
// To compare, the text of every source file is kept in memory, compressed;
// the steps themselves are on disk (undostore.js).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { EventEmitter } from 'node:events';
import { HttpError } from './basics.js';
import { relPath, writeText } from './files.js';
import { repoFiles } from './fileindex.js';
import { fileKind, buildRecords } from './filekind.js';
import { looksBinary, nameKind } from '../shared/filekind.js';
import { detectEncoding, decodeBuffer } from './encoding.js';
import { ownWrite, isOwnWrite } from './ownwrites.js';
import { storeOf, dropStore, limits } from './undostore.js';
import { textDiff, trimmed, applyHunks, invertHunks, rebaseSteps } from './textdiff.js';

export const MAX_BYTES = 20 * 1024 * 1024; // the editing limit (files.js)
const QUIET_MS = 40; // a file being written is read once it has been quiet this long
const GRACE_MS = 400; // a change is seen this much after the tool that made it ended, at most
const GONE_MS = 400; // a file replaced by delete and create is not a deleted file
const EARLY_MS = 250; // … and its start may be read that much after the change
const KEEP_CLAIMS_MS = 60_000;
const MEMORY = 256e6; // the compressed texts of all repositories; files beyond it start their history with their next change
const RECENT = 200;

export const textHash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 20);
const lf = (s) => (s.includes('\r') ? s.replace(/\r\n?/g, '\n') : s);
const allCrlf = (s) => !/(^|[^\r])\n|\r(?!\n)/.test(s);

let memory = 0;
const hot = new Map(); // the latest texts, uncompressed: record -> text
let hotSize = 0;
function setText(rec, text) {
  memory -= rec.z ? rec.z.length : 0;
  rec.z = text == null ? null : zlib.gzipSync(text, { level: 1 });
  memory += rec.z ? rec.z.length : 0;
  rec.blind = false;
  rec.hash = text == null ? null : textHash(text);
  heat(rec, text);
}
function heat(rec, text) {
  if (hot.has(rec)) { hotSize -= hot.get(rec).length; hot.delete(rec); }
  if (text == null) return;
  hot.set(rec, text);
  hotSize += text.length;
  while (hotSize > 32e6 && hot.size > 1) { const [k, v] = hot.entries().next().value; hot.delete(k); hotSize -= v.length; }
}
function textOf(rec) {
  if (rec.z == null) return null;
  const t = hot.get(rec) ?? zlib.gunzipSync(rec.z).toString('utf8');
  heat(rec, t);
  return t;
}

const forgetText = (rec) => { memory -= rec.z ? rec.z.length : 0; rec.z = null; heat(rec, null); };

export class UndoHistory extends EventEmitter {
  constructor(repo) {
    super();
    this.repo = repo;
    this.real = repo;
    try { this.real = fs.realpathSync(repo); } catch { /* as given */ }
    this.store = storeOf(repo);
    this.store.onEvict = (rel) => this.changed(rel);
    this.files = new Map(); // rel -> { rel, z, hash, mtimeMs, size, enc, recent: [{ from, to, hunks }] }
    this.locks = new Map();
    this.claims = []; // { task: { id, agent, session, title }, id, files: Set | null (any), from, to }
    this.pending = new Map(); // rel -> when its change was first seen
    this.complete = false; // every source file's text is known: one that appears is new
    this.scanning = null;
  }

  /** One thing at a time per file. */
  lock(rel, fn) {
    const prev = this.locks.get(rel) || Promise.resolve();
    const run = prev.then(fn);
    const tail = run.catch(() => {});
    this.locks.set(rel, tail);
    tail.then(() => { if (this.locks.get(rel) === tail) this.locks.delete(rel); });
    return run;
  }

  abs(rel) { return path.join(this.repo, rel); }

  /** What a page shows: how many steps either way, and the version (its text's hash). */
  state(rel) {
    const f = this.store.files.get(rel);
    return { undo: f ? f.done.length : 0, redo: f ? f.undone.length : 0 };
  }
  changed(rel, extra = {}) { this.emit('changed', { path: rel, ...this.state(rel), ...extra }); }

  // -------------------------------------------------------------------------
  // What is on the disk.

  /** The state of every source file, read or checked again; what changed since becomes steps. */
  scan() {
    if (this.scanning) return this.scanning;
    this.scanning = this.scanNow().finally(() => { this.scanning = null; });
    return this.scanning;
  }
  async scanNow() {
    await this.store.ready;
    const list = await repoFiles(this.repo, { max: 20000 });
    const records = await buildRecords(this.repo);
    const seen = new Set();
    const queue = [];
    for (const f of list) {
      if (nameKind(f) !== 'source') continue;
      const rel = relPath(this.repo, f);
      seen.add(rel);
      queue.push(rel);
    }
    for (const rel of [...this.files.keys(), ...this.store.files.keys()]) if (!seen.has(rel)) { seen.add(rel); queue.push(rel); }
    const worker = async () => {
      while (queue.length) { const rel = queue.pop(); await this.lock(rel, () => this.sync(rel, { records, scan: true })).catch((e) => console.warn(`WebAiTeX: undo history: ${rel}: ${e.message}`)); }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    this.complete = list.length < 20000;
  }

  /** The watcher saw something happen to a path (a file, or a folder that came or went). */
  touched(rel) {
    if (nameKind(rel) !== 'source') return;
    const at = this.pending.get(rel);
    if (at) { clearTimeout(at.timer); if (Date.now() - at.first > 400) { this.settle(rel, at.first); return; } }
    const first = at ? at.first : Date.now();
    this.pending.set(rel, { first, timer: setTimeout(() => this.settle(rel, first), QUIET_MS) });
  }
  settle(rel, at) {
    this.pending.delete(rel);
    this.lock(rel, () => this.sync(rel, { at })).catch((e) => console.warn(`WebAiTeX: undo history: ${rel}: ${e.message}`));
  }

  /**
   * Compare a file with what is known of it (under its lock). A difference is
   * recorded as a step of `src`, or of whoever was writing `at` that time.
   */
  async sync(rel, { at = null, src = null, records = null, scan = false, join = false, gone = false } = {}) {
    await this.store.ready;
    const abs = this.abs(rel);
    let rec = this.files.get(rel);
    const st = await fsp.stat(abs).catch(() => null);
    if (!st || !st.isFile()) return this.missing(rel, rec, { at, src, gone, dir: !!st });
    if (rec && rec.z && rec.mtimeMs === st.mtimeMs && rec.size === st.size && !src) return rec;
    if (st.size > MAX_BYTES || await fileKind(this.repo, abs, records) !== 'source') { this.untrack(rel, st.size > MAX_BYTES); return null; }
    const buf = await fsp.readFile(abs).catch(() => null);
    if (!buf) return rec || null;
    if (looksBinary(buf)) { this.untrack(rel); return null; }
    const enc = detectEncoding(buf, { repo: this.repo, rel });
    const text = decodeBuffer(buf, enc);
    let before;
    if (rec) before = rec.blind ? undefined : textOf(rec);
    else {
      rec = { rel, z: null, hash: null, mtimeMs: 0, size: 0, enc, recent: [] };
      before = this.lastText(rel, text);
      if (before === undefined && this.complete) before = null; // it is new
      this.files.set(rel, rec);
    }
    const encBefore = rec.enc;
    Object.assign(rec, { mtimeMs: st.mtimeMs, size: st.size, enc });
    if (before === text) { if (rec.hash == null) setText(rec, text); return rec; }
    if (before === undefined) { if (scan && memory > MEMORY) rec.blind = true; else setText(rec, text); return rec; }
    // Restored from Recently Deleted: as undoing the agent's deletion.
    const top = before == null && this.store.files.get(rel)?.done.at(-1);
    if (top && top.gone === 'after' && top.h0 === textHash(text)) { setText(rec, text); await this.store.move(rel, 'undo', text); this.changed(rel); return rec; }
    const who = src || this.sourceOf(abs, at ?? (scan ? Math.min(Date.now(), st.mtimeMs) : Date.now()));
    // A new file nobody here made as an edit simply starts its history.
    if (before == null && !(who.who === 'agent' || who.kind === 'reject' || this.store.files.has(rel))) { setText(rec, text); return rec; }
    await this.record(rec, before, text, who, { join, enc: encBefore !== enc ? [encBefore, enc] : null });
    return rec;
  }

  /** After a restart: the text its steps led to (null: no file), undefined when it has none. `now`: its text on the disk. */
  lastText(rel, now) {
    const f = this.store.files.get(rel);
    if (!f || (!f.done.length && !f.undone.length)) return undefined;
    const h = f.done.length ? f.done.at(-1).h : f.undone.at(-1).h0;
    if (h == null) return null;
    if (now != null && h === textHash(now)) return now;
    const tip = this.store.tipText(rel);
    if (tip != null && textHash(tip) === h) return tip;
    this.store.forget(rel);
    this.emit('lost', { path: rel, reason: 'unknown' });
    this.changed(rel);
    return undefined;
  }

  /** The file isn't there. An agent's deletion is a step; a person's has the trash, others' just ends there. */
  async missing(rel, rec, { at, src, gone, dir }) {
    if (dir) return null;
    const f = this.store.files.get(rel);
    if (!rec && !f) {
      // A folder that went: its files.
      if (!gone) for (const k of [...this.files.keys()]) if (k.startsWith(`${rel}/`)) this.touched(k);
      return null;
    }
    if (!rec) {
      const text = this.lastText(rel, null);
      if (text === undefined) return null;
      rec = { rel, z: null, hash: null, mtimeMs: 0, size: 0, enc: 'UTF-8', recent: [] };
      if (text != null) setText(rec, text);
      this.files.set(rel, rec);
      return rec;
    }
    if (rec.z == null) { if (rec.blind) this.files.delete(rel); return rec; }
    if (!gone && !src) {
      const seen = at ?? Date.now();
      setTimeout(() => this.lock(rel, () => this.sync(rel, { at: seen, gone: true })).catch(() => {}), GONE_MS).unref();
      return rec || null;
    }
    const who = src || (isOwnWrite(this.abs(rel)) ? { who: 'user', kind: 'file' } : this.sourceOf(this.abs(rel), at ?? Date.now()));
    if ((who.who === 'agent' || who.kind === 'reject')) await this.record(rec, textOf(rec), null, who, {});
    else if (!f) { forgetText(rec); this.files.delete(rel); }
    return rec;
  }

  /** No source file (any more): build output, binary, over the editing limit. */
  untrack(rel, tooLarge = false) {
    const had = this.store.files.has(rel);
    if (this.files.has(rel)) forgetText(this.files.get(rel));
    this.files.delete(rel);
    if (!had) return;
    this.store.forget(rel);
    if (tooLarge) this.emit('lost', { path: rel, reason: 'size' });
    this.changed(rel);
  }
  /** A build recorded what it writes: such files lose the steps they got before. */
  async built() {
    const records = await buildRecords(this.repo);
    for (const rel of new Set([...this.files.keys(), ...this.store.files.keys()])) if (records.has(this.abs(rel))) this.untrack(rel);
  }

  // -------------------------------------------------------------------------
  // Who wrote it.

  /**
   * An agent's tool that writes starts (`running`) or ended: files, the ones
   * it names (absolute), or null when it may write anything.
   */
  claim({ task, id, files = null, running, background = false }) {
    const cur = this.claims.find((c) => c.id === id && c.task.id === task.id);
    files = files && files.map((f) => (this.real !== this.repo && f.startsWith(this.real + path.sep) ? this.repo + f.slice(this.real.length) : f));
    if (running) {
      if (cur) { if (files && cur.files) for (const f of files) cur.files.add(f); return; }
      this.claims.push({ task, id, files: files ? new Set(files) : null, from: Date.now(), to: Infinity, background });
      return;
    }
    if (!cur || cur.to !== Infinity || cur.background) return;
    cur.to = Date.now();
    // What it named, at once: the next change of the file is someone else's.
    if (cur.files) for (const f of [...cur.files]) if (f.startsWith(this.repo + path.sep)) { const rel = relPath(this.repo, f); this.lock(rel, () => this.sync(rel, { at: cur.to })).catch(() => {}).then(() => { if (fs.existsSync(f)) cur.files.delete(f); }); }
    this.trimClaims();
  }
  trimClaims() { const old = Date.now() - KEEP_CLAIMS_MS; this.claims = this.claims.filter((c) => c.to > old); }

  /** The turn ended: nothing is written for it any more, and what the watcher missed is found now. */
  async taskEnded(id) {
    const now = Date.now();
    for (const c of this.claims) if (c.task.id === id && c.to === Infinity) c.to = now;
    await new Promise((r) => { setTimeout(r, 150); });
    await this.scan();
    this.trimClaims();
  }

  /** The agents' tasks whose tools may have written one of these files then: those naming it, else those that may write anything. */
  writers(files, at) {
    const live = this.claims.filter((c) => c.from <= at + EARLY_MS && at <= c.to + GRACE_MS);
    const named = live.filter((c) => c.files && files.some((f) => c.files.has(f)));
    return [...new Map((named.length ? named : live.filter((c) => !c.files)).map((c) => [c.task.id, c.task])).values()];
  }

  sourceOf(abs, at) {
    if (isOwnWrite(abs)) return { who: 'user', kind: 'file' };
    const [t, other] = this.writers([abs], at);
    if (other) return { who: 'unclear' };
    return t ? { who: 'agent', task: t.id, agent: t.agent, session: t.session || null, title: t.title || '' } : { who: 'outside' };
  }

  // -------------------------------------------------------------------------
  // Steps.

  /**
   * A change of a file, before → after (null: there was, or is, no file).
   * An agent's joins its step on top; join: a person's does too (one save
   * went out in the middle of a run of typing).
   */
  async record(rec, before, after, src, { join = false, enc = null, hunks = null } = {}) {
    const { rel } = rec;
    const f = this.store.files.get(rel);
    const top = f && f.done.at(-1);
    const joins = !!top && !f.undone.length && !top.closed
      && (src.who === 'agent' ? top.who === 'agent' && top.task === src.task : join && top.who === 'user' && src.who === 'user' && top.client === src.client && !top.kind && !src.kind);
    const own = hunks || (before == null ? [[0, '', after]] : after == null ? [[0, before, '']] : textDiff(before, after));
    rec.recent.push({ from: rec.hash, to: after == null ? null : textHash(after), hunks: own });
    if (rec.recent.length > RECENT) rec.recent.shift();
    setText(rec, after);
    const now = Date.now();
    let from = before;
    let step = { id: crypto.randomBytes(6).toString('hex'), at: now, ...src };
    let change = own;
    if (joins) {
      from = top.gone === 'before' ? null : applyHunks(before ?? '', invertHunks(this.store.hunks(top)));
      step = { ...top, end: now };
      delete step.b; delete step.d; delete step.gone;
      change = from == null ? [[0, '', after || '']] : after == null ? [[0, from, '']] : textDiff(from, after);
      if (from === after) { this.store.dropTop(rel); this.changed(rel); return null; }
      if (enc || top.enc) step.enc = [top.enc ? top.enc[0] : enc[0], enc ? enc[1] : top.enc[1]];
    } else if (enc) step.enc = enc;
    if (from == null) step.gone = 'before'; else if (after == null) step.gone = 'after';
    step.h0 = from == null ? null : textHash(from);
    step.h = rec.hash;
    const kept = await this.store.push(rel, step, change, after, { join: joins });
    if (!kept) {
      // Too large to keep: Undo stops here, and what lies before it can't be reached.
      this.store.forget(rel);
      this.emit('lost', { path: rel, reason: 'room', limit: Math.min(limits.repo, limits.server) });
    }
    this.changed(rel);
    return kept ? step : null;
  }

  /** The text a page has (its version's hash), from the latest one back; null: not known any more. */
  textAt(rec, hash) {
    let text = textOf(rec);
    if (rec.hash === hash) return text;
    if (text == null) return null;
    for (let i = rec.recent.length - 1; i >= 0; i -= 1) {
      const r = rec.recent[i];
      if (r.from == null) return null;
      text = applyHunks(text, invertHunks(r.hunks));
      if (text == null) return null;
      if (r.from === hash) return text;
    }
    // Before the restart: along the steps.
    const f = this.store.files.get(rec.rel);
    if (rec.recent.length || !f) return null;
    for (let i = f.done.length - 1; i >= Math.max(0, f.done.length - 50); i -= 1) {
      const s = f.done[i];
      if (s.gone) return null;
      text = applyHunks(text, invertHunks(this.store.hunks(s)));
      if (text == null) return null;
      if (s.h0 === hash) return text;
    }
    return null;
  }

  /**
   * A page's save. rev: the version it edited; steps: [{ c: [[pos, length,
   * text]] }] one after another from there, giving `text`. Changed meanwhile
   * by someone else: both are kept when their edits don't meet, else 409 and
   * nothing is written. join: the first step goes on with the one before.
   */
  save(abs, text, opts = {}) {
    const rel = relPath(this.repo, abs);
    return this.lock(rel, () => this.again(() => this.saveNow(rel, abs, text, opts)));
  }

  /** Written by someone else between the look at the file and the write: looked at again. */
  async again(fn) {
    for (let i = 0; ; i += 1) {
      try { return await fn(); } catch (e) { if (i > 3 || e.status !== 409 || !e.extra || !e.extra.mtimeMs || e.extra.conflict) throw e; }
    }
  }

  async saveNow(rel, abs, text, { rev = null, steps = null, client = null, join = false, expectedMtime, ...opts }) {
      const rec = await this.sync(rel);
      const tip = rec ? textOf(rec) : null;
      let expected = expectedMtime;
      let list = null; // the steps' changes, as they are applied to `tip`
      let out = text;
      let merged = false;
      if (rec && tip != null && rev) {
        const base = rev === rec.hash ? tip : this.textAt(rec, rev);
        if (base == null) throw new HttpError(409, 'The file changed on disk', { mtimeMs: rec.mtimeMs, conflict: true });
        list = this.pageSteps(base, text, steps);
        if (base !== tip) {
          const over = textDiff(base, tip);
          const moved = rebaseSteps(list, over) || rebaseSteps([list.length === 1 ? list[0] : textDiff(base, list.reduce(applyHunks, base))], over);
          if (!moved) throw new HttpError(409, 'The file changed on disk', { mtimeMs: rec.mtimeMs, conflict: true });
          list = moved;
          merged = true;
        }
        out = list.reduce(applyHunks, tip);
        expected = rec.mtimeMs;
      } else if (tip != null) out = this.withEndings(tip, text);
      // Typed and taken back again: steps, but nothing to write.
      const same = merged === false && rec && out === tip && (list || []).length > 0 && (!opts.encoding || opts.encoding === rec.enc);
      const r = same ? { mtimeMs: rec.mtimeMs, encoding: rec.enc } : await writeText(this.repo, abs, out, { ...opts, expectedMtime: expected });
      const written = typeof r.text === 'string' ? r.text : out;
      const src = { who: 'user', client };
      if (!rec || tip == null) await this.sync(rel, { src });
      else {
        Object.assign(rec, { mtimeMs: r.mtimeMs, enc: r.encoding });
        rec.size = (await fsp.stat(abs)).size;
        let cur = tip;
        for (const [i, h] of (list || [textDiff(tip, out)]).entries()) {
          if (!h.length) continue;
          const next = applyHunks(cur, h);
          await this.record(rec, cur, next, src, { join: join && i === 0, hunks: h });
          cur = next;
        }
        if (written !== cur) await this.record(rec, cur, written, src, { join: true });
      }
      const now = this.files.get(rel);
      const back = merged || lf(written) !== lf(text) ? { text: written } : {};
      return { mtimeMs: r.mtimeMs, encoding: r.encoding, rev: now ? now.hash : null, history: this.state(rel), ...back };
  }

  /** The file's own line ends: the editor's text has \n only. */
  withEndings(tip, text) { return tip.includes('\r\n') && !text.includes('\r') && allCrlf(tip) ? text.replace(/\n/g, '\r\n') : text; }

  /** A page's steps as changes of the file's text; one whole change when they don't add up to `text`. */
  pageSteps(base, text, steps) {
    const flat = lf(base);
    const plain = flat === base;
    const list = [];
    let cur = flat;
    let ok = Array.isArray(steps) && steps.length > 0 && steps.length <= 10000;
    for (const s of ok ? steps : []) {
      const hunks = [];
      let end = 0;
      for (const c of Array.isArray(s && s.c) ? s.c : [null]) {
        if (!Array.isArray(c) || !Number.isInteger(c[0]) || !Number.isInteger(c[1]) || typeof c[2] !== 'string' || c[0] < end || c[1] < 0 || c[0] + c[1] > cur.length) { ok = false; break; }
        end = c[0] + c[1];
        const del = cur.slice(c[0], end);
        if (del !== c[2]) hunks.push(trimmed(c[0], del, c[2]));
      }
      if (!ok) break;
      const next = applyHunks(cur, hunks);
      if (hunks.length) list.push(plain ? hunks : textDiff(this.withEndings(base, cur), this.withEndings(base, next)));
      cur = next;
    }
    if (ok && cur === text && (plain || allCrlf(base))) return list;
    return [textDiff(base, this.withEndings(base, text))].filter((h) => h.length);
  }

  /**
   * Something the server itself does to files for a person (a rejected
   * change, Replace All, a file restored): fn() writes, and what changed is
   * one step of that person per file.
   */
  own(rel, src, fn) {
    return this.lock(rel, async () => {
      await this.sync(rel);
      const r = await fn();
      await this.sync(rel, { src: { who: 'user', ...(typeof src === 'function' ? src(r) : src) } });
      return r;
    });
  }

  // -------------------------------------------------------------------------
  // Undo and redo.

  /** One step of one file. */
  step(rel, dir) {
    return this.lock(rel, () => this.again(async () => {
      await this.sync(rel, { gone: true });
      const f = this.store.files.get(rel);
      const s = f && (dir === 'undo' ? f.done : f.undone).at(-1);
      if (!s) throw new HttpError(409, dir === 'undo' ? 'Nothing to undo' : 'Nothing to redo', { nothing: true, history: this.state(rel) });
      const r = await this.apply(rel, dir, s);
      const others = s.who === 'agent' ? this.turnFiles(s.task, dir, rel) : { ready: [], changed: [] };
      return { ...r, who: s.who, agent: s.agent || null, task: s.task || null, others: others.ready };
    }));
  }

  /** The other files an agent's turn changed, not undone (or redone) yet: at the top of their timeline, or changed again since. */
  turnFiles(task, dir, except = null) {
    const ready = [];
    const changed = [];
    for (const f of this.store.files.values()) {
      if (f.rel === except) continue;
      const list = dir === 'undo' ? f.done : f.undone;
      const n = list.filter((s) => s.task === task).length;
      if (n) (list.slice(-n).every((s) => s.task === task) ? ready : changed).push(f.rel);
    }
    return { ready: ready.sort(), changed: changed.sort() };
  }

  /** The turn's edits in other files too: all are checked first, then done together. */
  async turn(task, dir, rels) {
    const list = [...new Set(rels)].sort();
    const held = (i, fn) => (i < list.length ? this.lock(list[i], () => held(i + 1, fn)) : fn());
    return held(0, async () => {
      for (const rel of list) await this.sync(rel, { gone: true });
      const { ready } = this.turnFiles(task, dir);
      const can = [];
      const skipped = [];
      for (const rel of list) (ready.includes(rel) && await this.writable(rel) ? can : skipped).push(rel);
      const files = [];
      const done = [];
      try {
        for (const rel of can) {
          let r = null;
          for (;;) {
            const f = this.store.files.get(rel);
            const s = f && (dir === 'undo' ? f.done : f.undone).at(-1);
            if (!s || s.task !== task) break;
            r = await this.apply(rel, dir, s);
            done.push(rel);
          }
          if (r) files.push({ ...r, changes: null });
        }
      } catch (e) {
        // Together or not at all.
        for (const rel of done.reverse()) {
          const f = this.store.files.get(rel);
          const s = f && (dir === 'undo' ? f.undone : f.done).at(-1);
          if (s) await this.apply(rel, dir === 'undo' ? 'redo' : 'undo', s).catch(() => {});
        }
        throw e;
      }
      return { files, skipped };
    });
  }
  async writable(rel) {
    const abs = this.abs(rel);
    try { await fsp.access(abs, fs.constants.W_OK); return true; } catch (e) { return e.code === 'ENOENT'; }
  }

  /** Write the file as it was before (undo) or after (redo) step s, the top one. */
  async apply(rel, dir, s) {
    const abs = this.abs(rel);
    const rec = this.files.get(rel);
    if (!rec) throw new HttpError(409, 'This file cannot be edited here');
    const cur = textOf(rec);
    const stored = this.store.hunks(s);
    const hunks = dir === 'undo' ? invertHunks(stored) : stored;
    const next = applyHunks(cur ?? '', hunks);
    if (next == null) throw new HttpError(409, 'The file changed on disk');
    const toGone = s.gone === (dir === 'undo' ? 'before' : 'after');
    if (cur != null && !fs.existsSync(abs)) throw new HttpError(409, 'The file was deleted', { deleted: true });
    const enc = s.enc ? s.enc[dir === 'undo' ? 0 : 1] : rec.enc;
    if (toGone) {
      await ownWrite(abs, () => fsp.unlink(abs));
      Object.assign(rec, { mtimeMs: 0, size: 0 });
    } else {
      const r = await writeText(this.repo, abs, next, { encoding: enc, recreate: true, exact: true, ...(cur != null ? { expectedMtime: rec.mtimeMs } : {}) });
      Object.assign(rec, { mtimeMs: r.mtimeMs, enc: r.encoding, size: (await fsp.stat(abs)).size });
    }
    const from = rec.hash;
    setText(rec, toGone ? null : next);
    rec.recent.push({ from, to: rec.hash, hunks });
    if (rec.recent.length > RECENT) rec.recent.shift();
    await this.store.move(rel, dir, toGone ? null : next);
    if (this.onStep) await this.onStep(rel, s, dir, next).catch((e) => console.error('review', e));
    this.changed(rel, { rev: rec.hash });
    const plain = !next.includes('\r') && !(cur || '').includes('\r');
    return { path: rel, from, rev: rec.hash, deleted: toGone, mtimeMs: rec.mtimeMs, encoding: rec.enc, history: this.state(rel), changes: plain && !toGone && cur != null ? hunks.map(([p, d, i]) => [p, d.length, i]) : null };
  }

  /** A file or folder renamed or moved within the repository in WebAiTeX: its steps go with it. */
  renamed(from, to) {
    this.store.renamed(from, to);
    for (const [rel, rec] of [...this.files]) {
      if (rel !== from && !rel.startsWith(`${from}/`)) continue;
      this.files.delete(rel);
      rec.rel = to + rel.slice(from.length);
      this.files.set(rec.rel, rec);
    }
    for (const rel of this.store.files.keys()) if (rel === to || rel.startsWith(`${to}/`)) this.changed(rel);
  }

  dispose() {
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
    for (const rec of this.files.values()) forgetText(rec);
    this.files.clear();
    this.disposed = true;
    dropStore(this.repo);
  }
}
