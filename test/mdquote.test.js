// Markdown rectangle Notes (update25): the box's source quotation
// (shared/mdquote.js), its three modes (shared/draftmodel.js), what each
// sends (shared/message.js), the handles' units and following edits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { buildMarkdownQuote, markdownSyntax, quoteSpans } from '../shared/mdquote.js';
import { quoteUnits, moveHandle, sentText, sentLines, rangeAdjusted, refreshSourceQuote } from '../shared/texquote.js';
import { noteQuoteChoices, noteQuoteAs, noteUsesCapture, isMarkdownRect } from '../shared/draftmodel.js';
import { noteQuote, formatLocation, buildMessage } from '../shared/message.js';
import { followEdit } from '../shared/notefollow.js';

const FILE = 'notes/guide.md';
const LINES = [
  '# Guide', // 1
  '',
  'We need **immediate** action, see the [setup page](docs/setup.md) first.', // 3
  '',
  '- item one with $x^2 + y$ inside', // 5
  '- item two', // 6
  '',
  '```js', // 8
  'const answer = 42;', // 9
  '```', // 10
  '',
  '![A chart](img/chart.png)', // 12
  '',
  'Closing words.', // 14
];
const quoteOf = (r) => r.texSource.text.slice(r.texSource.qs, r.texSource.qe);
const build = (quote, from, to = from, extra = {}) => buildMarkdownQuote({ file: FILE, lines: LINES, from, to, quote, ...extra });

test('a box\'s source: the rendered words found in the source, emphasis and link markup included', () => {
  assert.equal(quoteOf(build('immediate', 3)), '**immediate**');
  assert.equal(quoteOf(build('need immediate action', 3)), 'need **immediate** action');
  assert.equal(quoteOf(build('setup page', 3)), '[setup page](docs/setup.md)');
  assert.equal(quoteOf(build('page first', 3)), '[setup page](docs/setup.md) first');
  // A heading's # and a list marker are not rendered text; the box's lines across blocks.
  const r = build('Guide\nWe need', 1, 3);
  assert.equal(quoteOf(r), 'Guide\n\nWe need');
  assert.deepEqual([r.startLine, r.endLine], [1, 3]);
  assert.equal(quoteOf(build('item two', 6)), 'item two');
  // Code: verbatim; the fence lines are not rendered.
  assert.equal(quoteOf(build('const answer = 42;', 9)), 'const answer = 42');
  // Stored like a TeX quotation: five lines around, marked Markdown.
  const s = build('immediate', 3).texSource;
  assert.equal(s.lang, 'markdown');
  assert.equal(s.line, 1);
  assert.equal(s.text, LINES.slice(0, 8).join('\n'));
});

test('a formula or image at an edge of the box joins the quotation; a box of only one is that one', () => {
  // Formulas are found without their rendering: the box's text without the formula, then the formula added.
  assert.equal(quoteOf(build('item one with', 5, 5, { opaqueAtEnd: true })), 'item one with $x^2 + y$');
  assert.equal(quoteOf(build('item one with', 5)), 'item one with', 'only when the box ends on it');
  assert.equal(quoteOf(build('inside', 5, 5, { opaqueAtStart: true })), '$x^2 + y$ inside');
  assert.equal(quoteOf(build('', 5)), '$x^2 + y$');
  assert.equal(quoteOf(build('', 12)), '![A chart](img/chart.png)');
});

test('a box that cannot be found exactly has no source quotation (Code is off)', () => {
  assert.equal(build('not in this file', 3).error, 'notfound');
  assert.equal(build('', 1, 3).error, 'notext');
  // Repeated words in the box's blocks: ambiguous.
  assert.equal(buildMarkdownQuote({ file: FILE, lines: ['one two one two'], from: 1, to: 1, quote: 'one' }).error, 'ambiguous');
  // A link's target and an image's alt text are not rendered text.
  assert.equal(build('docs setup md', 3).error, 'notfound');
  assert.equal(build('A chart', 12).error, 'notfound');
});

