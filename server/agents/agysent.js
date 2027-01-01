// Messages sent to Antigravity from WebAiTeX, with copies of their images
// (update37) and recordings (update46) and the times of the messages and
// replies (update43). Antigravity's replayed history has no times, no
// recordings, and may leave images out (a message of these alone then
// vanishes altogether) or name only a file of its own, so each prompt is
// recorded as it is sent, and merged into the history when it is read: every
// image and recording on its own message, in order, once. Kept in
// the configuration directory: antigravity/sent/<conversation>.json and
// antigravity/images/<sha256>.<ext>.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CONFIG_DIR, writeJsonAtomic } from '../config.js';
import { imageSize, contentName } from '../convpage.js';
import { AUDIO_MIME, wavSeconds } from '../../shared/recording.js';
import { addTook } from '../../shared/chattimes.js';

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', [AUDIO_MIME]: 'wav' };
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', wav: AUDIO_MIME };
const KEEP_BYTES = 500 * 1024 * 1024; // all copies together; the oldest go first
const COPY = /^[0-9a-f]{64}\.(?:png|jpg|gif|webp|wav)$/;
export const REPLY_CHARS = 200; // how much of a reply's first text marks its start
const ID = /^[\w.-]{1,128}$/;
const imagesDir = () => path.join(CONFIG_DIR, 'antigravity', 'images');
const sentFile = (id) => path.join(CONFIG_DIR, 'antigravity', 'sent', `${id}.json`);

/** A stored copy's file by its name, or null. */
export function copyFile(name) {
  if (!COPY.test(String(name || ''))) return null;
  const f = path.join(imagesDir(), name);
  return fs.existsSync(f) ? { file: f, mime: MIME[name.split('.').pop()] } : null;
}

function prune(maxBytes) {
  const dir = imagesDir();
  const all = fs.readdirSync(dir).map((n) => { try { const st = fs.statSync(path.join(dir, n)); return { n, size: st.size, at: st.mtimeMs }; } catch { return null; } }).filter(Boolean).sort((a, b) => b.at - a.at);
  let total = 0;
  for (const x of all) { total += x.size; if (total > maxBytes && x !== all[0]) { try { fs.unlinkSync(path.join(dir, x.n)); } catch { /* gone */ } } }
}

function storeCopy(p, maxBytes) {
  const ext = p.type === 'audio' ? 'wav' : EXT[p.mime] || 'png';
  const buf = Buffer.from(p.data, 'base64');
  const copy = `${contentName(buf)}.${ext}`;
  const f = path.join(imagesDir(), copy);
  fs.mkdirSync(imagesDir(), { recursive: true, mode: 0o700 });
  if (fs.existsSync(f)) { const now = new Date(); fs.utimesSync(f, now, now); } else { fs.writeFileSync(f, buf, { mode: 0o600 }); prune(maxBytes); }
  if (p.type === 'audio') return { copy, mime: p.mime || AUDIO_MIME, seconds: p.seconds || wavSeconds(buf) || 0 };
  const size = imageSize(p.data);
  return { copy, mime: MIME[ext], ...(size || {}) };
}

export function readSent(id) {
  if (!ID.test(String(id || ''))) return [];
  try { const r = JSON.parse(fs.readFileSync(sentFile(id), 'utf8')); return Array.isArray(r) ? r : []; } catch { return []; }
}

const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const digest = (s) => crypto.createHash('sha256').update(norm(s)).digest('hex').slice(0, 24);
const textParts = (parts) => (parts || []).filter((p) => p.type === 'text' && p.text).map((p) => p.text).join('\n\n');

/**
 * Record a prompt as it is sent (never throws: a full disk must not stop the
 * message). at: its time; steer: sent into a running reply. Its record id, or null.
 */
