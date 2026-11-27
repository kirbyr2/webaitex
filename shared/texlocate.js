// Locate a word of a Note's quotation (text extracted from the PDF) in the
// TeX source lines the Note maps to. Shared by the browser and the tests.

const LETTER = /[\p{L}\p{N}]/u;
const isLetter = (c) => !!c && LETTER.test(c);
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The word at `offset` in `text`, with some words of context on each side.
 * A word split by typeset hyphenation ("confor- mal") is joined again.
 */
export function wordAtOffset(text, offset) {
  const s = String(text || '');
  let i = Math.max(0, Math.min(offset, s.length));
  if (!isLetter(s[i]) && isLetter(s[i - 1])) i -= 1;
  if (!isLetter(s[i])) return null;
  let start = i;
  let end = i + 1;
  while (start > 0 && isLetter(s[start - 1])) start -= 1;
  while (end < s.length && isLetter(s[end])) end += 1;
  let word = s.slice(start, end);
  // Hyphenation at a line break: "confor-␤mal" / "confor- mal".
  const next = /^-\s+([\p{L}\p{N}]+)/u.exec(s.slice(end));
  if (next && /\s/.test(s.slice(end + 1, end + 2))) { word += next[1]; end += next[0].length; }
  const prev = /([\p{L}\p{N}]+)-\s+$/u.exec(s.slice(0, start));
  if (prev) { word = prev[1] + word; start -= prev[0].length; }
  const words = (t) => (t.match(/[\p{L}\p{N}]+/gu) || []);
  return { word, start, end, before: words(s.slice(Math.max(0, start - 80), start)).slice(-4), after: words(s.slice(end, end + 80)).slice(0, 4) };
}

/** Words of a TeX line as they would read in the PDF (commands and math markup removed). */
function plainWords(t) {
  return (String(t)
    .replace(/(^|[^\\])%.*$/, '$1')
    .replace(/\\[a-zA-Z]+\*?/g, ' ')
    .match(/[\p{L}\p{N}]+/gu) || []).map((w) => w.toLowerCase());
}

/**
 * Find target.word in lines[] (lines[0] is line `firstLine`), preferring the
 * Note's range, the occurrence whose neighbouring words match the quotation
 * and the SyncTeX hint line. Returns { line, column, length, exact }.
 */
export function locateInSource(lines, firstLine, range, target = {}) {
  const lastLine = firstLine + lines.length - 1;
  const clamp = (n) => Math.min(lastLine, Math.max(firstLine, n));
  const from = clamp(range && range.from ? range.from : firstLine);
  const to = clamp(range && range.to ? range.to : from);
  const hint = target.hintLine && target.hintLine >= firstLine && target.hintLine <= lastLine ? target.hintLine : null;
  const fallback = { line: hint && hint >= from - 1 && hint <= to + 1 ? hint : from, column: 0, length: 0, exact: false };
  const word = target.word || '';
  if (!word) return fallback;
  const before = (target.before || []).map((w) => w.toLowerCase());
  const after = (target.after || []).map((w) => w.toLowerCase());
  const attempts = [
    { re: new RegExp(`(?<![\\p{L}\\p{N}])${escape(word)}(?![\\p{L}\\p{N}])`, 'gu'), exact: true },
    { re: new RegExp(`(?<![\\p{L}\\p{N}])${escape(word)}(?![\\p{L}\\p{N}])`, 'giu'), exact: true },
  ];
  // Ligatures, accents written as macros and similar typesetting differences.
  if (word.length >= 5) attempts.push({ re: new RegExp(`(?<![\\p{L}\\p{N}])${escape(word.slice(0, Math.max(4, word.length - 2)))}[\\p{L}\\p{N}{}\\\\'"\`^~-]*`, 'giu'), exact: true });
  const scopes = [[from, to, 0], [firstLine, lastLine, 2]];
  for (const { re, exact } of attempts) {
    for (const [a, b, penalty] of scopes) {
      const found = [];
      for (let ln = a; ln <= b; ln += 1) {
        const text = lines[ln - firstLine] || '';
        for (const m of text.matchAll(re)) {
          const prevWords = [...plainWords(lines[ln - firstLine - 1] || ''), ...plainWords(text.slice(0, m.index))].slice(-8);
          const nextWords = [...plainWords(text.slice(m.index + m[0].length)), ...plainWords(lines[ln - firstLine + 1] || '')].slice(0, 8);
          let score = 0;
          before.forEach((w, k) => { if (prevWords.includes(w)) score += 1 + k / 10; });
          after.forEach((w, k) => { if (nextWords.includes(w)) score += 1 + (after.length - k) / 10; });
          if (hint) score -= Math.abs(ln - hint) * 0.3;
          found.push({ line: ln, column: m.index, length: m[0].length, score: score - penalty, exact });
        }
      }
      if (found.length) return found.sort((p, q) => q.score - p.score || p.line - q.line || p.column - q.column)[0];
    }
  }
  return fallback;
}
