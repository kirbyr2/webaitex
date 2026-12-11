// The TeX source quotation of a PDF Note on a compiled paper.
//
// A text or rectangle Note on a paper maps (SyncTeX) to source lines. Within
// those lines its first and last words are located (texlocate.js), and the
// source between them, widened so that no command or math span is cut, is
// the quotation. It is stored with the Note as a snapshot:
//
//   texSource = { file, line, text, qs, qe }
//     text: the stored source, from five lines before the quotation's first
//           line to five lines after its last (`line` is text's first line);
//     qs, qe: the initial quotation, offsets into text;
//   texRange = [a, b] | null: what is sent when the handles moved it.
//
// What is shown and what is sent both come from this snapshot. Shared by the
// browser and the tests.

import { locateInSource, wordAtOffset } from './texlocate.js';
import { expandDisplayMath } from './texmath.js';

export const STORED_CONTEXT = 5;
export const SHOWN_CONTEXT = 2;

const LETTER = /[\p{L}\p{N}]/u;

/**
 * Protected spans of TeX source: math ($…$, $$…$$, \(…\), \[…\]) and commands
 * with their arguments (\cite{…}, \emph[…]{…}, a bare \alpha). Comments are
 * skipped. Returns [{ start, end }] sorted by start; spans may nest.
 */
export function protectedSpans(text) {
  const s = String(text || '');
  const spans = [];
  const n = s.length;
  // Balanced group from s[i] (an opening bracket) to the index after its close; -1 when unclosed.
  const group = (i, open, close) => {
    let depth = 0;
    for (let j = i; j < n; j += 1) {
      const c = s[j];
      if (c === '\\') { j += 1; continue; }
      if (c === '%') { while (j < n && s[j] !== '\n') j += 1; continue; }
      if (c === open) depth += 1;
      else if (c === close) { depth -= 1; if (!depth) return j + 1; }
      if (open === '[' && c === '\n' && s[j + 1] === '\n') return -1;
    }
    return -1;
  };
  const command = (i) => {
    let j = i + 1;
    if (j < n && /[a-zA-Z@]/.test(s[j])) { while (j < n && /[a-zA-Z@]/.test(s[j])) j += 1; if (s[j] === '*') j += 1; } else j += 1;
    for (;;) {
      const c = s[j];
      if (c !== '{' && c !== '[') break;
      const e = group(j, c, c === '{' ? '}' : ']');
      if (e < 0) break;
      j = e;
    }
    return j;
  };
  let math = null; // { start, close: '$' | '$$' | '\\)' | '\\]' }
  for (let i = 0; i < n; i += 1) {
    const c = s[i];
    if (c === '%') { while (i < n && s[i] !== '\n') i += 1; continue; }
    if (math) {
      if (c === '\\') {
        const two = s.slice(i, i + 2);
        if (two === math.close) { spans.push({ start: math.start, end: i + 2 }); math = null; i += 1; continue; }
        const end = command(i);
        spans.push({ start: i, end });
        i = Math.max(i, end - 1);
        continue;
      }
      if (c === '$') {
        if (math.close === '$$' && s[i + 1] === '$') { spans.push({ start: math.start, end: i + 2 }); math = null; i += 1; continue; }
        if (math.close === '$') { spans.push({ start: math.start, end: i + 1 }); math = null; continue; }
      }
      continue;
    }
    if (c === '\\') {
      const two = s.slice(i, i + 2);
      if (two === '\\(' || two === '\\[') { math = { start: i, close: two === '\\(' ? '\\)' : '\\]' }; i += 1; continue; }
      const end = command(i);
      spans.push({ start: i, end });
      // Arguments may hold math and commands of their own: scan inside them too.
      const name = /^\\[a-zA-Z@]+\*?/.exec(s.slice(i));
      i = name ? i + name[0].length - 1 : i + 1;
      continue;
    }
    if (c === '$') {
      if (s[i + 1] === '$') { math = { start: i, close: '$$' }; i += 1; } else math = { start: i, close: '$' };
    }
  }
  return spans.sort((a, b) => a.start - b.start || b.end - a.end);
}

/** Widen [s, e) so that it cuts no protected span. */
export function safeRange(text, s, e, spans = protectedSpans(text)) {
  let a = s;
  let b = e;
  for (let changed = true; changed;) {
    changed = false;
    for (const sp of spans) {
      if (sp.start < a && a < sp.end) { a = sp.start; changed = true; }
      if (sp.start < b && b < sp.end) { b = sp.end; changed = true; }
    }
  }
  return [a, b];
}

