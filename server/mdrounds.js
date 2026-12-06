// Markdown changes by agent task: the Markdown files of a repository are
// captured when a task starts (goal turns included) and compared once when it
// ends. The latest task that changed Markdown is kept in
// .webaitex-local/markdown-round.json (each changed file's complete source
// before and after, and one modification time per side) for the Changes view
// of Markdown tabs and the source comparison tab. A task that changed no
// Markdown file, or failed, leaves the previous record as it is.
// Markdown has no accept/reject review: a file's changes count as pending (the
// number on its tab's changes button) until its comparison has been opened
// once (`seen`, per file, in the same record, so every device agrees).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { LOCAL_DIR } from './files.js';
import { repoFiles } from './fileindex.js';
import { writeJsonAtomic } from './config.js';
import { hunks } from './review.js';
import { readStateFile, isObject } from './localstate.js';

const ROUND_FIELDS = ['id', 'agent', 'startedAt', 'endedAt', 'files', 'seen'];
const validRound = (v) => isObject(v) && isObject(v.files) && Object.values(v.files).every(isObject);
const readRound = (repo) => readStateFile(roundFile(repo), { validate: validRound, fields: ROUND_FIELDS, localDir: path.join(repo, LOCAL_DIR) });

const MD_EXT = ['.md', '.markdown'];
const MAX_FILE = 2 * 1024 * 1024;
const MAX_TOTAL = 32 * 1024 * 1024;
const pending = new Map(); // taskId -> { repo, startedAt, agent, snap }

async function snapshot(repo) {
  const files = await repoFiles(repo, { exts: MD_EXT, max: 5000 });
  const snap = new Map();
  snap.mtimes = new Map();
  let total = 0;
  for (const f of files) {
    let st;
    try { st = await fsp.lstat(f); } catch { continue; }
    if (st.isSymbolicLink() || st.size > MAX_FILE) continue;
    total += st.size;
    if (total > MAX_TOTAL) break;
    const text = await fsp.readFile(f, 'utf8').catch(() => null);
    const rel = path.relative(repo, f).split(path.sep).join('/');
    if (text != null) { snap.set(rel, text); snap.mtimes.set(rel, st.mtimeMs); }
  }
  return snap;
}

/** A snapshot's text that can be written back as it was (not a file decoded with replacement characters). */
export const deletedText = (text) => typeof text === 'string' && !text.includes('\uFFFD');

const roundFile = (repo) => path.join(repo, LOCAL_DIR, 'markdown-round.json');

export async function startMarkdownRound(repo, task, agent) {
  // A task that never ended (failed to start) is dropped with its repository's next round.
  for (const [id, p] of pending) if (p.repo === repo) pending.delete(id);
  pending.set(task.id, { repo, agent, startedAt: task.startedAt || Date.now(), snap: await snapshot(repo) });
}

/**
 * The end of a task: one net comparison from its start. `record` is false for
 * a task that failed (only a finished or stopped task replaces the record).
 * onDeleted(rel, text): each file the start snapshot held that the task
 * deleted (to the trash, from that text; nothing more is read).
 * Returns the changed paths (none: the previous record stays).
 */
export async function endMarkdownRound(repo, task, { record = true, onDeleted = null } = {}) {
  const p = task && pending.get(task.id);
  if (!p || p.repo !== repo) return null;
  pending.delete(task.id);
  if (!record) return null;
  const after = await snapshot(repo);
  const files = {};
  for (const f of new Set([...p.snap.keys(), ...after.keys()])) {
    const a = p.snap.get(f);
    const b = after.get(f);
    if (a !== b) files[f] = { before: a ?? null, after: b ?? null, beforeMtime: p.snap.mtimes.get(f) ?? null, afterMtime: after.mtimes.get(f) ?? null };
    if (onDeleted && a != null && b == null && deletedText(a) && !fs.existsSync(path.join(repo, f))) onDeleted(f, a);
  }
  if (!Object.keys(files).length) return [];
  const round = { id: task.id, agent: p.agent, startedAt: p.startedAt, endedAt: Date.now(), files };
  try {
    fs.mkdirSync(path.join(repo, LOCAL_DIR), { recursive: true });
    writeJsonAtomic(roundFile(repo), round, 0o644);
  } catch (e) { console.error('markdown round', e); }
  return Object.keys(files);
}

const lines = (text) => { const l = String(text ?? '').split('\n'); if (l.length && l[l.length - 1] === '') l.pop(); return l; };

