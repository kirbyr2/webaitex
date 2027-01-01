// The letters and signs a TeX source shows, in the order in which TeX writes
// them to the PDF (update46, item 7): what an agent's link quotes from a
// source is found in the PDF by comparing the two rows of signs
// (web/pdf/marking.js). Nothing is typeset here: macros of the paper are
// expanded, references, labels and comments left out, superscripts put before
// subscripts as TeX does. What isn't known stays out; the comparison allows
// for it.
import { groupAt, definitionAt } from './texdisplay.js';

// One sign, as both sides write it: compatibility forms and accents taken
// away, fonts' different characters for the same sign made one; spaces,
// hyphens (a word may be divided at a line's end), quotation marks and dots
// left out. '' for what doesn't count.
const SAME = { 'ϵ': 'ε', 'ϕ': 'φ', '∆': 'Δ', 'Ω': 'Ω', '∣': '|', '∥': '‖', '〈': '⟨', '〉': '⟩', '⟶': '→', '⟵': '←', '↪': '→', '⟹': '=⇒', '⟸': '⇐=', '⟺': '⇐⇒', '⊨': '|=', '⩽': '≤', '⩾': '≥', '◦': '∘', '○': '∘', '∗': '*', '≔': ':=', 'ħ': 'h', 'ı': 'i', 'ȷ': 'j', 'ł': 'l', 'Ł': 'L', 'ø': 'o', 'Ø': 'O', 'đ': 'd', '⌀': '∅', '\\': '∖', '△': 'Δ', '▵': 'Δ', '∇': '∇', 'א': 'ℵ' };
const DROPPED = /^[\s\p{M}\p{Cc}\p{Cf}\p{Co}\p{Pd}\p{Lm}\p{Sk}−'"`´‘’‚“”„‹›«»′″.…⋯⋮⋱·•∙◾▪▶⎛-⎳↦_]$/u;
const known = new Map();
export function sign(ch) {
  let r = known.get(ch);
  if (r !== undefined) return r;
  r = '';
  for (const c of String(ch).normalize('NFKD')) {
    const same = Object.hasOwn(SAME, c) ? SAME[c] : c;
    for (const d of same) if (!DROPPED.test(d)) r += d.length > 1 ? String.fromCharCode(0xe000 + (d.codePointAt(0) % 0x1000)) : d;
  }
  if (known.size < 20000) known.set(ch, r);
  return r;
}

/** A plain text's signs. */
export const signsOf = (text) => [...String(text)].map(sign).join('');

const table = (s) => new Map(s.trim().split(/\s+/).map((x) => { const i = x.indexOf(':'); return [x.slice(0, i), x.slice(i + 1)]; }));
const SYMBOLS = table(`
alpha:α beta:β gamma:γ delta:δ epsilon:ε varepsilon:ε zeta:ζ eta:η theta:θ vartheta:θ iota:ι kappa:κ varkappa:κ lambda:λ mu:μ nu:ν xi:ξ omicron:ο pi:π varpi:π rho:ρ varrho:ρ
sigma:σ varsigma:ς tau:τ upsilon:υ phi:φ varphi:φ chi:χ psi:ψ omega:ω Gamma:Γ Delta:Δ Theta:Θ Lambda:Λ Xi:Ξ Pi:Π Sigma:Σ Upsilon:Υ Phi:Φ Psi:Ψ Omega:Ω varGamma:Γ varDelta:Δ varTheta:Θ
varLambda:Λ varXi:Ξ varPi:Π varSigma:Σ varPhi:Φ varPsi:Ψ varOmega:Ω digamma:ϝ aleph:ℵ beth:ב ell:l hbar:h hslash:h imath:i jmath:j wp:℘ Re:R Im:I partial:∂ infty:∞ emptyset:∅ varnothing:∅ nabla:∇
forall:∀ exists:∃ nexists:∄ neg:¬ lnot:¬ top:⊤ bot:⊥ angle:∠ triangle:Δ square:□ Box:□ blacksquare:■ qedsymbol:□ diamond:⋄ Diamond:◇ complement:∁ mho:℧ eth:ð
pm:± mp:∓ times:× div:÷ ast:* star:⋆ circ:∘ oplus:⊕ ominus:⊖ otimes:⊗ oslash:⊘ odot:⊙ dagger:† ddagger:‡ cap:∩ cup:∪ uplus:⊎ sqcap:⊓ sqcup:⊔ vee:∨ lor:∨ wedge:∧ land:∧ setminus:∖ smallsetminus:∖
backslash:∖ wr:≀ amalg:⨿ ltimes:⋉ rtimes:⋊ bowtie:▷◁ boxtimes:⊠ boxplus:⊞ triangleleft:◁ triangleright:▷
leq:≤ le:≤ leqslant:≤ geq:≥ ge:≥ geqslant:≥ ll:≪ gg:≫ prec:≺ succ:≻ preceq:⪯ succeq:⪰ sim:∼ simeq:≃ approx:≈ cong:≅ equiv:≡ doteq:≐ propto:∝ asymp:≍ lesssim:≲ gtrsim:≳ lessgtr:≶ triangleq:≜
ne:= neq:= in:∈ notin:∈ ni:∋ owns:∋ subset:⊂ supset:⊃ subseteq:⊆ supseteq:⊇ subsetneq:⊊ supsetneq:⊋ Subset:⋐ Supset:⋑ nsubseteq:⊆ sqsubseteq:⊑ sqsupseteq:⊒ mid:| nmid:| parallel:‖ perp:⊥ vdash:⊢ dashv:⊣ models:|= vDash:|=
coloneqq:≔ coloneq:≔ eqqcolon:=: colon::
to:→ rightarrow:→ leftarrow:← gets:← leftrightarrow:↔ Rightarrow:⇒ Leftarrow:⇐ Leftrightarrow:⇔ longrightarrow:→ longleftarrow:← Longrightarrow:=⇒ Longleftarrow:⇐= implies:=⇒ impliedby:⇐= iff:⇐⇒ Longleftrightarrow:⇐⇒
mapsto:→ longmapsto:→ hookrightarrow:→ uparrow:↑ downarrow:↓ updownarrow:↕ nearrow:↗ searrow:↘ nwarrow:↖ swarrow:↙ rightharpoonup:⇀ rightharpoondown:⇁ leftharpoonup:↼ rightleftharpoons:⇌ rightrightarrows:⇉ twoheadrightarrow:↠ leadsto:⇝ rightsquigarrow:⇝ upharpoonright:↾ restriction:↾
langle:⟨ rangle:⟩ lvert:| rvert:| vert:| lVert:‖ rVert:‖ Vert:‖ lfloor:⌊ rfloor:⌋ lceil:⌈ rceil:⌉ lbrace:{ rbrace:} lbrack:[ rbrack:]
int:∫ iint:∫∫ iiint:∫∫∫ oint:∮ fint:∫ surd:√ sharp:♯ flat:♭ natural:♮ checkmark:✓ degree:° prime:
ss:ß ae:æ AE:Æ oe:œ OE:Œ aa:a AA:A o:o O:O l:l L:L i:i j:j S:§ P:¶ dag:† ddag:‡ copyright:© pounds:£ euro:€ textbackslash:∖ textbar:| textless:< textgreater:> textasciitilde:~ LaTeX:LATEX TeX:TEX LaTeXe:LATEX2ε
`);
const NAMES = new Set('sin cos tan cot sec csc sinh cosh tanh coth arcsin arccos arctan log ln lg exp ker dim hom deg arg lim max min sup inf limsup liminf det gcd Pr injlim projlim tr Tr'.split(' '));
const BIG = table('sum:∑ prod:∏ coprod:∐ bigcup:⋃ bigcap:⋂ bigsqcup:⨆ bigoplus:⨁ bigotimes:⨂ bigodot:⨀ bigvee:⋁ bigwedge:⋀ biguplus:⨄');
const LIMITS = new Set([...BIG.keys(), 'lim', 'max', 'min', 'sup', 'inf', 'limsup', 'liminf', 'det', 'gcd', 'Pr', 'injlim', 'projlim']);
// Commands whose first arguments don't show (n of them; an optional one before or after the first never does).
const HIDDEN = table(`label:1 ref:1 cref:1 Cref:1 autoref:1 pageref:1 nameref:1 vref:1 hspace:1 vspace:1 phantom:1 hphantom:1 vphantom:1 input:1 include:1 includegraphics:1 bibliography:1 bibliographystyle:1 usepackage:1 index:1
color:1 textcolor:1 colorbox:1 fcolorbox:2 href:1 hypertarget:1 hyperlink:1 raisebox:1 parbox:1 makebox:0 framebox:0 resizebox:2 scalebox:1 rotatebox:1 fontsize:2 selectlanguage:1 foreignlanguage:1 setlength:2 addtolength:2 setcounter:2 addtocounter:2 stepcounter:1
rule:2 bibitem:1 pagestyle:1 thispagestyle:1 pagenumbering:1 hypersetup:1 tikzset:1 usetikzlibrary:1 graphicspath:1 numberwithin:2 theoremstyle:1 allowdisplaybreaks:0 nocite:1 todo:1 addcontentsline:3 markboth:2 markright:1 cline:1 cmidrule:1 multicolumn:2 multirow:2
newtheorem:2 newenvironment:3 renewenvironment:3 setbeamertemplate:1 setbeamercolor:2 usetheme:1 usecolortheme:1 section:0 subsection:0 subsubsection:0 paragraph:0 chapter:0 part:0 caption:0 footnotemark:0 title:0 author:0 hyperref:0 documentclass:1 tag:0 mathchoice:3`);
const CITE = /^(?:[a-zA-Z]*cite[a-zA-Z]*|eqref)$/;
const DEFINE = /^(?:newcommand|renewcommand|providecommand|DeclareRobustCommand|def|gdef|let|DeclareMathOperator|DeclarePairedDelimiterX|DeclarePairedDelimiter)$/;
const MATH_ENV = /^(?:equation|align|alignat|gather|multline|flalign|eqnarray|displaymath|math|dmath|IEEEeqnarray|xalignat)\*?$/;
const TABLE_ENV = /^(?:array|tabular[xy*]?|longtable|[pbBvV]?matrix\*?|smallmatrix|cases|dcases|rcases)$/;
const RAW_ENV = /^(?:verbatim\*?|Verbatim|lstlisting|minted)$/;
const LOST_ENV = /^(?:comment|tikzpicture|tikzcd|pspicture|filecontents\*?|axis)$/;
// Environments whose arguments don't show: how many in braces.
const ENV_ARGS = table('array:1 tabular:1 tabular*:2 tabularx:2 tabulary:2 longtable:1 alignat:1 alignat*:1 alignedat:1 xalignat:1 xalignat*:1 IEEEeqnarray:1 IEEEeqnarray*:1 minipage:1 multicols:1 thebibliography:1 wrapfigure:2 column:1 spacing:1 adjustwidth:2 list:2');
const DELIMS = { pmatrix: '()', bmatrix: '[]', Bmatrix: '{}', vmatrix: '||', Vmatrix: '‖‖' };
const LETTER = /\p{L}|\p{N}/u;

/** A piece of source: its characters, and for each where it stands in the file (an expanded macro's: at its call). */
const plain = (t) => ({ t, s: null, e: null });
const at0 = (S, i) => (S.s ? S.s[Math.min(i, S.s.length - 1)] : i);
const at1 = (S, i) => (S.e ? S.e[Math.min(i, S.e.length - 1)] : i + 1);

class Reader {
  constructor(defs) {
    this.defs = new Map();
    for (const d of defs || []) this.defs.set(d.name.slice(1), d);
    this.c = ''; // the signs
    this.chunks = [];
    this.s = []; this.e = []; // where each stands in the source
    this.w = []; // 1: a word or a new token begins here
    this.formulas = []; // { s, e, a, b, display, rows: [a, …] }
    this.formula = null;
    this.math = 0; // 0 text, 1 inline, 2 display
    this.gap = 1;
    this.depth = 0;
    this.tables = 0;
    this.steps = 0;
  }

  get n() { return this.s.length; }

  put(chars, s, e) {
    for (const ch of chars) {
      const r = sign(ch);
      if (!r) { if (!/\p{M}/u.test(ch)) this.gap = 1; continue; }
      for (const x of r) { this.chunks.push(x); this.s.push(s); this.e.push(e); this.w.push(this.gap); this.gap = LETTER.test(x) ? 0 : 1; }
    }
  }

  open(display, s) {
    if (this.formula) return;
    this.formula = { s, e: s, a: this.n, b: this.n, display, rows: [this.n] };
    this.math = display ? 2 : 1;
  }

  close(e) {
    const f = this.formula;
    this.math = 0;
    this.formula = null;
    if (!f) return;
    f.e = e; f.b = this.n;
    if (f.b > f.a) this.formulas.push(f);
  }

  row() { const f = this.formula; if (f && f.display && !this.tables && this.n > f.rows[f.rows.length - 1]) f.rows.push(this.n); }

  /** What a command's argument at i is: { from, to, end }, or null at the end. */
  arg(S, i, end) {
    const { t } = S;
    i = this.skip(S, i, end);
    if (i >= end) return null;
    if (t[i] === '{') { const g = groupAt(t, i); return g && g.end <= end ? { from: i + 1, to: g.end - 1, end: g.end } : { from: i + 1, to: end, end }; }
    if (t[i] === '\\') {
      let k = i + 1;
      if (/[a-zA-Z@]/.test(t[k] || '')) while (k < end && /[a-zA-Z@]/.test(t[k])) k += 1; else k += 1;
      while (t[k] === '{') { const g = groupAt(t, k); if (!g || g.end > end) break; k = g.end; }
      return { from: i, to: Math.min(k, end), end: Math.min(k, end) };
    }
    const size = t.codePointAt(i) > 0xffff ? 2 : 1;
    return { from: i, to: i + size, end: i + size };
  }

  /** Past spaces and comments. */
  skip(S, i, end) {
    const { t } = S;
    for (; i < end; i += 1) {
      if (t[i] === '%') { while (i < end && t[i] !== '\n') i += 1; } else if (!/\s/.test(t[i])) break;
    }
    return i;
  }

  /** An optional argument at i: { from, to, end }, or null. */
  option(S, i, end) {
    const k = this.skip(S, i, end);
    if (S.t[k] !== '[') return null;
    const g = groupAt(S.t, k, '[', ']');
    return g && g.end <= end ? { from: k + 1, to: g.end - 1, end: g.end } : null;
  }

  /** The scripts from i on: { sup: [ranges], sub, end }. */
  scripts(S, i, end) {
    const { t } = S;
    const out = { sup: [], sub: [], end: i };
    for (;;) {
      let k = this.skip(S, i, end);
      const lim = /^\\(?:no)?limits(?![a-zA-Z@])/.exec(t.slice(k, k + 10));
      if (lim) { i = k + lim[0].length; out.end = i; out.limits = lim[0] === '\\limits'; continue; }
      if (t[k] === "'") { k += 1; out.end = k; i = k; continue; } // (a prime doesn't count as a sign)
      if (k >= end || (t[k] !== '^' && t[k] !== '_')) return out;
      const a = this.arg(S, k + 1, end);
      if (!a) return out;
      (t[k] === '^' ? out.sup : out.sub).push(a);
      i = a.end;
      out.end = i;
    }
  }

  /** The macro call at i (just after its name) written out: a new piece of source, and where the call ends. */
  expand(S, d, from, i, end) {
    const args = [];
    let body = d.body || '';
    let k = i;
    if (d.type === 'paired') {
      const star = /^\s*\*/.exec(S.t.slice(k, k + 20));
      if (star) k += star[0].length;
      const o = this.option(S, k, end);
      if (o) k = o.end;
      body = `${d.left}${d.body}${d.right}`;
    } else if (d.opt != null) {
      const o = this.option(S, k, end);
      if (o) { args.push(o); k = o.end; } else args.push({ text: d.opt });
    }
    while (args.length < (d.n || 0)) {
      const a = this.arg(S, k, end);
      if (!a) break;
      args.push(a);
      k = a.end;
    }
    const s0 = at0(S, from);
    const e0 = at1(S, Math.max(from, k - 1));
    const out = { t: '', s: [], e: [] };
    const add = (text, s, e) => { out.t += text; for (let q = 0; q < text.length; q += 1) { out.s.push(s); out.e.push(e); } };
    for (let q = 0; q < body.length; q += 1) {
      const a = body[q] === '#' && /[1-9]/.test(body[q + 1] || '') ? args[Number(body[q + 1]) - 1] : null;
      if (body[q] === '#' && /[1-9]/.test(body[q + 1] || '')) {
        q += 1;
        if (a && a.text != null) add(a.text, s0, e0);
        else if (a) for (let z = a.from; z < a.to; z += 1) { out.t += S.t[z]; out.s.push(at0(S, z)); out.e.push(at1(S, z)); }
      } else add(body[q], s0, e0);
    }
    if (out.t.endsWith('\\') === false && /\\[a-zA-Z@]+$/.test(out.t)) add(' ', s0, e0);
    return { S: out, end: k };
  }

  run(S, i = 0, end = S.t.length) {
    const { t } = S;
    while (i < end) {
      this.steps += 1;
      if (this.steps > 4e6) return;
      const ch = t[i];
      if (ch === '\\') { i = this.command(S, i, end); continue; }
      if (ch === '%') { while (i < end && t[i] !== '\n') i += 1; while (i < end && /\s/.test(t[i])) i += 1; continue; }
      if (ch === '$') {
        const two = t[i + 1] === '$' && (this.math === 2 || (!this.math && !(this.formula)));
        if (this.math) { this.close(at1(S, i + (two ? 1 : 0))); } else if (this.formula) { this.inner = !this.inner; } else this.open(two, at0(S, i));
        this.gap = 1;
        i += two ? 2 : 1;
        continue;
      }
      if (/\s/.test(ch) || ch === '{' || ch === '}' || ch === '~' || ch === '&') { if (ch !== '{' && ch !== '}') this.gap = 1; i += 1; continue; }
      if ((ch === '^' || ch === '_') && (this.math || this.formula)) {
        const r = this.scripts(S, i, end);
        for (const a of [...r.sup, ...r.sub]) { this.gap = 1; this.run(S, a.from, a.to); }
        this.gap = 1;
        i = Math.max(r.end, i + 1);
        continue;
      }
      const size = t.codePointAt(i) > 0xffff ? 2 : 1;
      this.put(t.slice(i, i + size), at0(S, i), at1(S, i + size - 1));
      if (this.math) this.gap = 1;
      i += size;
    }
  }

  /** The command at t[i] === '\\'; returns where to go on. */
  command(S, i, end) {
    const { t } = S;
    const from = i;
    const c = t[i + 1] || '';
    const s0 = at0(S, i);
    if (!/[a-zA-Z@]/.test(c)) {
      i += 2;
      const e0 = at1(S, Math.min(i, t.length) - 1);
      if (this.defs.has(c) && this.depth < 20) return this.call(S, c, from, i, end);
      if (c === '[') { this.open(true, s0); return i; }
      if (c === '(') { this.open(false, s0); return i; }
      if (c === ']' || c === ')') { this.close(e0); return i; }
      if (c === '\\') {
        this.row();
        this.gap = 1;
        if (t[i] === '*') i += 1;
        if (t[i] === '[') { const g = groupAt(t, i, '[', ']'); if (g && /^\s*-?[\d.]+\s*[a-z\\]/.test(g.body)) i = g.end; }
        return i;
      }
      if ('{}%&#$_'.includes(c)) this.put(c, s0, e0);
      else if (c === '|') this.put('‖', s0, e0);
      if (this.math) this.gap = 1;
      else if (c === ' ' || c === ',' || c === ';') this.gap = 1;
      return i;
    }
    i += 1;
    while (i < end && /[a-zA-Z@]/.test(t[i])) i += 1;
    const name = t.slice(from + 1, i);
    const e0 = at1(S, i - 1);
    const star = t[i] === '*';
    if (this.math || this.formula) this.gap = 1;
    if (this.defs.has(name) && this.depth < 20) {
      const d = this.defs.get(name);
      if (d.type === 'let' && d.target !== `\\${name}`) {
        const S2 = { t: `${d.target} `, s: new Array(d.target.length + 1).fill(s0), e: new Array(d.target.length + 1).fill(e0) };
        this.depth += 1;
        if (/^\\[a-zA-Z@]/.test(d.target)) {
          // (what it stands for may take the arguments that follow here)
          const rest = { t: d.target + t.slice(i, end), s: [...S2.s.slice(0, -1), ...Array.from({ length: end - i }, (_, k) => at0(S, i + k))], e: [...S2.e.slice(0, -1), ...Array.from({ length: end - i }, (_, k) => at1(S, i + k))] };
          const to = end - i > 4000 ? null : this.command(rest, 0, rest.t.length);
          this.depth -= 1;
          return to == null ? i : i + Math.max(0, to - d.target.length);
        }
        this.run(S2);
        this.depth -= 1;
        return i;
      }
      if (d.type === 'op') { this.operator(S, i, end, d.body, d.limits, s0, e0, true); return this.after; }
      if (d.type !== 'let') return this.call(S, name, from, i, end);
    }
    if (DEFINE.test(name)) { const d = definitionAt(t, name, star, star ? i + 1 : i); return d && d.end <= end ? d.end : i; }
    if (name === 'begin' || name === 'end') return this.environment(S, name, from, i, end);
    if (BIG.has(name) || NAMES.has(name)) { this.operator(S, i, end, BIG.get(name) || name, LIMITS.has(name), s0, e0); return this.after; }
    if (SYMBOLS.has(name)) { this.put(SYMBOLS.get(name), s0, e0); if (!this.math) this.gap = 0; return i; }
    if (name === 'operatorname') {
      const a = this.arg(S, star ? i + 1 : i, end);
      if (!a) return i;
      const body = t.slice(a.from, a.to);
      this.operator(S, a.end, end, body, star, at0(S, a.from), at1(S, Math.max(a.from, a.to - 1)), true);
      return this.after;
    }
    if (name === 'verb' || name === 'lstinline') {
      const q = t[star ? i + 1 : i];
      const k = t.indexOf(q === '{' ? '}' : q, i + (star ? 2 : 1));
      if (!q || k < 0 || k > end) return i;
      for (let z = i + (star ? 2 : 1); z < k; z += 1) this.put(t[z], at0(S, z), at1(S, z));
      return k + 1;
    }
    if (name === 'iffalse') { const k = t.indexOf('\\fi', i); return k < 0 || k > end ? i : k + 3; }
    if (name === 'sqrt') { const o = this.option(S, i, end); if (o) { this.run(S, o.from, o.to); i = o.end; } this.put('√', s0, e0); return i; }
    if (name === 'underset') {
      const a = this.arg(S, i, end);
      const b = a && this.arg(S, a.end, end);
      if (!b) return i;
      this.run(S, b.from, b.to); this.run(S, a.from, a.to);
      return b.end;
    }
    if (name === 'limits' || name === 'nolimits') return i;
    if (/^(?:text|textrm|textit|textbf|textsf|texttt|textnormal|mbox|hbox|intertext|shortintertext)$/.test(name) && this.math) {
      const a = this.arg(S, i, end);
      if (!a) return i;
      const was = this.math;
      this.math = 0; // (the formula itself goes on)
      this.run(S, a.from, a.to);
      this.math = was;
      this.gap = 1;
      return a.end;
    }
    // Overlays of a slide: \only<2->{…}.
    if (!this.math && t[i] === '<') { const o = /^<[\d\s+\-.,|a-z:@]*>/.exec(t.slice(i, i + 60)); if (o) i += o[0].length; }
    if (CITE.test(name) || HIDDEN.has(name)) {
      if (star) i += 1;
      const cite = CITE.test(name) && name !== 'eqref';
      const notes = [];
      for (let o = this.option(S, i, end); o; o = this.option(S, i, end)) { notes.push(o); i = o.end; }
      let k = CITE.test(name) ? 1 : Number(HIDDEN.get(name));
      while (k > 0) { const a = this.arg(S, i, end); if (!a || t[a.from - 1] !== '{') break; i = a.end; k -= 1; if (k && !cite) { const o = this.option(S, i, end); if (o) i = o.end; } }
      if (name === 'eqref') this.put('()', s0, at1(S, i - 1));
      if (cite) { this.put('[', s0, at1(S, i - 1)); for (const o of notes.slice(-1)) this.run(S, o.from, o.to); this.put(']', s0, at1(S, i - 1)); }
      if (name === 'hyperref' || name === 'caption') this.gap = 1;
      return i;
    }
    if (!/^(?:emph|text[a-z]{2}|bf|it|em|rm|sf|tt|[a-z]+shape|[a-z]+series|[a-z]+family|i|j|c|v|u|H|k|r|d|b|t)$/.test(name)) this.gap = 1;
    if (!this.math && (/\s/.test(t[i] || ''))) while (i < end && /[ \t]/.test(t[i])) i += 1;
    return i;
  }

  call(S, name, from, i, end) {
    const x = this.expand(S, this.defs.get(name), from, i, end);
    this.depth += 1;
    this.run(x.S);
    this.depth -= 1;
    return x.end;
  }

  /** An operator with its scripts: in a displayed formula the upper one comes before it, the lower one below. */
  operator(S, i, end, what, limits, s, e, tex = false) {
    const r = this.scripts(S, i, end);
    const over = r.limits === true || (limits && r.limits !== false && this.math === 2);
    const own = () => { if (tex) this.run({ t: what, s: new Array(what.length).fill(s), e: new Array(what.length).fill(e) }); else this.put(what, s, e); this.gap = 1; };
    const each = (list) => { for (const a of list) { this.gap = 1; this.run(S, a.from, a.to); } this.gap = 1; };
    if (over) { each(r.sup); own(); each(r.sub); } else { own(); each(r.sup); each(r.sub); }
    this.after = Math.max(r.end, i);
  }

  environment(S, kind, from, i, end) {
    const { t } = S;
    const m = /^\s*\{([^{}]*)\}/.exec(t.slice(i, i + 80));
    if (!m) return i;
    i += m[0].length;
    const env = m[1].trim();
    this.gap = 1;
    if (kind === 'end') {
      if (MATH_ENV.test(env)) this.close(at1(S, i - 1));
      if (TABLE_ENV.test(env)) { this.tables = Math.max(0, this.tables - 1); const d = DELIMS[env.replace('*', '')]; if (d) this.put(d[1], at0(S, from), at1(S, i - 1)); }
      return i;
    }
    if (RAW_ENV.test(env) || LOST_ENV.test(env)) {
      const k = t.indexOf(`\\end{${env}}`, i);
      const to = k < 0 || k > end ? end : k;
      if (RAW_ENV.test(env)) for (let z = i; z < to; z += 1) this.put(t[z], at0(S, z), at1(S, z));
      return Math.min(end, to + env.length + 6);
    }
    if (MATH_ENV.test(env)) this.open(env !== 'math', at0(S, from));
    if (t[i] === '<') { const o = /^<[^<>\n]{0,40}>/.exec(t.slice(i, i + 50)); if (o) i += o[0].length; }
    let args = Number(ENV_ARGS.get(env) || 0);
    if (args || /^(?:figure|table|frame|enumerate|itemize|description|aligned|gathered|split|alignedat|algorithm|algorithmic|columns|block)\*?$/.test(env)) { const o = this.option(S, i, end); if (o) i = o.end; }
    while (args > 0) { const k = this.skip(S, i, end); if (t[k] !== '{') break; i = this.arg(S, k, end).end; args -= 1; const o = args ? null : null; if (o) i = o.end; }
    if (TABLE_ENV.test(env)) { this.tables += 1; const d = DELIMS[env.replace('*', '')]; if (d) this.put(d[0], at0(S, from), at1(S, i - 1)); }
    return i;
  }

  done() { return { c: this.chunks.join(''), s: this.s, e: this.e, w: this.w, formulas: this.formulas }; }
}

/**
 * A source's signs: { c: the signs, one character each, s, e: where each
 * stands in the text, w: 1 where a word begins, formulas: [{ s, e (in the
 * text), a, b (its signs), display, rows: [the first sign of each row] }] }.
 * Of a main file, what stands before \begin{document} is left out but for the
 * title and its like.
 */
export function texGlyphs(text, { defs = [], math = 0 } = {}) {
  const r = new Reader(defs);
  const S = plain(String(text));
  const doc = /^(?:[^%\\\n]|\\.)*\\begin\s*\{document\}/m.exec(S.t);
  let from = 0;
  if (doc) {
    from = doc.index + doc[0].length;
    const re = /^[^%\n]*?\\(?:title|subtitle|author|institute|date|address|email|keywords|subjclass|abstract)\s*(?:\[[^\]]*\])?\s*(?=\{)/gm;
    re.lastIndex = 0;
    for (let m = re.exec(S.t); m && m.index < doc.index; m = re.exec(S.t)) {
      const g = groupAt(S.t, m.index + m[0].length);
      if (g && g.end < from) { r.run(S, m.index + m[0].length + 1, g.end - 1); r.gap = 1; re.lastIndex = g.end; }
    }
  }
  if (math) { r.math = math; r.formula = { s: 0, e: 0, a: 0, b: 0, display: math === 2, rows: [0] }; }
  const stop = doc ? S.t.indexOf('\\end{document}', from) : -1;
  r.run(S, from, stop < 0 ? S.t.length : stop);
  if (r.formula) r.close(S.t.length);
  return r.done();
}
