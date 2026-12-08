// Passkey sign-in through the system browser, for a server that offers the
// hand-off over HTTPS (the server
// side is server/handoff.js). The main process starts a transaction with the
// S256 challenge of a random verifier that never leaves this process, shows
// the matching code in the window, opens the default browser at the server's
// exact origin with only the transaction id, and polls about every 2 seconds
// from the window's own session. When the passkey is approved in the browser,
// the poll response sets the session cookie in that session (never in a URL
// or the page). No listener and no callback URL.
'use strict';

const crypto = require('node:crypto');

const POLL_MS = 2000;

/**
 * deps:
 *   fetchFor(win)       a fetch that uses the window's session (its cookies)
 *   openExternal(url)   the default browser
 *   origin(win)         the window's server's origin
 *   emit(win, event)    to the page: { state: 'waiting', code } | { state: 'signed-in' } | { state: 'cancelled' } | { state: 'error', reason }
 *   signedIn(win)       the window's session is set: reload the windows on that server
 *   setCookie(win, origin, header)  fallback when the fetch does not store the poll's Set-Cookie itself
 *   timers              { setTimeout, clearTimeout } (tests)
 */
function createBrowserPasskey({ fetchFor, openExternal, origin, emit, signedIn, setCookie = null, timers = { setTimeout, clearTimeout }, pollMs = POLL_MS }) {
  let tx = null; // { id, verifier, origin, win, timer, stopped }

  const post = (win, url, body) => fetchFor(win)(url, {
    method: 'POST', credentials: 'include', cache: 'no-store', redirect: 'error',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });

  function stop() {
    if (!tx) return;
    tx.stopped = true;
    timers.clearTimeout(tx.timer);
    tx = null;
  }

  async function start(win) {
    const o = origin(win);
    if (!o || !o.startsWith('https://')) throw new Error('Passkey sign-in through the browser needs an HTTPS server.');
    abandon();
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const res = await post(win, `${o}/api/passkey/handoff`, { challenge, origin: o });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    const mine = { id: body.id, verifier, origin: o, win, timer: null, stopped: false };
    tx = mine;
    emit(win, { state: 'waiting', code: body.code });
    openExternal(`${o}/?passkey-handoff=${encodeURIComponent(body.id)}`);
    schedule(mine);
    return { code: body.code, expiresAt: body.expiresAt };
  }

  function schedule(mine) {
    mine.timer = timers.setTimeout(() => poll(mine), pollMs);
  }

  async function poll(mine) {
    if (mine.stopped || tx !== mine) return;
    let res;
    let body = {};
    try {
      res = await post(mine.win, `${mine.origin}/api/passkey/handoff/poll`, { id: mine.id, verifier: mine.verifier, origin: mine.origin });
      body = await res.json().catch(() => ({}));
    } catch {
      if (!mine.stopped && tx === mine) schedule(mine); // offline for a moment: keep trying until it expires
      return;
    }
    if (mine.stopped || tx !== mine) return;
    if (res.ok && body.state === 'signed-in') {
      const header = res.headers && typeof res.headers.get === 'function' ? res.headers.get('set-cookie') : null;
      if (header && setCookie) { try { await setCookie(mine.win, mine.origin, header); } catch { /* the fetch stored it */ } }
      stop();
      emit(mine.win, { state: 'signed-in' });
      signedIn(mine.win);
      return;
    }
    if (res.ok || res.status === 429) { schedule(mine); return; }
    stop();
    emit(mine.win, { state: 'error', reason: body.reason || 'gone', message: body.error || null });
  }

  /** Cancel (the user): tell the server, forget the verifier. */
  function cancel() {
    if (!tx) return;
    const { id, verifier, origin: o, win } = tx;
    stop();
    post(win, `${o}/api/passkey/handoff/cancel`, { id, verifier }).catch(() => {});
    emit(win, { state: 'cancelled' });
  }

  /** The window closed, or quitting: the transaction is dropped (and cancelled at the server, best effort). */
  function abandon() {
    if (!tx) return;
    const { id, verifier, origin: o, win } = tx;
    stop();
    try { post(win, `${o}/api/passkey/handoff/cancel`, { id, verifier }).catch(() => {}); } catch { /* the window is gone */ }
  }

  return { start, cancel, abandon, get active() { return !!tx; }, get windowOf() { return tx ? tx.win : null; } };
}

/** A Set-Cookie header as Electron's cookies.set() details (name, value and attributes). */
function cookieDetails(origin, header) {
  const first = String(header).split(/,(?=\s*[^;=\s]+=)/)[0];
  const [pair, ...attrs] = first.split(';').map((s) => s.trim());
  const i = pair.indexOf('=');
  if (i <= 0) return null;
  const d = { url: origin, name: pair.slice(0, i), value: pair.slice(i + 1) };
  for (const a of attrs) {
    const [k, v = ''] = a.split('=');
    const key = k.toLowerCase();
    if (key === 'path') d.path = v;
    else if (key === 'secure') d.secure = true;
    else if (key === 'httponly') d.httpOnly = true;
    else if (key === 'samesite') d.sameSite = { strict: 'strict', lax: 'lax', none: 'no_restriction' }[v.toLowerCase()] || 'lax';
    else if (key === 'max-age' && /^\d+$/.test(v)) d.expirationDate = Math.floor(Date.now() / 1000) + Number(v);
  }
  return d;
}

module.exports = { createBrowserPasskey, cookieDetails, POLL_MS };
