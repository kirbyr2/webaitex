// The file tree's drop target (update29): which folder receives the drop,
// and why a drop isn't possible.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropVerdict, canMoveInto, topLevel, dropTargetOf, dropLabelTop, edgeScrollSpeed, LABEL_H, LABEL_GAP } from '../web/treedrop.js';

test('a drop into a folder, or why not: already there, or into itself', () => {
  assert.deepEqual(dropVerdict('docs', ['a.md']), { ok: true, reason: null }, 'a root file onto docs/');
  assert.deepEqual(dropVerdict('docs', ['docs/sub']), { ok: false, reason: 'already' }, 'a subfolder onto its own parent');
  assert.deepEqual(dropVerdict('docs/sub/deep', ['docs/sub']), { ok: false, reason: 'itself' }, 'a folder into its subfolder');
  assert.deepEqual(dropVerdict('docs/sub', ['docs/sub']), { ok: false, reason: 'itself' });
  assert.deepEqual(dropVerdict('.', ['docs/a.md']), { ok: true, reason: null }, 'onto the root');
  assert.deepEqual(dropVerdict('.', ['a.md', 'b.md']), { ok: false, reason: 'already' });
  assert.deepEqual(dropVerdict('docs', ['docs/a.md', 'b.md']), { ok: true, reason: null }, 'some are elsewhere: they move');
  assert.equal(canMoveInto('docs', []), false);
  assert.deepEqual(topLevel(['docs', 'docs/a.md', 'b.md']), ['docs', 'b.md']);
});

test('the folder under the pointer: a folder row is that folder, a file the folder around it, else the root', () => {
  // A minimal stand-in for DOM elements: closest() over a chain of parents.
  const node = (attrs, parent = null) => ({
    attrs, parent,
    get dataset() { return attrs.dataset || {}; },
    closest(sel) {
      for (let n = this; n; n = n.parent) {
        if (sel === '[data-dir-box]' && n.attrs.dataset && n.attrs.dataset.dirBox) return n;
        if (sel === '.tree-row[data-path]' && n.attrs.row && n.attrs.dataset && n.attrs.dataset.path) return n;
      }
      return null;
    },
  });
  const tree = node({});
  const docs = node({ dataset: { dirBox: 'docs' } }, tree);
  const docsRow = node({ row: true, dataset: { path: 'docs', dir: 'yes' } }, docs);
  const sub = node({ dataset: { dirBox: 'docs/sub' } }, docs);
  const subRow = node({ row: true, dataset: { path: 'docs/sub', dir: 'yes' } }, sub);
  const fileInDocs = node({ row: true, dataset: { path: 'docs/x.md' } }, docs);
  const rootFile = node({ row: true, dataset: { path: 'a.md' } }, tree);
  assert.equal(dropTargetOf(docsRow), 'docs');
  assert.equal(dropTargetOf(subRow), 'docs/sub');
  assert.equal(dropTargetOf(fileInDocs), 'docs');
  assert.equal(dropTargetOf(rootFile), '.');
  assert.equal(dropTargetOf(tree), '.', 'the tree\'s empty space');
});

test('the hint stays in sight: at the box top, else the top of the visible tree, never past the box bottom (update30)', () => {
  assert.equal(dropLabelTop({ top: 100, height: 400, scrollTop: 0 }), 100 + LABEL_GAP, 'box top visible');
  assert.equal(dropLabelTop({ top: 0, height: 2000, scrollTop: 700 }), 700 + LABEL_GAP, 'root scrolled: the top of the viewport');
  assert.equal(dropLabelTop({ top: 100, height: 120, scrollTop: 300 }), 100 + 120 - LABEL_H - LABEL_GAP, 'kept inside the box');
});

test('auto-scroll near the edges, faster closer to them, none in the middle (update30)', () => {
  assert.equal(edgeScrollSpeed(300, 0, 600), 0);
  assert.ok(edgeScrollSpeed(2, 0, 600) < 0 && edgeScrollSpeed(2, 0, 600) < edgeScrollSpeed(25, 0, 600));
  assert.ok(edgeScrollSpeed(598, 0, 600) > 0 && edgeScrollSpeed(598, 0, 600) > edgeScrollSpeed(575, 0, 600));
});
