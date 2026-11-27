// Parsing helpers for LaTeX cross-references, citations, math and graphics
// (used by the server for completions and by the editor for hover previews).

/** Remove comments, keeping line structure (\% is not a comment). */
export function stripTexComments(text) {
  return String(text).split('\n').map((l) => l.replace(/(^|[^\\])((?:\\\\)*)%.*$/, '$1$2')).join('\n');
}

/** \label{key} occurrences outside comments: [{ key, line }]. */
export function extractLabels(text) {
  const out = [];
  const lines = stripTexComments(text).split('\n');
  lines.forEach((l, i) => {
    for (const m of l.matchAll(/\\label\s*\{([^{}]+)\}/g)) out.push({ key: m[1].trim(), line: i + 1 });
  });
  return out;
}

/** Bibliography resources named by \bibliography{a,b} and \addbibresource[...]{x.bib}. */
export function extractBibResources(text) {
  const src = stripTexComments(text);
  const out = [];
  for (const m of src.matchAll(/\\bibliography\s*\{([^}]*)\}/g)) {
    for (const piece of m[1].split(',')) { const f = piece.trim(); if (f) out.push(/\.bib$/i.test(f) ? f : `${f}.bib`); }
  }
  for (const m of src.matchAll(/\\addbibresource\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g)) out.push(m[1].trim());
  return [...new Set(out)];
}

function braced(s, i) {
  // s[i] is '{' or '"': return [value, end].
  const open = s[i];
  if (open === '"') { const j = s.indexOf('"', i + 1); return j < 0 ? [s.slice(i + 1), s.length] : [s.slice(i + 1, j), j + 1]; }
  let depth = 0;
  for (let j = i; j < s.length; j += 1) {
    if (s[j] === '\\') { j += 1; continue; }
    if (s[j] === '{') depth += 1;
    else if (s[j] === '}') { depth -= 1; if (!depth) return [s.slice(i + 1, j), j + 1]; }
  }
  return [s.slice(i + 1), s.length];
}

const cleanField = (v) => String(v || '').replace(/[{}]/g, '').replace(/\\[a-zA-Z]+\s*/g, '').replace(/\s+/g, ' ').trim();

/** Entries of a .bib file: [{ key, type, author, title, year }]. */
export function parseBib(text) {
  const out = [];
  const s = String(text);
  const re = /@([a-zA-Z]+)\s*[{(]\s*([^,\s{}()]+)\s*,/g;
  let m;
  while ((m = re.exec(s))) {
    const type = m[1].toLowerCase();
    if (['comment', 'string', 'preamble'].includes(type)) continue;
    // The entry body runs to the matching closing brace.
    let depth = 1; let j = m.index + m[0].length;
    for (; j < s.length && depth; j += 1) { if (s[j] === '{' || s[j] === '(') depth += 1; else if (s[j] === '}' || s[j] === ')') depth -= 1; }
    const body = s.slice(m.index + m[0].length, j - 1);
    const fields = {};
    const fre = /([a-zA-Z]+)\s*=\s*/g;
    let f;
    while ((f = fre.exec(body))) {
      const name = f[1].toLowerCase();
      let k = fre.lastIndex;
      let value;
      if (body[k] === '{' || body[k] === '"') { [value, k] = braced(body, k); } else { const e = body.slice(k).search(/[,\n]/); value = e < 0 ? body.slice(k) : body.slice(k, k + e); k += e < 0 ? body.length : e; }
      fields[name] = value;
      fre.lastIndex = k;
    }
    out.push({ key: m[2], type, author: cleanField(fields.author || fields.editor), title: cleanField(fields.title), year: cleanField(fields.year || (fields.date || '').slice(0, 4)) });
    re.lastIndex = j;
  }
  return out;
}

/** \graphicspath{{a/}{b/}} directories, in order. */
export function graphicsPaths(text) {
  const out = [];
  for (const m of stripTexComments(text).matchAll(/\\graphicspath\s*\{((?:\s*\{[^}]*\})*)\s*\}/g)) {
    for (const d of m[1].matchAll(/\{([^}]*)\}/g)) out.push(d[1].trim());
  }
  return out;
}

/**
 * The completion context at the end of `before` (the text of the line up to
 * the cursor): { kind: 'ref' | 'cite', from, prefix } or null. `from` is the
 * offset in `before` where the key being typed starts.
 */
