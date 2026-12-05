// The count of changes to review on a paper tab's changes button (Markdown
// tabs: test/e2e.test.js, from an agent's change to the number on the button).
import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingCount } from '../web/reviews.js';

const round = (status, items, finishedAt = 1) => ({ status, finishedAt, items: items.map((s, i) => ({ id: `i${i}`, status: s })) });

test('a ready round counts its pending items; nothing without pending changes', () => {
  assert.equal(pendingCount(round('ready', ['pending', 'accepted', 'pending'])), 2);
  assert.equal(pendingCount(round('ready', ['accepted', 'rejected'])), 0);
  assert.equal(pendingCount(round('awaiting-build', ['pending'])), 0);
  assert.equal(pendingCount(null), 0);
});
