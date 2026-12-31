// Phones (update29): pinching zooms only the PDF, around the fingers' midpoint;
// the page keeps its size and takes the area above the keyboard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pinchAt, pinchTransform, zoomed, MIN_ZOOM, MAX_ZOOM } from '../web/pdf/pinch.js';
import { viewportContent, visibleBox, pinchAllowedAt } from '../web/mobile/viewport.js';

test('a pinch zooms by the fingers\' spread, in the toolbar\'s range, around their midpoint', () => {
  const start = [{ x: 100, y: 200 }, { x: 200, y: 200 }];
  const out = pinchAt(start, [{ x: 50, y: 200 }, { x: 250, y: 200 }], 1);
  assert.equal(out.next, 2);
  assert.equal(out.k, 2);
  assert.deepEqual([out.dx, out.dy], [0, 0]);
  assert.ok(zoomed(out));
  const tf = pinchTransform(out, { left: 0, top: 100 });
  assert.equal(tf.origin, '150px 100px');
  assert.equal(tf.transform, 'translate(0px, 0px) scale(2)');
  assert.equal(pinchAt(start, [{ x: 0, y: 200 }, { x: 10000, y: 200 }], 1).next, MAX_ZOOM);
  assert.equal(pinchAt(start, [{ x: 149, y: 200 }, { x: 150, y: 200 }], 1).next, MIN_ZOOM);
  const pan = pinchAt(start, [{ x: 100, y: 260 }, { x: 200, y: 260 }], 1.5);
  assert.equal(zoomed(pan), false, 'two fingers moved together: a scroll');
  assert.deepEqual([pan.dx, pan.dy], [0, 60]);
});

test('the page never zooms on phones; the interface takes the area above the keyboard', () => {
  assert.match(viewportContent(true), /maximum-scale=1/);
  assert.match(viewportContent(true), /user-scalable=no/);
  assert.match(viewportContent(true), /interactive-widget=resizes-content/);
  assert.equal(viewportContent(false), 'width=device-width, initial-scale=1');
  // The reported height, whatever it is: no threshold, no guess about a keyboard.
  assert.deepEqual(visibleBox({ innerHeight: 800, vvHeight: 800, vvTop: 0 }), { height: 800, top: 0 });
  assert.deepEqual(visibleBox({ innerHeight: 800, vvHeight: 760.4, vvTop: 0 }), { height: 760, top: 0 });
  assert.deepEqual(visibleBox({ innerHeight: 800, vvHeight: 420.4, vvTop: 130 }), { height: 420, top: 130 });
  assert.deepEqual(visibleBox({ innerHeight: 800 }), { height: 800, top: 0 });
  const at = (cls) => ({ closest: (sel) => (sel.split(', ').includes(cls) ? {} : null) });
  assert.deepEqual(['.pdf-scroll', '.md-scroll', '.messages', '.toolbar'].map((c) => pinchAllowedAt(at(c))), [true, true, false, false]);
});
