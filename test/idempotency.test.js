// Repeated writes are recognised by their Idempotency-Key (update29).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyOf, begin, clear } from '../server/idempotency.js';

test('a repeat gets the first response, also while the first still runs; other sessions and large responses run again', async () => {
  clear();
  const req = (k) => ({ headers: k ? { 'idempotency-key': k } : {} });
  assert.equal(keyOf(req(null), 's1'), null, 'no header: no dedupe');
  assert.equal(keyOf(req('bad key!'), 's1'), null);
  const k = keyOf(req('task-abc12345'), 's1');
  const first = begin(k);
  assert.ok(first.finish && !first.repeat);
  const waiting = begin(k);
  assert.ok(waiting.repeat, 'the first still runs: the repeat waits');
  first.finish(200, { ok: true, task: { id: 'task-abc12345' } });
  assert.deepEqual(await waiting.repeat, { status: 200, body: { ok: true, task: { id: 'task-abc12345' } } });
  assert.deepEqual(await begin(k).repeat, { status: 200, body: { ok: true, task: { id: 'task-abc12345' } } }, 'after it finished');
  assert.ok(begin(keyOf(req('task-abc12345'), 's2')).finish, 'another session runs it');
  const big = keyOf(req('upload-12345678'), 's1');
  begin(big).finish(200, { data: 'x'.repeat(70 * 1024) });
  assert.ok(begin(big).finish, 'a large response is not kept: the repeat runs');
  const streamed = keyOf(req('stream-12345678'), 's1');
  const st = begin(streamed);
  const w = begin(streamed);
  st.finish(null);
  assert.equal(await w.repeat, null, 'a response the route wrote itself: the waiting repeat runs');
  const errored = keyOf(req('error-12345678'), 's1');
  begin(errored).finish(409, { error: 'Conflict' });
  assert.deepEqual(await begin(errored).repeat, { status: 409, body: { error: 'Conflict' } });
});

test('keys expire after 10 minutes', async () => {
  clear();
  const k = keyOf({ headers: { 'idempotency-key': 'old-key-1234' } }, 's1');
  begin(k, 1000).finish(200, { a: 1 });
  assert.ok(begin(k, 1000 + 5 * 60_000).repeat);
  assert.ok(begin(k, 1000 + 11 * 60_000).finish, 'expired: runs again');
});
