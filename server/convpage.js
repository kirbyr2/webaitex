// Long conversations in batches (update28). The native history is read and
// parsed once and kept for a while (a few conversations, dropped when the
// conversation changes), then served in slices: the latest batch, the batch
// before or after a position, or a window around a message. Each message
// carries its position (seq) in the whole conversation. Large inline images
// are replaced by their dimensions and an address that serves them on demand,
// recordings always, by their length (they are loaded when they are played).
// Search runs on the server over every message of the conversation.

import crypto from 'node:crypto';
import { messageWeight } from '../shared/chatweight.js';
import { promptLines } from '../shared/promptline.js';
import { namedReply } from './agents/replynames.js';
import { VOICE_TITLE, isSpoken, wavSeconds } from '../shared/recording.js';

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

/** What an image's content is called (update39): its SHA-256. Its address has it, so a different picture always has a different one. */
export const contentName = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const names = new WeakMap(); // an image of a parsed history → its name
function nameOf(image) {
  let n = names.get(image);
  if (!n) { n = contentName(Buffer.from(image.data, 'base64')); names.set(image, n); }
  return n;
}
const isImage = (v) => typeof v.data === 'string' && (v.type === 'image' || v.kind === 'image' || /^image\//.test(v.mime || ''));
const isAudio = (v) => v.type === 'audio' && typeof v.data === 'string';
/** How long a recording of a history plays, from the beginning of its base64 data. */
const secondsOf = (v) => { const pad = /={0,2}$/.exec(v.data)[0].length; return v.seconds || wavSeconds(Buffer.from(v.data.slice(0, 5464), 'base64'), (v.data.length / 4) * 3 - pad) || 0; };

const LAZY_MIN = 2048; // inline images smaller than this stay inline
/**
 * A copy of a message for a batch: each inline image (an object with base64
 * `data` and an image mime or kind) has its content's name, `sha`; a large one
 * becomes { sha, url, w, h } (its data is served by imageAt).
 * urlFor(path, sha): its address; path: the property path, to find it again.
 * nameFor(sha): the name it was sent under, for one without its own.
 * only: 'audio' for its recordings alone.
 */
export function lazyImages(msg, urlFor, nameFor = () => null, only = null) {
  const named = (v, sha) => { const name = v.name || nameFor(sha); return name ? { name } : {}; };
  const walk = (v, path) => {
    if (Array.isArray(v)) return v.map((x, i) => walk(x, `${path}.${i}`));
    if (!v || typeof v !== 'object') return v;
    if (isAudio(v)) {
      const { data, ...rest } = v;
      const sha = nameOf(v);
      return { ...rest, sha, ...named(v, sha), url: urlFor(path.slice(1), sha), lazy: true, seconds: secondsOf(v) };
    }
    if (isImage(v) && only !== 'audio') {
      const { data, ...rest } = v;
      const sha = nameOf(v);
      if (data.length < LAZY_MIN) return { ...v, sha, ...named(v, sha) };
      const size = imageSize(data);
      return { ...rest, sha, ...named(v, sha), url: urlFor(path.slice(1), sha), lazy: true, ...(size ? { w: size.w, h: size.h } : {}) };
    }
    const out = (v.type === 'image' || v.type === 'audio') && v.sha ? named(v, v.sha) : {};
    for (const [k, x] of Object.entries(v)) out[k] = walk(x, `${path}.${k}`);
    return out;
  };
  return walk(msg, '');
}

/** The image or recording named `sha` in a conversation's messages: at that place, else (the messages before it changed) wherever it is now. { type, mime, data } or null. */
export function imageAt(messages, seq, path, sha) {
  let v = messages[seq];
  for (const k of String(path || '').split('.').filter(Boolean)) v = v == null ? null : v[k];
  const isIt = (x) => isImage(x) || isAudio(x);
  const found = v && typeof v === 'object' && isIt(v) && nameOf(v) === sha ? v : null;
  const walk = (x) => {
    if (!x || typeof x !== 'object') return null;
    if (!Array.isArray(x) && isIt(x)) return nameOf(x) === sha ? x : null;
    for (const y of Object.values(x)) { const r = walk(y); if (r) return r; }
    return null;
  };
  const im = found || walk(messages);
  return im ? { type: isAudio(im) ? 'audio' : 'image', mime: im.mime || 'image/png', data: im.data } : null;
}

// The navigation rail's index (update30, update31): every user message's
// position, time and opening text, with the weight of each message of its
// turn (the prompt and the replies up to the next prompt), so the chat can
// share the rail out by length and jump to any prompt without loading the
// conversation. Kept with the parsed history.
const RAIL_TEXT = 160;

/** The opening text of a user message (shared/promptline.js), cut to RAIL_TEXT characters; of one without text but with a recording, VOICE_TITLE. */
export function openingText(m) {
  let text = typeof m.text === 'string' ? m.text : '';
  if (!text && Array.isArray(m.parts)) text = m.parts.filter((p) => p && p.type === 'text' && typeof p.text === 'string').map((p) => p.text).join('\n');
  return promptLines(text, RAIL_TEXT) || (isSpoken(m) ? VOICE_TITLE : '');
}

/**
 * [{ seq, at, text, ws }] for every user message of a parsed history: ws the
 * weights of the turn's messages from the prompt on (messages before the
 * first prompt belong to no turn).
 */
export function userIndex(data) {
  const msgs = (data && data.messages) || [];
  if (!data.userIndex || data.userIndexOf !== msgs.length) {
    const out = [];
    for (const m of msgs) {
      if (!m) continue;
      if (m.role === 'user') out.push({ seq: m.seq, at: m.at || null, text: openingText(m), ws: [messageWeight(m)] });
      else if (out.length) out[out.length - 1].ws.push(messageWeight(m));
    }
    data.userIndex = out;
    data.userIndexOf = msgs.length;
  }
  return data.userIndex;
}

/** Native ids of a message, for a window around it (a reply Note's message, a search match). */
function matches(m, target) {
  if (!target) return false;
  if (m.id === target) return true;
  if (m.turnId && m.turnId === target) return true;
  // Claude Code replies: message ids are "<uuid>:<n>"; codex items live in an assistant message.
  if (typeof m.id === 'string' && m.id.split(':')[0] === target) return true;
  return Array.isArray(m.items) && m.items.some((it) => it && (it.id === target || it.ref === target || (typeof it.id === 'string' && it.id.split(':')[0] === target)));
}

/**
 * The reply that a reference means (shared/replyref.js): { ids, texts }, its
 * ids and its texts in order; null when the conversation does not have it.
 */
export function findReply(messages, { agent, ids }) {
  if (agent === 'antigravity') {
    const it = namedReply(messages, ids[0]);
    return it && { ids: [it.ref], texts: [it.text] };
  }
  const texts = [];
  for (const m of messages) for (const it of m.items || []) {
    if (it.kind !== 'assistant' || typeof it.id !== 'string') continue;
    if (agent === 'codex' ? it.id === ids[1] && (it.turnId || m.turnId) === ids[0] : it.id.split(':')[0] === ids[0]) texts.push(it.text);
  }
  return texts.length ? { ids, texts } : null;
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
