// The running turn of a conversation, and joining it to the conversation's
// history. The server keeps what the turn has shown so far (its message, the
// texts and tools) and hands it to a page that connects; the page joins it to
// the batches of the native history, which may hold none, some or all of it.
//
// In a page's messages, those of the history have a position (seq). The
// turn's own come after them: without a position, or marked `turn` (its
// message, as the history has it).

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const time = (v) => (typeof v === 'number' ? v : Date.parse(v) || 0);
const SKEW_MS = 5000;
const KEEP_ITEMS = 400;
const SNAPSHOT_CHARS = 400_000;

// ---------------------------------------------------------------------------
// The server's record of a turn.

/** at: when its message was sent. The agent's turn began `since`, by the prompt sent at `promptAt` (null: by itself). */
export function newTurn({ id = null, parts = null, at = Date.now() } = {}) {
  const turn = { id, startedAt: Date.now(), since: at, promptAt: parts ? at : null, n: 0, messages: [], truncated: false };
  if (parts) {
    const text = parts.filter((p) => p.type === 'text' && p.text).map((p) => p.text).join('\n\n');
    const images = parts.filter((p) => p.type === 'image').length;
    const voice = !text && !images && parts.some((p) => p.type === 'audio'); // (nothing but recordings; they are in the history)
    turn.messages.push({ id: `turn-${id}-u`, role: 'user', text, ...(images ? { imageCount: images } : {}), ...(voice ? { voice } : {}), at, task: id, fromServer: true });
  }
  return turn;
}

function openReply(turn) {
  const last = turn.messages[turn.messages.length - 1];
  if (last && last.role === 'assistant' && !last.doneAt) return last;
  const m = { id: `turn-${turn.id}-${turn.n++}`, role: 'assistant', items: [] };
  turn.messages.push(m);
  return m;
}

/**
 * What an event adds to the turn. A message sent into the reply and the end of
 * the agent's turn finish the reply so far: the event gets its time (doneAt)
 * and, at the end, the time since the prompt (took), for the pages.
 */
export function addToTurn(turn, ev) {
  if (ev.type === 'user_message' || ev.type === 'turn_completed') {
    const last = turn.messages[turn.messages.length - 1];
    const reply = last && last.role === 'assistant' && !last.doneAt ? last : null;
    const end = ev.type === 'turn_completed';
    if (end) ev.doneAt = ev.at; else if (!ev.doneAt) ev.doneAt = reply ? reply.workAt : null;
    if (end && turn.promptAt != null) ev.took = Math.max(0, ev.at - turn.promptAt);
    if (reply && ev.doneAt) { reply.doneAt = ev.doneAt; if (ev.took != null) reply.took = ev.took; }
    if (end || ev.mode === 'next') { turn.since = ev.at; turn.promptAt = end ? null : ev.at; }
    if (!end) turn.messages.push({ id: `turn-${turn.id}-${turn.n++}`, role: 'user', text: ev.text || '', at: ev.at, steered: ev.mode, fromServer: true });
    return;
  }
  if (ev.type === 'error') { openReply(turn).items.push({ id: `turn-${turn.id}-e${turn.n++}`, kind: 'error', text: ev.message }); return; }
  const id = ev.type === 'text_delta' ? ev.itemId : ev.type === 'item' ? ev.item.id : null;
  if (id == null) return;
  const owner = turn.messages.find((m) => m.role === 'assistant' && m.items.some((i) => i.id === id));
  const m = owner || openReply(turn);
  m.workAt = Date.now();
  const at = m.items.findIndex((i) => i.id === id);
  if (ev.type === 'text_delta') {
    if (at >= 0) m.items[at].text = (m.items[at].text || '') + ev.text;
    else m.items.push({ id, kind: 'assistant', text: ev.text, streaming: true });
  } else if (at >= 0) m.items[at] = { ...m.items[at], ...ev.item, streaming: false };
  else m.items.push({ ...ev.item });
  // A very long turn keeps its latest part (the history has the rest).
  while (m.items.length > KEEP_ITEMS) { m.items.shift(); turn.truncated = true; }
}

const sizeOf = (i) => 100 + ['text', 'output', 'detail', 'data', 'title'].reduce((n, k) => n + (typeof i[k] === 'string' ? i[k].length : 0), 0);

/** The turn for a page that connects: all of it, or its latest part (truncated). */
export function turnSnapshot(turn, budget = SNAPSHOT_CHARS) {
  if (!turn) return null;
  const messages = [];
  let left = budget;
  let truncated = turn.truncated;
  for (let i = turn.messages.length - 1; i >= 0; i -= 1) {
    const m = turn.messages[i];
    if (m.role === 'user') {
      if (truncated && i === 0) break;
      messages.unshift({ ...m });
      continue;
    }
    const items = [];
    for (let k = m.items.length - 1; k >= 0; k -= 1) {
      left -= sizeOf(m.items[k]);
      if (left < 0 && (items.length || messages.length)) { truncated = true; break; }
      items.unshift({ ...m.items[k] });
    }
    if (items.length) messages.unshift({ ...m, items });
    if (left < 0) { truncated = true; break; }
  }
  return { id: turn.id, startedAt: turn.startedAt, truncated, messages };
}

