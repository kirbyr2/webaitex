// What an own message is called in the chat's navigation rail (update41): its
// first two lines, as one would read them in the chat. Used by the server's
// index and by the page for messages sent since.
import { noteSource, SECTION_BREAK } from './message.js';
import { compactLabel, plainLinks, parseFileRef, shortName } from './fileref.js';
import { parseReplyRef, shortReplyLabel } from './replyref.js';

const LINK = /\[((?:\\.|[^\]\\\n])+)\]\((?:<([^<>\n]+)>|([^)\s]+))\)/g;
const plain = (label) => label.replace(/\\([[\]\\])/g, '$1');

/** The short name of the place a Note's first line links to, or null when the line is no Note's. */
export function placeName(line) {
  const l = String(line || '').trim();
  const [first] = l.matchAll(LINK);
  if (!first) { const bare = /^\S+#page=[\d-]+$/.test(l) && parseFileRef(l); return bare ? shortName(bare.path.split('/').pop()) : null; }
  const [whole, label, a, b] = first;
  const target = a || b;
  if (whole === l && parseReplyRef(target)) return shortReplyLabel(plain(label));
  return noteSource(l) ? compactLabel(plain(label), target) || shortName(plain(label)) : null;
}

const OWN = /^(?:(?:See|Listen to) (?:the (?:image|recording)|(?:image|recording) \d+|(?:image|recording)s \d+[\d–, ]*)\.(?:\s+|$))+/;
/** A section without the names of its images and recordings (message.js), which the user didn't write. */
const written = (s) => s.replace(OWN, '');

/** A Note's section of a message: what was written in it, or its place's name; null for other text. */
function noteText(section) {
  const lines = section.replace(/^\n+/, '').split('\n');
  const name = placeName(lines[0]);
  if (!name) return null;
  let k = 1;
  while (k < lines.length && /^>/.test(lines[k])) k += 1;
  const own = lines.slice(k).join('\n').trim();
  return written(own) || name;
}

/** Display formulas on one line, as inline ones. */
const flat = (s) => s.replace(/\$\$([\s\S]+?)\$\$/g, (_, x) => `$${x.replace(/\s+/g, ' ').trim()}$`).replace(/\\\[([\s\S]+?)\\\]/g, (_, x) => `$${x.replace(/\s+/g, ' ').trim()}$`);

/** At most n characters, never ending inside a formula. */
export function cutLine(s, n) {
  if (s.length <= n) return s;
  let out = s.slice(0, n - 1);
  if ((out.match(/(?<!\\)\$/g) || []).length % 2) out = out.slice(0, out.lastIndexOf('$'));
  const open = out.lastIndexOf('\\(');
  if (open > out.lastIndexOf('\\)')) out = out.slice(0, open);
  return `${out.trimEnd()}…`;
}

export function promptLines(text, max = 160) {
  const parts = String(text || '').split(SECTION_BREAK);
  const lines = [];
  for (const p of parts) {
    // (The message begins with a Note: each Note by what was written in it.)
    const own = noteText(p) ?? (parts.length > 1 ? written(p) : p);
    lines.push(...plainLinks(flat(own)).split('\n').map((l) => l.trim()).filter(Boolean));
    if (lines.length > 1) break;
  }
  return cutLine(lines.slice(0, 2).join('\n'), max);
}
