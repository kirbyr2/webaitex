// What the chat and the Markdown preview need from a paper to display its
// formulas and references (update35), parsed from text (no file access):
// the preamble's macro definitions, the packages it loads, the files of the
// repository it loads (\input, a local .sty), and the build's .aux index
// (label → number, page, counter; cite key → label). The server reads the
// files (server/texdisplay.js); the browser turns these tables into KaTeX
// macros and reference links (web/texdisplay.js). Display only: nothing here
// is ever written back.
import { stripTexComments } from './texrefs.js';

/** The balanced group at s[i] === open: { body, end } (end: after the closing char), or null. */
export function groupAt(s, i, open = '{', close = '}') {
  if (s[i] !== open) return null;
  let depth = 0;
  for (let k = i; k < s.length; k += 1) {
    const c = s[k];
    if (c === '\\') { k += 1; continue; }
    if (c === open) depth += 1;
    else if (c === close) { depth -= 1; if (depth === 0) return { body: s.slice(i + 1, k), end: k + 1 }; }
  }
  return null;
}

const skipSpace = (s, i) => { while (i < s.length && /\s/.test(s[i])) i += 1; return i; };

/** A command name at i: "\name" or "{\name}" → { name, end }, or null. */
function nameAt(s, i) {
  i = skipSpace(s, i);
  if (s[i] === '{') {
    const g = groupAt(s, i);
    if (!g) return null;
    const m = /^\s*(\\(?:[a-zA-Z@]+|.))\s*$/.exec(g.body);
    return m ? { name: m[1], end: g.end } : null;
  }
  const m = /^\\(?:[a-zA-Z@]+|.)/.exec(s.slice(i));
  return m ? { name: m[0], end: i + m[0].length } : null;
}

/** The preamble of a main file: its text before \begin{document} (comments removed). */
export function preambleOf(text) {
  const src = stripTexComments(text);
  const at = src.search(/\\begin\s*\{document\}/);
  return at >= 0 ? src.slice(0, at) : src;
}

/**
 * Macro definitions, in order: [{ name, type, … }] with type
 *   'cmd'    { n, opt (the optional first argument's default, or null), body }
 *   'op'     { body, limits }                        \DeclareMathOperator(*)
 *   'paired' { left, right, n, body }                \DeclarePairedDelimiter(X)
 *   'let'    { target }                              \let\a\b
 *   'provide' like 'cmd', only when not defined yet   \providecommand
 * \def with delimited parameters is skipped.
 */
