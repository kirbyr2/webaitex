// The chat's navigation rail (update30).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markCount, railMarks, indexAt, markOf, railEntries, currentEntry } from '../web/chatrail.js';

test('at most 50 marks, at least 8 px apart: a 300 px rail shows at most 37; each mark an equal run beyond', () => {
  assert.equal(markCount(30, 600), 30, 'one mark each');
  assert.equal(markCount(100, 600), 50);
  assert.equal(markCount(1000, 600), 50);
  assert.equal(markCount(100, 300), 37);
  const m = railMarks(100, 600);
  assert.equal(m.length, 50);
  assert.ok(m.every((x) => x.to - x.from === 2), '100 messages: 2 each');
  assert.ok(m.every((x, i) => i === 0 || x.y - m[i - 1].y >= 8));
  assert.ok(railMarks(1000, 600).every((x) => x.to - x.from === 20), '1,000: 20 each');
});

test('the pointer maps to one exact message, every message reachable; its mark', () => {
  const n = 1000; const px = 500;
  const seen = new Set();
  for (let y = 0; y < px; y += 0.25) seen.add(indexAt(y, n, px));
  assert.equal(seen.size, n, 'scrubbing reaches every message');
  assert.equal(indexAt(-5, n, px), 0);
  assert.equal(indexAt(px + 5, n, px), n - 1);
  assert.equal(markOf(0, n, px), 0);
  assert.equal(markOf(n - 1, n, px), 49);
});

test('entries: the index, then user messages sent since; the turn being read', () => {
  const index = [{ seq: 0, at: 1, text: 'a' }, { seq: 4, at: 2, text: 'b' }, { seq: 9, at: 3, text: 'c' }];
  const loaded = [{ seq: 9, role: 'user', text: 'c' }, { seq: 10, role: 'assistant' }, { id: 'live1', role: 'user', text: 'new one\nsecond\nthird' }];
  const e = railEntries(index, loaded);
  assert.equal(e.length, 4);
  assert.deepEqual(e[3], { seq: null, id: 'live1', at: null, text: 'new one\nsecond' });
  assert.equal(currentEntry(e, 5), 1);
  assert.equal(currentEntry(e, 0), 0);
  assert.equal(currentEntry(e, 12), 2);
});
