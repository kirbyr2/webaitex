// Long conversations in batches (update28). The native history is read and
// parsed once and kept for a while (a few conversations, dropped when the
// conversation changes), then served in slices: the latest batch, the batch
// before or after a position, or a window around a message. Each message
// carries its position (seq) in the whole conversation. Large inline images
// are replaced by their dimensions and an address that serves them on demand.
// Search runs on the server over every message of the conversation.

export const BATCH = 40;
const KEEP = 8; // conversations kept parsed
const TTL_MS = 10 * 60_000;
const cache = new Map(); // `${agent}:${id}` -> { at, stamp, data }

/** Forget a conversation's parsed history (it changed). */
export function invalidate(agent, id) { cache.delete(`${agent}:${id}`); }

/**
 * The whole history, parsed once: read(agent, id) is the native reader;
 * stamp(agent, id) a cheap change marker (a file's mtime and size) or null.
 */
export async function fullHistory(agent, id, { read, stamp = async () => null }) {
  const key = `${agent}:${id}`;
  const s = await stamp(agent, id);
  const hit = cache.get(key);
  // Without a change marker (Codex) the parsed history is kept only briefly: the native CLI may add to it.
  const ttl = s == null ? 30_000 : TTL_MS;
  if (hit && Date.now() - hit.at < ttl && (s == null || hit.stamp === s)) { cache.delete(key); cache.set(key, hit); return hit.data; }
  const data = await read(agent, id);
  (data.messages || []).forEach((m, i) => { m.seq = i; });
  cache.set(key, { at: Date.now(), stamp: s, data });
  while (cache.size > KEEP) cache.delete(cache.keys().next().value);
  return data;
}

/** Width and height of a PNG, JPEG, GIF or WebP from its base64 data (null when unknown). */
export function imageSize(b64) {
  let b;
  try { b = Buffer.from(String(b64).slice(0, 65536), 'base64'); } catch { return null; }
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length > 10 && b.toString('ascii', 0, 3) === 'GIF') return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  if (b.length > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const kind = b.toString('ascii', 12, 16);
    if (kind === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') { const n = b.readUInt32LE(21); return { w: 1 + (n & 0x3fff), h: 1 + ((n >> 14) & 0x3fff) }; }
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i += 1; continue; }
      const marker = b[i + 1];
      const len = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      i += 2 + len;
    }
  }
  return null;
}

const LAZY_MIN = 2048; // inline images smaller than this stay inline
/**
 * A copy of a message for a batch: each large inline image (an object with
 * base64 `data` and an image mime or kind) becomes { url, w, h } (its data
 * is served by imageAt). path: the property path, to find it again.
 */
