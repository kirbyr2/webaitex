// Rounds of agent edits: baseline snapshots, change items, typeset
// comparison data and accept/reject.
import { ownWrite } from './ownwrites.js';
import { buildRecords, fileKind } from './filekind.js';
import { looksBinary } from '../shared/filekind.js';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { LOCAL_DIR, relPath, readText, writeText } from './files.js';
import { repoFiles } from './fileindex.js';
import { synctexForward } from './papers.js';
import { readStateFile, isObject } from './localstate.js';

const MAX_FILE = 2 * 1024 * 1024;

export function temDir(repo, root) {
  const key = root.replace(/[^A-Za-z0-9._-]+/g, '_');
  return path.join(repo, LOCAL_DIR, 'temfile', key);
}

async function snapshotRepo(repo, skipDirs) {
  const files = await repoFiles(repo, { max: 8000 });
  const records = await buildRecords(repo);
  const snap = new Map();
  snap.mtimes = new Map(); // one modification time per file and snapshot (the source comparison's labels)
  let total = 0;
  for (const f of files) {
    if (skipDirs.some((d) => f.startsWith(d + path.sep))) continue;
    // Sources only (filekind.js), without EPS figures: text, but nobody reviews them line by line.
    if (/\.eps$/i.test(f) || await fileKind(repo, f, records) !== 'source') continue;
    let st;
    try { st = await fsp.lstat(f); } catch { continue; }
    if (st.isSymbolicLink()) continue; // agents cannot write through links outside the repo
    if (st.size > MAX_FILE) continue;
    const buf = await fsp.readFile(f).catch(() => null);
    if (!buf || looksBinary(buf)) continue;
    total += buf.length;
    if (total > 80 * 1024 * 1024) break;
    snap.set(f, buf.toString('utf8'));
    snap.mtimes.set(f, st.mtimeMs);
  }
  return snap;
}

// ---------------------------------------------------------------------------
// Line diff.

export function diffLines(a, b) {
  // Returns an array of ops: {type:'eq'|'del'|'ins', line}.
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre += 1;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf += 1;
  const A = a.slice(pre, a.length - suf);
  const B = b.slice(pre, b.length - suf);
  const ops = [];
  for (let i = 0; i < pre; i += 1) ops.push({ type: 'eq', a: i, b: i });
  if (A.length * B.length > 16_000_000) {
    A.forEach((_, i) => ops.push({ type: 'del', a: pre + i }));
    B.forEach((_, j) => ops.push({ type: 'ins', b: pre + j }));
  } else {
    const n = A.length; const m = B.length;
    const dp = new Uint32Array((n + 1) * (m + 1));
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        dp[i * (m + 1) + j] = A[i] === B[j] ? dp[(i + 1) * (m + 1) + j + 1] + 1 : Math.max(dp[(i + 1) * (m + 1) + j], dp[i * (m + 1) + j + 1]);
      }
    }
    let i = 0; let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && A[i] === B[j]) { ops.push({ type: 'eq', a: pre + i, b: pre + j }); i += 1; j += 1; }
      else if (j < m && (i >= n || dp[i * (m + 1) + j + 1] >= dp[(i + 1) * (m + 1) + j])) { ops.push({ type: 'ins', b: pre + j }); j += 1; }
      else { ops.push({ type: 'del', a: pre + i }); i += 1; }
    }
  }
  for (let k = 0; k < suf; k += 1) ops.push({ type: 'eq', a: a.length - suf + k, b: b.length - suf + k });
  return ops;
}

