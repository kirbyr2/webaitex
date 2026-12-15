// Formulas and references as the paper shows them (update35), for the chat
// and the Markdown preview. Display only: the rules below run in the browser
// just before a formula or a passage is drawn; the text that is stored, sent
// to the agent, searched, copied or quoted is never changed (a rendered
// formula or reference keeps its source in data-tex).
//
// Each paper of the repository has a table (POST /api/paper/display: its
// preamble's macros, the packages it loads, its .aux index), fetched once and
// again only when its version changes (a macro file saved, a build done).
// The paper open in the document area comes first, then the other open
// papers, then the repository's others. From the tables the browser builds
// one context: KaTeX macros (the paper's own, the loaded packages' commands,
// layout commands, references) and the lookups for reference links. Every
// rewrite is a string rewrite or a table lookup, so a streaming reply and
// old history render at the same speed; math.js caches each typeset formula
// under the context's versions.
import katex from 'katex';
import { api } from './api.js';
import { getState, setState } from './store.js';
import { groupAt } from '../shared/texdisplay.js';

// ---------------------------------------------------------------------------
// Tables.

const tables = new Map(); // `${repo}\n${root}` → table, or null when it can't be had
const loading = new Set();
const keyOf = (repo, root) => `${repo}\n${root}`;
let ctxCache = null;
let override = null; // tests: a fixed context

const bump = () => { ctxCache = null; setState((st) => ({ texDisplayVersion: (st.texDisplayVersion || 0) + 1 })); };

/** Fetch a paper's table (again with force); the chat re-renders when a version changed. */
export function loadTable(repo, root, force = false) {
  const k = keyOf(repo, root);
  if (loading.has(k) || (!force && tables.has(k))) return;
  loading.add(k);
  api.post('/api/paper/display', { repo, root }).then((t) => {
    const old = tables.get(k);
    if (!t || (old && old.macrosVersion === t.macrosVersion && old.auxVersion === t.auxVersion)) return;
    tables.set(k, t);
    bump();
  }).catch(() => { if (!tables.has(k)) tables.set(k, null); }).finally(() => loading.delete(k));
}

/** A build finished: its numbers and links follow the new .aux. */
export function texPaperBuilt(repo, root) {
  if (repo && root && tables.has(keyOf(repo, root))) loadTable(repo, root, true);
}

/** Files changed: a table whose macro files are among them is fetched again. */
export function texFilesChanged(repo, paths) {
  if (!repo || !Array.isArray(paths)) return;
  const rel = paths.map((p) => String(p).replace(/^\/+/, ''));
  for (const [k, t] of tables) {
    if (!t || !k.startsWith(`${repo}\n`)) continue;
    if (t.files.some((f) => rel.includes(f) || paths.includes(f) || rel.some((p) => `${repo}/${p}` === f))) loadTable(repo, t.root, true);
  }
}

/** The repository's papers in order: the one in the document area, the other open ones, the rest. */
function paperOrder(s) {
  const repo = s.repo && s.repo.path;
  if (!repo) return { repo: null, roots: [] };
  const roots = [];
  const add = (r) => { if (r && typeof r === 'string' && !roots.includes(r)) roots.push(r); };
  const tabs = s.tabs || [];
  const active = tabs.find((x) => x.id === s.activeTabId);
  if (active && active.type === 'paper') add(active.root);
  for (const x of tabs) if (x.type === 'paper') add(x.root);
  for (const p of s.repo.papers || []) add(typeof p === 'string' ? p : p && p.root);
  return { repo, roots: roots.slice(0, 8) };
}

/** The current context (memoized on the tables' versions). */
export function texContext() {
  if (override) return override;
  const s = getState();
  const { repo, roots } = paperOrder(s);
  if (repo) for (const r of roots) loadTable(repo, r);
  const list = repo ? roots.map((r) => tables.get(keyOf(repo, r))).filter(Boolean) : [];
  const key = list.map((t) => `${t.root}:${t.macrosVersion}:${t.auxVersion}`).join('|');
  if (!ctxCache || ctxCache.key !== key) ctxCache = buildContext(list, key);
  return ctxCache;
}

/** Tests: use these tables (null: back to the store's). */
export function setTexTables(list) { override = list ? buildContext(list, `test:${Math.random()}`) : null; }

// ---------------------------------------------------------------------------
// Token helpers for function macros (KaTeX's macro context).