export function lazyImages(msg, urlFor) {
  const walk = (v, path) => {
    if (Array.isArray(v)) return v.map((x, i) => walk(x, `${path}.${i}`));
    if (!v || typeof v !== 'object') return v;
    const isImage = typeof v.data === 'string' && v.data.length >= LAZY_MIN && (v.type === 'image' || v.kind === 'image' || /^image\//.test(v.mime || ''));
    if (isImage) {
      const { data, ...rest } = v;
      const size = imageSize(data);
      return { ...rest, url: urlFor(path.slice(1)), lazy: true, ...(size ? { w: size.w, h: size.h } : {}) };
    }
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = walk(x, `${path}.${k}`);
    return out;
  };
  return walk(msg, '');
}

/** The image data at a property path of a message ({ mime, data } or null). */
export function imageAt(msg, path) {
  let v = msg;
  for (const k of String(path || '').split('.').filter(Boolean)) { if (v == null) return null; v = v[k]; }
  return v && typeof v.data === 'string' ? { mime: v.mime || 'image/png', data: v.data } : null;
}

// Estimated heights (update29): the chat reserves the space of the messages
// not loaded, so its scroll bar stands for the whole conversation from the
// start. An estimate in CSS pixels of the chat panel at its usual width, from
// the text's length and lines, tool calls (shown collapsed) and images.
const LINE_PX = 21;
const CHARS_PER_LINE = 70;
const MSG_PX = 34; // padding, the gap and the reply mark
const TOOL_PX = 30; // a collapsed tool call
const MAX_IMAGE_PX = 320;

const textPx = (text) => {
  if (!text) return 0;
  let lines = 0;
  for (const line of String(text).split('\n')) lines += Math.max(1, Math.ceil(line.length / CHARS_PER_LINE));
  return lines * LINE_PX;
};
const imagePx = (v) => (v && v.w && v.h ? Math.min(MAX_IMAGE_PX, Math.round(v.h * Math.min(1, 360 / v.w))) : 180);

/** A message's estimated height in the chat (px). */
export function estimateHeight(m) {
  if (!m) return MSG_PX;
  let px = MSG_PX;
  if (typeof m.text === 'string') px += textPx(m.text);
  for (const p of Array.isArray(m.parts) ? m.parts : []) {
    if (!p) continue;
    if (p.type === 'image') px += imagePx(p.data ? imageSize(p.data) : p);
    else if (typeof p.text === 'string' && p.text !== m.text) px += textPx(p.text);
  }
  for (const it of Array.isArray(m.items) ? m.items : []) {
    if (!it) continue;
    if (it.kind === 'assistant' || it.kind === 'plan') px += textPx(it.text);
    else if (it.kind === 'image') px += imagePx(it.data ? imageSize(it.data) : it);
    else if (it.kind === 'error' || it.kind === 'note') px += textPx(it.text) + 6;
    else px += TOOL_PX; // tool calls and reasoning: collapsed
  }
  return Math.round(px);
}

/** The estimated height of every message of a parsed history (kept with it). */
export function estimatedHeights(data) {
  const msgs = (data && data.messages) || [];
  if (!data.heights || data.heights.length !== msgs.length) data.heights = msgs.map(estimateHeight);
  return data.heights;
}

/** Native ids of a message, for a window around it (a reply Note's message, a search match). */
function matches(m, target) {
  if (!target) return false;
  if (m.id === target) return true;
  if (m.turnId && m.turnId === target) return true;
  // Claude Code replies: message ids are "<uuid>:<n>"; codex items live in an assistant message.
  if (typeof m.id === 'string' && m.id.split(':')[0] === target) return true;
  return Array.isArray(m.items) && m.items.some((it) => it && (it.id === target || (typeof it.id === 'string' && it.id.split(':')[0] === target)));
}

/**
 * One slice of a history: the latest batch (default), the batch before
 * `before` or from `after`, or a window around a message id or position.
 * Returns { messages, start, end, total }.
 */
export function slice(messages, { before = null, after = null, around = null, aroundSeq = null, limit = BATCH, context = 6 } = {}) {
  const total = messages.length;
  const n = Math.max(1, Math.min(200, Number(limit) || BATCH));
  let start;
  let end;
  if (around != null || aroundSeq != null) {
    let i = aroundSeq != null ? Number(aroundSeq) : messages.findIndex((m) => matches(m, around));
    if (!(i >= 0 && i < total)) i = total - 1;
    start = Math.max(0, i - context);
    end = Math.min(total, i + context + 1);
  } else if (before != null) {
    end = Math.max(0, Math.min(total, Number(before)));
    start = Math.max(0, end - n);
  } else if (after != null) {
    start = Math.max(0, Math.min(total, Number(after)));
    end = Math.min(total, start + n);
  } else {
    end = total;
    start = Math.max(0, total - n);
  }
  return { messages: messages.slice(start, end), start, end, total };
}

/** The searchable text of a message: its own text, its parts' and its items' (tool output included). */
export function messageText(m) {
  const out = [];
  const walk = (v, key) => {
    if (typeof v === 'string') { if (['text', 'output', 'command', 'summary', 'aggregatedOutput', 'content', 'result', 'title', 'detail', 'input'].includes(key)) out.push(v); return; }
    if (Array.isArray(v)) { for (const x of v) walk(x, key); return; }
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k !== 'data') walk(x, k); }
  };
  if (typeof m.text === 'string') out.push(m.text);
  walk(m.parts, 'parts');
  walk(m.items, 'items');
  return out.join('\n');
}

/**
 * Search every message (case-insensitive): { total, matches: [{ n, seq, id, index, offset }] },
 * index being the match's number inside its message and offset its position in the message's text.
 */
export function search(messages, query, { max = 2000 } = {}) {
  const q = String(query || '').toLowerCase();
  const matchesOut = [];
  let total = 0;
  if (!q) return { total: 0, matches: [] };
  for (const m of messages) {
    const text = messageText(m).toLowerCase();
    let at = text.indexOf(q);
    let index = 0;
    while (at >= 0) {
      if (matchesOut.length < max) matchesOut.push({ n: total, seq: m.seq, id: m.id, index, offset: at });
      total += 1; index += 1;
      at = text.indexOf(q, at + q.length);
    }
  }
  return { total, matches: matchesOut };
}
