// Electron Remote's passkey sign-in through the system browser: the
// transaction lifecycle (server/handoff.js).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as h from '../server/handoff.js';

const ORIGIN = 'https://tex.example.org:4443';
let now = 1_000_000;
const tick = (ms) => { now += ms; };
beforeEach(() => { h.reset(); now = 1_000_000; h.setClock(() => now); });

function app() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = h.challengeFor(verifier);
  const tx = h.start({ challenge, origin: ORIGIN });
  return { verifier, tx };
}

test('start returns an id and a matching code; the page sees the same code', () => {
  const { tx } = app();
  assert.match(tx.code, /^[A-Z][2-9]-\d{2}$/);
  assert.equal(h.view(tx.id).code, tx.code);
  assert.equal(h.view(tx.id).origin, ORIGIN);
  assert.throws(() => h.start({ challenge: 'short', origin: ORIGIN }));
  assert.throws(() => h.start({ challenge: h.challengeFor('x'.repeat(43)), origin: 'http://tex.example.org' }));
});

test('approve, poll, consume once', () => {
  const { verifier, tx } = app();
  assert.equal(h.poll(tx.id, { verifier, origin: ORIGIN }).state, 'pending');
  h.approve(tx.id, { origin: ORIGIN, passkeyId: 'pk1', passkeyName: 'Mac' });
  tick(2000);
  const r = h.poll(tx.id, { verifier, origin: ORIGIN });
  assert.equal(r.state, 'approved');
  assert.equal(r.passkeyId, 'pk1');
  tick(2000);
  // Replay: the transaction was consumed.
  assert.throws(() => h.poll(tx.id, { verifier, origin: ORIGIN }), (e) => e.reason === 'gone');
  assert.equal(h.view(tx.id).state, 'used');
});

test('a wrong verifier never yields a session and abandons the transaction', () => {
  const { verifier, tx } = app();
  h.approve(tx.id, { origin: ORIGIN, passkeyId: 'pk1' });
  assert.throws(() => h.poll(tx.id, { verifier: crypto.randomBytes(32).toString('base64url'), origin: ORIGIN }), (e) => e.reason === 'invalid');
  tick(2000);
  assert.throws(() => h.poll(tx.id, { verifier, origin: ORIGIN }), (e) => e.reason === 'gone');
});

test('another origin: neither the approval nor the poll counts', () => {
  const a = app();
  assert.throws(() => h.approve(a.tx.id, { origin: 'https://evil.example', passkeyId: 'pk1' }), (e) => e.reason === 'origin');
  assert.throws(() => h.poll(a.tx.id, { verifier: a.verifier, origin: ORIGIN }), (e) => e.reason === 'gone');
  const b = app();
  h.approve(b.tx.id, { origin: ORIGIN, passkeyId: 'pk1' });
  assert.throws(() => h.poll(b.tx.id, { verifier: b.verifier, origin: 'https://tex.example.org' }), (e) => e.reason === 'invalid');
});

test('expiry', () => {
  const { verifier, tx } = app();
  tick(h.TTL_MS + 1);
  assert.throws(() => h.approve(tx.id, { origin: ORIGIN, passkeyId: 'pk1' }), (e) => e.reason === 'gone');
  assert.throws(() => h.poll(tx.id, { verifier, origin: ORIGIN }), (e) => e.reason === 'expired');
  assert.equal(h.view(tx.id).state, 'expired');
});

test('cancel needs the verifier and ends the transaction', () => {
  const { verifier, tx } = app();
  assert.equal(h.cancel(tx.id, { verifier: 'nope' }), false);
  assert.equal(h.cancel(tx.id, { verifier }), true);
  assert.equal(h.view(tx.id).state, 'cancelled');
  assert.throws(() => h.approve(tx.id, { origin: ORIGIN, passkeyId: 'pk1' }));
  assert.throws(() => h.poll(tx.id, { verifier, origin: ORIGIN }), (e) => e.reason === 'gone');
});

test('polling is rate-limited per transaction; unknown ids are refused', () => {
  const { verifier, tx } = app();
  h.poll(tx.id, { verifier, origin: ORIGIN });
  assert.throws(() => h.poll(tx.id, { verifier, origin: ORIGIN }), (e) => e.reason === 'rate');
  assert.throws(() => h.poll('nope', { verifier, origin: ORIGIN }), (e) => e.reason === 'unknown');
});
