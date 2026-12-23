import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textDiff, applyHunks, invertHunks, hunksMeet, rebaseSteps } from '../server/textdiff.js';

test('a change runs both ways, whatever the texts', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const line = () => ['alpha', 'beta', '', 'gamma delta', '中文', '\\begin{x}'][rnd(6)];
  for (let k = 0; k < 3000; k += 1) {
    const a = Array.from({ length: rnd(12) }, line);
    const b = a.slice();
    for (let e = rnd(5); e > 0; e -= 1) { const i = rnd(b.length + 1); if (rnd(2)) b.splice(i, rnd(3)); else b.splice(i, 0, line() + rnd(3)); }
    const [x, y] = [a.join('\n'), b.join('\n')];
    const h = textDiff(x, y);
    assert.equal(applyHunks(x, h), y);
    assert.equal(applyHunks(y, invertHunks(h)), x);
  }
});

test('edits far apart are separate hunks; a text that is not the one they were made for is refused', () => {
  const a = Array.from({ length: 50 }, (_, i) => `line ${i}`).join('\n');
  const b = a.replace('line 3\n', 'line three\n').replace('line 40\n', '');
  const h = textDiff(a, b);
  assert.equal(h.length, 2);
  assert.equal(applyHunks(a.replace('line 40', 'line forty'), h), null);
});

test('independent edits of both sides are kept; edits that meet are a conflict', () => {
  const base = 'one\ntwo\nthree\nfour\n';
  const theirs = textDiff(base, 'ONE\ntwo\nthree\nfour\nfive\n');
  const s1 = textDiff(base, 'one\ntwo\nthree x\nfour\n');
  const s2 = textDiff('one\ntwo\nthree x\nfour\n', 'one\nTwo\nthree x\nfour\n');
  const moved = rebaseSteps([s1, s2], theirs);
  assert.equal(moved.reduce(applyHunks, applyHunks(base, theirs)), 'ONE\nTwo\nthree x\nfour\nfive\n');
  assert.ok(hunksMeet(textDiff(base, 'oNe\ntwo\nthree\nfour\n'), theirs));
  assert.equal(rebaseSteps([textDiff(base, 'uno\ntwo\nthree\nfour\n')], theirs), null);
});
