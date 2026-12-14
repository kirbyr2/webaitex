// Requests are retried twice on no response or a gateway error (update29).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withRetries, retryable, noticeText, finalMessage, actionOf, newRequestKey, RETRY_DELAYS_MS } from '../web/retry.js';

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

test('the shared notice: nothing for half a second, then the 1st retry; the 2nd with its countdown; several requests share it', () => {
  const now = 10000;
  assert.equal(noticeText([{ since: now - 100, status: 502, attempt: 1, until: now }], now), null, 'within half a second');
  assert.equal(noticeText([{ since: now - 600, status: 502, attempt: 1, until: now }], now), 'Connection failed (502 Bad Gateway), retrying for the 1st time…');
  assert.equal(noticeText([{ since: now - 600, status: 0, attempt: 2, until: now + 1500 }], now), 'Retrying for the 2nd time (2s)');
  assert.equal(noticeText([1, 2, 3].map(() => ({ since: now - 800, status: 502, attempt: 2, until: now + 900 })), now), '3 requests failed to connect, retrying for the 2nd time (1s)');
});
