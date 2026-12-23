// What the chat folds by default (update37, web/chatfold.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldReasoning, foldNotes, noteCounts } from '../web/chatfold.js';

const r = (id, text = 'x') => ({ id, kind: 'reasoning', text });
const visible = (it) => it.kind !== 'tool' || it.status === 'running';

test('thoughts with only hidden tool calls between them are one group; anything shown between starts another', () => {
  const g = foldReasoning([r('a'), { id: 't', kind: 'tool', status: 'completed' }, r('b'), r('blank', ' '), { id: 'p', kind: 'assistant', text: 'hi' }, r('c'), { id: 'u', kind: 'tool', status: 'running' }, r('d')], visible);
  assert.deepEqual(g.map((x) => (x.reasoning ? x.reasoning.map((i) => i.id) : x.item.id)), [['a', 'b'], 'p', ['c'], 'u', ['d']]);
});

test('automatic answers in a row are one group per mode; errors and messages are never folded', () => {
  const n = (id, decision = 'allow', mode = 'allowAll') => ({ note: { id, type: 'auto_answer', decision, mode } });
  const err = { note: { id: 'e', type: 'permission_error' } };
  const msg = { msg: { id: 'm' } };
  const out = foldNotes([n('1'), n('2', 'deny'), n('3'), err, n('4'), msg, n('5'), n('6', 'deny', 'denyAll')]);
  assert.deepEqual(out.map((x) => (x.notes ? x.notes.map((y) => y.id) : (x.note || x.msg).id)), [['1', '2', '3'], 'e', '4', 'm', '5', '6']);
  assert.deepEqual(noteCounts(out[0].notes), { allowed: 2, denied: 1 });
});
