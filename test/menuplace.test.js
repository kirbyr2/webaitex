// Menu placement (web/menuplace.js): native-like flipping, shifting only when
// neither direction fits, element anchoring and the visible viewport.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeMenu } from '../web/menuplace.js';

const view = { x: 0, y: 0, width: 800, height: 600 };
const size = { width: 200, height: 300 };

test('opens down and to the right of the pointer', () => {
  assert.deepEqual(placeMenu({ x: 100, y: 100 }, size, view), { left: 100, top: 100, maxHeight: 592 });
});

test('flips up near the bottom and left near the right edge, keeping the pointer at a corner', () => {
  const p = placeMenu({ x: 700, y: 500 }, size, view);
  assert.equal(p.left, 500); // right edge at the pointer
  assert.equal(p.top, 200); // bottom edge at the pointer
});

test('each corner of the window keeps the whole menu visible', () => {
  for (const [x, y] of [[1, 1], [799, 1], [1, 599], [799, 599]]) {
    const p = placeMenu({ x, y }, size, view);
    assert.ok(p.left >= 0 && p.left + size.width <= 800, `x ${x}`);
    assert.ok(p.top >= 0 && p.top + size.height <= 600, `y ${y}`);
  }
});

test('shifts with a margin only when it fits in neither direction', () => {
  const short = { x: 0, y: 0, width: 800, height: 400 };
  const p = placeMenu({ x: 100, y: 200 }, { width: 200, height: 350 }, short);
  assert.equal(p.top, 400 - 4 - 350);
});

test('a menu taller than the window keeps its top margin and scrolls', () => {
  const p = placeMenu({ x: 10, y: 300 }, { width: 200, height: 2000 }, view);
  assert.equal(p.top, 4);
  assert.equal(p.maxHeight, 592);
});

test('anchored to a button: below it, above it near the bottom, right-aligned near the right edge', () => {
  assert.deepEqual(placeMenu({ rect: { left: 50, top: 20, right: 90, bottom: 40 } }, size, view).top, 40);
  const up = placeMenu({ rect: { left: 50, top: 500, right: 90, bottom: 520 } }, size, view);
  assert.equal(up.top, 200);
  const right = placeMenu({ rect: { left: 700, top: 20, right: 780, bottom: 40 } }, size, view);
  assert.equal(right.left, 580);
});

test('uses the visible viewport (on-screen keyboard, scrolled visual viewport)', () => {
  const vv = { x: 0, y: 100, width: 400, height: 300 };
  const p = placeMenu({ x: 50, y: 380 }, { width: 150, height: 200 }, vv);
  assert.equal(p.top, 180);
  assert.ok(p.top >= 100 && p.top + 200 <= 400);
});