export function recordSent(id, parts, { at = Date.now(), steer = false, maxBytes = KEEP_BYTES } = {}) {
  if (!ID.test(String(id || ''))) return null;
  try {
    const list = readSent(id);
    const images = (parts || []).filter((p) => (p.type === 'image' || p.type === 'audio') && p.data).map((p) => storeCopy(p, maxBytes));
    // Text is kept only as a digest: Antigravity's own history has it.
    const text = textParts(parts);
    const rec = { id: crypto.randomBytes(6).toString('hex'), at, text: norm(text) ? digest(text) : '', images, ...(steer ? { steer } : {}) };
    writeJsonAtomic(sentFile(id), [...list, rec]);
    return rec.id;
  } catch (e) { console.error('antigravity images', e.message); return null; }
}

/** The recordings of a refused prompt: they are in no conversation, so their copies go (unless another message has the same). */
function dropRecordings(rec) {
  const gone = rec.images.filter((x) => isAudio(x) && copyFile(x.copy));
  if (!gone.length) return;
  const dir = path.dirname(sentFile('x'));
  const used = new Set(fs.readdirSync(dir).filter((f) => f.endsWith('.json')).flatMap((f) => readSent(f.slice(0, -5))).filter((r) => !r.dropped).flatMap((r) => (r.images || []).map((x) => x.copy)));
  for (const x of gone) if (!used.has(x.copy)) fs.rmSync(path.join(imagesDir(), x.copy), { force: true });
}

/** What is known of a recorded prompt later: where its reply starts ({ mid, tool, text }), when that was finished (done), or that it was refused. */
export function noteSent(id, recId, patch) {
  if (!recId) return;
  try {
    const list = readSent(id).map((r) => (r.id === recId ? { ...r, ...patch } : r));
    writeJsonAtomic(sentFile(id), list);
    const rec = list.find((r) => r.id === recId);
    if (patch.dropped && rec) dropRecordings(rec);
  } catch (e) { console.error('antigravity images', e.message); }
}

/** An image Antigravity names by a file of its own: read from its data directory only. */
function ownFile(uri) {
  try {
    const f = fs.realpathSync(/^file:/i.test(uri) ? fileURLToPath(uri) : uri);
    const root = fs.realpathSync(path.join(os.homedir(), '.gemini'));
    const mime = MIME[path.extname(f).slice(1).toLowerCase()];
    if (!mime || !f.startsWith(root + path.sep) || fs.statSync(f).size > 50 * 1024 * 1024) return null;
    return { mime, data: fs.readFileSync(f).toString('base64') };
  } catch { return null; }
}

const urlOf = (id, copy) => `/api/agents/session/image?${new URLSearchParams({ agent: 'antigravity', id, copy })}`;
const isAudio = (x) => /\.wav$/.test(x.copy);
/** A record's images and recordings as message parts; `replayed`: the images the history itself has, for a copy that is gone. */
const partsOf = (id, rec, replayed) => {
  const pictures = rec.images.filter((x) => !isAudio(x));
  return rec.images.map((im) => {
    const there = copyFile(im.copy) && { mime: im.mime, sha: im.copy.split('.')[0], url: urlOf(id, im.copy), lazy: true };
    if (isAudio(im)) return { type: 'audio', seconds: im.seconds, ...(there || { mime: im.mime, sha: im.copy.split('.')[0], unavailable: true }) };
    if (there) return { type: 'image', ...there, w: im.w, h: im.h };
    return replayed.length === pictures.length ? resolve(replayed[pictures.indexOf(im)]) : { type: 'image', mime: im.mime, unavailable: true };
  });
};
const resolve = (p) => {
  if (p.data) return p;
  if (p.type === 'audio') return { type: 'audio', mime: p.mime, unavailable: true };
  const own = p.uri ? ownFile(p.uri) : null;
  return own ? { type: 'image', ...own } : { type: 'image', mime: p.mime, name: p.name, unavailable: true };
};

