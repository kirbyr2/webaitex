// A Note follows the code it quotes (0.4.0 §7): shared/notefollow.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { followEdit, snapshotStart } from '../shared/notefollow.js';
import { sentText, sentRange } from '../shared/texquote.js';

const FILE = 'main.tex';
const SRC = ['\\section{Intro}', 'Alpha beta gamma delta.', 'Epsilon zeta eta.', 'Theta iota.', 'End.'].join('\n');

/** A rectangle Note quoting "beta gamma" (stored lines 1–4). */
function note(extra = {}) {
  const text = SRC.split('\n').slice(0, 4).join('\n');
  const qs = text.indexOf('beta');
  const qe = qs + 'beta gamma'.length;
  return { type: 'note', kind: 'rect', page: 1, rect: { x: 10, y: 20, w: 100, h: 30 }, doc: 'paper:main.tex', texSource: { file: FILE, line: 1, text, qs, qe }, texRange: null, source: { file: FILE, startLine: 2, endLine: 2 }, ...extra };
}
/** Apply `spec` to the file and the Note; the Note after it (merged patch) and the new document. */
function apply(n, spec, doc0 = EditorState.create({ doc: SRC })) {
  const tr = doc0.update({ changes: spec });
  const p = followEdit(n, FILE, tr.changes, tr.startState.doc, tr.state.doc, 7);
  return { n: p ? { ...n, ...p } : n, patch: p, state: tr.state };
}
const at = (s, str) => s.indexOf(str);

test('text typed at either end of the quote belongs to it; inside, it changes what is sent', () => {
  const n0 = note();
  let r = apply(n0, { from: at(SRC, 'beta'), insert: 'new ' });
  assert.equal(sentText(r.n), 'new beta gamma');
  assert.equal(r.patch.codeEdited, true);
  assert.equal(r.patch.editedVersion, 7);
  r = apply(n0, { from: at(SRC, 'beta gamma') + 10, insert: ' more' });
  assert.equal(sentText(r.n), 'beta gamma more');
  r = apply(n0, { from: at(SRC, 'gamma'), to: at(SRC, 'gamma') + 5, insert: 'GAMMA' });
  assert.equal(sentText(r.n), 'beta GAMMA');
  assert.equal(snapshotStart(r.state.doc, r.n.texSource), 0, 'the snapshot matches the new document');
});

test('an edit elsewhere moves the quote without marking it edited; lines shift', () => {
  const n0 = note();
  const r = apply(n0, { from: 0, insert: '% a comment\n% another\n' });
  assert.equal(sentText(r.n), 'beta gamma');
  assert.equal(r.n.texSource.line, 1, 'the stored text starts at the inserted lines (whole lines around the quote)');
  assert.equal(r.n.source.startLine, 4);
  assert.equal(r.patch.codeEdited, undefined);
  assert.equal(apply(n0, { from: SRC.length, insert: '\nMore.' }).patch, null, 'a change after the stored lines: nothing to do');
});

test('a handle-adjusted range follows too', () => {
  const text = note().texSource.text;
  const n0 = note({ texRange: [text.indexOf('gamma'), text.indexOf('gamma') + 5] });
  const r = apply(n0, { from: at(SRC, 'Alpha'), insert: 'Zero ' });
  assert.equal(sentText(r.n), 'gamma');
  assert.deepEqual(sentRange(r.n), r.n.texRange);
});

test('the whole quote deleted: a point Note at that place, "(The quoted text was deleted)"', () => {
  const n0 = note();
  const from = at(SRC, 'beta gamma');
  const r = apply(n0, { from, to: from + 'beta gamma '.length });
  assert.equal(r.n.kind, 'point');
  assert.equal(r.n.quoteDeleted, true);
  assert.equal(r.n.texSource, null);
  assert.deepEqual({ line: r.n.texPoint.line, column: r.n.texPoint.column, text: r.n.texPoint.text }, { line: 2, column: 6, text: 'Alpha delta.' });
  assert.equal(r.n.codeEdited, true);
  // The point Note follows later edits on its line.
  const r2 = apply(r.n, { from: 0, insert: '\n' }, r.state);
  assert.equal(r2.n.texPoint.line, 3);
  assert.equal(r2.n.texPoint.column, 6);
});

test('a snapshot that no longer matches the document is left alone', () => {
  const n0 = note({ texSource: { ...note().texSource, text: 'something else' } });
  assert.equal(apply(n0, { from: 0, insert: 'x' }).patch, null);
});
