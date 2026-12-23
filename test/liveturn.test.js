// The running turn joined to the history (update38 §16): nothing twice, nothing lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newTurn, addToTurn, turnSnapshot, joinTurn, withSnapshot, turnPart } from '../shared/liveturn.js';

const user = (text, seq, extra = {}) => ({ id: `h${seq ?? text}`, role: 'user', text, ...(seq != null ? { seq } : {}), ...extra });
const reply = (items, seq, extra = {}) => ({ id: `r${seq ?? items[0][0]}`, role: 'assistant', items: items.map(([id, text]) => ({ id, kind: 'assistant', text })), ...(seq != null ? { seq } : {}), ...extra });
const show = (msgs) => msgs.map((m) => (m.role === 'user' ? `> ${m.text}` : m.items.map((i) => i.text).join('|')));

const past = [user('one', 0), reply([['a', 'A']], 1)];

test('the history has none, the message, or part of the running turn: each message once, in order', () => {
  const turn = [user('two', null), reply([['b', 'B'], ['c', 'C so f']], null, { live: true })];
  const want = ['> one', 'A', '> two', 'B|C so f'];
  assert.deepEqual(show(joinTurn(past, turn)), want);
  assert.deepEqual(show(joinTurn([...past, user('two', 2)], turn)), want);
  const joined = joinTurn([...past, user('two', 2), reply([['b', 'B']], 3)], turn);
  assert.deepEqual(show(joined), want);
  // Again, with what the join left: the same.
  assert.deepEqual(show(joinTurn([...past, user('two', 2), reply([['b', 'B']], 3)], turnPart(joined))), want);
  assert.equal(joined[2].seq, 2, 'the history\'s message');
});

test('a batch that begins inside the turn, other ids, and a message the history words differently', () => {
  const turn = [user('two', null), reply([['b', 'B'], ['c', 'C']], null)];
  assert.deepEqual(show(joinTurn([reply([['b', 'B']], 3)], turn)), ['> two', 'B|C']);
  assert.deepEqual(show(joinTurn([...past, user('two (in full)', 2), reply([['x9', 'B']], 3)], turn)), ['> one', 'A', '> two (in full)', 'B|C']);
  // One history message for the whole turn, the live part only its end.
  assert.deepEqual(show(joinTurn([user('two', 2), reply([['b', 'B'], ['c', 'C'], ['d', 'D']], 3)], [reply([['d', 'D'], ['e', 'E']], null)])), ['> two', 'B|C', 'D|E']);
});

test('the same words sent before are not taken for the running turn\'s message', () => {
  const old = [user('go on', 0, { at: '2026-01-01T00:00:00Z' }), reply([['a', 'A']], 1)];
  const turn = [user('go on', null), reply([['b', 'B']], null)];
  assert.deepEqual(show(joinTurn(old, turn, { after: 2 })), ['> go on', 'A', '> go on', 'B']);
  assert.deepEqual(show(joinTurn(old, [{ ...turn[0], fromServer: true, at: '2026-01-02T00:00:00Z' }, turn[1]])), ['> go on', 'A', '> go on', 'B']);
  // Two turns running into each other, the second not recorded yet.
  const both = [...turn, user('go on', null), reply([['c', 'C']], null)];
  assert.deepEqual(show(joinTurn([...old, user('go on', 2), reply([['b', 'B']], 3)], both, { after: 2 })), ['> go on', 'A', '> go on', 'B', '> go on', 'C']);
});

test('the server\'s record: pieces of text, items, steered messages; the latest part of a long turn; gaps in a page are filled', () => {
  const t = newTurn({ id: 't1', parts: [{ type: 'text', text: 'two' }] });
  for (const ev of [{ type: 'text_delta', itemId: 'b', text: 'B' }, { type: 'text_delta', itemId: 'b', text: 'ee' }, { type: 'item', item: { id: 'b', kind: 'assistant', text: 'Bee' } }, { type: 'user_message', text: 'also', mode: 'active' }, { type: 'text_delta', itemId: 'c', text: 'Ce' }, { type: 'goal' }]) addToTurn(t, ev);
  const snap = turnSnapshot(t);
  assert.deepEqual(show(snap.messages), ['> two', 'Bee', '> also', 'Ce']);
  assert.equal(snap.messages[3].items[0].streaming, true);
  // A page that missed a piece, its own message with its images kept.
  const mine = [...past, { ...user('two', null), images: ['x'] }, reply([['b', 'B']], null, { live: true })];
  const now = withSnapshot(mine, snap);
  assert.deepEqual(show(now), ['> one', 'A', '> two', 'Bee', '> also', 'Ce']);
  assert.deepEqual(now[2].images, ['x']);
  assert.equal(now[5].live, true);
  // A message sent but not taken yet stays last.
  assert.deepEqual(show(withSnapshot([...mine, user('three', null, { pending: true })], snap)).at(-1), '> three');
  for (let i = 0; i < 50; i += 1) addToTurn(t, { type: 'item', item: { id: `i${i}`, kind: 'assistant', text: `${i} ${'x'.repeat(100)}` } });
  const cut = turnSnapshot(t, 2000);
  assert.equal(cut.truncated, true);
  assert.equal(cut.messages.at(-1).items.at(-1).id, 'i49');
  assert.ok(JSON.stringify(cut).length < 4000);
});
