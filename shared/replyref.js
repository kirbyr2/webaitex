// References to agent replies: what a Note on a reply links to (update39).
//
//   codex/<thread>/<turn>/<item>#text=1473-1487
//   claude/<session>/<message>#text=…
//   antigravity/<session>/<reply>#text=…
//
// Each id is URL-encoded on its own (what the ids are: replynotes.jsx, and
// server/agents/replynames.js for Antigravity); #text= gives the quoted
// ranges of the reply's visible text ("a-b", several separated by ";"). In a
// message the reference is the target of a Markdown link whose label says
// whose reply it is; the chat shows the label, shortened when long.
import { wide } from './fileref.js';

const IDS = { codex: 3, claude: 2, antigravity: 2 }; // how many, the conversation's first
const enc = encodeURIComponent;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** A reply's reference without a passage. ids: the reply's within its conversation. */
export const replyRef = (agent, sessionId, ids) => [agent, enc(sessionId), ...ids.map(enc)].join('/');
export const refWithRanges = (base, ranges) => `${base}#text=${ranges.map(([a, b]) => `${a}-${b}`).join(';')}`;

/** The passage of a reference: [[a, b], …], empty when it names none. */
export function rangesOf(ref) {
  const m = /#text=([\d;-]+)$/.exec(ref || '');
  if (!m) return [];
  return m[1].split(';').map((x) => x.split('-').map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite) && p[0] <= p[1]);
}

/**
 * { agent, sessionId, ids, base, ranges }, or null for anything else: a file
 * in a folder called "claude" has neither a passage nor a conversation's id
 * (not asked for a reference known to be a reply's: sure).
 */
export function parseReplyRef(target, { sure = false } = {}) {
  const m = /^(codex|claude|antigravity)\/([^\s#<>]+)(#text=[\d;-]+)?$/.exec(String(target || '').trim());
  if (!m) return null;
  let ids;
  try { ids = m[2].split('/').map(decodeURIComponent); } catch { return null; }
  if (ids.length !== IDS[m[1]] || ids.some((x) => !x) || (!sure && !m[3] && !UUID.test(ids[0]))) return null;
  return { agent: m[1], sessionId: ids[0], ids: ids.slice(1), base: `${m[1]}/${m[2]}`, ranges: rangesOf(m[3]) };
}

/** The Markdown link of a reply Note. */
export const replyLinkSource = (label, ref) => `[${String(label).replace(/\s+/g, ' ').trim().replace(/[[\]\\]/g, '\\$&')}](<${ref}>)`;

/** A long label (the conversation's title is in it) cut with an ellipsis: one line of the chat. */
export function shortReplyLabel(label, max = 32) {
  if (wide(label) <= max) return label;
  let out = '';
  let w = 1;
  for (const c of label) { w += wide(c); if (w > max) break; out += c; }
  return `${out.trimEnd()}…`;
}

const STOP = /[.!?…]+[”’"')\]]*(?=\s|$)|[。！？]+[”’」』）]*|\n+/g;
/** Where a few sentences around a passage [a, b) of a text begin and end, at most `max` characters away: [from, to]. */
export function sentencesAround(text, a, b, { sentences = 2, max = 300 } = {}) {
  const ends = [...text.slice(0, a).matchAll(STOP)].map((m) => m.index + m[0].length);
  let from = ends.length >= sentences ? ends[ends.length - sentences] : 0;
  if (a - from > max) { const cut = text.slice(a - max, a).search(/\s/); from = a - max + Math.max(0, cut); }
  let to = text.length;
  let n = 0;
  for (const m of text.slice(b).matchAll(STOP)) { n += 1; if (n >= sentences) { to = b + m.index + m[0].length; break; } }
  if (to - b > max) { const cut = text.slice(b, b + max).search(/\s\S*$/); to = b + (cut > 0 ? cut : max); }
  while (from < a && /\s/.test(text[from])) from += 1;
  while (to > b && /\s/.test(text[to - 1])) to -= 1;
  return [from, to];
}