export function parseDefinitions(text) {
  const s = stripTexComments(text);
  const out = [];
  const re = /\\(newcommand|renewcommand|providecommand|DeclareRobustCommand|def|gdef|let|DeclareMathOperator|DeclarePairedDelimiterX|DeclarePairedDelimiter)(?![a-zA-Z@])(\*?)/g;
  let m;
  while ((m = re.exec(s))) {
    const kind = m[1];
    let i = m.index + m[0].length;
    const nm = nameAt(s, i);
    if (!nm) continue;
    i = nm.end;
    const name = nm.name;
    if (kind === 'let') {
      i = skipSpace(s, i);
      if (s[i] === '=') i = skipSpace(s, i + 1);
      const t = /^\\(?:[a-zA-Z@]+|.)|^[^\s{}\\]/.exec(s.slice(i));
      if (t) { out.push({ name, type: 'let', target: t[0] }); re.lastIndex = i + t[0].length; }
      continue;
    }
    if (kind === 'def' || kind === 'gdef') {
      const params = /^((?:#[1-9])*)\s*\{/.exec(s.slice(i));
      if (!params) continue; // delimited parameters: not usable
      const n = params[1].length / 2;
      if (params[1] && params[1] !== Array.from({ length: n }, (_, k) => `#${k + 1}`).join('')) continue;
      const g = groupAt(s, i + params[0].length - 1);
      if (!g) continue;
      out.push({ name, type: 'cmd', n, opt: null, body: g.body.trim() });
      re.lastIndex = g.end;
      continue;
    }
    if (kind === 'DeclareMathOperator') {
      i = skipSpace(s, i);
      const g = groupAt(s, i);
      if (!g) continue;
      out.push({ name, type: 'op', body: g.body.trim(), limits: m[2] === '*' });
      re.lastIndex = g.end;
      continue;
    }
    if (kind === 'DeclarePairedDelimiter' || kind === 'DeclarePairedDelimiterX') {
      let n = 1;
      i = skipSpace(s, i);
      if (kind === 'DeclarePairedDelimiterX' && s[i] === '[') {
        const o = groupAt(s, i, '[', ']');
        if (!o) continue;
        n = Number(o.body.trim()) || 0;
        i = skipSpace(s, o.end);
      }
      const l = groupAt(s, i);
      if (!l) continue;
      const r = groupAt(s, skipSpace(s, l.end));
      if (!r) continue;
      let body = '#1';
      let end = r.end;
      if (kind === 'DeclarePairedDelimiterX') {
        const b = groupAt(s, skipSpace(s, r.end));
        if (!b) continue;
        body = b.body.trim();
        end = b.end;
      }
      out.push({ name, type: 'paired', left: l.body.trim(), right: r.body.trim(), n, body });
      re.lastIndex = end;
      continue;
    }
    // \newcommand{\name}[n][default]{body}
    i = skipSpace(s, i);
    let n = 0;
    let opt = null;
    if (s[i] === '[') {
      const o = groupAt(s, i, '[', ']');
      if (!o) continue;
      n = Number(o.body.trim()) || 0;
      i = skipSpace(s, o.end);
      if (s[i] === '[') {
        const d = groupAt(s, i, '[', ']');
        if (!d) continue;
        opt = d.body;
        i = skipSpace(s, d.end);
      }
    }
    const g = groupAt(s, i);
    if (!g) continue;
    out.push({ name, type: kind === 'providecommand' ? 'provide' : 'cmd', n, opt, body: g.body.trim() });
    re.lastIndex = g.end;
  }
  return out;
}

/** Packages loaded (\usepackage, \RequirePackage): { name: options } in order. */
export function parsePackages(text) {
  const out = {};
  for (const m of stripTexComments(text).matchAll(/\\(?:usepackage|RequirePackage)\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/g)) {
    for (const p of m[2].split(',')) { const name = p.trim(); if (name) out[name] = (m[1] || '').replace(/\s+/g, ' ').trim(); }
  }
  return out;
}

/** Files a preamble loads by name: { inputs: ['macros', 'defs.tex'], packages: ['mymacros'] }. */
export function loadedNames(text) {
  const src = stripTexComments(text);
  const inputs = [];
  for (const m of src.matchAll(/\\(?:input|include)\s*\{([^}]+)\}/g)) inputs.push(m[1].trim());
  return { inputs, packages: Object.keys(parsePackages(src)) };
}

// ---------------------------------------------------------------------------
// The .aux index.

/** The {…} groups that follow each other from i: [bodies], stopping at anything else. */
function groupsFrom(s, i, max = 6) {
  const out = [];
  i = skipSpace(s, i);
  while (out.length < max && s[i] === '{') {
    const g = groupAt(s, i);
    if (!g) break;
    out.push(g.body);
    i = skipSpace(s, g.end);
  }
  return out;
}

/** A label's text as printed: TeX wrappers and braces removed ("\textup {2.3}" → "2.3"). */
export function cleanLabel(t) {
  return String(t || '')
    .replace(/\\(?:relax|protect|ignorespaces|nobreakspace|leavevmode)\b\s*/g, '')
    .replace(/\\[a-zA-Z@]+\s*/g, '')
    .replace(/[{}]/g, '')
    .replace(/~/g, ' ')
    .trim();
}

const COUNTER_ALIAS = { AMS: 'equation', Item: 'item', 'section*': 'section', 'chapter*': 'chapter' };

/**
 * The index of a build's .aux text (its \@input files appended):
 *   labels: { key: [number, page, counter, crefType] }  (counter from hyperref's anchor, crefType from cleveref, else null)
 *   cites:  { key: [label] | [number, year, shortAuthors, longAuthors] } (natbib)
 */
export function parseAux(text) {
  const labels = {};
  const cref = {};
  const cites = {};
  const s = String(text || '');
  for (const m of s.matchAll(/\\newlabel\{((?:[^{}]|\{[^{}]*\})*)\}/g)) {
    const key = m[1];
    const g = groupAt(s, m.index + m[0].length);
    if (!g) continue;
    const parts = groupsFrom(g.body, 0);
    if (key.endsWith('@cref')) {
      const t = /^\[([^\]]*)\]/.exec(parts[0] || '');
      if (t) cref[key.slice(0, -5)] = t[1];
      continue;
    }
    if (!parts.length) continue;
    const anchor = parts[3] || '';
    const c = anchor ? anchor.split('.')[0] : '';
    labels[key] = [cleanLabel(parts[0]), cleanLabel(parts[1] || ''), COUNTER_ALIAS[c] || c || null, null];
  }
  for (const [k, type] of Object.entries(cref)) if (labels[k]) labels[k][3] = type;
  for (const m of s.matchAll(/\\bibcite\{([^{}]*)\}/g)) {
    const g = groupAt(s, m.index + m[0].length);
    if (!g) continue;
    const parts = groupsFrom(g.body, 0, 4);
    cites[m[1]] = parts.length >= 2 ? parts.map(cleanLabel) : [cleanLabel(g.body)];
  }
  return { labels, cites };
}
