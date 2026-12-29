// The Markdown source quotation of a rectangle Note on a Markdown preview
// (update25, update26). The box only sets a start and an end: the visible
// text from its first character to its last, continuous (web/rectquote.js
// textBetween), is found in the source of the blocks it comes from: among the
// visible letters and digits of the source (markup, link targets, HTML tags,
// list markers, fence lines and math left out), at the position of the start
// (the letters before it in its block), else exactly once. The quotation
// runs from the first to the last of them, widened so that no emphasis, link,
// code span, image or formula is cut; a formula or image at either edge of
// the box joins it. Stored like a TeX quotation (shared/texquote.js), with
// lang 'markdown': { file, line, text, qs, qe, lang }, so the handles, the
// in-place editor and following edits work the same. Shared by the browser
// and the tests.
import { safeRange, protectedSpans, STORED_CONTEXT } from './texquote.js';

const LETTER = /[\p{L}\p{N}]/u;

/** The span starting at `i` closed by `close` on the same line (or across lines when `multi`), or -1. */
function closing(s, i, close, multi = false) {
  for (let j = i; j < s.length; j += 1) {
    if (s[j] === '\\') { j += 1; continue; }
    if (!multi && s[j] === '\n') return -1;
    if (s.startsWith(close, j)) return j;
  }
  return -1;
}

/**
 * The inline constructs of Markdown source that a quotation never cuts, and
 * the parts of it that render no letters: { spans, hidden, opaque }.
 *   spans: [{ start, end, kind, from, to }] (math, image, link, code, em, strike, html);
 *     [from, to): what is inside its marks (not for math, images and tags);
 *   hidden: [{ start, end }] source that shows nothing of itself (raw: a tag
 *     or comment, which the preview shows as it is written);
 *   opaque: math and images (rendered, but not as their source letters).
 */
