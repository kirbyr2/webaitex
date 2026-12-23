// PDF Notes quote the TeX source (shared/texquote.js): the first and last
// words located in the SyncTeX lines, edges that never cut a command or a
// math span, a rectangle completing a display, the handles' movement, what
// noteQuote sends and its location line; and the text inside a rectangle
// from measured character boxes (web/pdf/recttext.js). Run with `npm test`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSourceQuote, moveHandle, charStops, protectedSpans, safeRange, sentText, sentLines, rangeAdjusted, refreshSourceQuote } from '../shared/texquote.js';
import { noteQuote, formatLocation, buildMessage, noteImages } from '../shared/message.js';
import { noteQuoteChoices, noteQuoteAs, noteUsesCapture } from '../shared/draftmodel.js';
import fs from 'node:fs';
import path from 'node:path';
import { textInBoxes } from '../web/pdf/recttext.js';

const FILE = [
  '\\section{Intro}', //                       1
  'Some words before the passage.', //         2
  'We study the conformal', //                 3
  'maps of \\cite{Ahl66} and the', //          4
  'equation $x^2+y$ which is nice.', //        5
  '\\begin{equation}', //                      6
  '  a = b + c', //                            7
  '\\end{equation}', //                        8
  'After the display we conclude.', //         9
  'Line ten.', //                             10
];
const quoted = (q) => q.texSource.text.slice(q.texSource.qs, q.texSource.qe);
const note = (q, extra = {}) => ({ kind: 'text', page: 1, doc: 'paper:main.tex', pdfUrl: '/api/paper/pdf?root=main.tex', pdfPath: 'main.pdf', quote: 'pdf text', source: { file: 'main.tex', startLine: q.startLine, endLine: q.endLine }, texSource: q.texSource, texRange: null, ...extra });

test('a text Note quotes the source from its first to its last word, across hyphenation, with no command or math cut', () => {
  const q = buildSourceQuote({ file: 'main.tex', lines: FILE, from: 3, to: 5, quote: 'the confor-\nmal maps of [1] and the equation x2 + y' });
  assert.equal(quoted(q), 'the conformal\nmaps of \\cite{Ahl66} and the\nequation $x^2+y$');
  assert.deepEqual([q.startLine, q.endLine], [3, 5]);
  // A selection starting inside the citation takes the whole command.
  const c = buildSourceQuote({ file: 'main.tex', lines: FILE, from: 4, to: 4, quote: 'Ahl66] and' });
  assert.equal(quoted(c), '\\cite{Ahl66} and');
  // The snapshot holds five lines each way.
  assert.equal(q.texSource.line, 1);
  assert.equal(q.texSource.text.split('\n').length, 10);
});

test('when the words cannot be found the quotation is the whole lines; a rectangle completes a display formula', () => {
  const none = buildSourceQuote({ file: 'main.tex', lines: FILE, from: 3, to: 4, quote: '∑ ∫' });
  assert.equal(quoted(none), 'We study the conformal\nmaps of \\cite{Ahl66} and the');
  const rect = buildSourceQuote({ file: 'main.tex', lines: FILE, from: 7, to: 8, quote: 'a = b + c', rect: true });
  assert.equal(quoted(rect), '\\begin{equation}\n  a = b + c\n\\end{equation}');
  const across = buildSourceQuote({ file: 'main.tex', lines: FILE, from: 5, to: 8, quote: 'which is nice. a = b + c', rect: true });
  assert.equal(quoted(across), 'which is nice.\n\\begin{equation}\n  a = b + c\n\\end{equation}');
});

test('protected spans and safe edges', () => {
  const t = 'a $x+\\alpha$ and \\emph{some $y$ words} end \\[ z \\] %$ comment\nnext';
  const spans = protectedSpans(t);
  const has = (s) => spans.some((p) => t.slice(p.start, p.end) === s);
  assert.ok(has('$x+\\alpha$') && has('\\emph{some $y$ words}') && has('\\[ z \\]'));
  assert.ok(!spans.some((p) => t.slice(p.start, p.end).includes('comment')), 'a comment opens no math');
  const i = t.indexOf('+');
  assert.equal(t.slice(...safeRange(t, i, i + 1)), '$x+\\alpha$');
  const j = t.indexOf('some');
  assert.equal(t.slice(...safeRange(t, j, j + 4)), '\\emph{some $y$ words}');
});

