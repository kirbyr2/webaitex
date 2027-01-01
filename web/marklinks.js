// Links of an agent's reply that quote words of the document (update46, item
// 7): [by orthogonality: the cross term vanishes](<sections/intro.tex:135> "orthogonal").
// The part before the first colon is the link, what follows explains, and
// the words in quotation marks only say which place is meant. Pure: the
// chat's Markdown (markdown.js) and the marks in the documents (docmarks.js)
// read them alike.

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Where the formula or code that begins at i ends, or i when none does. */
function past(s, i) {
  const c = s[i];
  if (c === '\\' && (s[i + 1] === '(' || s[i + 1] === '[')) { const e = s.indexOf(s[i + 1] === '(' ? '\\)' : '\\]', i + 2); return e > i + 2 ? e + 2 : i; }
  // (a command with its argument: \ref{thm:main})
  if (c === '\\' && /^\\[a-zA-Z]+\*?\{/.test(s.slice(i, i + 40))) {
    for (let j = s.indexOf('{', i), deep = 0; j < s.length && s[j] !== '\n'; j += 1) {
      if (s[j] === '\\') j += 1;
      else if (s[j] === '{') deep += 1;
      else if (s[j] === '}' && !(deep -= 1)) return j + 1;
    }
    return i;
  }
  if (c === '`') { let n = 1; while (s[i + n] === '`') n += 1; const e = s.indexOf('`'.repeat(n), i + n); return e > 0 ? e + n : i; }
  if (c !== '$') return i;
  if (s[i + 1] === '$') { const e = s.indexOf('$$', i + 2); return e > i + 2 ? e + 2 : i; }
  if (!s[i + 1] || /\s/.test(s[i + 1])) return i;
  for (let j = i + 1; j < s.length; j += 1) {
    if (s[j] === '\\') { j += 1; continue; }
    if (s[j] === '$') return j > i + 1 && !/\s/.test(s[j - 1]) && !/\d/.test(s[j + 1] || '') ? j + 1 : i;
  }
  return i;
}

/** The link that begins at s[i] === '[': { e, label, target, words }, or null. */
function linkAt(s, i) {
  let k = i + 1;
  let depth = 0;
  for (; k < s.length; k += 1) {
    const c = s[k];
    if (c === '\n' && /^\n[ \t]*(?:\n|[-*+] |\d+\. )/.test(s.slice(k, k + 40))) return null; // (a label doesn't go on in another paragraph)
    const e = past(s, k);
    if (e > k) { k = e - 1; continue; }
    if (c === '\\') k += 1;
    else if (c === '[') depth += 1;
    else if (c === ']') { if (!depth) break; depth -= 1; }
  }
  if (k >= s.length || s[k + 1] !== '(' || k === i + 1) return null;
  const m = /^\((?:<([^<>\n]+)>|([^\s()<>"]+(?:\([^\s()<>"]*\)[^\s()<>"]*)*))\s+"([\s\S]*?)"\s*\)/.exec(s.slice(k + 1, k + 4001));
  if (!m) return null;
  return { e: k + 1 + m[0].length, label: s.slice(i + 1, k), target: m[1] || m[2], words: m[3] };
}

/** Every link with words in quotation marks in a Markdown text, outside code: [{ s, e, label, target, words }]. */
export function markLinksIn(text) {
  const s = String(text || '');
  const out = [];
  if (!/\]\([^\n]*"/.test(s)) return out;
  let fence = null;
  for (let i = 0; i < s.length; i += 1) {
    if (i === 0 || s[i - 1] === '\n') {
      const f = FENCE.exec(s.slice(i, i + 90));
      if (f && !fence) fence = f[1];
      else if (f && f[1][0] === fence[0] && f[1].length >= fence.length) { fence = null; }
      if (f || fence) { const e = s.indexOf('\n', i); if (e < 0) break; i = e; continue; }
    }
    const e = past(s, i);
    if (e > i) { i = e - 1; continue; }
    if (s[i] === '\\') { i += 1; continue; }
    if (s[i] !== '[' || s[i - 1] === '!') continue;
    const l = linkAt(s, i);
    if (!l) continue;
    out.push({ s: i, ...l, label: l.label.replace(/\s*\n\s*/g, ' ') });
    i = l.e - 1;
  }
  return out;
}

const ELSEWHERE = /^(?:https?|mailto|javascript|data):/i;
/** Those of a reply's text, those to files numbered from 0 (k; null: a web address, whose quotation marks are a title). */
export function quotingLinks(text) {
  let k = 0;
  return markLinksIn(text).map((l) => ({ ...l, k: ELSEWHERE.test(l.target) ? null : k++ }));
}

/** A label's link and its explanation: { link, colon, note } (note: '' without one). */
export function splitLabel(label) {
  for (let i = 0; i < label.length; i += 1) {
    const e = past(label, i);
    if (e > i) { i = e - 1; continue; }
    if (label[i] === '\\') { i += 1; continue; }
    if (label[i] !== ':' && label[i] !== '：') continue;
    // (the colon in a file's place: proof.tex:10-13)
    const lines = /[\w@+~-]\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(label.slice(0, i)) && /^:\d+(?::\d+)?(?:[-–]\d+)?(?!\w)/.exec(label.slice(i));
    if (lines) { i += lines[0].length - 1; continue; }
    let link = label.slice(0, i).trim();
    let note = label.slice(i + 1).trim();
    if (!link.replace(/\*/g, '') || !note.replace(/\*/g, '').trim()) { if (!note.replace(/\*/g, '').trim() && link) return { link: even(link + note.trim()), colon: '', note: '' }; continue; }
    // Bold type over the colon: both parts are bold.
    if ((link.match(/\*\*/g) || []).length % 2) { link += '**'; note = `**${note}`; if (/\*\*\*\*$/.test(note)) note = note.slice(0, -4); }
    return { link, colon: label[i], note: note.replace(/^\*\*\*\*/, '') };
  }
  return { link: label.trim(), colon: '', note: '' };
}
const even = (s) => ((s.match(/\*\*/g) || []).length % 2 ? s.replace(/\*\*$/, '') : s);

