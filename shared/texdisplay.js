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

const DEF_CMDS = 'newcommand|renewcommand|providecommand|DeclareRobustCommand|def|gdef|let|DeclareMathOperator|DeclarePairedDelimiterX|DeclarePairedDelimiter';

/** The definition that a defining command makes (`i`: just after the command and its star): { def, end }, or null. */
export function definitionAt(s, kind, starred, i) {
  const nm = nameAt(s, i);
  if (!nm) return null;
  i = nm.end;
  const name = nm.name;
  if (kind === 'let') {
    i = skipSpace(s, i);
    if (s[i] === '=') i = skipSpace(s, i + 1);
    const t = /^\\(?:[a-zA-Z@]+|.)|^[^\s{}\\]/.exec(s.slice(i, i + 200));
    return t ? { def: { name, type: 'let', target: t[0] }, end: i + t[0].length } : null;
  }
  if (kind === 'def' || kind === 'gdef') {
    const params = /^((?:#[1-9])*)\s*\{/.exec(s.slice(i, i + 200));
    if (!params) return null; // delimited parameters: not usable
    const n = params[1].length / 2;
    if (params[1] && params[1] !== Array.from({ length: n }, (_, k) => `#${k + 1}`).join('')) return null;
    const g = groupAt(s, i + params[0].length - 1);
    return g ? { def: { name, type: 'cmd', n, opt: null, body: g.body.trim() }, end: g.end } : null;
  }
  if (kind === 'DeclareMathOperator') {
    const g = groupAt(s, skipSpace(s, i));
    return g ? { def: { name, type: 'op', body: g.body.trim(), limits: starred }, end: g.end } : null;
  }
  if (kind === 'DeclarePairedDelimiter' || kind === 'DeclarePairedDelimiterX') {
    let n = 1;
    i = skipSpace(s, i);
    if (kind === 'DeclarePairedDelimiterX' && s[i] === '[') {
      const o = groupAt(s, i, '[', ']');
      if (!o) return null;
      n = Number(o.body.trim()) || 0;
      i = skipSpace(s, o.end);
    }
    const l = groupAt(s, i);
    const r = l && groupAt(s, skipSpace(s, l.end));
    if (!r) return null;
    let body = '#1';
    let end = r.end;
    if (kind === 'DeclarePairedDelimiterX') {
      const b = groupAt(s, skipSpace(s, r.end));
      if (!b) return null;
      body = b.body.trim();
      end = b.end;
    }
    return { def: { name, type: 'paired', left: l.body.trim(), right: r.body.trim(), n, body }, end };
  }
  // \newcommand{\name}[n][default]{body}
  i = skipSpace(s, i);
  let n = 0;
  let opt = null;
  if (s[i] === '[') {
    const o = groupAt(s, i, '[', ']');
    if (!o) return null;
    n = Number(o.body.trim()) || 0;
    i = skipSpace(s, o.end);
    if (s[i] === '[') {
      const d = groupAt(s, i, '[', ']');
      if (!d) return null;
      opt = d.body;
      i = skipSpace(s, d.end);
    }
  }
  const g = groupAt(s, i);
  return g ? { def: { name, type: kind === 'providecommand' ? 'provide' : 'cmd', n, opt, body: g.body.trim() }, end: g.end } : null;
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
  const re = new RegExp(String.raw`\\(${DEF_CMDS})(?![a-zA-Z@])(\*?)`, 'g');
  let m;
  while ((m = re.exec(s))) {
    const d = definitionAt(s, m[1], m[2] === '*', m.index + m[0].length);
    if (d) { out.push(d.def); re.lastIndex = d.end; }
  }
  return out;
}

const VERBATIM = /^(?:verbatim\*?|Verbatim|lstlisting|minted|comment|filecontents\*?)$/;

/**
 * What one source file holds for the index of its paper (update37), without
 * the files it loads: { root (has \documentclass), magic, events, labels:
 * [[key, line]], items: [[key, line]] (\bibitem), bibs }. Events, in order:
 *   ['d', line, def, global]     a definition
 *   ['l', line, kind, name]      a file loaded: 'tex' | 'sty' | 'cls'
 *   ['p', line, { name: opts }]  packages loaded
 *   ['b', line]                  \begin{document}
 *   ['(', line], [')', line]     a scope that holds definitions or files ({…}, \begingroup, an environment)
 */
export function scanTex(text) {
  const raw = String(text);
  const magic = /^\s*%\s*!\s*TEX\s+root\s*=\s*(.+?)\s*$/im.exec(raw.split('\n', 20).join('\n'));
  const s = stripTexComments(raw);
  let events = [];
  const labels = [];
  const items = [];
  const bibs = [];
  let root = false;
  const stack = []; // open groups: '{', 'group' or an environment's name
  let line = 1;
  let counted = 0;
  const lineAt = (i) => { for (; counted < i; counted += 1) if (s.charCodeAt(counted) === 10) line += 1; return line; };
  const open = (what, i) => { stack.push(what); events.push(['(', lineAt(i)]); };
  // A closing without its opening is ignored; one that skips others closes them too.
  const close = (what, i) => {
    const k = stack.lastIndexOf(what);
    if (k < 0) return;
    while (stack.length > k) { stack.pop(); events.push([')', lineAt(i)]); }
  };
  const re = new RegExp(String.raw`\\(?:(${DEF_CMDS})(?![a-zA-Z@])(\*?)|(begin|end)\s*\{([^{}]*)\}|(begingroup|bgroup|endgroup|egroup|endinput|global)(?![a-zA-Z@])|(input|include|subfile|subfileinclude|InputIfFileExists)\s*\{([^{}]+)\}|((?:sub)?(?:import|includefrom|inputfrom))\*?\s*\{([^{}]*)\}\s*\{([^{}]+)\}|(usepackage|RequirePackage|documentclass|LoadClass)\s*(?:\[([^\]]*)\])?\s*\{([^{}]*)\}|(label)\s*\{([^{}]+)\}|(bibitem)\s*(?:\[[^\]]*\])?\s*\{([^{}]+)\}|(newenvironment|renewenvironment|bibliography|addbibresource)(?![a-zA-Z@])\*?|input\s+([^\s\\{}]+)|.)|[{}]`, 'gs');
  let global = false;
  let m;
  while ((m = re.exec(s))) {
    const at = m.index;
    const wasGlobal = global;
    global = false;
    if (m[0] === '{') open('{', at);
    else if (m[0] === '}') close('{', at);
    else if (m[1]) {
      const d = definitionAt(s, m[1], m[2] === '*', at + m[0].length);
      if (d) { events.push(['d', lineAt(at), d.def, wasGlobal || m[1] === 'gdef' ? 1 : 0]); re.lastIndex = d.end; }
    } else if (m[3]) {
      const env = m[4].trim();
      if (env === 'document') { if (m[3] === 'begin') events.push(['b', lineAt(at)]); else break; }
      else if (m[3] === 'begin' && VERBATIM.test(env)) { const e = s.indexOf(`\\end{${env}}`, at); re.lastIndex = e < 0 ? s.length : e + env.length + 6; if (e < 0) break; }
      else if (m[3] === 'begin') open(env, at);
      else close(env, at);
    } else if (m[5]) {
      if (m[5] === 'global') global = true;
      else if (m[5] === 'endinput') break;
      else if (m[5][0] === 'b') open('group', at);
      else close('group', at);
    } else if (m[6]) events.push(['l', lineAt(at), 'tex', m[7].trim()]);
    else if (m[8]) events.push(['l', lineAt(at), 'tex', `${m[9].trim().replace(/\/*$/, '/')}${m[10].trim()}`]);
    else if (m[11]) {
      const cls = m[11] === 'documentclass' || m[11] === 'LoadClass';
      if (m[11] === 'documentclass') root = true;
      const names = m[13].split(',').map((x) => x.trim()).filter(Boolean);
      if (!cls && names.length) events.push(['p', lineAt(at), Object.fromEntries(names.map((n) => [n, (m[12] || '').replace(/\s+/g, ' ').trim()]))]);
      for (const n of names) events.push(['l', lineAt(at), cls ? 'cls' : 'sty', n]);
    } else if (m[14]) labels.push([m[15].trim(), lineAt(at)]);
    else if (m[16]) items.push([m[17].trim(), lineAt(at)]);
    else if (m[18]) {
      // An environment's two halves aren't balanced on their own: skipped whole.
      let i = skipSpace(s, at + m[0].length);
      if (m[18].endsWith('environment')) {
        const nm = groupAt(s, i);
        i = nm ? skipSpace(s, nm.end) : i;
        while (s[i] === '[') { const o = groupAt(s, i, '[', ']'); if (!o) break; i = skipSpace(s, o.end); }
        const b = nm && groupAt(s, i);
        const e = b && groupAt(s, skipSpace(s, b.end));
        if (e) re.lastIndex = e.end;
      } else {
        if (s[i] === '[') { const o = groupAt(s, i, '[', ']'); if (o) i = skipSpace(s, o.end); }
        const g = groupAt(s, i);
        if (g) { for (const n of g.body.split(',')) if (n.trim()) bibs.push(/\.bib$/i.test(n.trim()) ? n.trim() : `${n.trim()}.bib`); re.lastIndex = g.end; }
      }
    } else if (m[19]) events.push(['l', lineAt(at), 'tex', m[19]]);
  }
  while (stack.length) { stack.pop(); events.push([')', line]); }
  // Scopes with nothing in them don't matter.
  const keep = [];
  const opens = [];
  for (const e of events) {
    if (e[0] === '(') { opens.push(keep.length); keep.push(e); }
    else if (e[0] === ')') {
      const from = opens.pop();
      if (from === keep.length - 1) keep.pop(); else keep.push(e);
    } else keep.push(e);
  }
  events = keep;
  return { root, magic: magic ? magic[1] : null, events, labels, items, bibs: [...new Set(bibs)] };
}

/**
 * The macros of a paper from its files' events, in TeX's loading order and
 * scopes. files(name of the root) walks: visit(id) → { events }, load(id,
 * kind, name) → the id of a loaded file or null.
 *   at: { id, start, end }  the definitions in effect where that file's lines
 *       are (and those made inside the lines); reached: false when the paper
 *       never gets there (then the preamble's)
 *   without at: the preamble's, then the body's outermost ones it doesn't have
 * Returns { defs, packages, reached }.
 */
export function macrosOf(rootId, { visit, load }, at = null) {
  const frames = [new Map()];
  const packages = {};
  const get = (name) => { for (let i = frames.length - 1; i >= 0; i -= 1) if (frames[i].has(name)) return frames[i].get(name); return null; };
  const flat = () => { const m = new Map(); for (const f of frames) for (const [k, d] of f) { m.delete(k); m.set(k, d); } return m; };
  let preamble = null; // at \begin{document}
  let here = null; // at the lines asked for
  let steps = 0;
  const path = [];
  const define = (def, global) => {
    let d = def;
    if (d.type === 'provide' && get(d.name)) return;
    // \let copies the meaning the target has now.
    if (d.type === 'let') { const t = get(d.target); if (t) d = { ...t, name: d.name }; }
    if (global) { for (const f of frames) f.delete(d.name); frames[0].set(d.name, d); } else { const top = frames[frames.length - 1]; top.delete(d.name); top.set(d.name, d); }
    if (here && !here.has(d.name)) here.set(d.name, d);
  };
  /** Returns true to stop everything (the lines asked for are behind). */
  const run = (id) => {
    if (path.includes(id) || path.length > 40) return false;
    const f = visit(id);
    if (!f) return false;
    path.push(id);
    const mine = !!at && id === at.id;
    const depth = frames.length;
    let stop = false;
    for (const e of f.events) {
      steps += 1;
      if (steps > 400000) { stop = true; break; }
      if (mine && !here && e[1] > at.start) here = flat();
      if (mine && e[1] > at.end) { stop = true; break; }
      if (e[0] === '(') frames.push(new Map());
      else if (e[0] === ')') { if (frames.length > depth) frames.pop(); }
      else if (e[0] === 'd') define(e[2], !!e[3]);
      else if (e[0] === 'p') { for (const [k, v] of Object.entries(e[2])) packages[k] = v; }
      else if (e[0] === 'b') { if (!preamble) preamble = flat(); }
      else if (e[0] === 'l') { const l = load(id, e[2], e[3]); if (l && run(l)) { stop = true; break; } }
    }
    if (mine && !stop) { if (!here) here = flat(); stop = true; }
    if (!stop) frames.length = depth;
    path.pop();
    return stop;
  };
  run(rootId);
  if (at) return { defs: [...(here || preamble || frames[0]).values()], packages, reached: !!here };
  const out = preamble || new Map();
  for (const [k, d] of frames[0]) if (!out.has(k)) out.set(k, d);
  return { defs: [...out.values()], packages, reached: true };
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
