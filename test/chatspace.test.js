// The chat's scroll bar stands for the whole conversation (update29).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spaceOf, seqAtOffset, heightOf, viewPlace, measuredOf, FALLBACK_PX } from '../web/chatspace.js';

test('the space of messages not loaded: measured heights first, then the server\'s estimates', () => {
  const est = [100, 200, 300, 400];
  const measured = measuredOf('claude:t1');
  assert.equal(spaceOf(0, 4, est, measured), 1000);
  measured.set(1, 50);
  assert.equal(spaceOf(0, 4, est, measured), 850, 'a measured height replaces the estimate');
  assert.equal(measuredOf('claude:t1').get(1), 50, 'remembered per conversation');
  assert.equal(heightOf(9, est, measured), FALLBACK_PX, 'a message the estimates don\'t cover yet');
  assert.deepEqual(seqAtOffset(0, 4, est, measured), { seq: 0, into: 0 });
  assert.deepEqual(seqAtOffset(120, 4, est, measured), { seq: 1, into: 20 });
  assert.deepEqual(seqAtOffset(5000, 4, est, measured), { seq: 3, into: 0 });
});

test('where the view is: near the placeholders loads the next batch, deep inside them the batch around the place', () => {
  const base = { loadedTop: 5000, loadedBottom: 8000, margin: 600, hasTop: true, hasBottom: true };
  assert.equal(viewPlace({ ...base, top: 6000, bottom: 6600 }), 'in');
  assert.equal(viewPlace({ ...base, top: 5200, bottom: 5800 }), 'near-top');
  assert.equal(viewPlace({ ...base, top: 4000, bottom: 4600 }), 'near-top', 'placeholders on screen but within a screen of the loaded part');
  assert.equal(viewPlace({ ...base, top: 0, bottom: 600 }), 'deep-top');
  assert.equal(viewPlace({ ...base, top: 7600, bottom: 8200 }), 'near-bottom');
  assert.equal(viewPlace({ ...base, top: 9000, bottom: 9600 }), 'deep-bottom');
  assert.equal(viewPlace({ ...base, hasTop: false, top: 0, bottom: 600 }), 'in', 'the start of the conversation is loaded');
});
