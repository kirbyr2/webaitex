// PDF margin drags give way to Note gestures (update29): in Text Note and
// Rectangle Note modes the hit area is smaller and never enters the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edgeHit } from '../web/pdf/edgehit.js';

const page = { left: 100, right: 500, top: 1000, bottom: 1600 };

test('Pointer mode: the gap and 4 px into the page', () => {
  assert.equal(edgeHit(page, 300, 1003), 'top', 'the first line of the page');
  assert.equal(edgeHit(page, 300, 996), 'top', 'in the gap');
  assert.equal(edgeHit(page, 300, 1598), 'bottom');
  assert.equal(edgeHit(page, 102, 1300), 'left');
  assert.equal(edgeHit(page, 300, 1300), null, 'inside the page');
  assert.equal(edgeHit(page, 300, 900), undefined, 'not near this page');
});

test('Text Note and Rectangle Note modes: about 2 px around the line in the gap, 3 px outside the sides', () => {
  const o = { narrow: true, gap: 12 };
  assert.equal(edgeHit(page, 300, 994, o), 'top', 'on the line in the middle of the gap');
  assert.equal(edgeHit(page, 300, 996, o), 'top');
  assert.equal(edgeHit(page, 300, 998, o), null, 'the gap just above the page');
  assert.equal(edgeHit(page, 300, 1003, o), null, 'the first line of the page is a Note');
  assert.equal(edgeHit(page, 300, 1606, o), 'bottom');
  assert.equal(edgeHit(page, 98, 1300, o), 'left', 'just outside the side');
  assert.equal(edgeHit(page, 102, 1300, o), null, 'inside the page');
  assert.equal(edgeHit(page, 503, 1300, o), 'right');
  assert.equal(edgeHit(page, 300, 1300, { ...o, sides: false }), null);
});
