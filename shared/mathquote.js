// What a text or rectangle Note on a compiled paper quotes as Code (update28):
// Beamer slides and displayed math.
//
// Beamer: a frame is typeset when its \end{frame} is read, so SyncTeX names
// that line (or the frame) for everything on the slide. The selection's
// words are then looked for in the whole frame, and must be found at exactly
// one place; otherwise the location is imprecise (no Code).
//
// Displayed math: Code is the default only when it quotes what was selected.
//   - whole formula: every character the formula's source typesets
//     (letters, digits, Greek letters, + - = < >) is in the selection;
//   - part of a formula: the selection's characters, in order, occur at
//     exactly one place in the touched formulas' source; Code quotes only
//     that fragment;
//   - otherwise (a fragment found nowhere or several times, a selection
//     missing part of the formula): the PDF text is the default. Code stays
//     available as a manual choice.
// Prose and inline math keep the earlier behaviour.

import { buildSourceQuote, STORED_CONTEXT, safeRange } from './texquote.js';
import { allDisplays } from './texmath.js';

const GREEK = {
  α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', ϵ: 'epsilon', ζ: 'zeta', η: 'eta', θ: 'theta', ϑ: 'theta', ι: 'iota', κ: 'kappa', λ: 'lambda', μ: 'mu',
  ν: 'nu', ξ: 'xi', π: 'pi', ϖ: 'pi', ρ: 'rho', ϱ: 'rho', σ: 'sigma', ς: 'sigma', τ: 'tau', υ: 'upsilon', φ: 'phi', ϕ: 'phi', χ: 'chi', ψ: 'psi', ω: 'omega',
  Γ: 'Gamma', Δ: 'Delta', Θ: 'Theta', Λ: 'Lambda', Ξ: 'Xi', Π: 'Pi', Σ: 'Sigma', Υ: 'Upsilon', Φ: 'Phi', Ψ: 'Psi', Ω: 'Omega',
};
const GREEK_NAMES = new Set(Object.values(GREEK));
const VARIANTS = { varepsilon: 'epsilon', vartheta: 'theta', varpi: 'pi', varrho: 'rho', varsigma: 'sigma', varphi: 'phi' };
const OPS = { '+': '+', '-': '-', '−': '-', '=': '=', '<': '<', '>': '>' };
// Commands whose arguments typeset nothing that the PDF text shows as written.
const SILENT_ARGS = new Set(['label', 'tag', 'ref', 'eqref', 'hspace', 'vspace', 'color', 'textcolor', 'phantom', 'hphantom', 'vphantom', 'intertext', 'cite']);
const RELATIONS = { le: '<', leq: '<', ge: '>', geq: '>', lt: '<', gt: '>' };

/** The typeset tokens of PDF text: [{ t }] (letters and digits one by one, Greek letters by name, + - = < >). */
export function pdfMathTokens(text) {
  const out = [];
  const s = String(text || '').normalize('NFKD').replace(/\p{M}/gu, '');
  for (const ch of s.normalize('NFKC')) {
    if (/[A-Za-z0-9]/.test(ch)) out.push(ch);
    else if (GREEK[ch]) out.push(GREEK[ch]);
    else if (OPS[ch]) out.push(OPS[ch]);
    else if (ch === '≤' || ch === '⩽') out.push('<');
    else if (ch === '≥' || ch === '⩾') out.push('>');
  }
  return out;
}

/** Skip a balanced {…} or […] group from s[i]; the index after it (i when none). */
function skipGroup(s, i) {
  const open = s[i];
  if (open !== '{' && open !== '[') return i;
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  for (let j = i; j < s.length; j += 1) {
    if (s[j] === '\\') { j += 1; continue; }
    if (s[j] === open) depth += 1;
    else if (s[j] === close) { depth -= 1; if (!depth) return j + 1; }
  }
  return s.length;
}

/**
 * The typeset tokens of math source, with where each is: [{ t, start, end }]
 * (offsets into `text`). Command names typeset nothing here except Greek
 * letters and relations; \label{…} and the like are skipped with their arguments.
 */
