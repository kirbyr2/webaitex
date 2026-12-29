// update35: formulas with the paper's macros, package and layout commands,
// numbers and reference links from its build (display only); display
// formulas found anywhere in a line; the context reminder's help.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDefinitions, parsePackages, parseAux, preambleOf } from '../shared/texdisplay.js';
import { paperMacros, paperAux, displayTable } from '../server/texdisplay.js';
import { TexIndex } from '../server/texindex.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { renderMarkdown } = await import('../web/markdown.js');
const { renderMarkdownDocument } = await import('../web/mdrender.js');
const { setTexTables, prepareTex, texContext, decodeTexRef, siUnit } = await import('../web/texdisplay.js');

/** The red error commands KaTeX shows. */
const red = (html) => (html.match(/color:#cc0000;">[^<]+/g) || []).map((x) => x.replace(/^.*">/, ''));
const plain = (html) => html.replace(/<span class="katex-mathml">[\s\S]*?<\/math><\/span>/g, '').replace(/<[^>]+>/g, '');

const MACROS_STY = String.raw`\ProvidesPackage{macros}
\RequirePackage{amsmath,mathtools}
\newcommand{\R}{\mathbb{R}}
\DeclarePairedDelimiter\abs{\lvert}{\rvert}
\DeclarePairedDelimiterX\inner[2]{\langle}{\rangle}{#1,#2}
\DeclareMathOperator{\tr}{tr}
\DeclareMathOperator*{\argmax}{arg\,max}
\def\eps{\varepsilon}
\let\phi\varphi
\newcommand{\pair}[2][x]{(#1,#2)}
\providecommand{\alpha}{BROKEN}
\newcommand{\RR}{\ensuremath{\mathbb{R}}}
\newcommand{\bad}{\xspace} % KaTeX can't use it
`;
const MAIN = String.raw`\documentclass{article}
\usepackage[capitalise]{cleveref}
\usepackage{macros}
\input{defs}
\begin{document}
\newcommand{\late}{L}
\begin{equation} E=mc^2 \label{eq:e} \end{equation}
\end{document}
`;
const AUX = String.raw`\relax
\newlabel{eq:e}{{2.3}{5}{}{equation.2.3}{}}
\newlabel{eq:e@cref}{{[equation][3][2]2.3}{[1][5][]5}}
\newlabel{thm:main}{{2}{4}{}{theorem.2}{}}
\newlabel{thm:main@cref}{{[theorem][2][]2}{[1][4][]4}}
\newlabel{lem:a}{{3}{6}{}{theorem.3}{}}
\newlabel{lem:a@cref}{{[lemma][3][]3}{[1][6][]6}}
\newlabel{sec:x}{{1.2}{2}{Intro}{subsection.1.2}{}}
\bibcite{knuth}{4}
\@input{ch.aux}
`;

function fixture() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-texdisplay-'));
  fs.writeFileSync(path.join(repo, 'main.tex'), MAIN);
  fs.writeFileSync(path.join(repo, 'macros.sty'), MACROS_STY);
  fs.writeFileSync(path.join(repo, 'defs.tex'), '\\newcommand{\\E}{\\mathbb{E}}\n');
  fs.writeFileSync(path.join(repo, 'main.aux'), AUX);
  fs.writeFileSync(path.join(repo, 'ch.aux'), '\\newlabel{eq:ch}{{4.1}{9}{}{equation.4.1}{}}\n\\bibcite{lamport}{7}\n');
  const p = { root: 'main.tex', mainAbs: path.join(repo, 'main.tex'), mainDir: repo, auxDir: repo, jobname: 'main' };
  return { repo, p, ix: new TexIndex(repo) };
}

test('the preamble\'s definitions: \\newcommand (optional first argument), \\def, \\let, operators, paired delimiters; packages; the body is not the preamble', () => {
  const defs = parseDefinitions(MACROS_STY);
  const by = Object.fromEntries(defs.map((d) => [d.name, d]));
  assert.deepEqual(by['\\R'], { name: '\\R', type: 'cmd', n: 0, opt: null, body: '\\mathbb{R}' });
  assert.deepEqual(by['\\abs'], { name: '\\abs', type: 'paired', left: '\\lvert', right: '\\rvert', n: 1, body: '#1' });
  assert.deepEqual(by['\\inner'], { name: '\\inner', type: 'paired', left: '\\langle', right: '\\rangle', n: 2, body: '#1,#2' });
  assert.deepEqual(by['\\tr'], { name: '\\tr', type: 'op', body: 'tr', limits: false });
  assert.equal(by['\\argmax'].limits, true);
  assert.deepEqual(by['\\eps'], { name: '\\eps', type: 'cmd', n: 0, opt: null, body: '\\varepsilon' });
  assert.deepEqual(by['\\phi'], { name: '\\phi', type: 'let', target: '\\varphi' });
  assert.deepEqual(by['\\pair'], { name: '\\pair', type: 'cmd', n: 2, opt: 'x', body: '(#1,#2)' });
  assert.equal(by['\\alpha'].type, 'provide');
  assert.equal(parseDefinitions('\\def\\foo#1.{#1}').length, 0, 'delimited parameters are skipped');
  assert.deepEqual(parsePackages(MAIN), { cleveref: 'capitalise', macros: '' });
  assert.ok(!preambleOf(MAIN).includes('\\late'));
});

test('the .aux index: numbers, pages, counters, cleveref types, citations, natbib entries', () => {
  const { labels, cites } = parseAux(AUX);
  assert.deepEqual(labels['eq:e'], ['2.3', '5', 'equation', 'equation']);
  assert.deepEqual(labels['lem:a'], ['3', '6', 'theorem', 'lemma']);
  assert.deepEqual(labels['sec:x'], ['1.2', '2', 'subsection', null]);
  assert.equal(labels['eq:e@cref'], undefined);
  assert.deepEqual(cites.knuth, ['4']);
  const nat = parseAux('\\bibcite{k}{{1}{1984}{{Knuth}}{{Donald E. Knuth}}}\n\\newlabel{a}{{\\textup {iv}}{3}}');
  assert.deepEqual(nat.cites.k, ['1', '1984', 'Knuth', 'Donald E. Knuth']);
  assert.deepEqual(nat.labels.a, ['iv', '3', null, null]);
});

test('the server\'s table: the local .sty and \\input file read in order, \\@input followed, versions that follow edits and builds', async () => {
  const { repo, p, ix } = fixture();
  try {
    const t = await displayTable(ix, p);
    assert.equal(t.root, 'main.tex');
    assert.deepEqual(t.files, ['main.tex', 'macros.sty', 'defs.tex']);
    assert.ok(t.defs.some((d) => d.name === '\\E'), 'from \\input{defs}');
    assert.ok(t.defs.some((d) => d.name === '\\late'), 'the body\'s too, without a place to look from');
    assert.deepEqual(displayTable(ix, p, [t.macrosVersion, t.auxVersion]), { same: true }, 'the browser has it already');
    assert.ok('mathtools' in t.packages && 'cleveref' in t.packages);
    assert.equal(t.labels['eq:ch'][0], '4.1', '\\@input{ch.aux}');
    assert.deepEqual(t.cites.lamport, ['7']);
    const before = (await paperMacros(ix, 'main.tex')).version;
    assert.equal((await paperMacros(ix, 'main.tex')).version, before, 'stable');
    fs.writeFileSync(path.join(repo, 'macros.sty'), `${MACROS_STY}\n\\newcommand{\\N}{\\mathbb{N}}\n`);
    const after = await paperMacros(ix, 'main.tex');
    assert.notEqual(after.version, before, 'a saved macro file changes the version');
    assert.ok(after.defs.some((d) => d.name === '\\N'));
    const aux1 = (await paperAux(ix, p)).version;
    fs.writeFileSync(path.join(repo, 'main.aux'), AUX.replace('{2.3}{5}', '{2.4}{5}'));
    const aux2 = await paperAux(ix, p);
    assert.notEqual(aux2.version, aux1);
    assert.equal(aux2.labels['eq:e'][0], '2.4', 'a rebuild renumbers');
    // The route.
    assert.match(fs.readFileSync(path.join(ROOT, 'server/server.js'), 'utf8'), /route\('POST', '\/api\/paper\/display', async \(\{ body \}\) => \{\s+const \{ ctx, p \} = await paperOf\(body\);\s+return displayTable\(ctx\.texIndex, p, body\.have\);/);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

async function useFixtureTables() {
  const { repo, p, ix } = fixture();
  try { setTexTables([await displayTable(ix, p)]); } finally { fs.rmSync(repo, { recursive: true, force: true }); }
}

test('the paper\'s macros: nothing red; a definition KaTeX can\'t use is skipped on its own; an unknown command stays red', async () => {
  await useFixtureTables();
  try {
    const html = renderMarkdown('$\\abs{x} \\le \\eps$, $\\tr A \\in \\R$, $\\abs*{\\frac{a}{b}} + \\abs[\\big]{y} + \\inner{u}{v} + \\pair{y} + \\pair[z]{y} + \\argmax_x f + \\phi + \\RR + \\E$');
    assert.deepEqual(red(html), []);
    assert.ok(plain(html).includes('R') && !plain(html).includes('BROKEN'), '\\providecommand keeps KaTeX\'s own \\alpha');
    assert.deepEqual(red(renderMarkdown('$\\bad$')), ['\\bad']);
    assert.deepEqual(red(renderMarkdown('$\\foo{x} + y$')), ['\\foo']);
    // Without the paper, \eps is unknown again; KaTeX's cache keys on the tables' versions.
    setTexTables([]);
    assert.deepEqual(red(renderMarkdown('$\\eps$')), ['\\eps']);
  } finally { setTexTables(null); }
});

test('numbers and links from the build: the tag, \\eqref and \\cite in prose, \\cref by type, unknown keys muted; display only', async () => {
  await useFixtureTables();
  try {
    const src = '\\begin{equation} E=mc^2 \\label{eq:e} \\end{equation}';
    const eq = renderMarkdown(src);
    assert.match(plain(eq), /\(2\.3\)/, 'tagged (2.3)');
    assert.ok(eq.includes(`data-tex="${src.replace(/&/g, '&amp;')}"`), 'copying gives the source with \\label');
    // Starred, \tag or \nonumber: not numbered from the .aux.
    assert.ok(!plain(renderMarkdown('\\begin{equation*} x \\label{eq:e} \\end{equation*}')).includes('2.3'));
    assert.match(plain(renderMarkdown('\\begin{equation} x \\tag{A} \\label{eq:e} \\end{equation}')), /\(A\)/);
    // align: the row with the label.
    assert.equal(prepareTex('\\begin{align} a&=b \\label{eq:e}\\\\ c&=d \\nonumber \\end{align}', true, texContext()), '\\begin{align} a&=b \\tag{2.3}\\\\ c&=d \\nonumber \\end{align}');
    const text = 'By \\eqref{eq:e} and \\cite[p. 3]{knuth}, see Theorem~\\ref{thm:main}, \\cref{thm:main}, \\cref{thm:main,lem:a}, \\Cref{eq:e}, \\autoref{sec:x}, \\pageref{eq:e} and \\ref{nope}.';
    const html = renderMarkdown(text);
    assert.equal(plain(html).replace(/&nbsp;|\u00a0/g, ' '), 'By (2.3) and [4, p. 3], see Theorem 2, Theorem 2, Theorem 2 and Lemma 3, Equation (2.3), subsection 1.2, 5 and nope.');
    assert.match(html, /<span class="tex-refs" data-tex="\\eqref\{eq:e\}"><a href="#" class="tex-ref" data-ref-kind="ref" data-ref-key="eq:e" data-ref-paper="main.tex">\(2\.3\)<\/a><\/span>/);
    assert.match(html, /data-tex="\\cite\[p\. 3\]\{knuth\}">\[<a [^>]*data-ref-kind="cite" data-ref-key="knuth"[^>]*>4<\/a>, p\. 3\]/);
    assert.match(html, /Theorem&nbsp;<span class="tex-refs" data-tex="\\ref\{thm:main\}">/, 'a ~ before it: a non-breaking space');
    assert.match(html, /<span class="tex-refs" data-tex="\\ref\{nope\}"><span class="tex-ref-unknown">nope<\/span><\/span>/, 'unknown: muted, not a link');
    // Inside a formula: a link KaTeX draws (data-texref).
    const inMath = renderMarkdown('$x \\in \\eqref{eq:e}$');
    const h = /data-texref="([0-9a-f]+)"/.exec(inMath);
    assert.ok(h, inMath);
    assert.deepEqual(decodeTexRef(h[1]), { kind: 'ref', key: 'eq:e', paper: 'main.tex' });
    // Code stays literal; an unclosed \ref{… stays as source.
    assert.ok(renderMarkdown('`\\eqref{eq:e}`').includes('<code>\\eqref{eq:e}</code>'));
    assert.ok(plain(renderMarkdown('see \\eqref{eq:e')).includes('\\eqref{eq:e'));
    // Display only: the renderer never changes the text it is given.
    const before = String(text);
    renderMarkdown(text);
    assert.equal(text, before);
  } finally { setTexTables(null); }
});

test('natbib author-year: \\citet and \\citep', () => {
  setTexTables([{ root: 'p.tex', macrosVersion: 'a', auxVersion: 'b', files: [], defs: [], packages: { natbib: '' }, labels: {}, cites: { k: ['1', '1984', 'Knuth', 'Donald E. Knuth'] } }]);
  try {
    assert.equal(plain(renderMarkdown('\\citet{k} and \\citep[p.~3]{k}')), 'Knuth (1984) and (Knuth, 1984, p.~3)');
  } finally { setTexTables(null); }
});

test('package, layout and environment rules without a paper: nothing red', () => {
  setTexTables([]);
  try {
    const cases = [
      '\\begin{multline}a\\\\b\\end{multline}', '\\begin{eqnarray}a&=&b\\\\c&=&d\\end{eqnarray}', '\\begin{flalign}a&=b\\end{flalign}',
      '\\begin{subequations}\\label{s}\n\\begin{align}a&=b\\end{align}\n\\end{subequations}', '\\begin{numcases}{f(x)=}1&x>0\\\\0&\\text{else}\\end{numcases}',
      '\\begin{empheq}[box=\\fbox]{align}a&=b\\end{empheq}', '\\begin{IEEEeqnarray}{rCl}a&=&b\\end{IEEEeqnarray}', '\\begin{align*}a&=b\\end{align*}',
      '$\\mathds{1} \\mathbbm{1} \\nicefrac{1}{2} \\sfrac{1}{2} \\prescript{a}{b}{X} \\underbracket[1pt]{x} \\lefteqn{x}$',
      '$\\num{1.5e-3} \\si{\\kilo\\meter\\per\\second\\squared} \\SI{3}{\\meter} \\qty{2}{\\second}$',
      '$\\dd x \\dd{x} \\dv{f}{x} \\dv[2]{f}{x} \\pdv{f}{x}{y} \\abs{x} \\norm{v} \\qty(\\frac12) \\eval{x}_0^1 \\ev{A} \\mel{a}{A}{b}$',
      '$\\tr A \\rank B \\esssup_x f \\Spec R \\sgn x \\Id$',
      '\\begin{align}a &= b \\label{x}\\qedhere \\allowdisplaybreaks \\\\ \\intertext{and} c&=d \\displaybreak[2]\\end{align}',
      '$\\nonscript\\; \\noindent \\vspace{2pt} \\hfill \\mbox{a} \\ensuremath{x} \\textsc{a} \\scalebox{2}{x} \\resizebox{1cm}{!}{x} \\mathbold{x} \\Vec{x} \\index{a} \\footnote{b} \\linebreak \\smallskip \\medskip \\bigskip \\par$',
      '$$ a = b \\eqno(3) $$', '$\\cref{a} \\autoref{b} \\cite{c} \\hyperref[d]{text}$',
    ];
    for (const c of cases) assert.deepEqual(red(renderMarkdown(c)), [], c);
    assert.match(plain(renderMarkdown('$$ a = b \\eqno(3) $$')), /\(3\)/);
    assert.equal(siUnit('\\kilo\\meter\\per\\second\\squared'), '\\mathrm{km}\\,\\mathrm{s}^{-2}');
    assert.deepEqual(red(renderMarkdown('$\\foo{x} + y$')), ['\\foo']);
  } finally { setTexTables(null); }
});

test('a paper that doesn\'t load a package: its commands stay red', () => {
  setTexTables([{ root: 'p.tex', macrosVersion: 'a', auxVersion: 'b', files: [], defs: [], packages: { amsmath: '' }, labels: {}, cites: {} }]);
  try {
    assert.deepEqual(red(renderMarkdown('$\\mathds{1}$')), ['\\mathds']);
    assert.deepEqual(red(renderMarkdown('$\\tr A$')), ['\\tr'], 'the operators apply without a paper only');
  } finally { setTexTables(null); }
});

const isDisplay = (html) => /<div class="math math-display"/.test(html);

test('display formulas found anywhere in a line: opening after text, text after the closing, empty lines inside; in quotes too', () => {
  const shapes = [
    'The error is \\begin{equation}\na+b\n\\end{equation}\nwhere $x$ is small.',
    'The error is\n\\begin{equation}\na+b\n\n\\end{equation}\nwhere $x$ is small.',
    'The error is\n\\begin{equation}\na+b\n\\end{equation} where $x$ is small.',
    'The error is $$\na+b\n$$ where $x$ is small.',
    'The error is \\[\na+b\n\\] where $x$ is small.',
  ];
  for (const s of shapes) {
    for (const src of [s, s.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')]) {
      const html = renderMarkdown(src);
      assert.ok(isDisplay(html), src);
      assert.ok(plain(html).includes('The error is'), src);
      assert.ok(plain(html).includes('where') && plain(html).includes('is small.'), src);
      assert.ok(!plain(html).includes('\\begin{equation}') && !plain(html).includes('\\end'), src);
      assert.equal((html.match(/math-inline/g) || []).length, 1, `${src}: $x$ after it is inline math`);
      // The text before it is its own paragraph, the formula a block, the rest another paragraph.
      assert.match(html, /<p>The error is\s*<\/p><div class="math math-display"/, src);
    }
  }
  // The source of the formula alone rides along (copying), empty lines included.
  assert.match(renderMarkdown('x \\begin{equation}\na\n\n\\end{equation} y'), /data-tex="\\begin\{equation\}\na\n\n\\end\{equation\}"/);
  // A user's Note: the formula typesets inside the quote, with what follows.
  const note = renderMarkdown('> … the mass ratio is \\begin{equation}\n> +\\Delta^2\\left(\\frac{m_C}{m_D}\\right)^2, \\end{equation} which we use.', { foldQuotes: true });
  assert.ok(isDisplay(note) && plain(note).includes('which we use.'));
  // Both ends on one line in a sentence: as before (inline display in the paragraph).
  assert.match(renderMarkdown('so $$a=b$$ holds'), /^<p>so <div class="math math-display"[\s\S]*<\/div> holds<\/p>$/);
  // Stays text: dollars as money, code blocks and code spans, and an unclosed opening (a streaming reply).
  assert.equal(renderMarkdown('costs $5 and $10'), '<p>costs $5 and $10</p>');
  assert.ok(!isDisplay(renderMarkdown('```\nthe \\begin{equation}\na\n\\end{equation}\n```')));
  assert.ok(!isDisplay(renderMarkdown('use `\\begin{equation}` and\n\\end{equation} x')));
  const streaming = renderMarkdown('… given by \\begin{equation}\nx + y');
  assert.ok(!isDisplay(streaming) && plain(streaming).includes('\\begin{equation}'));
  assert.ok(isDisplay(renderMarkdown('… given by \\begin{equation}\nx + y\n\\end{equation}')));
});

test('the Markdown preview: the same, with source lines kept on the blocks', () => {
  const html = renderMarkdownDocument('Text \\begin{align}\na&=b\n\n\\end{align} after $x$');
  assert.match(html, /^<p data-line="1" data-line-end="1">Text\s*<\/p>\n<div class="md-math" data-line="1" data-line-end="4">/);
  assert.match(html, /<p data-line="4" data-line-end="4">after <span class="math math-inline"/);
  assert.ok(renderMarkdownDocument('A line\n\\begin{equation}\nx\n\\end{equation}').includes('class="md-math"'), 'a formula on its own line interrupts the paragraph');
});

test('reply Notes and copying take a formula or a reference as its source, whole', () => {
  const notes = fs.readFileSync(path.join(ROOT, 'web/replynotes.jsx'), 'utf8');
  assert.match(notes, /\(n\.dataset && n\.dataset\.tex != null\)\) \{\s+const source = diagram \? diagramSource\(n\) : n\.dataset\.tex;[\s\S]*?text \+= source;/);
  assert.match(notes, /offsetOf\(map, r\.endContainer, r\.endOffset, true\)/);
  assert.match(fs.readFileSync(path.join(ROOT, 'web/math.js'), 'utf8'), /querySelector\('\.math, \.katex, \.tex-refs, \.file-ref\[data-tex\]'\)/);
  // Clicks and hovers on references (chat and preview), and the refresh after builds and macro edits.
  const refs = fs.readFileSync(path.join(ROOT, 'web/filerefs.js'), 'utf8');
  assert.match(refs, /export function fileRefClick\(e\) \{\s+if \(chatLinkIgnored\(e\)\) return false;\s+const ref = texRefOf\(e\.target\);/);
  assert.match(refs, /api\.post\('\/api\/paper\/ref-preview'/);
  const actions = fs.readFileSync(path.join(ROOT, 'web/actions.js'), 'utf8');
  assert.match(actions, /texPaperBuilt\(s\.repo\.path, msg\.root\)/);
  assert.match(actions, /texFilesChanged\(s\.repo\.path, msg\.paths\)/);
});

test('the context reminder\'s help: a circled question mark with a popover, in the agent\'s name, in every language', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'web/components/ContextReminder.jsx'), 'utf8');
  assert.match(src, /<ContextHelp name=\{name\} \/>/);
  assert.match(src, /aria-label=\{t\('About context usage'\)\}/);
  assert.match(src, /onFocus=\{\(\) => setOpen\(true\)\}/);
  assert.match(src, /e\.key === 'Escape'/);
  assert.match(src, /'pointerdown', away/);
  const keys = [...src.matchAll(/t\('((?:The percentage|The fuller|Compact now: |Remind me at X%|About context)[^']*)'/g)].map((m) => m[1]);
  assert.equal(keys.length, 5);
  for (const lang of ['zh', 'zh-Hant', 'ja', 'fr', 'de', 'ru']) {
    const { default: L } = await import(`../web/locales/${lang}.js`);
    for (const k of keys) {
      assert.ok(L[k] && L[k] !== k, `${lang}: ${k}`);
      for (const ph of k.match(/\{\w+\}/g) || []) assert.ok(L[k].includes(ph), `${lang}: ${ph} in ${k}`);
    }
  }
});