/** Group a diff into hunks; edits separated by at most `gap` equal lines are merged. */
export function hunks(a, b, gap = 1) {
  const ops = diffLines(a, b);
  const out = [];
  let cur = null;
  let eqRun = [];
  for (const op of ops) {
    if (op.type === 'eq') {
      if (cur) eqRun.push(op);
      continue;
    }
    if (cur && eqRun.length > gap) { out.push(cur); cur = null; }
    if (!cur) {
      cur = { oldStart: op.type === 'del' ? op.a : null, newStart: op.type === 'ins' ? op.b : null, oldLines: [], newLines: [], _aNext: null, _bNext: null };
    } else {
      for (const e of eqRun) { cur.oldLines.push(a[e.a]); cur.newLines.push(b[e.b]); }
    }
    eqRun = [];
    if (op.type === 'del') { if (cur.oldStart == null) cur.oldStart = op.a - cur.oldLines.length; cur.oldLines.push(a[op.a]); cur._aNext = op.a + 1; }
    else { if (cur.newStart == null) cur.newStart = op.b - cur.newLines.length; cur.newLines.push(b[op.b]); cur._bNext = op.b + 1; }
  }
  if (cur) out.push(cur);
  // Fill in missing starts (pure insertions/deletions) from the op positions.
  for (const h of out) {
    const idx = ops.findIndex((o) => (o.type === 'del' && o.a === h.oldStart) || (o.type === 'ins' && o.b === h.newStart));
    if (h.oldStart == null || h.newStart == null) {
      // Locate the equal line before the hunk to anchor both sides.
      let prevEq = null;
      for (let k = idx - 1; k >= 0; k -= 1) if (ops[k].type === 'eq') { prevEq = ops[k]; break; }
      if (h.oldStart == null) h.oldStart = prevEq ? prevEq.a + 1 : 0;
      if (h.newStart == null) h.newStart = prevEq ? prevEq.b + 1 : 0;
    }
    delete h._aNext; delete h._bNext;
  }
  return out; // 0-based starts
}

/**
 * Side-by-side rows of two complete sources: equal lines face each other; a
 * run of deleted lines followed by inserted ones pairs up as modified lines,
 * the rest stays one-sided. Lines are 1-based (null: no line on that side).
 */
export function alignRows(before, after) {
  const a = before == null ? [] : splitLines(before);
  const b = after == null ? [] : splitLines(after);
  const ops = diffLines(a, b);
  const rows = [];
  for (let i = 0; i < ops.length;) {
    if (ops[i].type === 'eq') { rows.push({ t: 'eq', a: ops[i].a + 1, b: ops[i].b + 1 }); i += 1; continue; }
    const dels = []; const ins = [];
    while (i < ops.length && ops[i].type !== 'eq') { (ops[i].type === 'del' ? dels : ins).push(ops[i]); i += 1; }
    const n = Math.max(dels.length, ins.length);
    for (let k = 0; k < n; k += 1) {
      const d = dels[k]; const s = ins[k];
      rows.push({ t: d && s ? 'mod' : d ? 'del' : 'ins', a: d ? d.a + 1 : null, b: s ? s.b + 1 : null });
    }
  }
  return rows;
}

