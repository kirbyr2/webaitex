// Point Notes on a compiled paper's PDF: Code / PDF / Screenshot (update17 §3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { locatePoint, pointText } from '../shared/texquote.js';
import { noteQuoteChoices, noteQuoteAs } from '../shared/draftmodel.js';
import { buildMessage, formatLocation } from '../shared/message.js';
import { lineAcrossColumn } from '../web/pdf/recttext.js';

const LINES = [
  '\\section{Results}',
  'Results of \\cite{knuth} show the \\emph{bound} holds everywhere',
  'in the disc. The bound holds in the disc',
  'too, as the bound~holds there.',
];
const at = (quote, from = 2) => locatePoint({ lines: LINES, base: 1, from, quote });

test('the click is found when the text before and after it meets at exactly one place', () => {
  const p = at('Results of [1] show the bound ▏ holds everywhere in the disc.');
  assert.deepEqual(p, { line: 2, column: 46, text: LINES[1] });
  assert.equal(pointText({ kind: 'point', texPoint: p }), 'Results of \\cite{knuth} show the \\emph{bound} ▏holds everywhere');
  // Across a line break, and over markup and a tie (~).
  assert.equal(pointText({ kind: 'point', texPoint: at('holds everywhere in the ▏ disc. The bound') }), 'in the ▏disc. The bound holds in the disc');
  // At a line break: the start of the next line.
  assert.equal(pointText({ kind: 'point', texPoint: at('everywhere ▏ in the disc. The', 2) }), '▏in the disc. The bound holds in the disc');
  assert.equal(pointText({ kind: 'point', texPoint: at('too, as the bound ▏ holds there.', 3) }), 'too, as the bound~▏holds there.');
  // At the start of the text (nothing before): the start of what follows.
  assert.equal(at('▏ Results of [1] show the').column, 0);
  // A word broken by hyphenation in the PDF ("di- sc") is the source's "disc".
  assert.deepEqual(at('bound holds in the ▏ di- sc too, as', 3), { line: 3, column: 36, text: LINES[2] });
});

test('several places or none: not found (Code is disabled)', () => {
  // "the bound ▏ holds": three times in these lines with only those words around.
  assert.equal(at('▏ the bound', 3), null, 'ambiguous');
  assert.equal(at('the ▏ unicorn'), null, 'missing');
  assert.equal(at('no marker here'), null);
  assert.equal(locatePoint({ lines: [], base: 1, from: 1, quote: 'a ▏ b' }), null);
});

const paperPoint = (extra = {}) => ({ id: 'n1', num: 1, kind: 'point', doc: 'paper:main.tex', pdfUrl: '/pdf', pdfPath: 'main.pdf', page: 1, point: { x: 100, y: 200, h: 10 },
  quote: 'show the bound ▏ holds everywhere', source: { file: 'main.tex', startLine: 2, endLine: 2 }, comment: 'Here?', images: [], ...extra });
const found = { texPoint: { file: 'main.tex', line: 2, column: 46, text: LINES[1] } };

test('a point Note on a paper: Code by default when found, else PDF with Code disabled; a saved choice is kept', () => {
  assert.deepEqual(noteQuoteChoices(paperPoint(found)), { code: true, pdf: true, screenshot: true });
  assert.equal(noteQuoteAs(paperPoint(found)), 'code');
  assert.deepEqual(noteQuoteChoices(paperPoint()), { code: false, pdf: true, screenshot: true });
  assert.equal(noteQuoteAs(paperPoint()), 'pdf', 'not found: the PDF text');
  assert.equal(noteQuoteAs(paperPoint({ ...found, quoteAs: 'screenshot' })), 'screenshot');
  assert.equal(noteQuoteAs(paperPoint({ ...found, quoteAs: 'pdf' })), 'pdf');
  assert.equal(noteQuoteAs(paperPoint({ quoteAs: 'code' })), 'pdf', 'a kept Code choice while Code is unavailable');
  // No choice: a point on a standalone PDF, in the source editor, on a preview, from a reply.
  assert.equal(noteQuoteChoices(paperPoint({ doc: 'pdf:a.pdf' })), null);
  assert.equal(noteQuoteChoices(paperPoint({ origin: 'source' })), null);
  assert.equal(noteQuoteChoices(paperPoint({ pdfUrl: null })), null);
  assert.equal(noteQuoteChoices(paperPoint({ reply: { agent: 'claude', quote: 'x' } })), null);
});

test('the message of a point Note for each choice', () => {
  const msg = (n) => buildMessage({ notes: [n], prompt: null, images: [] });
  const code = msg(paperPoint(found));
  assert.equal(code.text, '[main.tex:2](<main.tex:2>) · [main.pdf#page=1](<main.pdf#page=1>)\n> Results of \\cite{knuth} show the \\emph{bound} ▏holds everywhere\n\nHere?');
  assert.equal(formatLocation(paperPoint(found)), '[main.tex:2](<main.tex:2>) · [main.pdf#page=1](<main.pdf#page=1>)');
  assert.equal(msg(paperPoint({ ...found, quoteAs: 'pdf' })).text, '[main.tex:2](<main.tex:2>) · [main.pdf#page=1](<main.pdf#page=1>)\n> show the bound ▏ holds everywhere\n\nHere?');
  const capture = { uuid: 'u1', mime: 'image/png', ext: 'png', name: 'page-1-selection.png' };
  const shot = msg(paperPoint({ ...found, quoteAs: 'screenshot', capture }));
  assert.equal(shot.text, '[main.tex:2](<main.tex:2>) · [main.pdf#page=1](<main.pdf#page=1>)\n\nHere?');
  assert.deepEqual(shot.images.map((i) => i.id), ['u1']);
});

test('the screenshot region: the clicked text line across its column', () => {
  // Two columns (x 50–280 and 320–550), lines 12pt apart; the clicked line is short (a paragraph's last).
  const box = (x, w, base) => ({ x, y: base - 8, w, h: 10, base });
  const boxes = [];
  for (let k = 0; k < 10; k++) { boxes.push(box(50, 230, 100 + 12 * k)); boxes.push(box(320, 230, 100 + 12 * k)); }
  boxes.push(box(50, 60, 220), box(114, 40, 220)); // "a short" "line" (word space 4pt)
  boxes.push(box(50, 500, 240)); // a heading across both columns
  const r = lineAcrossColumn(boxes, boxes.length - 3);
  assert.deepEqual(r, { x: 50, y: 212, w: 230, h: 10 }, 'the left column, not the heading or the right column');
  const right = lineAcrossColumn(boxes, 1);
  assert.equal(right.x, 320);
  assert.equal(right.w, 230);
  assert.equal(lineAcrossColumn([], 0), null);
});