test('the handles step over Markdown constructs whole and never cut them', () => {
  const r = build('need immediate action', 3);
  const src = r.texSource;
  const units = quoteUnits(src.text, quoteSpans(src));
  const bold = src.text.indexOf('**immediate**');
  assert.ok(units.some((u) => u.start === bold && u.end === bold + '**immediate**'.length), 'emphasis is one unit');
  const link = src.text.indexOf('[setup page]');
  assert.ok(units.some((u) => u.start === link && u.end === link + '[setup page](docs/setup.md)'.length), 'a link is one unit');
  // Extend the end two units outward: ", see"; shorten the start inward past "need".
  let range = [src.qs, src.qe];
  range = moveHandle(src.text, range, 'end', { step: 1 }, units);
  range = moveHandle(src.text, range, 'end', { step: 1 }, units);
  range = moveHandle(src.text, range, 'start', { step: 1 }, units);
  const n = { kind: 'rect', texSource: src, texRange: range };
  assert.equal(sentText(n), '**immediate** action, see');
  assert.equal(rangeAdjusted(n), true);
  assert.equal(rangeAdjusted({ ...n, texRange: null }), false, 'Reset: the box\'s own range');
  // TeX quotations keep TeX's units.
  assert.deepEqual(quoteSpans({ text: '\\emph{x}' }), [{ start: 0, end: 8 }]);
  // A quotation found again on its lines keeps its Markdown constructs whole.
  const again = refreshSourceQuote(src, LINES, (t) => quoteSpans(src, t));
  assert.equal(again.text.slice(again.qs, again.qe), 'need **immediate** action');
  assert.ok(markdownSyntax('a *b* c').spans.some((x) => x.kind === 'em'));
});

/** A Markdown box Note as MarkdownTab.jsx makes it. */
function mdNote(extra = {}) {
  const r = build('need immediate action', 3);
  return {
    type: 'note', origin: 'source', kind: 'rect', doc: `md:${FILE}`, pane: 'preview', tabId: 't1',
    quote: 'We need immediate action, see the setup', preview: { rect: { x: 10, y: 20, w: 200, h: 30 } },
    source: { file: FILE, startLine: 3, endLine: 3 }, sourceWritable: true, texSource: r.texSource, texRange: null, ...extra,
  };
}

test('three modes, one choice shared by popup and card; what each sends', () => {
  const n = mdNote();
  assert.equal(isMarkdownRect(n), true);
  assert.deepEqual(noteQuoteChoices(n), { code: true, pdf: true, screenshot: true });
  assert.equal(noteQuoteAs(n), 'code', 'Code by default once the source is found');
  // Code: the Markdown source with its markup, and the lines it is on.
  assert.equal(noteQuote(n), 'need **immediate** action');
  assert.equal(formatLocation(n), `[${FILE}:3](<${FILE}:3>)`);
  assert.deepEqual(sentLines(n), { startLine: 3, endLine: 3 });
  // Preview: the visible text.
  const p = { ...n, quoteAs: 'pdf' };
  assert.equal(noteQuote(p), 'We need immediate action, see the setup');
  // Screenshot: the capture, no quotation.
  const cap = { uuid: '11111111-1111-4111-8111-111111111111', mime: 'image/png', ext: 'png', name: 'preview-selection.png' };
  const shot = { ...n, quoteAs: 'screenshot', capture: cap, comment: 'Why?' };
  assert.equal(noteUsesCapture(shot), true);
  assert.equal(noteQuote(shot), '');
  const m = buildMessage({ notes: [shot], prompt: null, images: [] });
  assert.equal(m.text, `[${FILE}:3](<${FILE}:3>)\n\nWhy?`);
  assert.equal(m.images.length, 1);
  // Switching keeps the Note and its question: only quoteAs changes.
  assert.equal(buildMessage({ notes: [{ ...shot, quoteAs: 'code' }], prompt: null, images: [] }).text, `[${FILE}:3](<${FILE}:3>)\n> need **immediate** action\n\nWhy?`);
  // Not found in the source: Code off; Preview by default. No text: Screenshot.
  const lost = mdNote({ texSource: null, sourceError: 'x' });
  assert.deepEqual(noteQuoteChoices(lost), { code: false, pdf: true, screenshot: true });
  assert.equal(noteQuoteAs(lost), 'pdf');
  assert.equal(noteQuoteAs(mdNote({ texSource: null, quote: '' })), 'screenshot');
  // A box saved without a capture or source still offers what applies.
  assert.deepEqual(noteQuoteChoices(mdNote({ texSource: null, quote: '' })), { code: false, pdf: false, screenshot: true });
});