/** Where a record's reply starts in messages[from..to): { at, item } or null. */
function replyStart(messages, from, to, a) {
  if (!a) return null;
  for (let i = from; i < to; i++) {
    const m = messages[i];
    if (m.role !== 'assistant') continue;
    let item = m.items.findIndex((x) => (a.mid && x.mid === a.mid) || (a.tool && x.kind === 'tool' && x.id === a.tool) || (a.text && x.kind === 'assistant' && norm(x.text).slice(0, REPLY_CHARS) === a.text));
    // The thinking before the reply belongs to it.
    while (item > 0 && m.items[item - 1].kind === 'reasoning') item -= 1;
    if (item >= 0) return { at: i, item };
  }
  return null;
}

/** The replayed history with the recorded images: { role, parts, … } messages as Transcript makes them. */
export function mergeSent(id, messages, records = readSent(id)) {
  let out = messages.slice();
  // Records and messages pair up by text, from the latest back: both are in order, and earlier ones may have no record.
  const pair = new Map();
  const sure = new Set(); // the records whose message is certain
  const words = out.map((m) => (m.role === 'user' ? (norm(m.text) ? digest(m.text) : '') : null));
  let limit = out.length;
  for (let r = records.length - 1; r >= 0; r--) {
    if (records[r].dropped) continue;
    const same = [];
    for (let k = limit - 1; k >= 0; k--) if (words[k] === records[r].text) same.push(k);
    // The same words sent more than once (in a terminal too): the one its reply follows.
    const next = (k) => { let e = k + 1; while (e < out.length && out[e].role !== 'user') e += 1; return e; };
    const found = same.find((k) => replyStart(out, k + 1, next(k), records[r].reply));
    const i = same.length ? found ?? same[0] : -1;
    if (i < 0) continue;
    pair.set(records[r], out[i]);
    limit = i;
    if (found != null || same.length <= records.slice(0, r + 1).filter((x) => !x.dropped && x.text === records[r].text).length) sure.add(records[r]);
  }
  const paired = new Set(pair.values());
  for (const m of out) if (m.role === 'user' && !paired.has(m)) m.parts = m.parts.map((p) => (p.type === 'text' ? p : resolve(p)));
  for (const [rec, m] of pair) {
    const replayed = m.parts.filter((p) => p.type === 'image');
    if (replayed.length === rec.images.length && replayed.every((p) => p.data) && !rec.images.some(isAudio)) continue;
    m.parts = [...m.parts.filter((p) => p.type === 'text'), ...(rec.images.length ? partsOf(id, rec, replayed) : m.parts.filter((p) => p.type !== 'text').map(resolve))];
  }
  // A message of images or recordings alone that the history leaves out: put back before its reply.
  records.forEach((rec, r) => {
    if (rec.dropped || pair.has(rec) || rec.text || !rec.images.length) return;
    const before = records.slice(0, r).reverse().map((x) => out.indexOf(pair.get(x))).find((i) => i >= 0);
    const after = records.slice(r + 1).map((x) => out.indexOf(pair.get(x))).find((i) => i >= 0);
    const m = { id: `agy-s${rec.id}`, role: 'user', parts: partsOf(id, rec, []), text: '', at: rec.at };
    const start = replyStart(out, before == null ? 0 : before + 1, after == null ? out.length : after, rec.reply);
    if (!start) out.splice(after == null ? out.length : after, 0, m);
    else if (!start.item) out.splice(start.at, 0, m);
    else {
      const a = out[start.at];
      out.splice(start.at, 1, { ...a, items: a.items.slice(0, start.item) }, m, { ...a, id: `${a.id}-${rec.id}`, items: a.items.slice(start.item) });
    }
    pair.set(rec, m);
    sure.add(rec);
  });
  // The times (update43): Antigravity's history has none.
  for (const [rec, m] of pair) {
    if (!sure.has(rec)) continue;
    m.at = rec.at;
    if (rec.steer) m.steered = 'active';
    const reply = out[out.indexOf(m) + 1];
    if (reply && reply.role === 'assistant' && rec.done) reply.doneAt = rec.done;
  }
  return addTook(out);
}