export function markdownSyntax(text) {
  const s = String(text || '');
  const spans = [];
  const hidden = [];
  let fence = null;
  let lineStart = 0;
  for (const line of s.split('\n')) {
    const at = lineStart;
    lineStart += line.length + 1;
    const fm = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (fm && fm[1][0] === fence[0] && fm[1].length >= fence.length && !line.slice(fm[0].length).trim()) { fence = null; hidden.push({ start: at, end: at + line.length }); }
      continue;
    }
    if (fm) { fence = fm[1]; hidden.push({ start: at, end: at + line.length }); continue; }
    // Whole lines that render no text of their own: rules, setext underlines, table separators, link definitions, HTML comments.
    if (/^\s*(?:[-*_]\s*){3,}$/.test(line) || /^\s*=+\s*$/.test(line) || /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/.test(line) || /^\s{0,3}\[[^\]]+\]:\s*\S/.test(line)) {
      hidden.push({ start: at, end: at + line.length });
      continue;
    }
    // A line's block prefix: quote markers, a heading's #s, a list marker and its task box.
    const pm = /^(\s*(?:>\s?)*)(#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/.exec(line);
    if (pm && pm[0].length) hidden.push({ start: at, end: at + pm[0].length });
    const from = at + (pm ? pm[0].length : 0);
    const end = at + line.length;
    for (let i = from; i < end; i += 1) {
      const c = s[i];
      if (c === '\\') {
        const two = s.slice(i, i + 2);
        if (two === '\\(' || two === '\\[') {
          const j = closing(s, i + 2, two === '\\(' ? '\\)' : '\\]', true);
          if (j >= 0) { spans.push({ start: i, end: j + 2, kind: 'math' }); hidden.push({ start: i, end: j + 2 }); i = j + 1; continue; }
        }
        hidden.push({ start: i, end: i + 1 });
        i += 1;
        continue;
      }
      if (c === '$') {
        const dbl = s[i + 1] === '$';
        const j = closing(s, i + (dbl ? 2 : 1), dbl ? '$$' : '$', dbl);
        if (j >= 0 && (dbl || (s[i + 1] !== ' ' && s[j - 1] !== ' '))) {
          const e = j + (dbl ? 2 : 1);
          spans.push({ start: i, end: e, kind: 'math' });
          hidden.push({ start: i, end: e });
          i = e - 1;
          continue;
        }
      }
      if (c === '`') {
        let n = 1;
        while (s[i + n] === '`') n += 1;
        const tick = '`'.repeat(n);
        let j = s.indexOf(tick, i + n);
        while (j >= 0 && s[j + n] === '`') j = s.indexOf(tick, j + n + 1);
        if (j >= 0 && j <= end) { spans.push({ start: i, end: j + n, kind: 'code', from: i + n, to: j }); hidden.push({ start: i, end: i + n }, { start: j, end: j + n }); i = j + n - 1; continue; }
        i += n - 1;
        continue;
      }
      if (c === '!' && s[i + 1] === '[') {
        const m = /^!\[[^\]\n]*\]\([^)\n]*\)/.exec(s.slice(i, end));
        if (m) { spans.push({ start: i, end: i + m[0].length, kind: 'image' }); hidden.push({ start: i, end: i + m[0].length }); i += m[0].length - 1; continue; }
      }
      if (c === '[') {
        // [label](target) or [label][ref]: the label shows, the target does not.
        const m = /^\[((?:\\.|[^\]\n])+)\](\([^)\n]*\)|\[[^\]\n]*\])/.exec(s.slice(i, end));
        if (m) {
          const close = i + 1 + m[1].length;
          spans.push({ start: i, end: i + m[0].length, kind: 'link', from: i + 1, to: close });
          hidden.push({ start: i, end: i + 1 }, { start: close, end: i + m[0].length });
          continue; // the label is scanned on
        }
      }
      if (c === '<') {
        const com = s.startsWith('<!--', i) ? s.indexOf('-->', i + 4) : -1;
        if (com >= 0) { hidden.push({ start: i, end: com + 3, raw: true }); i = com + 2; continue; }
        const auto = /^<((?:https?|mailto):[^>\s]+)>/i.exec(s.slice(i, end));
        if (auto) { spans.push({ start: i, end: i + auto[0].length, kind: 'link', from: i + 1, to: i + auto[0].length - 1 }); hidden.push({ start: i, end: i + 1 }, { start: i + auto[0].length - 1, end: i + auto[0].length }); i += auto[0].length - 1; continue; }
        const tag = /^<\/?[a-zA-Z][\w-]*(?:\s[^<>]*)?\/?>/.exec(s.slice(i, end));
        if (tag) { spans.push({ start: i, end: i + tag[0].length, kind: 'html' }); hidden.push({ start: i, end: i + tag[0].length, raw: true }); i += tag[0].length - 1; continue; }
      }
    }
    // Emphasis and strikethrough on the line, outside code and math.
    const busy = spans.filter((x) => x.end > from && x.start < end && (x.kind === 'code' || x.kind === 'math' || x.kind === 'image' || x.kind === 'html'));
    const free = (a, b) => !busy.some((x) => x.start < b && a < x.end && !(x.start >= a && x.end <= b));
    const body = s.slice(from, end);
    for (const re of [/(\*\*|__)(?=\S)([^\n]*?\S)\1/g, /(~~)(?=\S)([^\n]*?\S)\1/g, /(?<![*\w])(\*|_)(?=[^\s*_])([^\n]*?[^\s*_])\1(?![*\w])/g]) {
      for (const m of body.matchAll(re)) {
        const a = from + m.index;
        const b = a + m[0].length;
        if (!free(a, b) || s[a - 1] === '\\' || s[b - m[1].length - 1] === '\\') continue;
        spans.push({ start: a, end: b, kind: m[1] === '~~' ? 'strike' : 'em', from: a + m[1].length, to: b - m[1].length });
        hidden.push({ start: a, end: a + m[1].length }, { start: b - m[1].length, end: b });
      }
    }
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  return { spans, hidden, opaque: spans.filter((x) => x.kind === 'math' || x.kind === 'image') };
}