export function sourceMathTokens(text, from = 0, to = String(text || '').length) {
  const s = String(text || '');
  const out = [];
  for (let i = from; i < to; i += 1) {
    const c = s[i];
    if (c === '%') { while (i < to && s[i] !== '\n') i += 1; continue; }
    if (c === '\\') {
      const m = /^\\([a-zA-Z]+)\*?/.exec(s.slice(i, Math.min(to, i + 40)));
      if (!m) { i += 1; continue; }
      const name = m[1];
      const end = i + m[0].length;
      if (name === 'begin' || name === 'end') {
        let j = skipGroup(s, end);
        // Column specifications of arrays.
        while (j < to && (s[j] === '{' || s[j] === '[') && /^[{[][lcrp|@{}\d.\s]*[}\]]$/.test(s.slice(j, skipGroup(s, j)))) j = skipGroup(s, j);
        i = j - 1;
        continue;
      }
      if (SILENT_ARGS.has(name)) {
        let j = end;
        while (j < to && (s[j] === '{' || s[j] === '[')) j = skipGroup(s, j);
        i = j - 1;
        continue;
      }
      const greek = VARIANTS[name] || name;
      if (GREEK_NAMES.has(greek)) out.push({ t: greek, start: i, end });
      else if (RELATIONS[name]) out.push({ t: RELATIONS[name], start: i, end });
      i = end - 1;
      continue;
    }
    if (/[A-Za-z0-9]/.test(c)) out.push({ t: c, start: i, end: i + 1 });
    else if (OPS[c]) out.push({ t: OPS[c], start: i, end: i + 1 });
  }
  return out;
}

/** Whether every token of `need` is in `have`, counted (a multiset subset). */
export function covers(have, need) {
  const count = new Map();
  for (const t of have) count.set(t, (count.get(t) || 0) + 1);
  for (const t of need) {
    const k = count.get(t) || 0;
    if (!k) return false;
    count.set(t, k - 1);
  }
  return true;
}

/** Remove an equation number, "(3)" or "(2.1)", that the selection may have taken along. */
// Only a number standing apart at the end of a line: F(1) stays.
const withoutNumbers = (text) => String(text || '').replace(/(^|\s)\(\s*\d+(?:[.\-–]\d+)*[a-z]?\s*\)(?=\s*$)/gm, '$1');

/** All outermost display-math environments of a file: [{ from, to }] (lines). */
export const displaySpans = (lines, base = 1) => allDisplays(lines, { base });

/** The Beamer frame around lines [from, to]: { from, to } (its \begin{frame} and \end{frame} lines), or null. */
export function frameAt(lines, base, from, to = from) {
  const at = (n) => String(lines[n - base] || '').replace(/(^|[^\\])%.*$/, '$1');
  let a = null;
  for (let n = from; n >= base; n -= 1) {
    if (n < from && /\\end\{frame\}/.test(at(n))) break;
    if (/\\begin\{frame\}/.test(at(n))) { a = n; break; }
  }
  if (a == null) return null;
  const last = base + lines.length - 1;
  for (let n = Math.max(a, to); n <= last; n += 1) {
    if (n > to && /\\begin\{frame\}/.test(at(n))) return null;
    if (/\\end\{frame\}/.test(at(n))) return { from: a, to: n };
  }
  return null;
}

/** Whether lines [from, to] hold only the frame's own structure (\begin{frame}, \frametitle, \end{frame}, blank lines). */
export function frameStructureOnly(lines, base, from, to) {
  for (let n = from; n <= to; n += 1) {
    const l = String(lines[n - base] || '').replace(/(^|[^\\])%.*$/, '$1').trim();
    if (!l) continue;
    if (/^\\(?:begin|end)\{frame\}/.test(l)) continue;
    return false;
  }
  return true;
}

/** Text and line offsets of lines [from, to]. */
function joined(lines, base, from, to) {
  const text = lines.slice(from - base, to - base + 1).join('\n');
  const starts = [];
  let off = 0;
  for (let n = from; n <= to; n += 1) { starts.push(off); off += (lines[n - base] || '').length + 1; }
  const pos = (o) => { let k = starts.length - 1; while (k > 0 && starts[k] > o) k -= 1; return { line: from + k, column: o - starts[k] }; };
  return { text, pos };
}

/** Where a token sequence occurs as a contiguous run of `hay` tokens: every start index. */
function runs(hay, needle) {
  const found = [];
  if (!needle.length) return found;
  for (let i = 0; i + needle.length <= hay.length; i += 1) {
    let ok = true;
    for (let k = 0; k < needle.length; k += 1) if (hay[i + k].t !== needle[k]) { ok = false; break; }
    if (ok) found.push(i);
  }
  return found;
}