/**
 * The units a handle moves by: words, whole protected spans (outermost) and
 * other single characters, in order: [{ start, end }]. Whitespace is no unit.
 */
export function quoteUnits(text, spans = protectedSpans(text)) {
  const s = String(text || '');
  const outer = [];
  for (const sp of spans) if (!outer.length || sp.start >= outer[outer.length - 1].end) outer.push(sp);
  const units = [];
  let k = 0;
  for (let i = 0; i < s.length;) {
    while (k < outer.length && outer[k].end <= i) k += 1;
    if (k < outer.length && outer[k].start === i) { units.push({ start: i, end: outer[k].end }); i = outer[k].end; continue; }
    const c = s[i];
    if (/\s/.test(c)) { i += 1; continue; }
    if (c === '%') { let j = i; while (j < s.length && s[j] !== '\n') j += 1; units.push({ start: i, end: j }); i = j; continue; }
    if (LETTER.test(c)) {
      let j = i + 1;
      const stop = k < outer.length ? outer[k].start : Infinity;
      while (j < s.length && j < stop && LETTER.test(s[j])) j += 1;
      units.push({ start: i, end: j });
      i = j;
      continue;
    }
    units.push({ start: i, end: i + 1 });
    i += 1;
  }
  return units;
}

/** Offsets a handle can stand at: starts of units for the start handle, ends for the end handle. */
export function handleStops(text, which, units = quoteUnits(text)) {
  return units.map((u) => (which === 'start' ? u.start : u.end));
}

/**
 * Move a handle: `to` is the wanted offset (a drag) or { step: ±1 } (the
 * keyboard). The result snaps to a stop, never passes the other handle (at
 * least one unit stays between them) and never leaves the stored text.
 * range: [a, b]. Returns the new [a, b].
 */
export function moveHandle(text, range, which, to, units = quoteUnits(text)) {
  const [a, b] = range;
  const allowed = which === 'start'
    ? units.filter((u) => u.end <= b).map((u) => u.start)
    : units.filter((u) => u.start >= a).map((u) => u.end);
  if (!allowed.length) return [a, b];
  const cur = which === 'start' ? a : b;
  let next;
  if (to && typeof to === 'object') {
    next = to.step < 0 ? [...allowed].reverse().find((x) => x < cur) : allowed.find((x) => x > cur);
    if (next == null) next = cur;
  } else next = allowed.reduce((best, x) => (Math.abs(x - to) < Math.abs(best - to) ? x : best), allowed[0]);
  return which === 'start' ? [next, b] : [a, next];
}

const offsetOf = (lines, base, line, column) => {
  let off = 0;
  for (let n = base; n < line; n += 1) off += lines[n - base].length + 1;
  return off + column;
};

/** The first and last words of a PDF quotation, as locate targets ({ word, before, after }). */
export function edgeWords(quote) {
  const q = String(quote || '').replace(/▏/g, ' ');
  const first = q.search(/[\p{L}\p{N}]/u);
  if (first < 0) return null;
  let last = q.length - 1;
  while (last >= 0 && !LETTER.test(q[last])) last -= 1;
  const a = wordAtOffset(q, first);
  const b = wordAtOffset(q, last);
  return a && b ? { first: a, last: b, single: a.start === b.start } : null;
}

/**
 * Build a Note's source quotation.
 *   lines: the file's lines from line `base` (base 1 when display math must be completed);
 *   from, to: the lines SyncTeX gives;
 *   quote: the PDF text of the selection (text Note) or of the rectangle (§1);
 *   rect: complete a display formula the quotation touches.
 * Returns { texSource, startLine, endLine } (the quotation's lines), or null without lines.
 */
