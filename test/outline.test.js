// The entries of the document's navigation rail (update41 §1): what is read
// from the sources, and the numbers read from the build and from the PDF.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanOutline, outlineOf, theoremsDeclared, environmentMacros, matchEntries, tocOf, firstWords } from '../shared/outline.js';
import { parseDefinitions } from '../shared/texdisplay.js';
import { leadingNumber, displayNumbers, matchRows } from '../web/outlinenumbers.js';

const read = (files, { theorems = {}, abbr = {} } = {}) => outlineOf('main', { theorems: { ...theorems, ...Object.assign({}, ...Object.values(files).map(theoremsDeclared)) }, load: (_, n) => (n in files ? n : null), scan: (id) => scanOutline(files[id], { abbr }) });
const names = (l) => l.map((e) => `${'  '.repeat(e.level)}${e.kind === 'section' ? e.title : e.kind === 'theorem' ? `${e.type}${e.name ? ` (${e.name})` : ''}` : e.tag || e.tex}`);

test('entries in the order of the paper, through its included files; comments, verbatim, \\iffalse, definitions and proofs are none', () => {
  const l = read({
    main: String.raw`\documentclass{article}
\newtheorem{thm}{Theorem}\newtheorem*{rem}{Remark}\newtheorem{proofof}{Proof of}
\newcommand{\mysec}{\section{In a macro}}
\section{Before the document}
\begin{document}
\section[Short]{One \emph{two}}\label{s}
\input{two}
% \section{Commented}
\iffalse \section{Off} \fi
\begin{verbatim}
\section{Verbatim}
\end{verbatim}
\begin{thm}[Euler] Words. \end{thm}
\begin{proof} \begin{equation} in = proof \end{equation} \end{proof}
\begin{proofof} no \end{proofof}
\begin{rem} R. \end{rem}
\include{missing}
\section*{Unnumbered}
\end{document}
\section{After}`,
    two: '\\subsection{Sub}\n\\input{main}\n\\subsubsection{Deep}\nText\n\\endinput\n\\section{Never}',
  });
  assert.deepEqual(names(l), ['One \\emph{two}', '  Sub', '    Deep', '      Theorem (Euler)', '      in = proof', '      Remark', 'Unnumbered']);
  assert.deepEqual(l.filter((e) => e.kind === 'section').map((e) => e.numbered), [true, true, true, false]);
  assert.equal(l[0].label, 's');
});

test('formulas: those with a number or a tag, row by row; \\notag, starred ones, \\[ \\] and $$ have none; \\eqno and \\tag in them count', () => {
  const l = read({ main: String.raw`\begin{equation}\label{a} x \end{equation}
\begin{equation*} no \end{equation*}
\[ no \]
\[ y \tag{$*$} \]
$$ no $$
$$ z \eqno(7) $$
\begin{align} a &= \begin{cases} 1 \\ 2 \end{cases} \label{r1} \\[2pt] b &= c \notag \\ d &= e \tag*{Q} \\ f &= g \end{align}
\begin{align*} h \tag{H} \\ i \end{align*}
\begin{multline} m \\ n \end{multline}
\begin{equation}\begin{split} s &= t \\ &= u \end{split}\end{equation}
a line \\[3pt] break` });
  assert.deepEqual(l.map((e) => e.tag || e.label || 'n'), ['a', '($*$)', '(7)', 'r1', 'Q', 'n', '(H)', 'n', 'n']);
  assert.equal(l[7].tex, '\\begin{gathered}m \\\\ n\\end{gathered}');
  assert.ok(l[3].tex.startsWith('\\begin{aligned}a &= \\begin{cases}'));
});