/** A source quote of the exact range [start, end) (line/column), not widened. */
export function rangeQuote(file, lines, base, start, end) {
  const last = base + lines.length - 1;
  const blockFrom = Math.max(base, start.line - STORED_CONTEXT);
  const blockTo = Math.min(last, end.line + STORED_CONTEXT);
  const block = lines.slice(blockFrom - base, blockTo - base + 1);
  const offsetOf = (line, column) => { let o = 0; for (let n = blockFrom; n < line; n += 1) o += block[n - blockFrom].length + 1; return o + column; };
  return { texSource: { file, line: blockFrom, text: block.join('\n'), qs: offsetOf(start.line, start.column), qe: offsetOf(end.line, end.column) }, startLine: start.line, endLine: end.line };
}

/**
 * The selection's words found at exactly one place in lines [from, to]
 * (whitespace, comments, markup, punctuation and simple math between them):
 * { start, end } (line/column), or null.
 */
export function uniqueWords(lines, base, from, to, quote) {
  // Letters and digits apart (x2 is $x^2$ in the source).
  const words = String(quote || '').normalize('NFKC').replace(/([\p{L}\p{N}])-\s+([\p{L}\p{N}])/gu, '$1$2').match(/\p{L}+|\p{N}+/gu) || [];
  if (words.length < 2) return null;
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const gap = '(?:\\s|~|%[^\\n]*(?:\\n|$)|\\\\[a-zA-Z]+\\*?\\s*(?:\\[[^\\]]*\\])?\\s*\\{?|\\\\[,;:! ]|[{}()[\\].,;:!?\'"`$^_&=+*/<>|-])*?';
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${words.map(esc).join(gap)}(?![\\p{L}\\p{N}])`, 'gu');
  const { text, pos } = joined(lines, base, from, to);
  const all = [...text.matchAll(re)];
  if (all.length !== 1) return null;
  return { start: pos(all[0].index), end: pos(all[0].index + all[0][0].length) };
}

/** Whether source [a, b) is a whole piece of a formula: balanced braces, no script cut at either end. */
function wholePiece(text, a, b) {
  let depth = 0;
  for (let i = a; i < b; i += 1) {
    if (text[i] === '\\') { i += 1; continue; }
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}') { depth -= 1; if (depth < 0) return false; }
  }
  if (depth) return false;
  const after = text.slice(b).match(/^\s*(.)/);
  const before = text.slice(0, a).match(/(.)\s*$/);
  if (after && (after[1] === '^' || after[1] === '_' || after[1] === "'")) return false;
  if (before && (before[1] === '^' || before[1] === '_')) return false;
  return true;
}

/**
 * The math decision for a quote whose lines touch displayed formulas.
 * Returns { code: true, quote } (Code quotes it), or { code: false } (PDF default).
 */
function mathQuote({ file, lines, base, spans, selection, rect, q }) {
  // Covering a formula: anything else selected (its number, words around it) does not matter.
  const all = pdfMathTokens(selection);
  const sel = pdfMathTokens(withoutNumbers(selection));
  if (!sel.length) return { code: false };
  const texts = spans.map((sp) => {
    const j = joined(lines, base, sp.from, sp.to);
    return { ...sp, ...j, tokens: sourceMathTokens(j.text) };
  });
  // The whole formula(s): each touched display typesets nothing the selection lacks.
  if (texts.every((d) => d.tokens.length && covers(all, d.tokens.map((x) => x.t)))) {
    const from = Math.min(q ? q.startLine : Infinity, ...spans.map((s) => s.from));
    const to = Math.max(q ? q.endLine : -Infinity, ...spans.map((s) => s.to));
    // A whole display, with the selected words around it (a text Note across prose and a formula).
    const whole = rect || !q ? null : buildSourceQuote({ file, lines, base, from, to, quote: selection, rect: true });
    return { code: true, quote: whole || rangeQuote(file, lines, base, { line: from, column: 0 }, { line: to, column: (lines[to - base] || '').replace(/\s+$/, '').length }) };
  }
  // Part of a formula: the selection's tokens at exactly one place.
  if (sel.length < 2) return { code: false };
  const hits = [];
  for (const d of texts) for (const i of runs(d.tokens, sel)) hits.push({ d, i });
  if (hits.length !== 1) return { code: false };
  const { d, i } = hits[0];
  const a = d.tokens[i];
  const b = d.tokens[i + sel.length - 1];
  // Brackets the fragment opens or closes are taken along: F(0) ends with its ")".
  let s0 = a.start;
  let e0 = b.end;
  const depth = () => { let k = 0; for (const c of d.text.slice(s0, e0)) { if (c === '(' || c === '[') k += 1; else if (c === ')' || c === ']') k -= 1; } return k; };
  for (let m; depth() > 0 && (m = /^\s*[)\]]/.exec(d.text.slice(e0)));) e0 += m[0].length;
  for (let m; depth() < 0 && (m = /[([]\s*$/.exec(d.text.slice(0, s0)));) s0 -= m[0].length;
  // A fragment is a whole piece of the formula: its braces balance and it cuts no sub- or superscript.
  if (depth() !== 0 || !wholePiece(d.text, s0, e0)) return { code: false };
  return { code: true, quote: rangeQuote(file, lines, base, d.pos(s0), d.pos(e0)) };
}

/**
 * A Note's source quote with its default: { texSource, startLine, endLine,
 * quoteDefault: 'code' | 'pdf' } — or { imprecise: true } when SyncTeX only
 * named a Beamer frame and its text was not found in it, or null without lines.
 */
export function noteSourceQuote({ file, lines, base = 1, from, to, quote, rect = false }) {
  const last = base + lines.length - 1;
  if (!lines.length || from > last || to < base) return null;
  const frame = frameAt(lines, base, Math.max(base, from), Math.min(last, to));
  if (frame && frameStructureOnly(lines, base, Math.max(base, from), Math.min(last, to))) {
    // Beamer: the selection's words inside the frame, at exactly one place.
    const w = uniqueWords(lines, base, frame.from + 1, frame.to - 1, quote);
    if (w) {
      const q = rangeQuoteSafe(file, lines, base, w.start, w.end);
      const touched = displaySpans(lines, base).filter((sp) => sp.to >= q.startLine && sp.from <= q.endLine);
      if (!touched.length) return { ...q, quoteDefault: 'code' };
      const m = mathQuote({ file, lines, base, spans: touched, selection: quote, rect, q });
      return m.code ? { ...m.quote, quoteDefault: 'code' } : { ...q, quoteDefault: 'pdf' };
    }
    // A formula on the slide.
    const inFrame = displaySpans(lines, base).filter((sp) => sp.from > frame.from && sp.to < frame.to);
    for (const sp of inFrame) {
      const m = mathQuote({ file, lines, base, spans: [sp], selection: quote, rect, q: null });
      if (m.code && covers(pdfMathTokens(quote), sourceMathTokens(joined(lines, base, sp.from, sp.to).text).map((x) => x.t))) return { ...m.quote, quoteDefault: 'code' };
    }
    if (inFrame.length) {
      const m = mathQuote({ file, lines, base, spans: inFrame, selection: quote, rect, q: null });
      if (m.code) return { ...m.quote, quoteDefault: 'code' };
    }
    return { imprecise: true };
  }
  const q = buildSourceQuote({ file, lines, base, from, to, quote, rect });
  if (!q) return null;
  const touched = displaySpans(lines, base).filter((sp) => sp.to >= q.startLine && sp.from <= q.endLine);
  if (!touched.length) return { ...q, quoteDefault: 'code' };
  const m = mathQuote({ file, lines, base, spans: touched, selection: quote, rect, q });
  return m.code ? { ...m.quote, quoteDefault: 'code' } : { ...q, quoteDefault: 'pdf' };
}

/** A quote of [start, end) widened so that no command or math span is cut (prose). */
function rangeQuoteSafe(file, lines, base, start, end) {
  const r = rangeQuote(file, lines, base, start, end);
  const [qs, qe] = safeRange(r.texSource.text, r.texSource.qs, r.texSource.qe);
  const lineAt = (off) => r.texSource.line + (r.texSource.text.slice(0, off).match(/\n/g) || []).length;
  return { texSource: { ...r.texSource, qs, qe }, startLine: lineAt(qs), endLine: lineAt(Math.max(qs, qe - 1)) };
}