test('a box follows edits of its source; deleting the quoted text leaves the box with Preview and Screenshot', () => {
  const n = mdNote();
  const doc0 = EditorState.create({ doc: LINES.join('\n') });
  const src = LINES.join('\n');
  const at = src.indexOf('immediate');
  let tr = doc0.update({ changes: { from: at, to: at + 'immediate'.length, insert: 'urgent' } });
  let p = followEdit(n, FILE, tr.changes, tr.startState.doc, tr.state.doc);
  assert.equal(sentText({ ...n, ...p }), 'need **urgent** action');
  const from = src.indexOf('need');
  const to = src.indexOf('action') + 'action'.length;
  tr = doc0.update({ changes: { from, to, insert: '' } });
  p = followEdit(n, FILE, tr.changes, tr.startState.doc, tr.state.doc);
  assert.equal(p.kind, undefined, 'still a box');
  assert.equal(p.texSource, null);
  assert.equal(p.quoteDeleted, true);
  assert.deepEqual(noteQuoteChoices({ ...n, ...p }), { code: false, pdf: true, screenshot: true });
});

// Update 26: Code quotes from the box's start to its end, continuously; repeated text is found by position.
const PARA = [
  '# 章节', // 1
  '',
  '我们首先介绍**基本概念**，然后讨论[相关工作](docs/rel.md)的进展。这一段落', // 3
  '跨越了多行源码，并且包含一些较长的句子，用于测试框选。', // 4
  '',
  '第二段从这里开始，包含 $x^2$ 公式和更多文字。', // 6
];
const zh = (quote, from, to = from, extra = {}) => buildMarkdownQuote({ file: 'zh.md', lines: PARA, from, to, quote, ...extra });

test('a box whose side edges cut through lines: Code is the continuous source from its first character to its last', () => {
  // The rectangle holds fragments of each line (Preview); Code gets the visible text between its first and last character.
  const fragments = '基本概念，然后\n的进展。这一\n了多行源码';
  assert.equal(zh(fragments, 3, 4).error, 'notfound', 'the fragments alone are not continuous in the source');
  const continuous = '基本概念，然后讨论相关工作的进展。这一段落跨越了多行源码';
  const r = zh(continuous, 3, 4);
  assert.equal(quoteOf(r), '**基本概念**，然后讨论[相关工作](docs/rel.md)的进展。这一段落\n跨越了多行源码');
  assert.deepEqual([r.startLine, r.endLine], [3, 4]);
});

test('a box across two paragraphs: Code runs across the paragraph break', () => {
  const r = zh('相关工作的进展。这一段落跨越了多行源码，并且包含一些较长的句子，用于测试框选。第二段从这里开始', 3, 6);
  assert.equal(quoteOf(r), '[相关工作](docs/rel.md)的进展。这一段落\n跨越了多行源码，并且包含一些较长的句子，用于测试框选。\n\n第二段从这里开始');
  assert.deepEqual([r.startLine, r.endLine], [3, 6]);
  // Starting on the inline formula: it joins the quote.
  assert.equal(quoteOf(zh('公式和更多', 6, 6, { opaqueAtStart: true })), '$x^2$ 公式和更多');
});

test('a phrase repeated in one line is located by the start\'s position, not reported as ambiguous', () => {
  const lines = ['Intro', '', 'the cat and **the cat** sat; the cat left.'];
  const b = (quote, letters) => buildMarkdownQuote({ file: 'r.md', lines, from: 3, to: 3, quote, startAt: { line: 3, letters } });
  const quoted = (r) => r.texSource.text.slice(r.texSource.qs, r.texSource.qe);
  const at = (r) => r.texSource.qs - r.texSource.text.indexOf(lines[2]);
  assert.equal(buildMarkdownQuote({ file: 'r.md', lines, from: 3, to: 3, quote: 'the cat' }).error, 'ambiguous', 'without a position');
  // "thecat" occurrences start after 0, 9 and 18 visible letters of the block.
  let r = b('the cat', 0);
  assert.equal(quoted(r), 'the cat');
  assert.equal(at(r), 0);
  r = b('the cat', 9);
  assert.equal(quoted(r), '**the cat**');
  r = b('the cat', 18);
  assert.equal(quoted(r), 'the cat');
  assert.equal(at(r), lines[2].lastIndexOf('the cat'));
  // A position counted from another block (a heading above): still in the box's blocks.
  r = buildMarkdownQuote({ file: 'r.md', lines, from: 1, to: 3, quote: 'the cat left', startAt: { line: 3, letters: 18 } });
  assert.equal(quoted(r), 'the cat left');
  // The text at the position differs: the search decides; found once, it is used.
  assert.equal(quoted(b('cat left', 3)), 'cat left');
  // Found more than once by the search: Code is off.
  assert.equal(b('the cat', 5).error, 'ambiguous');
  assert.equal(b('the dog', 0).error, 'notfound');
});
