// The chat's navigation rail (update30): one mark per user message, evenly
// spaced by order (not by pixels), at most MAX_MARKS and at least MIN_GAP px
// apart; past that each mark stands for an equal run of messages, and the
// pointer's position maps to one exact message, like scrubbing a timeline.

export const RAIL_MIN_USERS = 10; // the rail is offered only above this many user messages
export const MAX_MARKS = 50;
export const MIN_GAP = 8;

/** How many marks a rail of `px` shows for n messages. */
export function markCount(n, px) {
  return Math.max(0, Math.min(n, MAX_MARKS, Math.floor(Math.max(0, px) / MIN_GAP)));
}

/** The marks: [{ k, from, to, y }] with [from, to) the messages it stands for and y its centre (px). */
export function railMarks(n, px) {
  const m = markCount(n, px);
  const out = [];
  for (let k = 0; k < m; k++) out.push({ k, from: Math.floor((k * n) / m), to: Math.floor(((k + 1) * n) / m), y: ((k + 0.5) / m) * px });
  return out;
}

/** The message (0..n-1) at a pointer position y on a rail of px. */
export function indexAt(y, n, px) {
  if (!(n > 0) || !(px > 0)) return -1;
  return Math.max(0, Math.min(n - 1, Math.floor((y / px) * n)));
}

/** The centre (px) of message i's place on the rail. */
export const yOf = (i, n, px) => ((i + 0.5) / n) * px;

/** The mark standing for message i. */
export function markOf(i, n, px) {
  const m = markCount(n, px);
  return m ? Math.min(m - 1, Math.floor((i * m) / n)) : -1;
}

/**
 * The rail's entries: the server's index of user messages, then the user
 * messages shown since (sent here, not in the index yet), by position or id.
 */
export function railEntries(index, loaded) {
  const out = [...(index || [])];
  const last = out.length ? out[out.length - 1].seq : -1;
  for (const m of loaded || []) {
    if (!m || m.role !== 'user') continue;
    if (m.seq != null ? m.seq > last : !out.some((x) => x.id && x.id === m.id)) {
      out.push({ seq: m.seq != null ? m.seq : null, id: m.id || null, at: m.at || null, text: String(m.text || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 2).join('\n').slice(0, 160) });
    }
  }
  return out;
}

/** The turn being read: the last user message at or above the message at the top of the view (by position). */
export function currentEntry(entries, seq) {
  if (seq == null) return -1;
  let cur = -1;
  for (let i = 0; i < entries.length; i++) { if (entries[i].seq != null && entries[i].seq <= seq) cur = i; else if (entries[i].seq != null) break; }
  return cur;
}