// ---------------------------------------------------------------------------
// The page's side.

/** The part of a page's messages that is the running turn. */
export function turnPart(messages) {
  const i = (messages || []).findIndex((m) => m.turn || m.seq == null);
  return i < 0 ? [] : messages.slice(i);
}

/** Where the history repeats the turn's items: [message, item], by id, else by text; null when it does not. */
function overlap(history, turn, after) {
  const ids = new Set();
  const texts = new Set();
  for (const m of turn) for (const i of m.items || []) {
    if (i.id != null) ids.add(i.id);
    if (i.kind === 'assistant' && !i.streaming && norm(i.text)) texts.add(norm(i.text));
  }
  const find = (same) => {
    for (const [j, m] of history.entries()) {
      if (m.role !== 'assistant' || (after != null && m.seq != null && m.seq < after)) continue;
      const k = m.items.findIndex(same);
      if (k >= 0) return [j, k];
    }
    return null;
  };
  return find((i) => i.id != null && ids.has(i.id)) || find((i) => i.kind === 'assistant' && texts.has(norm(i.text)));
}

/**
 * Where the history has one of the turn's messages sent by the user:
 * [position in the history, position in the turn], the latest it has; null
 * for none. (The same words may have been sent before: earlier positions,
 * earlier times and as many repetitions as the turn's do not count.)
 */
function recorded(history, turn, after) {
  for (let k = turn.length - 1; k >= 0; k -= 1) {
    const mine = turn[k];
    if (mine.role !== 'user' || mine.steered) continue;
    const text = norm(mine.text);
    const same = [];
    for (const [i, h] of history.entries()) {
      if (h.role !== 'user') continue;
      if (h.id === mine.id) return [i, k];
      if (norm(h.text) !== text || (after != null && h.seq != null && h.seq < after)) continue;
      if (mine.fromServer && h.at && time(h.at) < time(mine.at) - SKEW_MS) continue;
      same.push(i);
    }
    const repeated = after == null ? 1 : turn.slice(0, k + 1).filter((m) => m.role === 'user' && norm(m.text) === text).length;
    if (same.length >= repeated) return [same[same.length - 1], k];
  }
  return null;
}

/**
 * The history followed by the running turn, each message once. What the
 * history already has of the turn gives way to the turn's own record (which
 * goes on growing), except the turn's message: the history's is kept, marked.
 * after: the first position that can belong to the turn, when known.
 */
export function joinTurn(history, turn, { after = null } = {}) {
  if (!turn.length) return history;
  const sent = recorded(history, turn, after);
  if (sent) {
    const h = history[sent[0]];
    return [...history.slice(0, sent[0]), h.seq == null ? h : { ...h, turn: true }, ...turn.slice(sent[1] + 1)];
  }
  const at = overlap(history, turn, after);
  if (!at) return [...history, ...turn];
  const [j, k] = at;
  const before = history.slice(0, j);
  if (k > 0) return [...before, { ...history[j], items: history[j].items.slice(0, k), turn: true }, ...turn];
  // Its message reads differently in the history: the history's stays.
  const prev = before[before.length - 1];
  if (turn[0].role === 'user' && prev && prev.role === 'user') { before[before.length - 1] = { ...prev, turn: true }; return [...before, ...turn.slice(1)]; }
  return [...before, ...turn];
}

/** A page's messages with the server's record of the running turn in place of the page's own (which may have gaps). */
export function withSnapshot(messages, snap) {
  const all = (messages || []).filter((m) => !m.pending);
  const waiting = (messages || []).filter((m) => m.pending); // sent, not known to be taken yet
  let from = all.length;
  const turn = snap.messages.map((m) => {
    if (m.role !== 'user') return m;
    const same = (u) => u.role === 'user' && (m.task != null && u.task === m.task || norm(u.text) === norm(m.text));
    const w = waiting.findIndex(same);
    if (w >= 0) return { ...waiting.splice(w, 1)[0], pending: false, at: m.at }; // taken: with its images and details
    for (let i = all.length - 1; i >= 0 && (all[i].seq == null || all[i].turn); i -= 1) {
      if (same(all[i])) { from = Math.min(from, i); return all[i].seq == null ? { ...all[i], at: m.at } : all[i]; }
    }
    return m;
  });
  const last = turn[turn.length - 1];
  if (last && last.role === 'assistant') turn[turn.length - 1] = { ...last, live: true };
  return [...joinTurn(all.slice(0, from), turn), ...waiting];
}