/** The spans a quotation's handles never cut: Markdown's for a Markdown quotation, TeX's otherwise. */
export function quoteSpans(src, text = src && src.text) {
  return src && src.lang === 'markdown' ? markdownSyntax(text).spans : protectedSpans(text);
}

/** The visible letters of Markdown source: [{ ch, off }]. */
function visibleLetters(text, hidden) {
  const out = [];
  const marks = new Uint8Array(text.length);
  for (const h of hidden) marks.fill(1, Math.max(0, h.start), Math.min(text.length, h.end));
  for (let i = 0; i < text.length; i += 1) {
    if (marks[i]) continue;
    const ch = text[i];
    if (LETTER.test(ch)) out.push({ ch, off: i });
  }
  return out;
}

const lettersOf = (q) => (String(q || '').normalize('NFC').match(/[\p{L}\p{N}]/gu) || []).join('');
const offsetOfLine = (lines, n) => { let off = 0; for (let k = 1; k < n; k += 1) off += lines[k - 1].length + 1; return off; };

/**
 * Build a Markdown rectangle Note's source quotation.
 *   lines: the whole file's lines (line 1 first);
 *   from, to: the lines of the blocks holding the box's first and last characters;
 *   quote: the visible text from the box's start to its end, without formulas
 *     (their rendering is not their source);
 *   startAt: { line, letters }: where the start is, as the number of visible
 *     letters before it from the start of the block beginning on source line
 *     `line` (update26); repeated text is found by it;
 *   opaqueAtStart / opaqueAtEnd: the box starts / ends on a formula or image;
 *   whole: the places [start, end) of the drawn diagrams in the box: their blocks are quoted whole (update40).
 * Returns { texSource, startLine, endLine }, or { error } when the box can't be
 * found in the source exactly (the source quote is then not offered).
 */
export function buildMarkdownQuote({ file, lines, from, to, quote, startAt = null, opaqueAtStart = false, opaqueAtEnd = false, whole = [] }) {
  if (!lines || !lines.length || !(from >= 1) || from > lines.length) return { error: 'nolines' };
  to = Math.min(lines.length, Math.max(from, to || from));
  const text = lines.join('\n');
  const { hidden, opaque, spans } = markdownSyntax(text);
  const lo = offsetOfLine(lines, from);
  const hi = offsetOfLine(lines, to) + lines[to - 1].length;
  const want = lettersOf(quote);
  let a;
  let b;
  if (!want) {
    // Only a formula or an image in the box: exactly one in these lines.
    const inside = opaque.filter((x) => x.start >= lo && x.end <= hi);
    if (inside.length !== 1 && !whole.length) return { error: 'notext' };
    if (inside.length === 1 && (opaqueAtStart || opaqueAtEnd || !whole.length)) [a, b] = [inside[0].start, inside[0].end];
    else [a, b] = whole[0];
  } else {
    const letters = visibleLetters(text, hidden).filter((x) => x.off >= lo && x.off < hi);
    const hay = letters.map((x) => x.ch).join('');
    // At the start's position; searched for only when the text there differs.
    let at = -1;
    if (startAt && startAt.line >= 1 && startAt.line <= lines.length && startAt.letters >= 0) {
      const base = offsetOfLine(lines, startAt.line);
      const k0 = letters.findIndex((x) => x.off >= base);
      if (k0 >= 0 && hay.startsWith(want, k0 + startAt.letters)) at = k0 + startAt.letters;
    }
    if (at < 0) {
      at = hay.indexOf(want);
      if (at < 0) return { error: 'notfound' };
      if (hay.indexOf(want, at + 1) >= 0) return { error: 'ambiguous' };
    }
    a = letters[at].off;
    b = letters[at + want.length - 1].off + 1;
    // A formula or image at an edge of the box joins the quotation (only markup and spaces between).
    const quiet = (x, y) => !visibleLetters(text.slice(x, y), markdownSyntax(text.slice(x, y)).hidden).length;
    if (opaqueAtStart) {
      const before = opaque.filter((x) => x.end <= a && x.start >= lo).pop();
      if (before && quiet(before.end, a)) a = before.start;
    }
    if (opaqueAtEnd) {
      const after = opaque.find((x) => x.start >= b && x.end <= hi);
      if (after && quiet(b, after.start)) b = after.end;
    }
  }
  for (const [s, e] of whole) { a = Math.min(a, s); b = Math.max(b, e); }
  return sourceBlock(file, text, ...safeRange(text, a, b, spans));
}