test('the handles stop at any character, never cross, never leave the stored context; arrows move by a character, or by a word', () => {
  const text = 'one \\[x=\\frac{a+b}{c+d}\\] four';
  const at = (w) => text.indexOf(w);
  let r = [at('\\['), at('\\]') + 2];
  r = moveHandle(text, r, 'start', at('\\frac'));
  r = moveHandle(text, r, 'end', at('\\]'));
  assert.equal(text.slice(...r), '\\frac{a+b}{c+d}');
  r = moveHandle(text, r, 'start', at('a+b'));
  r = moveHandle(text, r, 'end', at('a+b') + 3);
  assert.equal(text.slice(...r), 'a+b');
  r = moveHandle(text, r, 'start', text.length); // past the end handle: one character stays
  assert.equal(text.slice(...r), 'b');
  r = moveHandle(text, r, 'end', 0);
  assert.equal(text.slice(...r), 'b');
  r = moveHandle(text, r, 'end', { step: 1 }); // one side of a pair
  assert.equal(text.slice(...r), 'b}');
  r = moveHandle(text, r, 'start', { step: -1 });
  assert.equal(text.slice(...r), '+b}');
  assert.equal(moveHandle(text, r, 'start', -50)[0], 0, 'outward to the start of the stored context');
  assert.equal(moveHandle(text, [0, text.length], 'end', { step: 1 })[1], text.length, 'nothing beyond it');
  // By word.
  const words = 'one two, three';
  assert.equal(words.slice(...moveHandle(words, [4, 7], 'end', { step: 1, word: true })), 'two,');
  assert.equal(words.slice(...moveHandle(words, [4, 8], 'end', { step: 1, word: true })), 'two, three');
  assert.equal(words.slice(...moveHandle(words, [4, 7], 'start', { step: -1, word: true })), 'one two');
  // A character as read: never half an emoji or a letter without its accent.
  assert.deepEqual(charStops('a👩‍🔬e\u0301.'), [0, 1, 6, 8, 9]);
});

