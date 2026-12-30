// The chat's navigation rail (update31, update33). Counted by prompt: a turn
// runs from a user message up to the next one, and every turn gets the same
// length, so the marks are evenly spaced (update33). The weights of a turn's
// messages (from the server's index; the ones shown since are weighed here)
// only place the reading position within its turn. Marks sit at the turns'
// starts, at least MIN_GAP apart (some are left out when denser; every turn
// stays reachable by the pointer). The pointer's position stands for the turn
// under it, like scrubbing a video timeline.
import { messageWeight } from '../shared/chatweight.js';
import { promptLines } from '../shared/promptline.js';

export const MIN_ENTRIES = 2; // fewer prompts, or entries of a document: no button
export const OPEN_MESSAGES = 8; // in a conversation of more messages than this …
export const OPEN_SCREENS = 2; // … the rail opens by itself this many screens up from the end
export const MIN_GAP = 8;
export const REST_MS = 250; // dragging: an unloaded turn loads once the pointer rests this long

const opening = (m) => {
  let text = typeof m.text === 'string' ? m.text : '';
  if (!text && Array.isArray(m.parts)) text = m.parts.filter((p) => p && p.type === 'text').map((p) => p.text || '').join('\n');
  return promptLines(text);
};

/**
 * The turns: the server's index ([{ seq, at, text, ws }], covering the first
 * `covered` messages), then what is shown past it (sent or received since):
 * a user message starts a turn, any other adds its weight to the last one.
 * Messages without a position (live ones) follow the last positioned one.
 */
export function railTurns(index, covered, loaded) {
  const out = (index || []).map((e) => ({ ...e, ws: e.ws && e.ws.length ? e.ws : [1] }));
  let copied = false;
  let next = -1;
  const upto = covered != null ? covered : out.length ? out[out.length - 1].seq + out[out.length - 1].ws.length : 0;
  for (const m of loaded || []) {
    if (!m) continue;
    const seq = m.seq != null ? m.seq : next + 1;
    next = seq;
    if (seq < upto) continue;
    const w = messageWeight(m);
    if (m.role === 'user') {
      out.push({ seq: m.seq != null ? m.seq : null, id: m.id || null, at: m.at || null, text: opening(m), ws: [w] });
      copied = true;
    } else if (out.length) {
      const last = out[out.length - 1];
      if (!copied) { out[out.length - 1] = { ...last, ws: [...last.ws] }; copied = true; }
      out[out.length - 1].ws.push(w);
    }
  }
  return out;
}

const weightOf = (turn) => turn.ws.reduce((a, b) => a + b, 0);

/** Each of n entries' place on a rail of px: [{ top, h }], all the same length. */
export function railLayout(n, px) {
  if (!n || !(px > 0)) return [];
  const h = px / n;
  return Array.from({ length: n }, (_, i) => ({ top: i * h, h }));
}

/**
 * Which entries are shown when not all fit, gap px each: the one under the
 * pointer, then by rank (0 first: a document's sections before what is in
 * them), in order. [i, …] ascending.
 */
export function ranked(layout, gap, rank, pointed = -1) {
  const n = layout.length;
  if (!n) return [];
  if (layout[0].h >= gap) return layout.map((_, i) => i);
  const reach = Math.ceil(gap / layout[0].h); // so many entries apart
  const free = new Uint8Array(n).fill(1);
  const out = [];
  const take = (i) => { out.push(i); free.fill(0, Math.max(0, i - reach + 1), Math.min(n, i + reach)); };
  if (pointed >= 0 && pointed < n) take(pointed);
  const order = layout.map((_, i) => i).sort((a, b) => rank(a) - rank(b) || a - b);
  for (const i of order) if (free[i]) take(i);
  return out.sort((a, b) => a - b);
}

/** Prompt lines while pressing (update33): LINE_PX each; which turns get text, evenly, the one under the pointer always (its neighbours too close give way). */
export const LINE_PX = 16;
export function labelledTurns(n, px, pointed = -1) {
  if (!n || !(px > 0)) return [];
  const step = Math.max(1, Math.ceil(LINE_PX / (px / n)));
  const out = [];
  for (let i = 0; i < n; i += step) if (pointed < 0 || i === pointed || Math.abs(i - pointed) >= step) out.push(i);
  if (pointed >= 0 && pointed < n && !out.includes(pointed)) { out.push(pointed); out.sort((a, b) => a - b); }
  return out;
}

/** The turn under y. */
export function turnAt(y, layout) {
  if (!layout.length) return -1;
  let lo = 0;
  let hi = layout.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (layout[mid].top <= y) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** The marks drawn: [{ i, y }] at the turns' starts, at least MIN_GAP apart. */
export function railMarks(layout) {
  const out = [];
  let last = -Infinity;
  for (let i = 0; i < layout.length; i++) {
    const y = layout[i].top;
    if (y - last >= MIN_GAP) { out.push({ i, y }); last = y; }
  }
  return out;
}

/** Marks are too dense to draw them all: less than MIN_GAP per prompt. */
export const isDense = (n, px) => n > 1 && px / n < MIN_GAP;

/** The turn being read: the last prompt at or above the message at the top of the view (by position). */
export function currentEntry(entries, seq) {
  if (seq == null) return -1;
  let cur = -1;
  for (let i = 0; i < entries.length; i++) { if (entries[i].seq != null && entries[i].seq <= seq) cur = i; else if (entries[i].seq != null) break; }
  return cur;
}

/**
 * The reading position on the rail: the message at the top of the view (seq)
 * and how much of it has scrolled past (frac, 0..1), placed within its turn
 * by weight. { i, y } or null.
 */
export function positionOf(turns, layout, seq, frac = 0) {
  const i = currentEntry(turns, seq);
  if (i < 0 || !layout[i]) return null;
  const ws = turns[i].ws;
  const k = Math.max(0, Math.min(ws.length - 1, seq - turns[i].seq));
  let before = 0;
  for (let j = 0; j < k; j++) before += ws[j];
  const total = weightOf(turns[i]) || 1;
  const f = Math.max(0, Math.min(1, frac));
  return { i, y: layout[i].top + (layout[i].h * (before + f * ws[k])) / total };
}
