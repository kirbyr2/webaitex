// Every Note keeps its mark (update29): numbers at the same height are offset.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markerStacks } from '../web/notemarks.js';

test('numbers at about the same height are offset one after another; others stay in place', () => {
  const s = markerStacks([{ id: 'a', y: 100 }, { id: 'b', y: 108 }, { id: 'c', y: 300 }, { id: 'd', y: 104 }]);
  assert.equal(s.get('a'), 0);
  assert.equal(s.get('d'), 1);
  assert.equal(s.get('b'), 2);
  assert.equal(s.get('c'), 0);
});