export function buildSourceQuote({ file, lines, base = 1, from, to, quote, rect = false, hintLine = null }) {
  const last = base + lines.length - 1;
  if (!lines.length || from > last || to < base) return null;
  from = Math.max(base, from);
  to = Math.min(last, Math.max(from, to));
  const lineText = (n) => lines[n - base] || '';
  let start = null;
  let end = null;
  const words = edgeWords(quote);
  if (words) {
    // Within the SyncTeX lines (a line around them too: SyncTeX often names the line next to a paragraph's).
    const lo = Math.max(base, from - 1);
    const hi = Math.min(last, to + 1);
    const slice = lines.slice(lo - base, hi - base + 1);
    const a = locateInSource(slice, lo, { from, to }, { ...words.first, hintLine });
    if (a.exact) {
      const b = words.single ? a : locateInSource(slice, lo, { from: a.line, to: Math.max(a.line, to) }, { ...words.last });
      if (b.exact && (b.line > a.line || (b.line === a.line && b.column >= a.column))) {
        start = { line: a.line, column: a.column };
        end = { line: b.line, column: b.column + b.length };
      }
    }
  }
  if (!start) {
    // The whole lines, as before.
    start = { line: from, column: 0 };
    end = { line: to, column: lineText(to).replace(/\s+$/, '').length };
    while (start.line < end.line && !lineText(start.line).trim()) start = { line: start.line + 1, column: 0 };
    start.column = lineText(start.line).length - lineText(start.line).trimStart().length;
  }
  if (rect) {
    const r = expandDisplayMath(lines, start.line, end.line, { base });
    if (r.from < start.line) start = { line: r.from, column: 0 };
    if (r.to > end.line) end = { line: r.to, column: lineText(r.to).replace(/\s+$/, '').length };
  }
  // The stored block: five lines each way, whole lines.
  const blockFrom = Math.max(base, start.line - STORED_CONTEXT);
  const blockTo = Math.min(last, end.line + STORED_CONTEXT);
  const block = lines.slice(blockFrom - base, blockTo - base + 1);
  const text = block.join('\n');
  let qs = offsetOf(block, blockFrom, start.line, start.column);
  let qe = offsetOf(block, blockFrom, end.line, end.column);
  [qs, qe] = safeRange(text, qs, qe);
  const lineAt = (off) => blockFrom + (text.slice(0, off).match(/\n/g) || []).length;
  return {
    texSource: { file, line: blockFrom, text, qs, qe },
    startLine: lineAt(qs),
    endLine: lineAt(Math.max(qs, qe - 1)),
  };
}

// ---- Point Notes: the place of a click in the source.

const escapeRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The words of PDF text, as written in the source: ligatures unfolded, words broken by hyphenation joined. */
function pdfWords(text) {
  const s = String(text || '').normalize('NFKC').replace(/([\p{L}\p{N}])-\s+([\p{L}\p{N}])/gu, '$1$2');
  return s.match(/[\p{L}\p{N}]+/gu) || [];
}
// Between two words of the source: whitespace and line breaks, comments,
// simple markup (\emph{, }, ~, --, \,) and punctuation, but no other word.
const GAP = '(?:\\s|~|%[^\\n]*(?:\\n|$)|\\\\[a-zA-Z]+\\*?\\s*\\{?|\\\\[,;:! ]|[{}()[\\].,;:!?\'"`$-])*?';

/**
 * Where a point Note's click falls in the source. quote: the PDF text around
 * the click, "before ▏ after"; lines: the file's lines from line `base`;
 * from, to: the lines SyncTeX gives (searched with one line around them).
 * The last words before the click and the first words after it must meet at
 * exactly one place (allowing whitespace, line breaks and simple markup
 * between them): three words each side, then two, then one, while nothing
 * matches. Several matches, or none: null. Else { line, column, text } (the
 * line's text; column: where ▏ goes).
 */
export function locatePoint({ lines, base = 1, from, to = from, quote }) {
  const q = String(quote || '');
  const at = q.indexOf('▏');
  if (at < 0 || !lines || !lines.length) return null;
  const before = pdfWords(q.slice(0, at));
  const after = pdfWords(q.slice(at + 1));
  if (!before.length && !after.length) return null;
  const last = base + lines.length - 1;
  const lo = Math.max(base, (from || base) - 1);
  const hi = Math.min(last, (to || from || base) + 1);
  if (lo > hi) return null;
  const region = lines.slice(lo - base, hi - base + 1).join('\n');
  const tried = new Set();
  for (const n of [3, 2, 1]) {
    const b = before.slice(-n);
    const a = after.slice(0, n);
    const key = `${b.length}/${a.length}`;
    if (tried.has(key)) continue;
    tried.add(key);
    const B = b.map(escapeRe).join(GAP);
    const A = a.map(escapeRe).join(GAP);
    const body = b.length && a.length ? `(${B})(${GAP})(${A})` : b.length ? `(${B})()()` : `()()(${A})`;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, 'gu');
    const found = [...region.matchAll(re)];
    if (!found.length) continue;
    if (found.length > 1) return null;
    const m = found[0];
    const gapStart = m.index + m[1].length;
    const gap = m[2];
    // ▏ goes after the gap's last whitespace ("bound} ▏\emph{holds"), else before its markup.
    let off;
    if (!b.length) off = m.index;
    else if (!a.length) off = gapStart;
    else {
      const ws = Math.max(gap.lastIndexOf(' '), gap.lastIndexOf('\n'), gap.lastIndexOf('\t'));
      const markup = gap.search(/[\\{]/);
      off = gapStart + (ws >= 0 ? ws + 1 : markup >= 0 ? markup : gap.length);
    }
    const head = region.slice(0, off);
    const line = lo + (head.match(/\n/g) || []).length;
    const column = off - (head.lastIndexOf('\n') + 1);
    return { line, column, text: lines[line - base] };
  }
  return null;
}