/** Grow a line range [a, b) to the surrounding blank lines (whole paragraphs, lists, fences). */
function paragraph(ls, a, b) {
  let s = Math.min(a, ls.length);
  let e = Math.max(b, s);
  // Blank lines at the edges of the changed range do not pull in the neighbouring paragraph.
  if (e > s) {
    while (e > s && ls[s].trim() === '') s += 1;
    while (e > s && ls[e - 1].trim() === '') e -= 1;
    if (e === s) return [s, s]; // only blank lines changed
  } else if (!(s > 0 && s < ls.length && ls[s - 1].trim() !== '' && ls[s].trim() !== '')) {
    return [s, s]; // an insertion or deletion between paragraphs: nothing around it changed
  }
  while (s > 0 && ls[s - 1].trim() !== '') s -= 1;
  while (e < ls.length && ls[e].trim() !== '') e += 1;
  // Keep an open code fence whole.
  const fences = (x, y) => ls.slice(x, y).filter((l) => /^\s{0,3}(```|~~~)/.test(l)).length;
  while (fences(s, e) % 2 && e < ls.length) { e += 1; while (e < ls.length && ls[e].trim() !== '') e += 1; }
  return [s, e];
}

/**
 * The affected passages of a change: each hunk widened to whole paragraphs,
 * with overlapping passages merged; lines are 1-based.
 */
export function passages(before, after) {
  const a = lines(before);
  const b = lines(after);
  const out = [];
  for (const h of hunks(a, b, 0)) {
    const [as, ae] = paragraph(a, h.oldStart, h.oldStart + h.oldLines.length);
    const [bs, be] = paragraph(b, h.newStart, h.newStart + h.newLines.length);
    const last = out[out.length - 1];
    if (last && as <= last.oldEnd && bs <= last.newEnd) {
      last.oldEnd = Math.max(last.oldEnd, ae); last.newEnd = Math.max(last.newEnd, be);
      last.diff.push(...diffOf(h));
      continue;
    }
    out.push({ oldStart: as, oldEnd: ae, newStart: bs, newEnd: be, diff: diffOf(h) });
  }
  return out.map((p) => ({
    oldStart: p.oldStart + 1, newStart: p.newStart + 1,
    before: a.slice(p.oldStart, p.oldEnd).join('\n'), after: b.slice(p.newStart, p.newEnd).join('\n'), diff: p.diff,
  }));
}
function diffOf(h) {
  return [
    ...h.oldLines.map((text, i) => ({ type: 'del', line: h.oldStart + i + 1, text })),
    ...h.newLines.map((text, i) => ({ type: 'ins', line: h.newStart + i + 1, text })),
  ];
}

/** The number on a file's changes button: its changed passages (a created or deleted file: 1). */
function changeCount(c) {
  if (c.before == null || c.after == null) return 1;
  return passages(c.before, c.after).length;
}

/**
 * The latest round's counts of files whose comparison has not been opened yet:
 * { id, counts: { path: n } } (id null without a round).
 */
export function markdownCounts(repo) {
  const round = readRound(repo);
  if (!round) return { id: null, counts: {} };
  const seen = isObject(round.seen) ? round.seen : {};
  const counts = {};
  for (const [rel, c] of Object.entries(round.files || {})) {
    if (seen[rel]) continue;
    const n = changeCount(c);
    if (n > 0) counts[rel] = n;
  }
  return { id: round.id, counts };
}

/** The comparison of a file was opened: its count is cleared until a new round changes it. Returns whether it changed. */
export function markMarkdownSeen(repo, rel, id = null) {
  const round = readRound(repo);
  if (!round || !(round.files || {})[rel] || (id && round.id !== id)) return false;
  const seen = isObject(round.seen) ? round.seen : {};
  if (seen[rel]) return false;
  try { writeJsonAtomic(roundFile(repo), { ...round, seen: { ...seen, [rel]: true } }, 0o644); } catch (e) { console.error('markdown round', e); return false; }
  return true;
}

/** The latest round and this file's change in it (null when that round left the file unchanged). */
export function markdownChange(repo, rel) {
  const round = readRound(repo);
  if (!round) return { round: null, change: null };
  const { files, ...meta } = round;
  const c = (files || {})[rel];
  const change = c ? { created: c.before == null, deleted: c.after == null, passages: passages(c.before || '', c.after || '') } : null;
  return { round: { ...meta, changed: Object.keys(files || {}) }, change };
}

/**
 * Both complete sources of a Markdown file in the latest record (the source
 * comparison tab), with each side's time: the file's modification time when
 * recorded, else the task's start or end (a snapshot time, not a file time).
 */
export function markdownSources(repo, rel) {
  const round = readRound(repo);
  const c = round && (round.files || {})[rel];
  if (!c) return { unavailable: 'The latest agent task that changed Markdown did not change this file.' };
  return {
    before: c.before, after: c.after, agent: round.agent, taskId: round.id,
    beforeTime: c.beforeMtime != null ? { at: c.beforeMtime, kind: 'mtime' } : { at: round.startedAt, kind: 'snapshot' },
    afterTime: c.afterMtime != null ? { at: c.afterMtime, kind: 'mtime' } : { at: round.endedAt, kind: 'snapshot' },
  };
}
