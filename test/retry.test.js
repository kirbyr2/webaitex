// Requests are retried twice on no response or a gateway error (update29).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withRetries, retryable, noticeText, heldNotice, bufferLog, logLine, finalMessage, actionOf, newRequestKey, RETRY_DELAYS_MS, HANG_MS, MIN_SHOW_MS, LOG_MAX } from '../web/retry.js';

const fail = (status, data) => Object.assign(new Error(`HTTP ${status}`), { status, data });

test('only no response and 502 / 503 / 504 are retried; a cancelled upload isn\'t', () => {
  for (const s of [0, 502, 503, 504]) assert.equal(retryable(s), true, String(s));
  for (const s of [400, 401, 404, 409, 500]) assert.equal(retryable(s), false, String(s));
  assert.equal(retryable(0, { aborted: true }), false);
  assert.deepEqual(RETRY_DELAYS_MS, [0, 2000]);
  assert.match(newRequestKey(), /^[\w-]{16,}$/);
});

test('the immediate retry succeeds: one result; other errors fail at once', async () => {
  let n = 0;
  assert.equal(await withRetries(async () => { n += 1; if (n === 1) throw fail(502); return 'ok'; }, { method: 'POST', url: '/api/agents/send' }), 'ok');
  assert.equal(n, 2);
  n = 0;
  await assert.rejects(withRetries(async () => { n += 1; throw fail(500); }), (e) => e.status === 500);
  assert.equal(n, 1, 'a 500 is not retried');
});

test('three failures: two retries about 2 s apart, then the action is cancelled with the reason', async () => {
  let n = 0;
  const t0 = Date.now();
  await assert.rejects(withRetries(async () => { n += 1; throw fail(502); }, { method: 'POST', url: '/api/agents/send' }),
    (e) => e.status === 502 && e.message === finalMessage(actionOf('POST', '/api/agents/send'), 502) && /Send failed: 502 Bad Gateway, the proxy in front of the server couldn’t reach the backend\. Retried 2 times; the action was cancelled\./.test(e.message));
  assert.equal(n, 3);
  assert.ok(Date.now() - t0 >= 1900, `waited ${Date.now() - t0} ms`);
});

test('a send whose task started while waiting counts as sent', async () => {
  let n = 0;
  let started = false;
  const r = await withRetries(async () => { n += 1; started = true; throw fail(0); }, { method: 'POST', url: '/api/agents/send', accepted: () => started });
  assert.deepEqual(r, { accepted: true });
  assert.equal(n, 1);
});

test('the notice: the first retry silent unless it hangs 3 s; a countdown before the second; several requests share it (update30)', () => {
  const now = 10000;
  assert.equal(HANG_MS, 3000);
  assert.equal(noticeText([{ since: now - 1000, status: 502, phase: 'first' }], now), null, 'a first retry under 3 s');
  assert.equal(noticeText([{ since: now - 3000, status: 502, phase: 'first' }], now), 'Connection failed (502 Bad Gateway), retrying for the 1st time…');
  assert.equal(noticeText([{ since: now - 10, status: 0, phase: 'wait', until: now + 1500 }], now), 'Retrying for the 2nd time (2s)');
  assert.equal(noticeText([{ since: now, status: 0, phase: 'second' }], now), 'Retrying for the 2nd time…');
  assert.equal(noticeText([1, 2, 3].map(() => ({ since: now - 800, status: 502, phase: 'wait', until: now + 900 })), now), '3 requests failed to connect, retrying for the 2nd time (1s)');
});

test('a notice stays at least 2 s once shown', () => {
  assert.equal(MIN_SHOW_MS, 2000);
  let st = heldNotice('Retrying', null, 1000);
  assert.deepEqual(st, { text: 'Retrying', shownAt: 1000 });
  st = heldNotice(null, st, 1500);
  assert.equal(st.text, 'Retrying', 'kept within 2 s');
  st = heldNotice(null, st, 3001);
  assert.equal(st.text, null);
});

test('the failure log: one line per failure with its outcome; at most 200 wait for a report', async () => {
  const line = logLine({ at: 0, method: 'POST', path: '/api/agents/send', status: '502', attempt: 1, ms: 12, outcome: 'first retry succeeded', client: 'browser' });
  assert.match(line, /POST \/api\/agents\/send 502 on attempt 1 after 12 ms; first retry succeeded; browser/);
  const buf = [];
  bufferLog(Array.from({ length: 250 }, (_, i) => ({ i })), buf);
  assert.equal(buf.length, LOG_MAX);
  assert.equal(buf[0].i, 50, 'the oldest dropped');
});
