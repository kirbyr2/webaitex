// The chat's navigation rail (update31): counted by prompt, lengths by the replies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { railTurns, turnLayout, turnAt, railMarks, isDense, currentEntry, positionOf, MIN_TURN_PX, MIN_GAP } from '../web/chatrail.js';
import { messageWeight, textLines, IMAGE_LINES } from '../shared/chatweight.js';

test('a message weighs about the lines it shows: text by length, one line per tool, an image a fixed number, at least one', () => {
  assert.equal(textLines(''), 0);
  assert.equal(textLines('x'.repeat(140)), 2);
  assert.equal(messageWeight({ role: 'user', text: 'hi' }), 1);
  assert.equal(messageWeight({ role: 'user', text: '', parts: [{ type: 'text', text: 'a\nb\nc' }, { type: 'image' }] }), 3 + IMAGE_LINES);
  assert.equal(messageWeight({ role: 'assistant', items: [{ kind: 'tool', detail: 'x'.repeat(5000), output: 'y'.repeat(9000) }, { kind: 'tool' }] }), 2, 'collapsed tools: a line each');
  assert.equal(messageWeight({ role: 'assistant', items: [{ kind: 'assistant', text: 'x'.repeat(700) }, { kind: 'image' }] }), 10 + IMAGE_LINES);
  assert.equal(messageWeight({ role: 'assistant', items: [] }), 1);
});

test('a turn\'s share follows its weight, at least 4 px each; equal lengths when the rail is too short', () => {
  const turns = [{ seq: 0, ws: [1, 1] }, { seq: 2, ws: [1, 97] }, { seq: 4, ws: [1, 1] }];
  const l = turnLayout(turns, 412);
  assert.equal(l.length, 3);
  assert.ok(Math.abs(l[0].h - (MIN_TURN_PX + 400 * 2 / 102)) < 1e-9);
  assert.ok(l[1].h > 0.9 * 412, 'the long turn takes most of the rail');
  assert.ok(Math.abs(l[2].top + l[2].h - 412) < 1e-9);
  // Too short for 4 px each: equal.
  const many = Array.from({ length: 200 }, (_, i) => ({ seq: i * 2, ws: [1, i === 5 ? 1000 : 1] }));
  const eq = turnLayout(many, 600);
  assert.ok(eq.every((x) => Math.abs(x.h - 3) < 1e-9));
  // Hovering anywhere along a turn's stretch stands for its prompt; every turn is reachable.
  assert.equal(turnAt(l[1].top + 1, l), 1);
  assert.equal(turnAt(l[1].top + l[1].h - 0.5, l), 1);
  assert.equal(turnAt(-3, l), 0);
  assert.equal(turnAt(999, l), 2);
  const seen = new Set();
  for (let y = 0; y < 600; y += 1) seen.add(turnAt(y, eq));
  assert.equal(seen.size, 200);
});

test('marks at the turns\' starts, at least 8 px apart; dense below 8 px per prompt', () => {
  const turns = Array.from({ length: 100 }, (_, i) => ({ seq: i * 2, ws: [1, 1] }));
  const l = turnLayout(turns, 500);
  const m = railMarks(l);
  assert.ok(m.length < 100 && m.length >= 50);
  assert.ok(m.every((x, k) => k === 0 || x.y - m[k - 1].y >= MIN_GAP));
  assert.equal(m[0].i, 0);
  assert.equal(isDense(100, 500), true);
  assert.equal(isDense(30, 500), false);
  assert.equal(railMarks(turnLayout(turns.slice(0, 30), 500)).length, 30);
});

test('turns: the index, then what was shown since (a user message starts a turn, a reply adds to the last); the index is not changed', () => {
  const index = [{ seq: 0, at: 1, text: 'a', ws: [1, 5] }, { seq: 2, at: 2, text: 'b', ws: [1, 3] }];
  const loaded = [
    { seq: 2, role: 'user', text: 'b' }, { seq: 3, role: 'assistant', items: [{ kind: 'tool' }] },
    { role: 'assistant', items: [{ kind: 'assistant', text: 'x'.repeat(140) }] },
    { role: 'user', id: 'live1', text: 'new question\nsecond line\nthird' },
    { role: 'assistant', items: [{ kind: 'tool' }, { kind: 'tool' }] },
  ];
  const t = railTurns(index, 4, loaded);
  assert.equal(t.length, 3);
  assert.deepEqual(t[1].ws, [1, 3, 2], 'the live reply adds to its turn');
  assert.deepEqual(index[1].ws, [1, 3], 'the index is kept as it was');
  assert.deepEqual([t[2].seq, t[2].id, t[2].text, t[2].ws], [null, 'live1', 'new question\nsecond line', [3, 2]]);
  // Live messages the index already covers (it was refreshed while they were shown) are not counted twice.
  const again = railTurns([...index, { seq: 4, text: 'c', ws: [1, 2] }], 7, [{ seq: 3, role: 'assistant', items: [] }, { role: 'assistant', items: [] }, { role: 'user', text: 'c' }, { role: 'assistant', items: [] }]);
  assert.equal(again.length, 3);
  assert.deepEqual(again[2].ws, [1, 2]);
});

test('the reading position: the turn of the message at the top of the view, moving down within a long turn', () => {
  const turns = [{ seq: 0, ws: [1, 1] }, { seq: 2, ws: [2, 6, 2] }, { seq: 5, ws: [1, 1] }];
  const l = turnLayout(turns, 412);
  assert.equal(currentEntry(turns, 3), 1);
  const p0 = positionOf(turns, l, 2, 0);
  const p1 = positionOf(turns, l, 3, 0);
  const p2 = positionOf(turns, l, 3, 0.5);
  const p3 = positionOf(turns, l, 4, 1);
  assert.equal(p0.i, 1);
  assert.equal(p0.y, l[1].top);
  assert.ok(p0.y < p1.y && p1.y < p2.y && p2.y < p3.y);
  assert.ok(Math.abs(p3.y - (l[1].top + l[1].h)) < 1e-9);
  assert.equal(positionOf(turns, l, null), null);
});
