// The outline of a paper for the document's navigation rail (update41): its
// sections, its theorems and everything declared like them, and its formulas
// with a number or a tag, in the order of the paper, read from the sources.
// Pure: the server walks the files (server/outline.js) and adds the numbers
// of the last build and the places in the PDF.
import { stripTexComments } from './texrefs.js';
import { groupAt } from './texdisplay.js';

export const LEVELS = ['part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph'];
const KOMA = { addpart: 'part', addchap: 'chapter', addsec: 'section' };
const MATH = /^(?:equation|align|gather|multline|flalign|alignat|xalignat|eqnarray|dmath)\*?$/;
const ROWS = /^(?:align|gather|flalign|alignat|xalignat|eqnarray)\*?$/;
const VERBATIM = /^(?:verbatim\*?|Verbatim|lstlisting|minted|comment|filecontents\*?)$/;
/** What declares an environment like a theorem: \newtheorem{thm}[lem]{Theorem}, elsarticle's \newdefinition, thmtools' \declaretheorem, tcolorbox's \newtcbtheorem. */
const DECLARES = /\\(newtheorem\*?|newdefinition|newmdtheoremenv|declaretheorem|newtcbtheorem|spnewtheorem\*?)\s*(?=[[{])/g;
/** Classes that declare their own. */
const OF_CLASS = [
  [/^(?:llncs|svmult|svmono|svjour3?|sn-jnl)$/, ['theorem', 'lemma', 'corollary', 'proposition', 'definition', 'remark', 'example', 'conjecture', 'claim', 'note', 'problem', 'question', 'exercise', 'property', 'case']],
  [/^(?:acmart|beamer|lipics.*|oasics.*|eptcs|IEEEconf)$/, ['theorem', 'lemma', 'corollary', 'proposition', 'definition', 'remark', 'example', 'conjecture', 'claim', 'fact', 'observation']],
];
export const classTheorems = (name) => Object.fromEntries(OF_CLASS.filter(([re]) => re.test(name)).flatMap(([, l]) => l).map((x) => [x, { name: x[0].toUpperCase() + x.slice(1), numbered: true }]));

const space = (s, i) => { while (i < s.length && /\s/.test(s[i])) i += 1; return i; };
const optional = (s, i) => { const k = space(s, i); const g = s[k] === '[' ? groupAt(s, k, '[', ']') : null; return g || { body: null, end: i }; };
const required = (s, i) => groupAt(s, space(s, i));
const LABEL = /\\label\s*\{([^{}]*)\}/;

/** The environments a text declares like theorems: { thm: { name: 'Theorem', numbered } }. */
export function theoremsDeclared(text) {
  const s = stripTexComments(text);
  const out = {};
  for (const m of s.matchAll(DECLARES)) {
    let i = m.index + m[0].length;
    const kind = m[1].replace('*', '');
    if (kind === 'declaretheorem') {
      const before = optional(s, i);
      const env = required(s, before.end);
      if (!env) continue;
      const opts = `${before.body || ''},${optional(s, env.end).body || ''}`;
      const name = /(?:^|,)\s*(?:name|title|heading)\s*=\s*(\{[^{}]*\}|[^,]*)/.exec(opts);
      for (const e of env.body.split(',').map((x) => x.trim()).filter(Boolean)) out[e] = { name: name ? name[1].replace(/^\{|\}$/g, '').trim() : e[0].toUpperCase() + e.slice(1), numbered: !/numbered\s*=\s*(?:no|unless)/.test(opts) };
      continue;
    }
    i = optional(s, i).end;
    const env = required(s, i);
    if (!env) continue;
    i = optional(s, env.end).end;
    const name = required(s, i);
    if (name && /^[A-Za-z*@-]+$/.test(env.body.trim())) out[env.body.trim()] = { name: name.body.trim(), numbered: !m[1].endsWith('*') };
  }
  // (Never proofs.)
  for (const [k, d] of Object.entries(out)) if (/^(?:proof|pf|prf)/i.test(k) || /^proof\b/i.test(d.name)) delete out[k];
  return out;
}

/** The rows of a display: [[from, to]] offsets in s, split at \\ outside groups and environments. */
function rowsOf(s, from, to) {
  const out = [];
  let depth = 0;
  let a = from;
  for (let i = from; i < to; i += 1) {
    if (s[i] === '{') depth += 1;
    else if (s[i] === '}') depth -= 1;
    else if (s[i] === '\\') {
      const m = /^\\(begin|end)\s*\{/.exec(s.slice(i, i + 12));
      if (m) { depth += m[1] === 'begin' ? 1 : -1; i += m[0].length - 2; continue; }
      if (s[i + 1] === '\\' && depth === 0) {
        out.push([a, i]);
        i += 2;
        if (s[i] === '*') i += 1;
        const o = s[i] === '[' ? groupAt(s, i, '[', ']') : null;
        a = o ? o.end : i;
        i = a - 1;
      } else i += 1;
    }
  }
  out.push([a, to]);
  return out;
}

/** A formula as shown in the rail: without its label, number and tag; columns kept together. */
function formulaTex(s) {
  const t = s.replace(/\\label\s*\{[^{}]*\}/g, '').replace(/\\(?:nonumber|notag)(?![a-zA-Z])/g, '').replace(/\\(?:short)?intertext\s*\{[^{}]*\}/g, '')
    .replace(/\\tag\*?\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, '').replace(/\n\s*\n/g, '\n').trim();
  let depth = 0;
  let columns = false;
  for (let i = 0; i < t.length; i += 1) {
    if (t[i] === '\\') { const m = /^\\(begin|end)\s*\{/.exec(t.slice(i, i + 12)); if (m) depth += m[1] === 'begin' ? 1 : -1; i += 1; } else if (t[i] === '&' && depth === 0) columns = true;
  }
  return columns ? `\\begin{aligned}${t}\\end{aligned}` : rowsOf(t, 0, t.length).length > 1 ? `\\begin{gathered}${t}\\end{gathered}` : t;
}

/** The first words of a text, at most n characters, never ending inside a formula or a group. */
export function firstWords(text, n = 240) {
  const s = text.replace(/\\label\s*\{[^{}]*\}/g, '').replace(/^\s+/, '').split(/\n\s*\n/)[0].replace(/\s+/g, ' ').trim();
  let last = 0;
  let depth = 0;
  let math = null;
  for (let i = 0; i < s.length && i < 4 * n; i += 1) {
    if (s[i] === '\\') {
      const two = s.slice(i, i + 2);
      if (!math && (two === '\\(' || two === '\\[')) math = two === '\\(' ? '\\)' : '\\]';
      else if (math === two) math = null;
      if (/^\\(?:begin|item)(?![a-zA-Z])/.test(s.slice(i, i + 7)) && !math) return s.slice(0, i).trim(); // a display or a list: up to it
      i += 1;
    } else if (s[i] === '$') {
      const d = s[i + 1] === '$' ? '$$' : '$';
      if (!math) math = d; else if (math === d) math = null;
      if (d.length === 2) i += 1;
    } else if (s[i] === '{') depth += 1;
    else if (s[i] === '}') depth -= 1;
    else if (s[i] === ' ' && !depth && !math) { if (i > n) return `${s.slice(0, last)}…`; last = i; }
  }
  return s.length > 4 * n ? `${s.slice(0, last)}…` : s;
}

/** The label of an entry: the first in its text before anything nested. */
const ownLabel = (s) => { const m = LABEL.exec(s.split(/\\begin\s*\{/)[0]); return m ? m[1].trim() : null; };

/**
 * What one source file holds: { events, theorems, root }. Events in order:
 *   { t: 'in', line, name }                      a file loaded here
 *   { t: 'begin' } | { t: 'end' }                the document's
 *   { t: 'section', line, end, level, numbered, title, label }
 *   { t: 'env', line, end, env, name, text, label }     any other environment (a theorem, when declared)
 *   { t: 'formula', line, end, row, rows, numbered, tag, label, tex }
 * abbr: { '\\be': 'equation' }, macros that begin an environment.
 */
export function scanOutline(text, { abbr = {} } = {}) {
  const s = stripTexComments(String(text)).replace(/\\iffalse(?![a-zA-Z])[\s\S]*?\\fi(?![a-zA-Z])/g, (x) => x.replace(/[^\n]/g, ' '));
  const events = [];
  let line = 1;
  let counted = 0;
  const starts = [0];
  for (let i = 0; i < s.length; i += 1) if (s.charCodeAt(i) === 10) starts.push(i + 1);
  // (Offsets are asked for in order, or a little back.)
  const lineAt = (i) => {
    if (i < counted) { let lo = 0; let hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= i) lo = mid; else hi = mid - 1; } return lo + 1; }
    counted = i;
    while (line < starts.length && starts[line] <= i) line += 1;
    return line;
  };
  const short = Object.keys(abbr).map((x) => x.slice(1)).filter((x) => /^[a-zA-Z@]+$/.test(x));
  const re = new RegExp(String.raw`\\(?:(${LEVELS.join('|')}|${Object.keys(KOMA).join('|')})(?![a-zA-Z@])\s*(\*?)|begin\s*\{([^{}]*)\}|(input|include|subfile|subfileinclude|InputIfFileExists)\s*\{([^{}]*)\}|(?:sub)?import\s*\{([^{}]*)\}\s*\{([^{}]*)\}|(endinput)(?![a-zA-Z@])|end\s*\{(document)\}|(\[)|(newcommand|renewcommand|providecommand|DeclareRobustCommand|newenvironment|renewenvironment|def)(?![a-zA-Z@])${short.length ? `|(${short.join('|')})(?![a-zA-Z@])` : ''})|\$\$`, 'g');
  /** A display from offset a (its body b..c, ending at e). */
  const display = (env, a, b, c, e) => {
    const starred = env.endsWith('*') || env === '[' || env === '$$';
    const all = ROWS.test(env) ? rowsOf(s, b, c) : [[b, c]];
    const [first, last] = [lineAt(a), lineAt(Math.max(a, e - 1))];
    all.forEach(([p, q], i) => {
      const row = s.slice(p, q);
      const t = /\\tag(\*?)\s*(?=\{)/.exec(row);
      const tag = t && groupAt(row, t.index + t[0].length);
      const eqno = env === '$$' && /\\(?:leqno|eqno)\s*([\s\S]*)$/.exec(row);
      const off = starred || /\\(?:nonumber|notag)(?![a-zA-Z])/.test(row);
      if (!tag && !eqno && (off || !row.trim())) return;
      const lead = /^\s*/.exec(row)[0].length;
      const label = LABEL.exec(row);
      events.push({
        t: 'formula', line: ROWS.test(env) ? lineAt(p + (lead < row.length ? lead : 0)) : first, end: last, begin: first, row: i, numbered: !tag && !eqno,
        tag: tag ? (t[1] ? tag.body.trim() : `(${tag.body.trim()})`) : eqno ? eqno[1].trim() : null,
        label: label ? label[1].trim() : null, tex: formulaTex(eqno ? row.slice(0, eqno.index) : row),
      });
    });
  };
  let m;
  while ((m = re.exec(s))) {
    const at = m.index;
    const after = at + m[0].length;
    if (m[0] === '$$') {
      const e = s.indexOf('$$', after);
      if (e < 0) break;
      if (/\\(?:leqno|eqno)(?![a-zA-Z])/.test(s.slice(after, e))) display('$$', at, after, e, e + 2);
      re.lastIndex = e + 2;
    } else if (m[1]) {
      const opt = optional(s, after);
      const g = required(s, opt.end);
      if (!g) continue;
      const near = /^\s*\\label\s*\{([^{}]*)\}/.exec(s.slice(g.end, g.end + 300)) || LABEL.exec(g.body);
      events.push({ t: 'section', line: lineAt(at), end: lineAt(g.end), level: LEVELS.indexOf(KOMA[m[1]] || m[1]), numbered: !m[2] && !KOMA[m[1]], title: firstWords(g.body, 400), label: near ? near[1].trim() : null });
      re.lastIndex = g.end;
    } else if (m[3] != null || m[12]) {
      const env = m[12] ? abbr[`\\${m[12]}`] : m[3].trim();
      if (env === 'document') { events.push({ t: 'begin', line: lineAt(at) }); continue; }
      if (VERBATIM.test(env)) { const e = s.indexOf(`\\end{${env}}`, after); if (e < 0) break; re.lastIndex = e + 6 + env.length; continue; }
      const enders = [`\\end{${env}}`, ...(m[12] ? short.filter((x) => abbr[`\\${x}`] === `/${env}`).map((x) => `\\${x}`) : [])];
      const e = Math.min(...enders.map((x) => { const k = s.indexOf(x, after); return k < 0 ? Infinity : k; }));
      if (MATH.test(env)) {
        if (e === Infinity) continue;
        const skip = /^(?:alignat|xalignat)/.test(env) ? required(s, after) : null;
        const end = s[e + 1] === 'e' && s.startsWith('\\end{', e) ? e + 6 + env.length : e + 2;
        display(env, at, skip ? skip.end : after, e, end);
        re.lastIndex = end;
      } else if (/^[A-Za-z*@-]+$/.test(env)) {
        const opt = optional(s, after);
        const to = e === Infinity ? Math.min(s.length, opt.end + 2000) : e;
        const body = s.slice(opt.end, Math.min(to, opt.end + 4000));
        events.push({ t: 'env', line: lineAt(at), end: lineAt(to), env, name: opt.body && opt.body.trim(), text: firstWords(body), label: ownLabel(`${opt.body || ''} ${body}`) });
        re.lastIndex = after; // (what is inside counts too)
      }
    } else if (m[4]) events.push({ t: 'in', line: lineAt(at), name: m[5].trim() });
    else if (m[6] != null) events.push({ t: 'in', line: lineAt(at), name: `${m[6].trim().replace(/\/*$/, '/')}${m[7].trim()}` });
    else if (m[8]) break;
    else if (m[9]) { events.push({ t: 'end', line: lineAt(at) }); break; }
    else if (m[10]) {
      if (s[at - 1] === '\\') continue; // (a line break with a length)
      const e = s.indexOf('\\]', after);
      if (e < 0) continue;
      display('[', at, after, e, e + 2);
      re.lastIndex = e + 2;
    } else if (m[11]) {
      // What a macro or an environment is made of is not the paper's text.
      let i = space(s, after);
      if (m[11] === 'def') { const k = s.indexOf('{', i); const g = k < 0 ? null : groupAt(s, k); if (g) re.lastIndex = g.end; continue; }
      if (s[i] === '*') i = space(s, i + 1);
      const nm = s[i] === '{' ? groupAt(s, i) : /^\\[a-zA-Z@]+/.exec(s.slice(i, i + 80));
      if (!nm) continue;
      i = nm.end || i + nm[0].length;
      for (let k = 0; k < 2; k += 1) i = optional(s, i).end;
      const b = required(s, i);
      const e = b && m[11].endsWith('environment') ? required(s, b.end) : b;
      if (e) re.lastIndex = e.end;
    }
  }
  return { events, theorems: theoremsDeclared(text) };
}

/** Macros without arguments that only begin or end an environment: { '\\be': 'equation', '\\ee': '/equation' }. */
export function environmentMacros(defs) {
  const out = {};
  for (const d of defs || []) {
    const m = d.type === 'cmd' && !d.n && /^\\(begin|end)\s*\{([A-Za-z]+\*?)\}$/.exec(String(d.body || '').trim());
    if (m) out[d.name] = m[1] === 'begin' ? m[2] : `/${m[2]}`;
  }
  return out;
}

/**
 * The entries of a paper: load(from, name) → the id of a file loaded or null,
 * scan(id) → scanOutline's result; theorems: every declaration of the paper.
 *   { kind: 'section', level, numbered, title, label, file, line, end }
 *   { kind: 'theorem', env, type: 'Theorem', numbered, name, text, label, file, line, end }
 *   { kind: 'formula', row, numbered, tag, tex, label, file, line, end }
 * Sections' levels count from the highest there is; the others are one below their section's.
 */
export function outlineOf(rootId, { load, scan, theorems }) {
  const out = [];
  const path = [];
  const walk = (id) => {
    if (path.includes(id) || path.length > 40 || out.length > 20000) return;
    const f = scan(id);
    if (!f) return;
    path.push(id);
    // A file with a document of its own (the root, a subfile): only that.
    let on = !f.events.some((e) => e.t === 'begin');
    for (const e of f.events) {
      if (e.t === 'begin') on = true;
      else if (!on) continue;
      else if (e.t === 'end') break;
      else if (e.t === 'in') { const x = load(id, e.name); if (x) walk(x); }
      else {
        const { t, ...rest } = e;
        if (t === 'env') {
          const d = Object.hasOwn(theorems, e.env) ? theorems[e.env] : e.env.endsWith('*') && Object.hasOwn(theorems, e.env.slice(0, -1)) ? { ...theorems[e.env.slice(0, -1)], numbered: false } : null;
          if (d) out.push({ kind: 'theorem', ...rest, type: d.name, numbered: d.numbered, file: id });
        } else out.push({ kind: t, ...rest, file: id });
      }
    }
    path.pop();
  };
  walk(rootId);
  const levels = [...new Set(out.filter((e) => e.kind === 'section').map((e) => e.level))].sort((a, b) => a - b);
  let under = -1;
  for (const e of out) {
    if (e.kind === 'section') { e.depth = e.level; e.level = levels.indexOf(e.level); under = e.level; } else e.level = under + 1;
  }
  return out;
}

// ---- the build: the numbers of its sections, and the same entry before and after an edit

/** The sections a build wrote for its table of contents (.aux): [{ level, number, title }]. */
export function tocOf(aux) {
  const out = [];
  const s = String(aux || '');
  for (const m of s.matchAll(/\\@writefile\s*\{toc\}\s*\{\s*\\contentsline\s*/g)) {
    const lv = groupAt(s, m.index + m[0].length);
    const c = lv && groupAt(s, space(s, lv.end));
    if (!c || !LEVELS.includes(lv.body)) continue;
    let body = c.body.replace(/\\protect\s*/g, '').trim();
    let number = null;
    const n = /^\\numberline\s*(?=\{)/.exec(body) || /^\\toc[a-z]*\s*\{[^{}]*\}\s*(?=\{)/.exec(body);
    if (n) { const g = groupAt(body, n[0].length); if (g) { number = g.body.replace(/\\[a-zA-Z@]+\s*/g, '').replace(/[{}~]/g, ' ').trim() || null; body = body.slice(g.end).trim(); if (body[0] === '{') { const r = groupAt(body, 0); if (r && r.end === body.length) body = r.body; } } }
    out.push({ level: LEVELS.indexOf(lv.body), number, title: body });
  }
  return out;
}

/** A text compared: its letters and digits (commands' names left out). */
export const plainKey = (s) => String(s || '').replace(/\\[a-zA-Z@]+\*?/g, '').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();

/** The longest common subsequence of two lists of keys: [[i, j]]. */
export function pairs(a, b) {
  const out = [];
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) { out.push([s, s]); s += 1; }
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e += 1;
  const A = a.slice(s, a.length - e);
  const B = b.slice(s, b.length - e);
  if (A.length && B.length && A.length * B.length <= 4e6) {
    const w = B.length + 1;
    const L = new Uint16Array((A.length + 1) * w);
    for (let i = A.length - 1; i >= 0; i -= 1) for (let j = B.length - 1; j >= 0; j -= 1) L[i * w + j] = A[i] === B[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    for (let i = 0, j = 0; i < A.length && j < B.length;) {
      if (A[i] === B[j]) { out.push([s + i, s + j]); i += 1; j += 1; } else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i += 1; else j += 1;
    }
  }
  for (let k = e; k > 0; k -= 1) out.push([a.length - k, b.length - k]);
  return out;
}

const own = (e) => `${e.kind}|${e.env || ''}|${e.level}|${e.kind === 'section' ? plainKey(e.title) : e.kind === 'theorem' ? plainKey(`${e.name || ''}${e.text}`) : `${e.tag || ''}${e.tex.replace(/\s+/g, '')}`}`;
/**
 * Which entry of the last build (old) each entry is now: an array of indexes
 * or -1. By label, else by its words, in order; then one changed between two
 * that are the same (a new title, other words).
 */
export function matchEntries(now, old) {
  const to = now.map(() => -1);
  const taken = new Set();
  const byLabel = new Map();
  old.forEach((e, j) => { if (e.label && !byLabel.has(`${e.kind}|${e.label}`)) byLabel.set(`${e.kind}|${e.label}`, j); });
  now.forEach((e, i) => { const j = e.label ? byLabel.get(`${e.kind}|${e.label}`) : undefined; if (j !== undefined && !taken.has(j)) { to[i] = j; taken.add(j); } });
  const left = now.map((_, i) => i).filter((i) => to[i] < 0);
  const free = old.map((_, j) => j).filter((j) => !taken.has(j));
  for (const [a, b] of pairs(left.map((i) => own(now[i])), free.map((j) => own(old[j])))) { to[left[a]] = free[b]; taken.add(free[b]); }
  // Between two that stay: the same kinds, in the same number.
  for (let i = 0; i < now.length;) {
    if (to[i] >= 0) { i += 1; continue; }
    let e = i;
    while (e < now.length && to[e] < 0) e += 1;
    const a = i ? to[i - 1] + 1 : 0;
    const b = e < now.length ? to[e] : old.length;
    const gap = [];
    for (let j = a; j < b; j += 1) if (!taken.has(j)) gap.push(j);
    if (gap.length === e - i && gap.every((j, k) => old[j].kind === now[i + k].kind && old[j].level === now[i + k].level && old[j].env === now[i + k].env)) gap.forEach((j, k) => { to[i + k] = j; taken.add(j); });
    i = e;
  }
  return to;
}