const CW = /\\[a-zA-Z@]+$/;
/** Join token texts as TeX source, keeping a control word apart from the letters after it. */
function joinTexts(texts) {
  let s = '';
  for (const t of texts) {
    if (CW.test(s) && /^[a-zA-Z@]/.test(t)) s += ' ';
    s += t;
  }
  return s;
}
/** An argument's tokens (KaTeX keeps them in reverse order) as source. */
const argText = (tokens) => joinTexts(tokens.slice().reverse().map((x) => x.text));
const arg = (ctx) => argText(ctx.consumeArg().tokens);
const peek = (ctx) => { ctx.consumeSpaces(); return ctx.future().text; };
/** The delimited group at the front ([…], (…)) as source, or null when it isn't there. */
function delimited(ctx, open, close) {
  if (peek(ctx) !== open) return null;
  ctx.popToken();
  const out = [];
  let nest = 0;
  let brace = 0;
  for (let n = 0; n < 5000; n += 1) {
    const x = ctx.popToken().text;
    if (x === 'EOF') break;
    if (x === '{') brace += 1;
    else if (x === '}') brace -= 1;
    else if (brace === 0) {
      if (x === close && nest === 0) break;
      if (open !== close) { if (x === open) nest += 1; else if (x === close) nest -= 1; }
    }
    out.push(x);
  }
  return joinTexts(out);
}
const opt = (ctx) => delimited(ctx, '[', ']');
const star = (ctx) => { if (peek(ctx) === '*') { ctx.popToken(); return true; } return false; };
/** Substitute #1… in a body with argument sources, keeping control words apart. */
function substitute(body, args) {
  const parts = body.split(/(#[#1-9])/);
  return joinTexts(parts.map((p) => (p === '##' ? '#' : /^#[1-9]$/.test(p) ? (args[Number(p[1]) - 1] ?? '') : p)).filter((p) => p !== ''));
}
const gobble = (nArgs, nOpt = 0) => (ctx) => { star(ctx); for (let i = 0; i < nOpt; i += 1) opt(ctx); for (let i = 0; i < nArgs; i += 1) ctx.consumeArg(); return ''; };
/** \big → \bigl / \bigr. */
const sized = (size, side) => (/^\\(big|Big|bigg|Bigg)$/.test(size) ? `${size}${side}` : '');

// ---------------------------------------------------------------------------
// Rules.

/** Layout commands: nothing to draw, or a near equivalent (3). */
const LAYOUT = {
  '\\label': gobble(1),
  '\\qedhere': '',
  '\\allowdisplaybreaks': gobble(0, 1),
  '\\displaybreak': gobble(0, 1),
  '\\nonscript': '',
  '\\noindent': '',
  '\\par': '',
  '\\smallskip': '',
  '\\medskip': '',
  '\\bigskip': '',
  '\\vspace': gobble(1),
  '\\linebreak': gobble(0, 1),
  '\\index': gobble(1),
  '\\footnote': gobble(1, 1),
  '\\hfill': '\\qquad',
  '\\eqno': '',
  '\\leqno': '',
  '\\mbox': '\\text{#1}',
  '\\ensuremath': '{#1}',
  '\\textsc': '\\text{#1}',
  '\\scalebox': (ctx) => { ctx.consumeArg(); opt(ctx); return `{${arg(ctx)}}`; },
  '\\resizebox': (ctx) => { star(ctx); ctx.consumeArg(); ctx.consumeArg(); return `{${arg(ctx)}}`; },
  '\\mathbold': '\\boldsymbol{#1}',
  '\\Vec': '\\vec{#1}',
  '\\intertext': '\\text{#1}',
  '\\shortintertext': '\\text{#1}',
};

const OPERATORS = ['tr', 'Tr', 'rank', 'diag', 'supp', 'sgn', 'dist', 'vol', 'id', 'Id', 'coker', 'Aut', 'End', 'Ext', 'Tor', 'Spec'];

const SI_PREFIX = { yocto: 'y', zepto: 'z', atto: 'a', femto: 'f', pico: 'p', nano: 'n', micro: '\\mu ', milli: 'm', centi: 'c', deci: 'd', deca: 'da', deka: 'da', hecto: 'h', kilo: 'k', mega: 'M', giga: 'G', tera: 'T', peta: 'P', exa: 'E', zetta: 'Z', yotta: 'Y' };
const SI_UNIT = {
  meter: 'm', metre: 'm', second: 's', gram: 'g', kilogram: 'kg', ampere: 'A', kelvin: 'K', mole: 'mol', candela: 'cd', hertz: 'Hz', newton: 'N', pascal: 'Pa', joule: 'J', watt: 'W', coulomb: 'C', volt: 'V', farad: 'F', ohm: '\\Omega', siemens: 'S', weber: 'Wb', tesla: 'T', henry: 'H', lumen: 'lm', lux: 'lx', becquerel: 'Bq', gray: 'Gy', sievert: 'Sv', katal: 'kat', liter: 'L', litre: 'L', minute: 'min', hour: 'h', day: 'd', electronvolt: 'eV', bit: 'bit', byte: 'B', bel: 'B', decibel: 'dB', neper: 'Np', radian: 'rad', steradian: 'sr', tonne: 't', dalton: 'Da', angstrom: '\\unicode{xC5}', hectare: 'ha', bar: 'bar', barn: 'b', astronomicalunit: 'au',
  degreeCelsius: '{}^{\\circ}C', degree: '{}^{\\circ}', arcminute: '\\prime', arcsecond: '\\prime\\prime', percent: '\\%',
};
/** A siunitx unit as upright math: \kilo\meter\per\second\squared → \mathrm{km}\,\mathrm{s}^{-2}. */
export function siUnit(u) {
  const src = String(u || '').trim();
  if (!src.includes('\\')) return `\\mathrm{${src.replace(/[.~]/g, '\\,').replace(/\s+/g, '\\,')}}`;
  const out = [];
  let prefix = '';
  let pending = null;
  let per = false;
  for (const m of src.matchAll(/\\([a-zA-Z]+)\s*(?:\{([^{}]*)\})?|([^\\\s]+)/g)) {
    const name = m[1];
    if (!name) { out.push({ raw: `\\mathrm{${m[3].replace(/[.~]/g, '\\,')}}` }); continue; }
    if (SI_PREFIX[name] != null) { prefix += SI_PREFIX[name]; if (m[2] != null) out.push({ raw: `{${m[2]}}` }); continue; }
    if (SI_UNIT[name] != null) {
      out.push({ u: `${prefix}${SI_UNIT[name]}`, pow: pending, per });
      prefix = ''; pending = null; per = false;
      if (m[2] != null) out.push({ raw: `{${m[2]}}` });
      continue;
    }
    const last = out[out.length - 1];
    if (name === 'per') per = true;
    else if (name === 'squared' && last) last.pow = '2';
    else if (name === 'cubed' && last) last.pow = '3';
    else if (name === 'tothe' && last) last.pow = m[2] || '';
    else if (name === 'square') pending = '2';
    else if (name === 'cubic') pending = '3';
    else out.push({ raw: `\\${name}${m[2] != null ? `{${m[2]}}` : ''}` });
  }
  return out.map((x) => {
    if (x.raw) return x.raw;
    const pow = x.per ? (x.pow ? `-${x.pow}` : '-1') : x.pow;
    const sym = /^[A-Za-z]+$/.test(x.u.replace(/\\mu /, '')) || x.u.startsWith('\\mu') ? `\\mathrm{${x.u}}` : x.u;
    return pow ? `${sym}^{${pow}}` : sym;
  }).join('\\,');
}
/** A siunitx number: 1.5e-3 → 1.5\times10^{-3}, +- → \pm. */
export function siNum(n) {
  return String(n || '').trim()
    .replace(/\+-/g, '\\pm ')
    .replace(/([\d.])\s*[eE]\s*([-+]?\d+)/g, '$1\\times10^{$2}')
    .replace(/(\d)\s*[x*]\s*(?=\d)/g, '$1\\times ');
}

/** Package commands (2), each when its package is loaded (or with no paper). */
function packageMacros(uses, c) {
  const m = {};
  if (uses('dsfont')) m['\\mathds'] = '\\mathbb{#1}';
  if (uses('bbm')) m['\\mathbbm'] = '\\mathbb{#1}';
  const frac = '{}^{#1}\\!/_{#2}';
  if (uses('nicefrac')) m['\\nicefrac'] = (ctx) => { opt(ctx); return substitute(frac, [arg(ctx), arg(ctx)]); };
  if (uses('xfrac')) m['\\sfrac'] = (ctx) => { opt(ctx); return substitute(frac, [arg(ctx), arg(ctx)]); };
  if (uses('mathtools')) {
    m['\\prescript'] = '{}^{#1}_{#2}{#3}';
    m['\\underbracket'] = (ctx) => { opt(ctx); opt(ctx); return `\\underbrace{${arg(ctx)}}`; };
    m['\\overbracket'] = (ctx) => { opt(ctx); opt(ctx); return `\\overbrace{${arg(ctx)}}`; };
    m['\\lefteqn'] = '\\mathrlap{#1}';
  }
  const si = uses('siunitx');
  const phys = uses('physics');
  const quantity = (ctx) => { opt(ctx); const n = arg(ctx); opt(ctx); return `${siNum(n)}\\,${siUnit(arg(ctx))}`; };
  if (si) {
    m['\\num'] = (ctx) => { opt(ctx); return siNum(arg(ctx)); };
    m['\\si'] = (ctx) => { opt(ctx); return siUnit(arg(ctx)); };
    m['\\unit'] = m['\\si'];
    m['\\SI'] = quantity;
    for (const [k, v] of Object.entries(SI_UNIT)) if (!m[`\\${k}`]) m[`\\${k}`] = `\\mathrm{${v}}`;
  }
  // \qty: physics' brackets, or siunitx's quantity (with no paper: two braced arguments).
  const siQty = c.hasPaper ? (si && !('physics' in c.packages)) : null;
  if (phys || si) {
    m['\\qty'] = (ctx) => {
      const f = peek(ctx);
      if (f === '(') return `\\left(${delimited(ctx, '(', ')')}\\right)`;
      if (f === '[') return phys ? `\\left[${delimited(ctx, '[', ']')}\\right]` : quantity(ctx);
      if (f === '|') return `\\left|${delimited(ctx, '|', '|')}\\right|`;
      const a = arg(ctx);
      if (siQty === true || (siQty === null && si && peek(ctx) === '{')) return `${siNum(a)}\\,${siUnit(arg(ctx))}`;
      return `\\left\\{${a}\\right\\}`;
    };
  }
  if (phys) {
    const d = (sym) => (ctx) => {
      star(ctx);
      const n = opt(ctx);
      const pow = n ? `^{${n}}` : '';
      const f = peek(ctx);
      if (f === '(') return `\\mathop{}\\!\\${sym}${pow}\\left(${delimited(ctx, '(', ')')}\\right)`;
      if (f === '{') return `\\mathop{}\\!\\${sym}${pow}{${arg(ctx)}}`;
      return `\\mathop{}\\!\\${sym}${pow}`;
    };
    m['\\dd'] = d('mathrm{d}');
    m['\\pd'] = d('partial');
    const dv = (sym) => (ctx) => {
      star(ctx);
      const n = opt(ctx);
      const p = n ? `^{${n}}` : '';
      const a = arg(ctx);
      if (peek(ctx) !== '{') return `\\frac{${sym}${p}}{${sym} ${a}${p}}`;
      const b = arg(ctx);
      if (sym === '\\partial' && peek(ctx) === '{') { const c2 = arg(ctx); return `\\frac{${sym}^{2} ${a}}{${sym} ${b}\\,${sym} ${c2}}`; }
      return `\\frac{${sym}${p} ${a}}{${sym} ${b}${p}}`;
    };
    m['\\dv'] = dv('\\mathrm{d}');
    m['\\derivative'] = m['\\dv'];
    m['\\pdv'] = dv('\\partial');
    m['\\partialderivative'] = m['\\pdv'];
    const pair = (l, r) => (ctx) => { const s = star(ctx); const a = arg(ctx); return s ? `${l} ${a}${r}` : `\\left${l} ${a}\\right${r}`; };
    m['\\abs'] = pair('\\lvert', '\\rvert');
    m['\\absolutevalue'] = m['\\abs'];
    m['\\norm'] = pair('\\lVert', '\\rVert');
    m['\\eval'] = (ctx) => { star(ctx); const f = peek(ctx); const a = f === '(' ? delimited(ctx, '(', ')') : f === '[' ? delimited(ctx, '[', ']') : arg(ctx); return `\\left.${a}\\right|`; };
    m['\\ev'] = (ctx) => { star(ctx); const a = arg(ctx); if (peek(ctx) === '{') { const p = arg(ctx); return `\\left\\langle ${p}\\middle| ${a}\\middle| ${p}\\right\\rangle`; } return `\\left\\langle ${a}\\right\\rangle`; };
    m['\\expval'] = m['\\ev'];
    m['\\mel'] = (ctx) => { star(ctx); const a = arg(ctx); const b = arg(ctx); const e = arg(ctx); return `\\left\\langle ${a}\\middle| ${b}\\middle| ${e}\\right\\rangle`; };
    m['\\matrixel'] = m['\\mel'];
  }
  return m;
}

// ---------------------------------------------------------------------------
// References (5).

const AUTOREF = { equation: 'Equation', figure: 'Figure', table: 'Table', part: 'Part', appendix: 'Appendix', chapter: 'chapter', section: 'section', subsection: 'subsection', subsubsection: 'subsubsection', paragraph: 'paragraph', subparagraph: 'subparagraph', footnote: 'footnote', item: 'item', theorem: 'Theorem', page: 'page', enumi: 'item' };
const CREF = { equation: ['eq.', 'eqs.', 'Equation', 'Equations'], figure: ['fig.', 'figs.', 'Figure', 'Figures'], subsection: ['section', 'sections', 'Section', 'Sections'], subsubsection: ['section', 'sections', 'Section', 'Sections'], enumi: ['item', 'items', 'Item', 'Items'], footnote: ['footnote', 'footnotes', 'Footnote', 'Footnotes'] };
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const crefNames = (type) => CREF[type] || [type, `${type}s`, cap(type), `${cap(type)}s`];

const REF_CMDS = ['ref', 'eqref', 'pageref', 'autoref', 'cref', 'Cref', 'nameref', 'cite', 'citep', 'citet', 'citealp', 'citealt', 'citeauthor', 'citeyear', 'hyperref'];

/**
 * What a reference shows: [{ text } | { text, link: { kind, key, paper } } | { unknown: key }].
 * cmd without backslash; opts: its optional arguments; arg: its braced argument.
 */
export function refSegments(c, cmd, opts, arg) {
  const keys = String(arg || '').split(',').map((k) => k.trim()).filter(Boolean);
  const label = (k) => c.labels.get(k);
  const link = (k, text, kind = 'ref', paper) => ({ text, link: { kind, key: k, paper } });
  const out = [];
  const sep = (i, n, last = ' and ') => (i === 0 ? '' : i === n - 1 ? last : ', ');
  if (cmd === 'hyperref') {
    const k = (opts[0] || '').trim();
    const l = label(k);
    return l ? [link(k, arg, 'ref', l.paper)] : [{ text: arg }];
  }
  if (cmd.startsWith('cite')) {
    const nat = 'natbib' in c.packages;
    const natOpts = c.packages.natbib || '';
    const [pre, post] = opts.length >= 2 ? [opts[0], opts[1]] : [null, opts[0] ?? null];
    const entries = keys.map((k) => ({ k, e: c.cites.get(k) }));
    const authorYear = nat && !/numbers|super/.test(natOpts) && entries.some((x) => x.e && x.e.v.length >= 4);
    if (!authorYear) {
      if (nat && (cmd === 'citet' || cmd === 'citealt' || cmd === 'citeauthor')) {
        entries.forEach(({ k, e }, i) => {
          if (i) out.push({ text: ', ' });
          if (!e) { out.push({ unknown: k }); return; }
          const who = e.v[2] || k;
          out.push(cmd === 'citeauthor' ? link(k, who, 'cite', e.paper) : link(k, `${who} [${e.v[0]}]`, 'cite', e.paper));
        });
        return out;
      }
      out.push({ text: `[${pre ? `${pre} ` : ''}` });
      entries.forEach(({ k, e }, i) => { if (i) out.push({ text: ', ' }); out.push(e ? link(k, e.v[0], 'cite', e.paper) : { unknown: k }); });
      out.push({ text: `${post ? `, ${post}` : ''}]` });
      return out;
    }
    const paren = cmd === 'citep';
    const textual = cmd === 'cite' || cmd === 'citet' || cmd === 'citealt';
    if (paren) out.push({ text: `(${pre ? `${pre} ` : ''}` });
    entries.forEach(({ k, e }, i) => {
      if (i) out.push({ text: '; ' });
      if (!e) { out.push({ unknown: k }); return; }
      const [, year, short] = e.v;
      const t = cmd === 'citeauthor' ? short : cmd === 'citeyear' ? year : textual ? `${short} (${year}${post && i === entries.length - 1 ? `, ${post}` : ''})` : `${short}, ${year}`;
      out.push(link(k, t, 'cite', e.paper));
    });
    if (paren) out.push({ text: `${post ? `, ${post}` : ''})` });
    else if (cmd === 'citealp' && post) out.push({ text: `, ${post}` });
    return out;
  }
  if (cmd === 'cref' || cmd === 'Cref') {
    const big = cmd === 'Cref';
    const capitalise = /capitali[sz]e/.test(c.packages.cleveref || '');
    // Consecutive keys of one type share a name: "theorems 2 and 3".
    const groups = [];
    for (const k of keys) {
      const l = label(k);
      const type = l ? (l.v[3] || l.v[2] || '') : null;
      const g = groups[groups.length - 1];
      if (g && l && g.type === type) g.items.push({ k, l });
      else groups.push({ type, items: [{ k, l }] });
    }
    groups.forEach((g, gi) => {
      out.push({ text: sep(gi, groups.length) });
      if (g.type == null) { out.push({ unknown: g.items[0].k }); return; }
      const names = crefNames(g.type);
      const plural = g.items.length > 1;
      let name = names[(big ? 2 : 0) + (plural ? 1 : 0)];
      if (!big && capitalise) name = cap(name);
      const num = (l) => (g.type === 'equation' ? `(${l.v[0]})` : l.v[0]);
      if (!plural) { out.push(link(g.items[0].k, `${name}\u00a0${num(g.items[0].l)}`, 'ref', g.items[0].l.paper)); return; }
      out.push({ text: `${name}\u00a0` });
      g.items.forEach((x, i) => { out.push({ text: sep(i, g.items.length) }); out.push(link(x.k, num(x.l), 'ref', x.l.paper)); });
    });
    return out.filter((x) => x.text !== '' || x.link || x.unknown);
  }
  keys.forEach((k, i) => {
    if (i) out.push({ text: ', ' });
    const l = label(k);
    if (!l) { out.push({ unknown: k }); return; }
    const [num, page, counter] = l.v;
    const text = cmd === 'eqref' ? `(${num})` : cmd === 'pageref' ? page : cmd === 'autoref' ? `${AUTOREF[counter] || cap(counter || '')}\u00a0${num}`.trim() : num;
    out.push(link(k, text, 'ref', l.paper));
  });
  return out;
}

const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Text for KaTeX's \text{…}. */
const texText = (s) => String(s)
  .replace(/[\\{}#$%&_^~]/g, (ch) => ({ '\\': '\\textbackslash{}', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}' }[ch] || `\\${ch}`))
  .replace(/\u00a0/g, '~');
const hex = (s) => Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, '0')).join('');
/** The data-texref value of a link inside a formula, decoded: { kind, key, paper }. */
export function decodeTexRef(h) {
  try { return JSON.parse(new TextDecoder().decode(new Uint8Array(String(h).match(/../g).map((x) => parseInt(x, 16))))); } catch { return null; }
}

/** A reference inside a formula, as KaTeX source. */
function refMath(segs) {
  return segs.map((x) => {
    if (x.unknown != null) return `\\htmlClass{tex-ref-unknown}{\\text{${texText(x.unknown)}}}`;
    if (x.link) return `\\htmlData{texref=${hex(JSON.stringify(x.link))}}{\\htmlClass{tex-ref}{\\text{${texText(x.text)}}}}`;
    return x.text ? `\\text{${texText(x.text)}}` : '';
  }).join('');
}

/** A reference in prose, as HTML; its source rides along for copying and quoting. */
function refHtml(segs, source) {
  const inner = segs.map((x) => {
    if (x.unknown != null) return `<span class="tex-ref-unknown">${escHtml(x.unknown)}</span>`;
    if (x.link) return `<a href="#" class="tex-ref" data-ref-kind="${x.link.kind}" data-ref-key="${escHtml(x.link.key)}" data-ref-paper="${escHtml(x.link.paper || '')}">${escHtml(x.text)}</a>`;
    return escHtml(x.text);
  }).join('');
  return `<span class="tex-refs" data-tex="${escHtml(source)}">${inner}</span>`;
}

const PROSE_REF = new RegExp(String.raw`(~?)\\(${REF_CMDS.join('|')})(\*?)((?:\[[^\]\n]*\])*)\{([^{}\n]*)\}`, 'g');

/**
 * References written in prose ("by Theorem~\ref{thm:main}"): each becomes
 * the link the PDF shows; a ~ just before it a non-breaking space. hold(html)
 * stores HTML and returns a placeholder (code spans and formulas are held already).
 */
export function replaceProseRefs(s, hold, c = texContext()) {
  if (!s.includes('\\')) return s;
  return s.replace(PROSE_REF, (m, tilde, cmd, _star, optStr, argStr) => {
    const opts = [...optStr.matchAll(/\[([^\]]*)\]/g)].map((x) => x[1]);
    const src = tilde ? m.slice(1) : m;
    return `${tilde ? hold('&nbsp;') : ''}${hold(refHtml(refSegments(c, cmd, opts, argStr), src))}`;
  });
}

// ---------------------------------------------------------------------------
// The context.

/** Whether KaTeX knows a command by itself. */
const builtinCache = new Map();
function isBuiltin(name) {
  if (!builtinCache.has(name)) {
    let known = true;
    try { katex.renderToString(name, { throwOnError: true, strict: 'ignore' }); } catch (e) { known = !/Undefined control sequence/.test(e.message); }
    builtinCache.set(name, known);
  }
  return builtinCache.get(name);
}

/** A paper's definition as a KaTeX macro. */
function defMacro(d) {
  if (d.type === 'let') return d.target;
  if (d.type === 'op') return `\\operatorname${d.limits ? '*' : ''}{${d.body}}`;
  if (d.type === 'paired') {
    return (ctx) => {
      const s = star(ctx);
      const size = s ? null : opt(ctx);
      const args = [];
      for (let i = 0; i < d.n; i += 1) args.push(arg(ctx));
      const body = substitute(d.body, args);
      if (s) return `\\left${d.left} ${body}\\right${d.right}`;
      if (size) return `${sized(size, 'l')}${d.left} ${body}${sized(size, 'r')}${d.right}`;
      return `${d.left} ${body}${d.right}`;
    };
  }
  if (!d.n) return d.body;
  return (ctx) => {
    const args = [];
    let rest = d.n;
    if (d.opt != null) { const o = opt(ctx); args.push(o ?? d.opt); rest -= 1; }
    for (let i = 0; i < rest; i += 1) args.push(arg(ctx));
    return substitute(d.body, args);
  };
}

/** One context from the tables, first table first. */
export function buildContext(list, key = '') {
  const c = { key, hasPaper: list.length > 0, packages: {}, labels: new Map(), cites: new Map(), macros: {} };
  for (const t of list) {
    for (const [p, o] of Object.entries(t.packages || {})) if (!(p in c.packages)) c.packages[p] = o;
    for (const [k, v] of Object.entries(t.labels || {})) if (!c.labels.has(k)) c.labels.set(k, { v, paper: t.root });
    for (const [k, v] of Object.entries(t.cites || {})) if (!c.cites.has(k)) c.cites.set(k, { v, paper: t.root });
  }
  const uses = (p) => !c.hasPaper || p in c.packages;
  const m = c.macros;
  Object.assign(m, LAYOUT, packageMacros(uses, c));
  if (!c.hasPaper) {
    for (const op of OPERATORS) m[`\\${op}`] = `\\operatorname{${op}}`;
    m['\\esssup'] = '\\operatorname*{ess\\,sup}';
  }
  for (const cmd of REF_CMDS) {
    m[`\\${cmd}`] = (ctx) => {
      star(ctx);
      const opts = [];
      for (let k = 0; k < 2; k += 1) { const o = opt(ctx); if (o == null) break; opts.push(o); }
      return refMath(refSegments(c, cmd, opts, arg(ctx)));
    };
  }
  // The papers' definitions: the first paper wins; within one, the last definition (\providecommand only when new).
  const own = new Map();
  for (const t of list.slice().reverse()) {
    const mine = new Map();
    for (const d of t.defs || []) {
      if (d.type === 'provide' && (mine.has(d.name) || isBuiltin(d.name))) continue;
      mine.set(d.name, d);
    }
    for (const [name, d] of mine) own.set(name, d);
  }
  const before = new Map();
  for (const [name, d] of own) { before.set(name, m[name]); m[name] = defMacro(d); }
  // A definition KaTeX can't use is skipped on its own (the rule or KaTeX's own command stays).
  for (const [name, d] of own) {
    const n = d.type === 'paired' ? d.n : d.n || 0;
    try {
      katex.renderToString(`{${name}${'{x}'.repeat(n)}}`, { throwOnError: true, strict: 'ignore', trust: TRUST, macros: { ...m }, maxExpand: 500 });
    } catch {
      if (before.get(name) === undefined) delete m[name]; else m[name] = before.get(name);
    }
  }
  return c;
}

/** KaTeX may make the reference links (data-texref) and their classes, nothing else. */
export const TRUST = (x) => x.command === '\\htmlData' || x.command === '\\htmlClass';

// ---------------------------------------------------------------------------
// String rewrites before KaTeX: environments (4), equation numbers (5), \eqno, \intertext.

const NUMBERED = /^\s*\\begin\{(equation|align|gather|alignat|flalign|multline|eqnarray)\}/;

function rewriteEnvironments(s) {
  if (!s.includes('\\begin')) return s;
  let empheq = 'align';
  s = s.replace(/\\begin\{empheq\}\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g, (_, env) => { empheq = env.trim() || 'align'; return `\\begin{${empheq}}`; })
    .replace(/\\end\{empheq\}/g, () => `\\end{${empheq}}`)
    .replace(/\\(begin|end)\{(subequations|displaymath)\}/g, '')
    .replace(/\\begin\{IEEEeqnarray(box)?(\*?)\}\s*(?:\[[^\]]*\])?\s*\{[^}]*\}/g, (_, _b, st) => `\\begin{eqnarray${st}}`)
    .replace(/\\end\{IEEEeqnarray(box)?(\*?)\}/g, (_, _b, st) => `\\end{eqnarray${st}}`);
  // eqnarray: a & = & b → a &= b, row by row.
  s = s.replace(/(\\begin\{eqnarray\*?\})([\s\S]*?)(\\end\{eqnarray\*?\})/g, (_, a, body, b) => a + body.split(/(\\\\)/).map((r) => (r === '\\\\' ? r : r.replace(/&([^&]*)&/, '&$1'))).join('') + b);
  s = s.replace(/\\(begin|end)\{(multline|flalign|eqnarray)(\*?)\}/g, (_, be, env, st) => `\\${be}{${env === 'multline' ? 'gather' : 'align'}${st}}`);
  // numcases{lhs}: lhs with cases.
  for (let i = s.search(/\\begin\{(?:sub)?numcases\}/); i >= 0; i = s.search(/\\begin\{(?:sub)?numcases\}/)) {
    const open = /\\begin\{(?:sub)?numcases\}\s*/.exec(s.slice(i));
    const g = groupAt(s, i + open[0].length);
    if (!g) break;
    s = `${s.slice(0, i)}${g.body}\\begin{cases}${s.slice(g.end)}`;
  }
  return s.replace(/\\end\{(?:sub)?numcases\}/g, '\\end{cases}');
}

/** \label{k} in a numbered display: its number from the .aux as the tag (not with \tag, \nonumber or \notag in its row). */
function numberLabels(s, c, numbered) {
  if (!numbered || !s.includes('\\label') || !c.labels.size) return s;
  const tagged = new Set(); // one tag per row
  return s.replace(/\\label\s*\{([^{}]*)\}/g, (m, k, at, str) => {
    const prev = str.lastIndexOf('\\\\', at);
    const next = str.indexOf('\\\\', at);
    const row = str.slice(prev < 0 ? 0 : prev, next < 0 ? str.length : next);
    if (tagged.has(prev) || /\\(tag|nonumber|notag)(?![a-zA-Z])/.test(row)) return m;
    const l = c.labels.get(k.trim());
    if (!l || !l.v[0]) return m;
    tagged.add(prev);
    return `\\tag{${texText(l.v[0])}}`;
  });
}

/** The source KaTeX gets for a formula (display: a display formula). */
export function prepareTex(tex, display, c = texContext()) {
  let s = String(tex);
  if (!s.includes('\\')) return s;
  const numbered = display && NUMBERED.exec(s);
  s = rewriteEnvironments(s);
  if (display) {
    s = numberLabels(s, c, numbered);
    s = s.replace(/\\(?:eqno|leqno)\s*([\s\S]*?)\s*(?=\\end\{|$)/, (_, t) => {
      const p = /^\(([\s\S]*)\)$/.exec(t.trim());
      return p ? `\\tag{${p[1]}}` : t.trim() ? `\\tag*{${t.trim()}}` : '';
    });
  }
  // \intertext{x}: x as a line of text between the rows.
  for (let i = s.search(/\\(?:short)?intertext\s*\{/); i >= 0; i = s.search(/\\(?:short)?intertext\s*\{/)) {
    const g = groupAt(s, s.indexOf('{', i));
    if (!g) break;
    s = `${s.slice(0, i)}\\text{${g.body}}\\\\${s.slice(g.end)}`;
  }
  return s;
}
