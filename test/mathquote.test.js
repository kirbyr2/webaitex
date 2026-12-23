// Note quotes on displayed math (update28): Code quotes exactly what was
// selected, or the default is the PDF text. Beamer documents have no Code
// (update29).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteSourceQuote, pdfMathTokens, sourceMathTokens, frameAt, isBeamerSource } from '../shared/mathquote.js';
import { formatLocation } from '../shared/message.js';
import { noteQuoteChoices, noteQuoteAs } from '../shared/draftmodel.js';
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

test('Beamer (update29): a document of class beamer is recognised from its root; its Notes have no Code', () => {
  assert.equal(isBeamerSource(BEAMER.join('\n')), true);
  assert.equal(isBeamerSource('% \\documentclass{article}\n\\documentclass[aspectratio=169, 11pt]{ beamer }\n'), true);
  assert.equal(isBeamerSource('% \\documentclass{beamer}\n\\documentclass{article}\n'), false, 'a commented-out class is not the class');
  assert.equal(isBeamerSource('\\documentclass{beamerposter}'), false);
  assert.equal(isBeamerSource('\\documentclass{amsart}'), false);
  assert.equal(isBeamerSource(''), false);
});

test('Beamer: the frame around a line, for the message\'s location (\\begin{frame} to \\end{frame})', () => {
  assert.deepEqual(frameAt(BEAMER, 1, 11, 11), { from: 3, to: 11 });
  assert.deepEqual(frameAt(BEAMER, 1, 6, 6), { from: 3, to: 11 });
  assert.equal(frameAt(BEAMER, 1, 12, 12), null, 'after the frame');
});

test('Beamer: a Note\'s location is its frame\'s lines and the page; no "only located the slide" search is made', () => {
  const note = { kind: 'text', beamer: true, page: 4, pdfPath: 'talk.pdf', quote: 'pears', frame: { file: 'talk.tex', startLine: 3, endLine: 11 }, source: null, texSource: null };
  assert.equal(formatLocation(note), '[talk.tex:3-11](<talk.tex:3-11>) · [talk.pdf#page=4](<talk.pdf#page=4>)');
  assert.equal(formatLocation({ ...note, frame: null }), '[talk.pdf#page=4](<talk.pdf#page=4>)', 'a [fragile] frame (SyncTeX names the .vrb): the page only');
  // No Code: PDF by default, Screenshot for a box without text.
  const n = { ...note, doc: 'paper:talk.tex', pdfUrl: '/x.pdf', quoteDefault: 'pdf' };
  assert.deepEqual(noteQuoteChoices(n), { code: false, pdf: true, screenshot: true });
  assert.equal(noteQuoteAs(n), 'pdf');
  assert.equal(noteQuoteAs({ ...n, kind: 'rect', quote: '' }), 'screenshot');
  assert.equal(noteQuoteAs({ ...n, quoteAs: 'code' }), 'pdf', 'Code cannot be chosen');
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