test('noteQuote sends the source for text and rectangle Notes, only the range when there is one; the location line follows', () => {
  const q = buildSourceQuote({ file: 'main.tex', lines: FILE, from: 3, to: 5, quote: 'study the confor- mal maps of [1] and the equation x2 + y which' });
  const n = note(q);
  assert.equal(noteQuote(n), 'study the conformal\nmaps of \\cite{Ahl66} and the\nequation $x^2+y$ which');
  assert.equal(formatLocation(n), '[main.tex:3-5](<main.tex:3-5>) · [main.pdf#page=1](<main.pdf#page=1>)');
  assert.equal(noteQuote({ ...n, kind: 'rect' }), noteQuote(n));
  // Narrower: only "maps of \cite{Ahl66}".
  const text = q.texSource.text;
  const narrow = { ...n, texRange: [text.indexOf('maps'), text.indexOf('} and') + 1] };
  assert.equal(noteQuote(narrow), 'maps of \\cite{Ahl66}');
  assert.equal(formatLocation(narrow), '[main.tex:4](<main.tex:4>) · [main.pdf#page=1](<main.pdf#page=1>)');
  assert.deepEqual(sentLines(narrow), { startLine: 4, endLine: 4 });
  assert.ok(rangeAdjusted(narrow) && !rangeAdjusted(n));
  // Wider than the initial quotation: into the context.
  const wide = { ...n, texRange: [text.indexOf('Some'), q.texSource.qe] };
  assert.ok(noteQuote(wide).startsWith('Some words before the passage.\nWe study'));
  assert.equal(formatLocation(wide), '[main.tex:2-5](<main.tex:2-5>) · [main.pdf#page=1](<main.pdf#page=1>)');
  assert.match(buildMessage({ notes: [narrow] }).text, /^\[main\.tex:4\]\(<main\.tex:4>\) · \[main\.pdf#page=1\]\(<main\.pdf#page=1>\)\n> maps of \\cite\{Ahl66\}$/);
  assert.equal(sentText(narrow), 'maps of \\cite{Ahl66}');
});

test('without source a Note quotes the PDF text', () => {
  assert.equal(noteQuote({ kind: 'text', quote: 'plain pdf text', source: null }), 'plain pdf text');
  assert.equal(noteQuote({ kind: 'rect', quote: 'box text', texFragment: '' }), 'box text');
});

const CAP = { uuid: 'u', mime: 'image/png', name: 'page-1-selection.png' };
test('Code, PDF, Screenshot: which are offered and enabled, and the default for each combination of source, text and capture', () => {
  const q = buildSourceQuote({ file: 'main.tex', lines: FILE, from: 3, to: 5, quote: 'study the confor- mal maps of [1] and the equation x2 + y which' });
  // A compiled paper: Code once the source is found.
  assert.deepEqual(noteQuoteChoices(note(q)), { code: true, pdf: true, screenshot: true });
  assert.equal(noteQuoteAs(note(q)), 'code');
  // While the lookup runs (or when it fails): Code disabled, PDF the default.
  const looking = note(q, { texSource: null, source: null, mapping: true });
  assert.deepEqual(noteQuoteChoices(looking), { code: false, pdf: true, screenshot: true });
  assert.equal(noteQuoteAs(looking), 'pdf');
  assert.equal(noteQuoteAs({ ...looking, mapping: false, sourceError: 'no SyncTeX match' }), 'pdf');
  // A rectangle with no text: Screenshot by default, PDF disabled.
  const empty = note(q, { kind: 'rect', quote: '', texSource: null, source: null });
  assert.deepEqual(noteQuoteChoices(empty), { code: false, pdf: false, screenshot: true });
  assert.equal(noteQuoteAs(empty), 'screenshot');
  assert.equal(noteUsesCapture(empty), false, 'no capture yet');
  assert.equal(noteUsesCapture({ ...empty, capture: CAP }), true);
  // … even when SyncTeX named a nearby line (Code stays available).
  const nearby = note(q, { kind: 'rect', quote: '' });
  assert.deepEqual([noteQuoteChoices(nearby).code, noteQuoteAs(nearby)], [true, 'screenshot']);
  // A standalone PDF (or DjVu): no Code.
  const standalone = { kind: 'text', page: 2, doc: 'pdf:paper.pdf', pdfUrl: '/x.pdf', pdfPath: 'paper.pdf', quote: 'some words' };
  assert.deepEqual(noteQuoteChoices(standalone), { pdf: true, screenshot: true });
  assert.equal(noteQuoteAs(standalone), 'pdf');
  assert.equal(noteQuoteAs({ ...standalone, kind: 'rect', quote: ' ' }), 'screenshot');
  // A point on the paper PDF has the three (test/pointnotes.test.js); Code only once its place is found in the source.
  assert.deepEqual(noteQuoteChoices(note(q, { kind: 'point' })), { code: false, pdf: true, screenshot: true });
  // A Markdown preview's box has the three (update25; test/mdquote.test.js).
  assert.deepEqual(noteQuoteChoices({ kind: 'rect', origin: 'source', doc: 'md:README.md', quote: 'x', preview: { rect: { x: 0, y: 0, w: 9, h: 9 } } }), { code: false, pdf: true, screenshot: true });
  // No choice: points elsewhere, Notes made in the source editor, agent-reply quotes, text and point Notes on a Markdown preview.
  for (const n of [{ ...standalone, kind: 'point', quote: 'a ▏b' }, { kind: 'text', origin: 'source', quote: 'x', source: { file: 'a.tex', startLine: 1 } }, { kind: 'text', quote: 'x', reply: { quote: 'x' }, pdfUrl: '/x' }, { kind: 'text', origin: 'source', doc: 'md:README.md', quote: 'x', preview: { sel: {} } }, { kind: 'point', origin: 'source', doc: 'md:README.md', quote: 'a▏b', preview: { caret: {} } }]) {
    assert.equal(noteQuoteChoices(n), null);
    assert.equal(noteQuoteAs(n), null);
  }
});

test('a kept choice wins while it is available and falls back to the default while not', () => {
  const q = buildSourceQuote({ file: 'main.tex', lines: FILE, from: 3, to: 5, quote: 'study the confor- mal maps of [1] and the equation x2 + y which' });
  // PDF chosen during the lookup stays PDF when the source arrives.
  assert.equal(noteQuoteAs(note(q, { quoteAs: 'pdf' })), 'pdf');
  assert.equal(noteQuoteAs(note(q, { quoteAs: 'screenshot', capture: CAP })), 'screenshot');
  // A resized rectangle with no text left: PDF chosen, the default used, the choice kept.
  const resized = note(q, { kind: 'rect', quote: '', texSource: null, source: null, quoteAs: 'pdf' });
  assert.equal(noteQuoteAs(resized), 'screenshot');
  assert.equal(noteQuoteAs({ ...resized, quote: 'words again' }), 'pdf');
  // Code chosen, then the source is gone: the PDF text.
  assert.equal(noteQuoteAs(note(q, { quoteAs: 'code', texSource: null })), 'pdf');
});

test('what noteQuote and the location line give for Code, PDF and Screenshot', () => {
  const q = buildSourceQuote({ file: 'main.tex', lines: FILE, from: 3, to: 5, quote: 'study the confor- mal maps of [1] and the equation x2 + y which' });
  const pdfText = 'study the conformal maps of [1] and the equation x2 + y which';
  const code = note(q, { quote: pdfText });
  assert.equal(noteQuote(code), 'study the conformal\nmaps of \\cite{Ahl66} and the\nequation $x^2+y$ which');
  assert.equal(formatLocation(code), '[main.tex:3-5](<main.tex:3-5>) · [main.pdf#page=1](<main.pdf#page=1>)');
  // PDF: the text as typeset, with the location line Code would have.
  const pdf = { ...code, quoteAs: 'pdf' };
  assert.equal(noteQuote(pdf), pdfText);
  assert.equal(formatLocation(pdf), '[main.tex:3-5](<main.tex:3-5>) · [main.pdf#page=1](<main.pdf#page=1>)');
  assert.equal(buildMessage({ notes: [pdf] }).text, `[main.tex:3-5](<main.tex:3-5>) · [main.pdf#page=1](<main.pdf#page=1>)\n> ${pdfText}`);
  // PDF with no source known: the page of the PDF.
  const nosrc = { ...pdf, texSource: null, source: null };
  assert.equal(formatLocation(nosrc), '[main.pdf#page=1](<main.pdf#page=1>)');
  assert.equal(noteQuote(nosrc), pdfText);
  // Screenshot: the capture instead of a quotation.
  const shot = { ...code, quoteAs: 'screenshot', capture: CAP };
  assert.equal(noteQuote(shot), '');
  assert.deepEqual(noteImages(shot).map((i) => i.id), ['u']);
  assert.deepEqual(buildMessage({ notes: [shot] }).images.map((i) => i.id), ['u']);
  // Screenshot chosen but not captured yet: the PDF text meanwhile; Code keeps no capture.
  assert.equal(noteQuote({ ...code, quoteAs: 'screenshot' }), pdfText);
  assert.deepEqual(noteImages({ ...code, capture: CAP }), []);
});

test('no useScreenshot or autoScreenshot left in web/ or shared/', () => {
  const hits = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); } else if (/\.(js|jsx|mjs)$/.test(e.name) && /useScreenshot|autoScreenshot/.test(fs.readFileSync(p, 'utf8'))) hits.push(p);
    }
  };
  for (const d of ['web', 'shared']) walk(path.join(import.meta.dirname, '..', d));
  assert.deepEqual(hits, []);
});