test('theorems by any way of declaring them, by the class, and shorthand macros for environments', () => {
  assert.deepEqual(theoremsDeclared(String.raw`\newtheorem{a}{Theorem}[section] \newtheorem{b}[a]{Lemma} \newtheorem*{c}{Note} % \newtheorem{no}{No}
\declaretheorem[name=Claim, sibling=a]{d} \declaretheorem{fact} \declaretheorem[numbered=no]{rule} \newdefinition{e}{Remark} \newtcbtheorem[number within=section]{f}{Box}{}{t}`),
  { a: { name: 'Theorem', numbered: true }, b: { name: 'Lemma', numbered: true }, c: { name: 'Note', numbered: false }, d: { name: 'Claim', numbered: true }, fact: { name: 'Fact', numbered: true }, rule: { name: 'Rule', numbered: false }, e: { name: 'Remark', numbered: true }, f: { name: 'Box', numbered: true } });
  const abbr = environmentMacros(parseDefinitions('\\newcommand{\\be}{\\begin{equation}}\\newcommand{\\ee}{\\end{equation}}\\def\\bt{\\begin{thm}}\\def\\et{\\end{thm}}'));
  assert.deepEqual(names(read({ main: '\\be x \\ee \\bt W. \\et \\be y \\end{equation}' }, { abbr, theorems: { thm: { name: 'Theorem', numbered: true } } })), ['x', 'Theorem', 'y']);
  assert.equal(firstWords('\\label{x} One $a b$ two. \\begin{align} z \\end{align} more'), 'One $a b$ two.');
  assert.equal(firstWords(`${'word '.repeat(60)}$a b c$`).endsWith('…'), true);
});

test('entries keep their number while they are edited: by label, by words in order, one changed between two that stay; new ones have none', () => {
  const e = (title, label = null) => ({ kind: 'section', level: 0, title, label });
  const old = [e('A'), e('B', 'b'), e('C'), e('D')];
  assert.deepEqual(matchEntries([e('A'), e('B2', 'b'), e('C'), e('D')], old), [0, 1, 2, 3]);
  assert.deepEqual(matchEntries([e('A'), e('New'), e('B', 'b'), e('C'), e('D')], old), [0, -1, 1, 2, 3]);
  assert.deepEqual(matchEntries([e('A'), e('B', 'b'), e('C renamed'), e('D')], old), [0, 1, 2, 3]);
  assert.deepEqual(matchEntries([e('A'), e('D')], old), [0, 3]);
  assert.deepEqual(matchEntries([], old), []);
});

test('the numbers of a build\'s table of contents, and those read from a line of the PDF', () => {
  assert.deepEqual(tocOf('\\@writefile{toc}{\\contentsline {section}{\\numberline {1}Intro}{1}{section.1}\\protected@file@percent }\n\\@writefile{toc}{\\contentsline {section}{Notation}{2}{}}\n\\@writefile{toc}{\\contentsline {section}{\\tocsection {}{A}{Proofs}}{3}{}}\n\\@writefile{lof}{\\contentsline {figure}{x}{1}{}}').map((x) => [x.number, x.title]), [['1', 'Intro'], [null, 'Notation'], ['A', 'Proofs']]);
  const th = (type) => ({ kind: 'theorem', type });
  assert.equal(leadingNumber('Theorem 3.2 (Parseval). For all', th('Theorem')), '3.2');
  assert.equal(leadingNumber('Lemma A.1. Text', th('Lemma')), 'A.1');
  assert.equal(leadingNumber('3.4 Theorem. Text', th('Theorem')), '3.4');
  assert.equal(leadingNumber('Main Theorem 2 Text', th('Main Theorem')), '2');
  assert.equal(leadingNumber('Theorem. No number 3', th('Theorem')), null);
  assert.equal(leadingNumber('2.1 A subsection', { kind: 'section', title: 'A subsection' }), '2.1');
  assert.equal(leadingNumber('A lemma of ours', { kind: 'section', title: 'A lemma of ours' }), null);
  assert.equal(leadingNumber('2020 in review', { kind: 'section', title: '2020 in review' }), null);
  const lines = [{ s: 'x = f(y) (1.2)', y: 10, h: 9 }, { s: '= z,', y: 30, h: 9 }, { s: 'w = v (∗)', y: 50, h: 9 }, { s: '(1.3) u = t', y: 70, h: 9 }];
  const found = displayNumbers(lines);
  assert.deepEqual(found.map((f) => f.n), ['1.2', '1.3']);
  assert.deepEqual(matchRows([{ numbered: true }, { numbered: false, tag: '($\\ast$)' }, { numbered: true }], found, lines), [{ number: '1.2', y: 10, h: 9 }, { y: 50, h: 9 }, { number: '1.3', y: 70, h: 9 }]);
  assert.deepEqual(matchRows([{ numbered: true }, { numbered: true, number: '1.3' }, { numbered: true }], found, lines), [{}, { number: '1.3', y: 70, h: 9 }, {}], 'not counted when it doesn\'t add up');
});
