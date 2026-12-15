// Sidebar Note card states (update29): web/cardtext.js gives the typing and
// compact sizes, which don't follow the content; web/copypath.js makes Copy
// path's text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_STATES, cardState, cardInputHeight } from '../web/cardtext.js';
import { pathsText } from '../web/copypath.js';

test('two fixed states: normal size and taller while typing, smaller than 0.4.4 and compact after', () => {
  const { typing, compact } = CARD_STATES;
  assert.equal(cardState(true), typing);
  assert.equal(cardState(false), compact);
  // Typing: the popup's size (15px), taller areas.
  assert.equal(typing.input, 15);
  assert.ok(typing.inputLines > compact.inputLines && typing.previewLines > compact.previewLines);
  // After: smaller than 0.4.4's smallest steps (question 12.5px; preview 12.5px text, 12px code).
  assert.ok(compact.input < 12.5 && compact.preview < 12.5 && compact.previewCode < 12);
  assert.deepEqual([compact.inputLines, compact.previewLines], [2, 2]);
});

test('the question field\'s height: its content, at most the state\'s lines', () => {
  const line = 21;
  assert.equal(cardInputHeight({ scrollHeight: 30, line, extra: 10, typing: true }), 30, 'a short text: its own height');
  assert.equal(cardInputHeight({ scrollHeight: 400, line, extra: 10, typing: true }), 8 * 21 + 10);
  assert.equal(cardInputHeight({ scrollHeight: 400, line: 17, extra: 10, typing: false }), 2 * 17 + 10);
});

test('copy path text: one path per line, plain, relative or absolute', () => {
  assert.equal(pathsText(['/home/work']), '/home/work');
  assert.equal(pathsText(['/home/work/']), '/home/work', 'no trailing slash');
  assert.equal(pathsText(['/']), '/');
  assert.equal(pathsText(['/a/b.md', '/a/c', '/d']), '/a/b.md\n/a/c\n/d', 'a multi-selection: one per line');
  // The file tree: relative to the repository root, or absolute.
  assert.equal(pathsText(['chapters/intro.tex']), 'chapters/intro.tex');
  assert.equal(pathsText(['chapters/intro.tex'], '/home/work/paper'), '/home/work/paper/chapters/intro.tex');
  assert.equal(pathsText(['chapters/intro.tex', 'figs'], '/home/work/paper/'), '/home/work/paper/chapters/intro.tex\n/home/work/paper/figs');
  assert.equal(pathsText(['chapters', 'main.tex']), 'chapters\nmain.tex');
  assert.equal(pathsText(['x.md'], '/'), '/x.md');
});