/** What Code sends for a point Note: its source line with ▏ at the click. */
export function pointText(note) {
  const p = note && note.texPoint;
  if (!p || typeof p.text !== 'string') return '';
  const col = Math.max(0, Math.min(p.column || 0, p.text.length));
  return `${p.text.slice(0, col)}▏${p.text.slice(col)}`.trimEnd();
}

/** The part of a Note's source quotation that is sent: [a, b]. */
export function sentRange(note) {
  const src = note && note.texSource;
  if (!src) return null;
  const r = note.texRange;
  if (Array.isArray(r) && r.length === 2 && r[0] >= 0 && r[1] <= src.text.length && r[0] < r[1]) return r;
  return [src.qs, src.qe];
}

/** The text that is sent (the source between the handles; a point Note's line with ▏). */
export function sentText(note) {
  if (note && note.kind === 'point') return pointText(note);
  const r = sentRange(note);
  return r ? note.texSource.text.slice(r[0], r[1]) : '';
}

/** The lines of the part that is sent: { startLine, endLine }. */
export function sentLines(note) {
  const r = sentRange(note);
  if (!r) return null;
  const { text, line } = note.texSource;
  const lineAt = (off) => line + (text.slice(0, off).match(/\n/g) || []).length;
  let b = r[1];
  while (b > r[0] + 1 && /\s/.test(text[b - 1])) b -= 1;
  return { startLine: lineAt(r[0]), endLine: lineAt(b - 1) };
}

/** Whether the range differs from the initial quotation (⟲ Reset shows). */
export function rangeAdjusted(note) {
  const src = note && note.texSource;
  const r = sentRange(note);
  return !!(src && r && (r[0] !== src.qs || r[1] !== src.qe));
}

/**
 * The snapshot again from the saved file (Edit code here saved): the same
 * lines, the quotation's first and last words found again on its lines (else
 * its lines whole), and the range reset. fileLines: the whole file (line 1 first).
 */
export function refreshSourceQuote(texSource, fileLines, spansOf = protectedSpans) {
  const { line, text, qs, qe } = texSource;
  const count = text.split('\n').length;
  const block = fileLines.slice(line - 1, line - 1 + count);
  if (!block.length) return texSource;
  const lineOf = (off) => line + (text.slice(0, off).match(/\n/g) || []).length;
  const from = Math.min(line + block.length - 1, lineOf(qs));
  const to = Math.min(line + block.length - 1, lineOf(Math.max(qs, qe - 1)));
  const words = edgeWords(text.slice(qs, qe));
  let a = null;
  let b = null;
  if (words) {
    const x = locateInSource(block, line, { from, to }, words.first);
    if (x.exact && x.line >= from && x.line <= to) {
      const y = words.single ? x : locateInSource(block, line, { from: x.line, to }, words.last);
      if (y.exact && y.line <= to && (y.line > x.line || (y.line === x.line && y.column >= x.column))) {
        a = offsetOf(block, line, x.line, x.column);
        b = offsetOf(block, line, y.line, y.column + y.length);
      }
    }
  }
  const nt = block.join('\n');
  if (a == null) {
    a = offsetOf(block, line, from, block[from - line].length - block[from - line].trimStart().length);
    b = offsetOf(block, line, to, block[to - line].replace(/\s+$/, '').length);
  }
  const [ns, ne] = safeRange(nt, a, Math.max(a, b), spansOf(nt));
  return { ...texSource, text: nt, qs: ns, qe: ne };
}
