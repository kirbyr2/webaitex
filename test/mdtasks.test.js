// Markdown task lists (web/mdrender.js): a document's checkboxes are rendered
// read-only (the Markdown tab enables them in a writable file), a click
// changes only that item's box in the source, and a chat message's Markdown
// (web/markdown.js) has no checkboxes to click.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdownDocument, toggleTaskAt } from '../web/mdrender.js';
import { renderMarkdown } from '../web/markdown.js';

const apply = (src, c) => (c ? src.slice(0, c.from) + c.insert + src.slice(c.to) : src);

test('a document renders each task box read-only, with its line', () => {
  const html = renderMarkdownDocument('- [ ] a\n- [x] b\n');
  const boxes = html.match(/<input[^>]*>/g);
  assert.equal(boxes.length, 2);
  for (const b of boxes) assert.match(b, /class="md-task" disabled title="Read-only"/);
  assert.match(boxes[1], /checked/);
  assert.match(html, /<li data-line="1"[^>]*><input/);
  assert.match(html, /<li data-line="2"[^>]*><input/);
});

test('a click ticks or unticks only that item', () => {
  const src = '# List\n\n- [ ] a\n- [x] b\n* [X] c\n1. [ ] d\n> - [ ] e\n  - [ ] [ ] f\n';
  assert.equal(apply(src, toggleTaskAt(src, 3)), src.replace('- [ ] a', '- [x] a'));
  assert.equal(apply(src, toggleTaskAt(src, 4)), src.replace('- [x] b', '- [ ] b'));
  assert.equal(apply(src, toggleTaskAt(src, 5)), src.replace('* [X] c', '* [ ] c'));
  assert.equal(apply(src, toggleTaskAt(src, 6)), src.replace('1. [ ] d', '1. [x] d'));
  assert.equal(apply(src, toggleTaskAt(src, 7)), src.replace('> - [ ] e', '> - [x] e'));
  assert.equal(apply(src, toggleTaskAt(src, 8)), src.replace('  - [ ] [ ] f', '  - [x] [ ] f'));
  assert.equal(toggleTaskAt(src, 1), null, 'not a task');
  assert.equal(toggleTaskAt(src, 99), null, 'no such line');
  // Twice: back as it was.
  const once = apply(src, toggleTaskAt(src, 3));
  assert.equal(apply(once, toggleTaskAt(once, 3)), src);
});

test('a chat message has no checkboxes', () => {
  assert.doesNotMatch(renderMarkdown('- [ ] a\n- [x] b'), /<input/);
});