export function refContext(before) {
  const m = /\\(ref|eqref|pageref|autoref|cref|Cref|nameref|cite[a-zA-Z]*|citep|citet|parencite|textcite|autocite|footcite)\*?(?:\[[^\]]*\]){0,2}\{([^{}]*)$/.exec(before);
  if (!m) return null;
  const kind = /cite/i.test(m[1]) ? 'cite' : 'ref';
  const inside = m[2];
  const comma = inside.lastIndexOf(',');
  const prefix = inside.slice(comma + 1).replace(/^\s+/, '');
  return { kind, prefix, from: before.length - prefix.length };
}

const ENVS = 'equation|equation\\*|align|align\\*|gather|gather\\*|multline|multline\\*|flalign|flalign\\*|alignat|alignat\\*|eqnarray|eqnarray\\*|displaymath|math';

/**
 * The math formula containing offset `pos` in `text`, or null:
 * { from, to, tex, display }. Handles $…$, $$…$$, \(…\), \[…\] and the
 * usual display environments; escaped dollars and comments are ignored.
 */
export function mathAt(text, pos, { comments = true } = {}) {
  const s = String(text);
  // Environments first: they may span many lines.
  const envRe = new RegExp(`\\\\begin\\{(${ENVS})\\}([\\s\\S]*?)\\\\end\\{\\1\\}`, 'g');
  let m;
  while ((m = envRe.exec(s))) {
    if (m.index > pos) break;
    if (pos <= m.index + m[0].length) return { from: m.index, to: m.index + m[0].length, tex: m[0], display: true };
  }
  // Delimiters: scan from the start, skipping comments and escapes.
  let i = 0;
  const n = s.length;
  while (i < n) {
    const c = s[i];
    if (comments && c === '%' && (i === 0 || s[i - 1] !== '\\')) { const e = s.indexOf('\n', i); i = e < 0 ? n : e + 1; continue; }
    if (c === '\\' && (s[i + 1] === '(' || s[i + 1] === '[')) {
      const close = s[i + 1] === '(' ? '\\)' : '\\]';
      const e = s.indexOf(close, i + 2);
      if (e < 0) return null;
      if (pos >= i && pos <= e + 2) return { from: i, to: e + 2, tex: s.slice(i, e + 2), display: s[i + 1] === '[' };
      if (i > pos) return null;
      i = e + 2; continue;
    }
    if (c === '\\') { i += 2; continue; }
    if (c === '$') {
      const dbl = s[i + 1] === '$';
      const open = dbl ? 2 : 1;
      let j = i + open;
      let found = -1;
      while (j < n) {
        if (s[j] === '\\') { j += 2; continue; }
        if (s[j] === '$') {
          if (!dbl) { found = j; break; }
          if (s[j + 1] === '$') { found = j; break; }
        }
        if (!dbl && s[j] === '\n' && s[j + 1] === '\n') break; // paragraph break ends inline math
        j += 1;
      }
      if (found < 0) { i += open; continue; }
      const end = found + open;
      if (pos >= i && pos <= end) return { from: i, to: end, tex: s.slice(i, end), display: dbl };
      if (i > pos) return null;
      i = end; continue;
    }
    i += 1;
  }
  return null;
}

/** The \includegraphics[...]{name} command containing offset `pos`: { from, to, name } or null. */
export function graphicAt(text, pos) {
  const re = /\\includegraphics\*?\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > pos) return null;
    if (pos <= m.index + m[0].length) return { from: m.index, to: m.index + m[0].length, name: m[1].trim() };
  }
  return null;
}

/**
 * The Markdown image containing offset `pos`: inline ![alt](url "title")
 * or reference-style ![alt][id] / ![id] with a matching [id]: url definition.
 */