function splitLines(text) {
  const lines = text.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// ---------------------------------------------------------------------------

export class ReviewManager extends EventEmitter {
  constructor(repoCtx) {
    super();
    this.ctx = repoCtx;
    this.repo = repoCtx.repo;
    this.rounds = new Map(); // paper root -> round
    this.loadPersisted();
  }

  loadPersisted() {
    const base = path.join(this.repo, LOCAL_DIR, 'temfile');
    let dirs = [];
    try { dirs = fs.readdirSync(base); } catch { return; }
    const valid = (r) => isObject(r) && typeof r.paper === 'string' && Array.isArray(r.items);
    for (const d of dirs) {
      const r = readStateFile(path.join(base, d, 'round.json'), { validate: valid, localDir: path.join(this.repo, LOCAL_DIR) });
      if (r) this.rounds.set(r.paper, r);
    }
  }

  persist(round) {
    const dir = temDir(this.repo, round.paper);
    fs.mkdirSync(dir, { recursive: true });
    const { snapshot, closedModes, ...rest } = round;
    fs.writeFileSync(path.join(dir, 'round.json'), JSON.stringify(rest));
  }

  publicRound(round) {
    if (!round) return null;
    const { snapshot, closedModes, ...rest } = round;
    // Changes whose step was undone are out of the list until it is redone.
    return { ...rest, items: (round.items || []).filter((i) => !i.undone) };
  }

  get(paperRoot) { return this.publicRound(this.rounds.get(paperRoot)); }

  /** Whether a paper's changes wait for the build that shows them. */
  awaitsBuild(paperRoot) { const r = this.rounds.get(paperRoot); return !!r && r.status === 'awaiting-build'; }

  /** A paper was closed on every device: what a turn is changing in it, or has changed, is still reviewed and built by the modes it had. */
  paperClosed(paperRoot, modes) {
    for (const r of [this.rounds.get(paperRoot), ...(this.pendingRound ? this.pendingRound.values() : [])]) if (r && r.paper === paperRoot && (r.status === 'running' || r.status === 'awaiting-build')) r.closedModes = modes;
  }
  reviewModeOf(round, p) { return round.closedModes && round.closedModes.reviewMode === 'review' ? 'review' : p.settings.reviewMode; }
  autoBuilds(round, p) { return round.closedModes && !p.opened ? round.closedModes.autoBuild : p.settings.autoBuild; }

  /** Every paper's latest round, by paper root. */
  all() { return Object.fromEntries([...this.rounds].map(([paper, r]) => [paper, this.publicRound(r)])); }

  /**
   * A turn starts: one round for the paper it targets (if any) and one for
   * each other open document, from one snapshot. Their ids, for endRounds.
   */
  async startRounds({ paper = null, others = [], agent, sessionId, task = null }) {
    const roots = [...new Set([paper, ...others.filter((r) => fs.existsSync(path.join(this.repo, r)))].filter(Boolean))];
    if (!roots.length) return null;
    const papers = await Promise.all(roots.map((r) => this.ctx.getPaper(r)));
    const snapshot = await this.snapshot(papers);
    const ids = [];
    for (const r of roots) ids.push(await this.startRound({ paper: r, agent, sessionId, snapshot, target: r === paper, task }));
    return ids;
  }

  /**
   * The turn ended: each changed file goes to one round, the targeted paper's
   * unless only another open document reads it (so an edit counts by its own
   * document's review mode).
   */
  async endRounds(ids, opts = {}) {
    const rounds = ids.map((id) => this.pendingRound && this.pendingRound.get(id)).filter(Boolean);
    if (!rounds.length) return;
    const papers = await Promise.all(rounds.map((r) => this.ctx.getPaper(r.paper)));
    const current = opts.record === false ? null : await this.snapshot(papers);
    const files = rounds.map((r, i) => new Set([...r.deps, ...papers[i].deps])); // what each read, before and after
    const reads = (i, f) => files[i].has(f);
    const order = rounds.map((r, i) => i).sort((a, b) => (rounds[b].target - rounds[a].target) || ((this.reviewModeOf(rounds[b], papers[b]) === 'review') - (this.reviewModeOf(rounds[a], papers[a]) === 'review')));
    const ownerOf = (f) => order.find((i) => reads(i, f)) ?? rounds.findIndex((r) => r.target);
    for (const [i, r] of rounds.entries()) await this.endRound(r.id, { ...opts, current, mine: (f) => ownerOf(f) === i });
  }

  snapshot(papers) { return snapshotRepo(this.repo, [path.join(this.repo, LOCAL_DIR), ...papers.flatMap((p) => p.outputDirs())]); }

  /** One round; `snapshot`: the repository's sources now, when the caller has them. */
  async startRound({ paper, agent, sessionId, snapshot = null, target = true, task = null }) {
    const p = await this.ctx.getPaper(paper);
    snapshot = snapshot || await this.snapshot([p]);
    const id = crypto.randomBytes(6).toString('hex');
    const dir = temDir(this.repo, paper);
    const round = {
      id, paper, agent, sessionId, task, startedAt: Date.now(), status: 'running', items: [], snapshot,
      before: null, after: null, chatOnly: false, reviewMode: p.settings.reviewMode, target, deps: new Set(p.deps),
      baselineStale: p.pending,
    };
    // Baseline PDF: the PDF corresponding to the source before the round.
    try {
      fs.mkdirSync(dir, { recursive: true });
      const st = p.synctexFile();
      if (fs.existsSync(p.pdfPath)) {
        await fsp.copyFile(p.pdfPath, path.join(dir, `before-${id}.pdf`));
        if (st) await fsp.copyFile(st, path.join(dir, `before-${id}${st.endsWith('.gz') ? '.synctex.gz' : '.synctex'}`));
        round.before = { pdf: path.join(dir, `before-${id}.pdf`), version: p.pdfVersion() };
      }
    } catch { /* no baseline PDF */ }
    this.pendingRound = this.pendingRound || new Map();
    this.pendingRound.set(id, round);
    return id;
  }

  /**
   * Called when the agent task has ended: one net comparison from its start.
   * `record` is false for a failed task: the previous round stays.
   * onDeleted(rel, text): each text file the start snapshot held that the
   * task deleted (to the trash, from that text; nothing more is read).
   * mine(abs): whether a changed file belongs to this round (default: all).
   */
  async endRound(id, { record = true, onDeleted = null, current = null, mine = () => true } = {}) {
    const round = this.pendingRound && this.pendingRound.get(id);
    if (!round) return null;
    this.pendingRound.delete(id);
    if (!record) { this.cleanupFiles(round); return null; }
    const p = await this.ctx.getPaper(round.paper);
    current = current || await this.snapshot([p]);
    const items = [];
    const files = {};
    const allFiles = new Set([...round.snapshot.keys(), ...current.keys()]);
    for (const f of [...allFiles].sort()) {
      const before = round.snapshot.get(f);
      const after = current.get(f);
      if (before === after) continue;
      if (onDeleted && before != null && after == null && !before.includes('\uFFFD') && !fs.existsSync(f)) onDeleted(relPath(this.repo, f), before);
      if (!mine(f)) continue;
      // Per changed file: one modification time per side, and the after text's hash
      // (to tell whether the file still is that version when both sources are rebuilt).
      files[relPath(this.repo, f)] = {
        beforeMtime: round.snapshot.mtimes.get(f) ?? null, afterMtime: current.mtimes.get(f) ?? null,
        afterHash: after == null ? null : crypto.createHash('sha1').update(after).digest('hex'),
      };
      const a = before == null ? [] : splitLines(before);
      const b = after == null ? [] : splitLines(after);
      const hs = hunks(a, b, 1);
      for (const h of hs) {
        items.push({
          id: crypto.randomBytes(5).toString('hex'),
          file: relPath(this.repo, f),
          created: before == null, deleted: after == null,
          oldStart: h.oldStart + 1, oldLines: h.oldLines, newStart: h.newStart + 1, newLines: h.newLines,
          status: 'pending',
        });
      }
    }
    if (!items.length) {
      round.chatOnly = true;
      round.status = 'chat-only';
      this.cleanupFiles(round);
      this.emit('round', { paper: round.paper, chatOnly: true, roundId: round.id });
      return null;
    }
    // Remove the previous round's files and replace it with this one.
    const prev = this.rounds.get(round.paper);
    if (prev && prev.id !== round.id) this.cleanupFiles(prev);
    round.items = items;
    round.files = files;
    round.status = 'awaiting-build';
    round.finishedAt = Date.now();
    // The mode in effect now, for all of the turn's edits; a later switch is for later ones.
    round.reviewMode = this.reviewModeOf(round, p);
    delete round.snapshot;
    delete round.deps;
    this.rounds.set(round.paper, round);
    this.persist(round);
    this.emit('round', { paper: round.paper, round: this.publicRound(round) });
    this.awaitBuild(round);
    return round;
  }

  async awaitBuild(round) {
    const p = await this.ctx.getPaper(round.paper);
    // The "after" PDF must come from a build that started after the agent's
    // last write; an edit can land while a build triggered by an earlier edit
    // of the same turn is still running.
    const lastWrite = () => {
      let m = 0;
      for (const f of new Set(round.items.map((i) => i.file))) {
        try { m = Math.max(m, fs.statSync(path.join(this.repo, f)).mtimeMs); } catch { /* deleted */ }
      }
      return m;
    };
    const fresh = (res) => res && res.ok && !p.pending && (res.startedAt || 0) >= lastWrite() - 5;
    const onBuilt = async (res) => {
      if (this.rounds.get(round.paper) !== round || round.status !== 'awaiting-build') { p.off('built', onBuilt); return; }
      if (!fresh(res)) {
        // A newer source change is waiting for its build.
        if (res && res.ok && this.autoBuilds(round, p) && p.state !== 'building') p.scheduleBuild(100);
        return;
      }
      p.off('built', onBuilt);
      await this.captureAfter(round, p);
    };
    p.on('built', onBuilt);
    if (p.state === 'building') return; // the running build will report
    if (fresh(p.lastResult)) { p.off('built', onBuilt); await this.captureAfter(round, p); return; }
    if (this.autoBuilds(round, p)) p.build();
    // Manual builds: the PDF shows "Build pending" until the user builds.
  }

  async captureAfter(round, p) {
    const dir = temDir(this.repo, round.paper);
    fs.mkdirSync(dir, { recursive: true });
    const id = round.id;
    try {
      await fsp.copyFile(p.pdfPath, path.join(dir, `after-${id}.pdf`));
      const st = p.synctexFile();
      if (st) await fsp.copyFile(st, path.join(dir, `after-${id}${st.endsWith('.gz') ? '.synctex.gz' : '.synctex'}`));
      round.after = { pdf: path.join(dir, `after-${id}.pdf`), version: p.pdfVersion() };
    } catch (e) { round.after = null; }
    await this.computeGeometry(round, p);
    round.status = 'ready';
    round.readyAt = Date.now();
    this.persist(round);
    this.emit('round', { paper: round.paper, round: this.publicRound(round), ready: true });
  }

  async boxesFor(pdf, fileAbs, from, to) {
    const boxes = [];
    const max = Math.min(to, from + 40);
    for (let line = from; line <= max; line += 1) {
      const r = await synctexForward(pdf, null, fileAbs, line, 0);
      for (const b of r) boxes.push({ page: b.page, h: b.h, v: b.v, W: b.W, H: b.H });
    }
    if (!boxes.length) return null;
    // Choose the page with most boxes, then the union.
    const byPage = new Map();
    for (const b of boxes) byPage.set(b.page, [...(byPage.get(b.page) || []), b]);
    const [page, list] = [...byPage.entries()].sort((x, y) => y[1].length - x[1].length || x[0] - y[0])[0];
    const left = Math.min(...list.map((b) => b.h));
    const right = Math.max(...list.map((b) => b.h + b.W));
    const top = Math.min(...list.map((b) => b.v - b.H));
    const bottom = Math.max(...list.map((b) => b.v));
    return { page, left, right, top, bottom, boxes: list };
  }

  async computeGeometry(round, p) {
    for (const item of round.items) {
      const abs = path.join(this.repo, item.file);
      if (path.extname(abs).toLowerCase() !== '.tex') continue;
      try {
        if (round.before) {
          const from = item.oldLines.length ? item.oldStart : Math.max(1, item.oldStart - 1);
          const to = item.oldLines.length ? item.oldStart + item.oldLines.length - 1 : item.oldStart;
          item.beforeRegion = await this.boxesFor(round.before.pdf, abs, from, to);
        }
        if (round.after) {
          const from = item.newLines.length ? item.newStart : Math.max(1, item.newStart - 1);
          const to = item.newLines.length ? item.newStart + item.newLines.length - 1 : item.newStart;
          item.afterRegion = await this.boxesFor(round.after.pdf, abs, from, to);
        }
      } catch { /* geometry is optional */ }
    }
  }

  cleanupFiles(round) {
    const dir = temDir(this.repo, round.paper);
    for (const kind of ['before', 'after']) {
      for (const ext of ['.pdf', '.synctex.gz', '.synctex']) {
        try { fs.unlinkSync(path.join(dir, `${kind}-${round.id}${ext}`)); } catch { /* none */ }
      }
    }
  }

  /**
   * Both complete sources of a file in the paper's latest round (the source
   * comparison tab), rebuilt from the round's source diff and the file as it is
   * now: only when the file still is the round's result (its hash, or for
   * older rounds every changed line in place). Otherwise `unavailable` says why.
   */
  async sourceVersions(paperRoot, rel) {
    const round = this.rounds.get(paperRoot);
    const items = round ? round.items.filter((x) => x.file === rel) : [];
    if (!items.length) return { unavailable: 'The latest agent task on this paper did not change this file.' };
    const info = (round.files || {})[rel] || {};
    const abs = path.join(this.repo, rel);
    let text = null;
    try { text = await fsp.readFile(abs, 'utf8'); } catch { /* deleted */ }
    const deleted = items.some((x) => x.deleted);
    const changedSince = 'The file has changed since the agent task ended (edited, or a change was rejected), so its sources before and after that task cannot be rebuilt exactly.';
    if (deleted ? text != null : text == null) return { unavailable: changedSince };
    if (text != null && info.afterHash && crypto.createHash('sha1').update(text).digest('hex') !== info.afterHash) return { unavailable: changedSince };
    const after = text == null ? null : splitLines(text);
    let before;
    if (items.some((x) => x.created)) before = null;
    else if (deleted) before = items.flatMap((x) => x.oldLines);
    else {
      before = [...after];
      for (const x of [...items].sort((p, q) => q.newStart - p.newStart)) {
        const at = x.newStart - 1;
        const here = before.slice(at, at + x.newLines.length);
        if (here.length !== x.newLines.length || here.some((l, i) => l !== x.newLines[i])) return { unavailable: changedSince };
        before.splice(at, x.newLines.length, ...x.oldLines);
      }
    }
    const nl = text != null && text.endsWith('\n') ? '\n' : '';
    return {
      before: before == null ? null : before.join('\n') + (before.length ? nl : ''), after: after == null ? null : after.join('\n') + (after.length ? nl : ''),
      agent: round.agent, taskId: round.id,
      beforeTime: info.beforeMtime != null ? { at: info.beforeMtime, kind: 'mtime' } : { at: round.startedAt, kind: 'snapshot' },
      afterTime: info.afterMtime != null ? { at: info.afterMtime, kind: 'mtime' } : { at: round.finishedAt || round.startedAt, kind: 'snapshot' },
    };
  }

  /** Revert one item in the working tree. Returns 'rejected' or 'conflict'. */
  revertItem(round, item) {
    const abs = path.join(this.repo, item.file);
    return ownWrite(abs, () => this.revertFile(round, item, abs));
  }

  async revertFile(round, item, abs) {
    if (item.created) {
      // The file did not exist before the round.
      try {
        const cur = splitLines(await fsp.readFile(abs, 'utf8'));
        if (cur.join('\n') !== item.newLines.join('\n')) return 'conflict';
        await fsp.unlink(abs);
        return 'rejected';
      } catch { return 'conflict'; }
    }
    if (item.oldLines.some((l) => l.includes('\uFFFD'))) return 'conflict'; // not UTF-8: its old lines aren't known exactly
    let text;
    let encoding;
    try { ({ text, encoding } = await readText(abs, { repo: this.repo })); } catch (e) {
      if (item.deleted && e.status === 404) { await fsp.writeFile(abs, `${item.oldLines.join('\n')}\n`); return 'rejected'; }
      return 'conflict';
    }
    const trailingNewline = text.endsWith('\n');
    const lines = splitLines(text);
    // Expected position after earlier rejections in the same file.
    let shift = 0;
    for (const other of round.items) {
      if (other === item || other.file !== item.file || other.status !== 'rejected') continue;
      if (other.newStart < item.newStart) shift += other.oldLines.length - other.newLines.length;
    }
    const n = item.newLines;
    const matchesAt = (pos) => pos >= 0 && pos + n.length <= lines.length && n.every((l, k) => lines[pos + k] === l);
    let pos = item.newStart - 1 + shift;
    if (n.length) {
      if (!matchesAt(pos)) {
        const cands = [];
        for (let k = 0; k + n.length <= lines.length; k += 1) if (matchesAt(k)) cands.push(k);
        if (cands.length === 0) return 'conflict';
        cands.sort((x, y) => Math.abs(x - pos) - Math.abs(y - pos));
        pos = cands[0];
      }
    } else if (pos < 0 || pos > lines.length) return 'conflict';
    lines.splice(pos, n.length, ...item.oldLines);
    // Keep the file's own line ending at EOF.
    await writeText(this.repo, abs, lines.join('\n') + (trailingNewline && lines.length ? '\n' : ''), { encoding, exact: true });
    return 'rejected';
  }

  async decide(paperRoot, itemIds, decision) {
    const round = this.rounds.get(paperRoot);
    if (!round) return null;
    const targets = round.items.filter((i) => itemIds.includes(i.id) && i.status === 'pending' && !i.undone);
    // Revert from the bottom of each file upwards so positions stay valid.
    targets.sort((x, y) => (x.file === y.file ? y.newStart - x.newStart : x.file.localeCompare(y.file)));
    let changed = false;
    const revert = async (item) => {
      const res = await this.revertItem(round, item);
      item.status = res;
      // The file is back: the trash item of this deletion goes (server.js).
      if (res === 'rejected' && item.deleted) this.emit('deletionRejected', { file: item.file, since: round.startedAt });
      if (res === 'conflict') item.conflict = 'The source changed after this edit; the current source was kept.';
      else changed = true;
      return res === 'rejected';
    };
    if (decision === 'accept') for (const item of targets) item.status = 'accepted';
    else {
      // Rejecting puts text back: a step of the file's undo history, one per file.
      for (const file of new Set(targets.map((i) => i.file))) {
        await this.ctx.undo.own(file, (ids) => ({ kind: 'reject', review: { paper: paperRoot, round: round.id, items: ids } }), async () => {
          const ids = [];
          for (const item of targets) if (item.file === file && await revert(item)) ids.push(item.id);
          return ids;
        });
      }
    }
    this.settleStatus(round);
    this.persist(round);
    this.emit('round', { paper: paperRoot, round: this.publicRound(round) });
    if (changed) {
      const p = await this.ctx.getPaper(paperRoot);
      p.sourceChanged(p.mainAbs);
    }
    return this.publicRound(round);
  }

  settleStatus(round) {
    const open = round.items.some((i) => i.status === 'pending' && !i.undone);
    if (!open) round.status = 'reviewed';
    else if (round.status === 'reviewed') {
      round.status = round.after ? 'ready' : 'awaiting-build';
      if (!round.after) this.awaitBuild(round).catch(() => {});
    }
  }

  /**
   * A step of a file's history was undone or redone (undo.js). A rejection:
   * its changes are pending again, or rejected again. An agent's edit: its
   * changes leave the list, and come back as they were.
   */
  async stepMoved(rel, step, dir, text) {
    const hit = new Set();
    for (const round of this.rounds.values()) {
      if (step.kind === 'reject') {
        if (!step.review || step.review.round !== round.id) continue;
        for (const i of round.items) if (step.review.items.includes(i.id)) { i.status = dir === 'undo' ? 'pending' : 'rejected'; hit.add(round); }
        continue;
      }
      if (step.who !== 'agent' || !round.task || round.task !== step.task) continue;
      const f = this.ctx.undo.store.files.get(rel);
      const n = (list) => (f ? f[list].filter((s) => s.task === step.task).length : 0);
      const all = !n('undone');
      const none = !n('done');
      const lines = text == null ? [] : splitLines(text);
      const has = (block) => block.length > 0 && lines.some((_, k) => block.every((l, j) => lines[k + j] === l));
      for (const i of round.items) {
        if (i.file !== rel) continue;
        // The turn has several steps here (someone else's edit lies between): the changes that are in the text now.
        const there = all || (!none && (i.newLines.length ? has(i.newLines) : !has(i.oldLines)));
        if (!!i.undone === !there) continue;
        if (there) delete i.undone; else i.undone = true;
        hit.add(round);
      }
    }
    for (const round of hit) {
      this.settleStatus(round);
      this.persist(round);
      this.emit('round', { paper: round.paper, round: this.publicRound(round) });
    }
  }

  /**
   * A deleted file was restored from the trash: its deletion counts as
   * rejected in the review (the file is already back; nothing is written).
   */
  markRestored(rel) {
    for (const [paperRoot, round] of this.rounds) {
      const items = (round.items || []).filter((i) => i.file === rel && i.deleted && i.status === 'pending');
      if (!items.length) continue;
      for (const i of items) i.status = 'rejected';
      this.settleStatus(round);
      this.persist(round);
      this.emit('round', { paper: paperRoot, round: this.publicRound(round) });
    }
  }

  dismiss(paperRoot) {
    const round = this.rounds.get(paperRoot);
    if (!round) return;
    this.cleanupFiles(round);
    this.rounds.delete(paperRoot);
    try { fs.unlinkSync(path.join(temDir(this.repo, paperRoot), 'round.json')); } catch { /* none */ }
    this.emit('round', { paper: paperRoot, round: null });
  }

  /** Discard review rounds… asks first: how many rounds, and how many of their changes are still pending. */
  summary() {
    const rounds = [...this.rounds.values()];
    const pending = rounds.reduce((n, r) => n + (r.status === 'ready' && Array.isArray(r.items) ? r.items.filter((i) => i.status === 'pending' && !i.undone).length : 0), 0);
    return { rounds: rounds.length, pending };
  }

  clearCache() {
    for (const r of [...this.rounds.values()]) this.cleanupFiles(r);
    this.rounds.clear();
    fs.rmSync(path.join(this.repo, LOCAL_DIR, 'temfile'), { recursive: true, force: true });
  }
}