test('saving in Edit code here refreshes the snapshot over the same lines and resets the range', () => {
  const q = buildSourceQuote({ file: 'main.tex', lines: FILE, from: 3, to: 3, quote: 'study the conformal' });
  const saved = FILE.slice();
  saved[2] = 'We carefully study the conformal';
  const r = refreshSourceQuote(q.texSource, saved);
  assert.equal(r.text.slice(r.qs, r.qe), 'study the conformal', 'the same words, found again');
  assert.match(r.text, /We carefully study the conformal/);
  assert.equal(r.line, q.texSource.line);
});

test('textInBoxes: measured character boxes keep exactly the characters whose centres are inside; the estimate without them', () => {
  // "iiiiWWWW": narrow i's, wide W's. The estimate spreads the width evenly.
  const chars = [...'iiii'].map((_, k) => ({ x: k * 2, w: 2 })).concat([...'WWWW'].map((_, k) => ({ x: 8 + k * 10, w: 10 })));
  const item = { str: 'iiiiWWWW', x: 0, y: 0, w: 48, h: 10, base: 10 };
  const rect = { x: 0, y: -1, w: 14, h: 12 };
  assert.equal(textInBoxes([{ ...item, chars }], rect), 'iiiiW');
  assert.equal(textInBoxes([item], rect), 'ii', 'the estimate (6 px per character) differs');
});