export function markdownImageAt(text, pos) {
  const s = String(text);
  const inlineRe = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
  let m;
  while ((m = inlineRe.exec(s))) {
    if (m.index > pos) break;
    if (pos <= m.index + m[0].length) return { from: m.index, to: m.index + m[0].length, url: m[2], alt: m[1] };
  }
  const refRe = /!\[([^\]]*)\](?:\[([^\]]*)\])?/g;
  while ((m = refRe.exec(s))) {
    if (m.index > pos) break;
    if (pos > m.index + m[0].length) continue;
    if (s[m.index + m[0].length] === '(') continue;
    const id = (m[2] || m[1]).trim().toLowerCase();
    const def = new RegExp(`^ {0,3}\\[${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]:\\s*<?(\\S+?)>?(?:\\s+.*)?$`, 'im').exec(s);
    if (def) return { from: m.index, to: m.index + m[0].length, url: def[1], alt: m[1] };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Reference previews: the key under the pointer and the source behind it.

const REF_CMDS = /\\(?:[cC]ref|[vV]ref|eqref|ref|autoref|pageref|nameref|cpageref|labelcref)\*?\s*\{/;
const CITE_CMDS = /\\(?:[a-zA-Z]*cite[a-zA-Z]*|nocite)\*?\s*(?:\[[^\]]*\]\s*){0,2}\{/;

/**
 * The key of a \ref{…} or \cite{…} under position pos of text: { kind, key, from, to }
 * (one key of a list such as \cite{a,b}), or null.
 */
export function refKeyAt(text, pos) {
  const lineStart = text.lastIndexOf('\n', pos - 1) + 1;
  let lineEnd = text.indexOf('\n', pos);
  if (lineEnd < 0) lineEnd = text.length;
  const line = text.slice(lineStart, lineEnd);
  const at = pos - lineStart;
  const re = new RegExp(`(${REF_CMDS.source})|(${CITE_CMDS.source})`, 'g');
  let m;
  while ((m = re.exec(line))) {
    const open = m.index + m[0].length; // after {
    const close = line.indexOf('}', open);
    if (close < 0) break;
    if (at >= open && at <= close) {
      // The key around the pointer within the comma-separated list.
      let a = at; let b = at;
      while (a > open && line[a - 1] !== ',') a -= 1;
      while (b < close && line[b] !== ',') b += 1;
      const raw = line.slice(a, b);
      const key = raw.trim();
      if (!key) return null;
      const lead = raw.length - raw.trimStart().length;
      return { kind: m[1] ? 'ref' : 'cite', key, from: lineStart + a + lead, to: lineStart + a + lead + key.length };
    }
    re.lastIndex = close + 1;
  }
  return null;
}

/** The environment around a line (1-based) of lines: { env, begin, end } (1-based), or null. */
export function environmentAround(lines, line) {
  const stack = [];
  let found = null;
  for (let i = 0; i < lines.length; i += 1) {
    const l = stripTexComments(lines[i]);
    const re = /\\(begin|end)\s*\{([^}]+)\}/g;
    let m;
    while ((m = re.exec(l))) {
      if (m[1] === 'begin') stack.push({ env: m[2], begin: i + 1 });
      else {
        for (let k = stack.length - 1; k >= 0; k -= 1) {
          if (stack[k].env === m[2]) {
            const e = stack.splice(k)[0];
            if (e.begin <= line && i + 1 >= line && e.env !== 'document' && (!found || e.begin >= found.begin)) found = { env: e.env, begin: e.begin, end: i + 1 };
            break;
          }
        }
      }
    }
  }
  return found;
}

/** The raw text of a BibTeX entry with this key, or null. */
export function bibEntrySource(text, key) {
  const s = String(text);
  const re = /@([a-zA-Z]+)\s*[{(]\s*([^,\s{}()]+)\s*,/g;
  let m;
  while ((m = re.exec(s))) {
    if (m[2] !== key) continue;
    let depth = 1; let j = m.index + m[0].length;
    for (; j < s.length && depth; j += 1) { if (s[j] === '{' || s[j] === '(') depth += 1; else if (s[j] === '}' || s[j] === ')') depth -= 1; }
    return { text: s.slice(m.index, j), line: s.slice(0, m.index).split('\n').length };
  }
  return null;
}

/** A \bibitem{key} entry (thebibliography or .bbl): its text up to the next item, and its 1-based line range. */
export function bibitemSource(text, key) {
  const lines = String(text).split('\n');
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const start = lines.findIndex((l) => new RegExp(`\\\\bibitem\\s*(?:\\[[^\\]]*\\])?\\s*\\{\\s*${esc}\\s*\\}`).test(stripTexComments(l)));
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && !/\\bibitem\b|\\end\s*\{thebibliography\}/.test(lines[end])) end += 1;
  while (end > start + 1 && !lines[end - 1].trim()) end -= 1;
  return { text: lines.slice(start, end).join('\n'), begin: start + 1, end };
}
