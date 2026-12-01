// Passkey sign-in for Electron Remote through the system browser.
//
// The app (its main process) starts a short-lived transaction with the S256
// challenge of a random verifier that never leaves the app's memory. The
// server answers with a transaction id and a short matching code. The app
// opens the system browser at the server's own origin with only the id; that
// page shows the same code and asks for a fresh passkey approval, which marks
// this transaction approved (the browser's own session is not touched).
// Meanwhile the app polls with the id and the verifier; the first poll after
// the approval whose verifier matches the challenge consumes the transaction
// and gets a new session (its cookie set in that response, in the app's own
// session). No listener, no callback URL.
//
// A transaction is single use and expires after a few minutes. A wrong
// verifier abandons it, as do the app's Cancel and an approval from another
// origin; an expired, used, cancelled or unknown transaction never yields a
// session. Kept in memory only: a server restart abandons them all.
import crypto from 'node:crypto';

export const TTL_MS = 5 * 60_000;
export const MIN_POLL_MS = 1000;
const MAX_TRANSACTIONS = 200;
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O (read as 1 and 0)

let clock = () => Date.now();
/** Tests: a fake clock (null restores the real one). */
export function setClock(fn) { clock = fn || (() => Date.now()); }

const txs = new Map(); // id -> { challenge, origin, code, state, expiresAt, approval, lastPoll }

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const s256 = (verifier) => b64url(crypto.createHash('sha256').update(verifier).digest());
const sameText = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export class HandoffError extends Error {
  constructor(message, status = 400, reason = 'invalid') { super(message); this.status = status; this.reason = reason; }
}

function sweep() {
  const t = clock();
  // Kept a minute past expiry, so that the page and the app can still say what happened.
  for (const [id, x] of txs) if (x.expiresAt + 60_000 <= t) txs.delete(id);
  while (txs.size >= MAX_TRANSACTIONS) txs.delete(txs.keys().next().value);
}

function matchingCode() {
  const letter = CODE_LETTERS[crypto.randomInt(CODE_LETTERS.length)];
  const digit = crypto.randomInt(2, 10);
  return `${letter}${digit}-${String(crypto.randomInt(10, 100))}`;
}

/** The app starts a transaction: { id, code, expiresAt }. `challenge`: base64url SHA-256 of the verifier. */
export function start({ challenge, origin }) {
  if (typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) throw new HandoffError('Invalid challenge.');
  if (typeof origin !== 'string' || !/^https:\/\/[^/\s]+$/.test(origin)) throw new HandoffError('Passkey sign-in through the browser needs an HTTPS address.');
  sweep();
  const id = b64url(crypto.randomBytes(18));
  const tx = { challenge, origin, code: matchingCode(), state: 'pending', expiresAt: clock() + TTL_MS, approval: null, lastPoll: 0 };
  txs.set(id, tx);
  return { id, code: tx.code, expiresAt: tx.expiresAt };
}

function live(id) {
  const tx = typeof id === 'string' ? txs.get(id) : null;
  if (!tx) return null;
  if (tx.state === 'pending' || tx.state === 'approved') {
    if (tx.expiresAt <= clock()) tx.state = 'expired';
  }
  return tx;
}

/** What the browser page shows: { origin, code, state, expiresAt } (state: pending, approved, expired, used, cancelled). */
export function view(id) {
  const tx = live(id);
  if (!tx) return null;
  const state = tx.state === 'done' ? 'used' : tx.state === 'abandoned' ? 'cancelled' : tx.state;
  return { origin: tx.origin, code: tx.code, state, expiresAt: tx.expiresAt };
}

/** The passkey was approved on the browser page at `origin`: mark this transaction only. */
export function approve(id, { origin, passkeyId, passkeyName = '' }) {
  const tx = live(id);
  if (!tx || tx.state !== 'pending') throw new HandoffError('This sign-in request is no longer valid. Start again in the app.', 410, 'gone');
  if (origin !== tx.origin) {
    tx.state = 'abandoned';
    throw new HandoffError('This sign-in request belongs to another address.', 403, 'origin');
  }
  tx.state = 'approved';
  tx.approval = { passkeyId, passkeyName, at: clock() };
  return { ok: true };
}

/**
 * The app polls: { state: 'pending' } until approved; then, once, { state:
 * 'approved', passkeyId, passkeyName } (the transaction is consumed). Errors:
 * wrong verifier or origin (the transaction is abandoned), expired, used or
 * unknown transactions, polling too fast.
 */
export function poll(id, { verifier, origin }) {
  const tx = live(id);
  if (!tx) throw new HandoffError('Unknown sign-in request.', 404, 'unknown');
  if (tx.state === 'expired') throw new HandoffError('The sign-in request expired. Start again.', 410, 'expired');
  if (tx.state === 'done' || tx.state === 'abandoned') throw new HandoffError('This sign-in request is no longer valid.', 410, 'gone');
  if (typeof verifier !== 'string' || verifier.length < 43 || verifier.length > 128 || !sameText(s256(verifier), tx.challenge) || origin !== tx.origin) {
    tx.state = 'abandoned';
    throw new HandoffError('This sign-in request is no longer valid.', 403, 'invalid');
  }
  const t = clock();
  if (t - tx.lastPoll < MIN_POLL_MS) throw new HandoffError('Polling too fast.', 429, 'rate');
  tx.lastPoll = t;
  if (tx.state === 'pending') return { state: 'pending', expiresAt: tx.expiresAt };
  // Approved: consumed now (single use), whatever happens next.
  tx.state = 'done';
  return { state: 'approved', passkeyId: tx.approval.passkeyId, passkeyName: tx.approval.passkeyName };
}

/** The app cancels (Cancel, another server, quitting): only with the verifier. */
export function cancel(id, { verifier }) {
  const tx = live(id);
  if (!tx || typeof verifier !== 'string' || !sameText(s256(verifier), tx.challenge)) return false;
  tx.state = 'abandoned';
  return true;
}

/** Tests: forget every transaction. */
export function reset() { txs.clear(); }
export { s256 as challengeFor };
