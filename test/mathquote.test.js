// Note quotes on Beamer slides and displayed math (update28): Code quotes
// exactly what was selected, or the default is the PDF text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteSourceQuote, pdfMathTokens, sourceMathTokens, frameAt } from '../shared/mathquote.js';
import { sentText } from '../shared/texquote.js';

const quoted = (r) => r.texSource.text.slice(r.texSource.qs, r.texSource.qe);

const BEAMER = [
  '\\documentclass{beamer}', //1
  '\\begin{document}', //2
  '\\begin{frame}{Results}', //3
  '  \\begin{itemize}', //4
  '    \\item The first bullet talks about apples.', //5
  '    \\item The second bullet shows that pears are $x^2$ times sweeter.', //6
  '  \\end{itemize}', //7
  '  \\begin{equation}', //8
  '    E = m c^2', //9
  '  \\end{equation}', //10
  '\\end{frame}', //11
  '\\end{document}', //12
];

test('Beamer: a sentence of the second bullet is quoted, not \\end{frame}', () => {
  const r = noteSourceQuote({ file: 'b.tex', lines: BEAMER, from: 11, to: 11, quote: 'shows that pears are x2 times sweeter' });
  assert.equal(quoted(r), 'shows that pears are $x^2$ times sweeter');
  assert.equal(r.quoteDefault, 'code');
});

test('Beamer: a boxed bullet quotes that bullet only, without the title or the other bullet', () => {
  const r = noteSourceQuote({ file: 'b.tex', lines: BEAMER, from: 11, to: 11, quote: 'The first bullet talks about apples.', rect: true });
  assert.equal(quoted(r), 'The first bullet talks about apples');
});

test('Beamer: a boxed displayed equation quotes the whole formula', () => {
  const r = noteSourceQuote({ file: 'b.tex', lines: BEAMER, from: 11, to: 11, quote: 'E = mc2 (1)', rect: true });
  assert.equal(r.quoteDefault, 'code');
  assert.match(quoted(r), /\\begin\{equation\}[\s\S]*E = m c\^2[\s\S]*\\end\{equation\}/);
});

test('Beamer: text not found in the frame is an imprecise location', () => {
  const r = noteSourceQuote({ file: 'b.tex', lines: BEAMER, from: 11, to: 11, quote: 'something else entirely' });
  assert.deepEqual(r, { imprecise: true });
  assert.deepEqual(frameAt(BEAMER, 1, 11, 11), { from: 3, to: 11 });
});

const PAPER = [
  'Some prose before the formula with words.', //1
  '\\begin{equation}', //2
  '  f(x) = \\frac{a + b}{c} + \\alpha x^2 \\label{eq:f}', //3
  '\\end{equation}', //4
  'and then', //5
  '\\begin{align}', //6
  '  u &= v + w \\\\', //7
  '  p &= q - r', //8
  '\\end{align}', //9
  'More prose follows here.', //10
];

test('a whole equation without its number: Code, the whole display', () => {
  const r = noteSourceQuote({ file: 'p.tex', lines: PAPER, from: 4, to: 4, quote: 'f(x) = a + b c + αx2', rect: true });
  assert.equal(r.quoteDefault, 'code');
  assert.match(quoted(r), /^\\begin\{equation\}[\s\S]*\\end\{equation\}$/);
  const t = noteSourceQuote({ file: 'p.tex', lines: PAPER, from: 4, to: 4, quote: 'f(x) = a + b\nc\n+ αx2 (1)' });
  assert.equal(t.quoteDefault, 'code');
  assert.match(quoted(t), /\\frac\{a \+ b\}\{c\}/);
});

test('a complete multiline display: Code', () => {
  const r = noteSourceQuote({ file: 'p.tex', lines: PAPER, from: 9, to: 9, quote: 'u = v + w (2)\np = q − r (3)', rect: true });
  assert.equal(r.quoteDefault, 'code');
  assert.match(quoted(r), /^\\begin\{align\}[\s\S]*\\end\{align\}$/);
});

test('a numerator: only that fragment when it is found at one place', () => {
  const r = noteSourceQuote({ file: 'p.tex', lines: PAPER, from: 4, to: 4, quote: 'a + b', rect: true });
  assert.equal(r.quoteDefault, 'code');
  assert.equal(quoted(r), 'a + b');
});

test('one row of align: only that row', () => {
  const r = noteSourceQuote({ file: 'p.tex', lines: PAPER, from: 9, to: 9, quote: 'p = q − r', rect: true });
  assert.equal(r.quoteDefault, 'code');
  assert.equal(quoted(r), 'p &= q - r');
});

test('an ambiguous fragment or one missing an exponent: PDF', () => {
  assert.equal(noteSourceQuote({ file: 'p.tex', lines: PAPER, from: 4, to: 4, quote: 'x', rect: true }).quoteDefault, 'pdf');
  assert.equal(noteSourceQuote({ file: 'p.tex', lines: PAPER, from: 4, to: 4, quote: 'f(x) = a + b c + αx', rect: true }).quoteDefault, 'pdf');
  // A term that occurs nowhere in that order.
  assert.equal(noteSourceQuote({ file: 'p.tex', lines: PAPER, from: 9, to: 9, quote: 'w − q', rect: true }).quoteDefault, 'pdf');
});

test('prose keeps quoting its words as Code', () => {
  const r = noteSourceQuote({ file: 'p.tex', lines: PAPER, from: 10, to: 10, quote: 'prose follows' });
  assert.equal(r.quoteDefault, 'code');
  assert.equal(quoted(r), 'prose follows');
  assert.equal(sentText({ texSource: r.texSource, texRange: null }), 'prose follows');
});

test('math tokens of PDF text and source agree', () => {
  assert.deepEqual(pdfMathTokens('α𝑥² − 1 ≤ β'), ['alpha', 'x', '2', '-', '1', '<', 'beta']);
  assert.deepEqual(sourceMathTokens('\\alpha x^2 - 1 \\le \\beta \\label{e}').map((x) => x.t), ['alpha', 'x', '2', '-', '1', '<', 'beta']);
});

test('a function value in parentheses is no equation number', () => {
  const lines = ['\\begin{equation}', '  \\int_0^1 f(x)\\,dx = F(1) - F(0)', '\\end{equation}'];
  const r = noteSourceQuote({ file: 'p.tex', lines, from: 3, to: 3, quote: '∫ 1 0 f(x)dx = F(1) − F(0) (1)', rect: true });
  assert.equal(r.quoteDefault, 'code');
  const part = noteSourceQuote({ file: 'p.tex', lines, from: 3, to: 3, quote: 'F(1) − F(0)', rect: true });
  assert.equal(part.quoteDefault, 'code');
  assert.equal(quoted(part), 'F(1) - F(0)');
});