/** The snapshot of [a, b) of a Markdown file: { texSource, startLine, endLine }. */
export function sourceBlock(file, text, a, b) {
  const lines = text.split('\n');
  const lineAt = (off) => (text.slice(0, off).match(/\n/g) || []).length + 1;
  const startLine = lineAt(a);
  const endLine = lineAt(Math.max(a, b - 1));
  const blockFrom = Math.max(1, startLine - STORED_CONTEXT);
  const blockTo = Math.min(lines.length, endLine + STORED_CONTEXT);
  const base = offsetOfLine(lines, blockFrom);
  const block = lines.slice(blockFrom - 1, blockTo).join('\n');
  return { texSource: { file, line: blockFrom, text: block, qs: a - base, qe: b - base, lang: 'markdown' }, startLine, endLine };
}

// ---- Text selected in a Markdown preview (update39): each character shown,
// ---- and each formula, reference and image, has its place in the source.

/**
 * The places of what a preview shows, in the source. items, in reading order:
 * { line } (a block that begins on that source line), { ch } (a character
 * that isn't white space), { tex } (a formula or reference, shown whole, with
 * its source) and { img: true }. Returns for each [start, end) in `text`, or
 * null: read along the source, where markup may stand between two characters
 * but never a letter that isn't shown; after one that is, nothing is placed
 * until the next block. (Tags are shown as they are written.)
 */
export function alignMarkdown(text, items, syntax = markdownSyntax(text)) {
  const skip = new Uint8Array(text.length);
  for (const h of syntax.hidden) if (!h.raw) skip.fill(1, h.start, h.end);
  const at = (kind) => new Map(syntax.spans.filter((x) => x.kind === kind).map((x) => [x.start, x]));
  const math = at('math');
  const images = at('image');
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  let p = 0;
  let lost = false;
  return items.map((item) => {
    if (item.line != null) {
      const from = starts[Math.min(starts.length, item.line) - 1];
      if (lost || from > p) { p = Math.max(p, from); lost = false; }
      return null;
    }
    if (lost) return null;
    for (let i = p; i < text.length; i += 1) {
      const c = text[i];
      if (item.tex != null) {
        const len = text.startsWith(item.tex, i) ? item.tex.length : math.has(i) ? math.get(i).end - i : 0;
        if (len) { p = i + len; return [i, p]; }
      } else if (item.img) {
        if (images.has(i)) { p = images.get(i).end; return [i, p]; }
      } else if (c === item.ch) {
        // A dollar sign the preview shows as it is: no formula there.
        if (math.has(i)) skip.fill(0, i, math.get(i).end);
        if (!skip[i]) { p = i + 1; return [i, p]; }
      }
      if (!skip[i] && LETTER.test(c)) break;
    }
    if (item.ch != null && LETTER.test(item.ch)) lost = true;
    return null;
  });
}

/**
 * What a selection of shown text, [a, b) of the source, quotes at first:
 * exactly that, also part of a bold phrase, of a link's label or of code; but
 * a formula is whole, and so is such a phrase the selection enters from
 * outside. An escaped character has its backslash.
 */
export function selectedSource(text, a, b, spans = markdownSyntax(text).spans) {
  if (a > 0 && text[a - 1] === '\\' && /[\\`*_{}[\]()#+\-.!|~<>$]/.test(text[a])) a -= 1;
  for (let changed = true; changed;) {
    changed = false;
    for (const x of spans) {
      if (x.kind === 'html' || x.start >= b || x.end <= a || (x.start >= a && x.end <= b)) continue;
      if (x.from != null && a >= x.from && b <= x.to) continue;
      a = Math.min(a, x.start);
      b = Math.max(b, x.end);
      changed = true;
    }
  }
  return [a, b];
}
