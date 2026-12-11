// Sidebar Note card text sizes (update26): web/cardtext.js chooses them in
// fixed steps from the content; web/copypath.js makes Copy path's text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inputFontSize, previewFontSize, INPUT_STEPS, PREVIEW_STEPS } from '../web/cardtext.js';
import { pathsText } from '../web/copypath.js';

// A line of n characters, each as wide as the font size (CJK).
const cjk = (n) => (size) => n * size;

test('the question field shrinks before it wraps', () => {
  assert.deepEqual(INPUT_STEPS, [15, 14, 13, 12.5]);
  const avail = 300; // 20 characters at 15px
  assert.equal(inputFontSize(cjk(0), avail, 15), 15, 'empty: the popup\'s size');
  assert.equal(inputFontSize(cjk(20), avail, 15), 15, 'fits exactly');
  assert.equal(inputFontSize(cjk(21), avail, 15), 14, 'past the line: one step down, no wrap');
  assert.equal(inputFontSize(cjk(22), avail, 14), 13);
  assert.equal(inputFontSize(cjk(24), avail, 13), 12.5, '24 × 12.5 = 300');
  assert.equal(inputFontSize(cjk(25), avail, 12.5), 12.5, 'too long at the smallest: it wraps');
  assert.equal(inputFontSize(cjk(40), avail, 15), 12.5, 'a paste steps down as far as needed');
});

test('deleting steps back up only with room to spare', () => {
  const avail = 300;
  // At 12.5 with 23 characters: 13px gives 299px, which fits but leaves less than a character: stays.
  assert.equal(inputFontSize(cjk(23), avail, 12.5), 12.5);
  // 22 characters: 13 → 286 px, 13 px to spare: up to 13; 14 → 308 doesn't fit.
  assert.equal(inputFontSize(cjk(22), avail, 12.5), 13);
  // The boundary doesn't flicker: typing one more character then deleting it returns to the same size.
  let size = 15;
  const seq = [];
  for (const n of [19, 20, 21, 20, 21, 20, 19, 20]) { size = inputFontSize(cjk(n), avail, size); seq.push(size); }
  // 20 characters fit at 15 but, once at 14, step back up only at 19 (285 px: one character to spare).
  assert.deepEqual(seq, [15, 15, 14, 14, 14, 14, 15, 15]);
  // Several steps at once when the field is cleared.
  assert.equal(inputFontSize(cjk(0), avail, 12.5), 15);
  // An unknown current size starts from the largest.
  assert.equal(inputFontSize(cjk(5), avail, 11), 15);
});

test('the quote preview takes the first size at which it fits in three lines', () => {
  assert.deepEqual(PREVIEW_STEPS, { text: [15.5, 14, 13, 12.5], code: [13, 12.5, 12] });
  // n characters wrapped into a 200px line.
  const lines = (n) => (size) => Math.ceil((n * size) / 200);
  assert.equal(previewFontSize(lines(5)), 15.5, 'a few words: large');
  assert.equal(previewFontSize(lines(40)), 14, '40 × 15.5 needs 4 lines, 40 × 14 three');
  assert.equal(previewFontSize(lines(46)), 13);
  assert.equal(previewFontSize(lines(400)), 12.5, 'a long passage: the smallest, scrolling');
  assert.equal(previewFontSize(lines(400), PREVIEW_STEPS.code), 12, 'code: monospace steps');
  assert.equal(previewFontSize(lines(10), PREVIEW_STEPS.code), 13);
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
