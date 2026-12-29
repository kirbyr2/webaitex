// The entries of a paper's navigation rail as they read in the PDF (update41):
// titles, theorem names and first words from their TeX, with the paper's own
// macros, formulas and references typeset. HTML; every character of the
// source is escaped, tags come from here and KaTeX only.
import { replaceMath, renderTex } from './math.js';
import { forPaper, replaceProseRefs, textMacros } from './texdisplay.js';
import { groupAt } from '../shared/texdisplay.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const WRAPS = { emph: 'em', textit: 'em', textsl: 'em', textbf: 'strong', texttt: 'code', url: 'code', path: 'code' };
const GONE = /^(?:label|footnote|footnotemark|footnotetext|thanks|index|vspace|hspace|marginpar|todo|phantom|nocite|vphantom|hphantom|addtocounter|setcounter)$/;
const SIGNS = {
  ldots: '…', dots: '…', textellipsis: '…', S: '§', P: '¶', ss: 'ß', o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å', i: 'ı', j: 'ȷ',
  TeX: 'TeX', LaTeX: 'LaTeX', quad: ' ', qquad: ' ', textendash: '–', textemdash: '—', textquoteleft: '‘', textquoteright: '’', textquotedblleft: '“', textquotedblright: '”',
  textasciitilde: '~', textbackslash: '\\', copyright: '©', pounds: '£', textdegree: '°', newline: ' ', linebreak: ' ', slash: '/', xspace: '',
};
const ACCENTS = { "'": '\u0301', '`': '\u0300', '^': '\u0302', '"': '\u0308', '~': '\u0303', '=': '\u0304', '.': '\u0307', u: '\u0306', v: '\u030c', H: '\u030b', c: '\u0327', k: '\u0328', r: '\u030a', d: '\u0323', b: '\u0331' };
const DOTLESS = { ı: 'i', ȷ: 'j' };

/** TeX text (its formulas and references held already) as HTML. */
function text(s, macros, depth = 0) {
  let out = '';
  let i = 0;
  const n = s.length;
  const space = () => { while (/\s/.test(s[i] || '')) i += 1; };
  const group = () => { const k = i; space(); const g = s[i] === '{' ? groupAt(s, i) : null; if (!g) { i = k; return null; } i = g.end; return g.body; };
  const optional = () => { const k = i; space(); const g = s[i] === '[' ? groupAt(s, i, '[', ']') : null; if (!g) { i = k; return null; } i = g.end; return g.body; };
  while (i < n) {
    const c = s[i];
    if (c !== '\\') {
      i += 1;
      if (c === '{' || c === '}') continue;
      if (c === '~') out += '\u00a0';
      else if (c === '-' && s.startsWith('--', i)) { out += '—'; i += 2; } else if (c === '-' && s[i] === '-') { out += '–'; i += 1; } else if (c === '`' && s[i] === '`') { out += '“'; i += 1; } else if (c === "'" && s[i] === "'") { out += '”'; i += 1; } else if (c === '`') out += '‘'; else if (c === "'") out += '’'; else out += esc(c);
      continue;
    }
    const w = /^\\([a-zA-Z@]+)\*?/.exec(s.slice(i, i + 60));
    const name = w ? w[1] : s[i + 1] || '';
    i += w ? w[0].length : 2;
    if (name in ACCENTS && (!w || /^[\s{]/.test(s[i] || ''))) {
      const g = group();
      let base = g == null ? (space(), s[i] === '\\' ? '' : s[i] || '') : g;
      if (g == null && base) i += 1;
      base = base.replace(/^\\([ij])(?![a-zA-Z])\s*/, '$1');
      out += esc(`${DOTLESS[base[0]] || base[0] || ''}${ACCENTS[name]}${base.slice(1)}`.normalize('NFC'));
      continue;
    }
    if (!w) { if ('&%$#_{}'.includes(name)) out += esc(name); else if (/[\s,;:!]/.test(name)) out += name === '!' ? '' : ' '; else if (name === '\\') { optional(); out += ' '; } continue; }
    if (name in WRAPS) { const g = group(); if (g != null) out += `<${WRAPS[name]}>${text(g, macros, depth)}</${WRAPS[name]}>`; continue; }
    if (GONE.test(name)) { optional(); group(); continue; }
    if (name === 'texorpdfstring') { const a = group(); group(); out += text(a || '', macros, depth); continue; }
    if (name === 'href') { group(); out += text(group() || '', macros, depth); continue; }
    if (name in SIGNS) { if (/\s/.test(s[i] || '')) space(); out += esc(SIGNS[name]); continue; }
    const d = depth < 12 ? macros[`\\${name}`] : null;
    if (d && typeof d.body === 'string') {
      const args = [];
      let rest = d.n || 0;
      if (d.opt != null) { args.push(optional() ?? d.opt); rest -= 1; }
      for (let k = 0; k < rest; k += 1) args.push(group() ?? (space(), s[i++] || ''));
      if (!d.n && /\s/.test(s[i] || '')) space();
      out += held(String(d.body).replace(/#([1-9])/g, (_, k) => args[k - 1] ?? ''), macros, depth + 1);
      continue;
    }
    // Unknown: what it is given is text (\textsc, \mbox, a class's own); a switch (\bfseries) has nothing.
    if (/\s/.test(s[i] || '') && s[i + 1] !== '{') space();
  }
  return out;
}

/** The same with its formulas and references. */
function held(s, macros, depth = 0) {
  const kept = [];
  const hold = (html) => { kept.push(html); return `\u0000${kept.length - 1}\u0000`; };
  return text(replaceProseRefs(replaceMath(s, hold), hold), macros, depth).replace(/\u0000(\d+)\u0000/g, (_, k) => kept[k] ?? '');
}

const cache = new Map();
/** Cached under the paper's versions: made once for each entry shown. */
function made(root, key, make) {
  return forPaper(root, (context) => {
    const k = `${context.key}\n${key}`;
    let html = cache.get(k);
    if (html === undefined) { html = make(context); if (cache.size > 4000) cache.clear(); cache.set(k, html); }
    return html;
  });
}
export const texHtml = (root, s) => (s ? made(root, `T${s}`, () => held(s, textMacros(root))) : '');

const inline = (tex) => tex.replace(/\\(begin|end)\{split\}/g, '\\$1{aligned}');
/** A formula; display: as large as in the paper. */
export const formulaHtml = (root, tex, display) => made(root, `${display ? 'D' : 'F'}${tex}`, () => renderTex(inline(tex), display));

/** What an entry is called: { name, rest } in HTML: "3.1 Main results"; "Theorem 3.2 (Parseval)" and its first words; "(3.5)" and the formula. */
export function entryHtml(root, e, { display = false } = {}) {
  if (e.kind === 'section') return { name: `${e.number ? `${esc(e.number)} ` : ''}${texHtml(root, e.title)}`, rest: '' };
  if (e.kind === 'theorem') return { name: `${texHtml(root, e.type)}${e.number ? ` ${esc(e.number)}` : ''}${e.name ? ` (${texHtml(root, e.name)})` : ''}`, rest: texHtml(root, e.text) };
  return { name: e.tag ? texHtml(root, e.tag) : e.number ? `(${esc(e.number)})` : '', rest: formulaHtml(root, e.tex, display) };
}
