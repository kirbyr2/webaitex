// Retrying requests (update29). A request that got no response or a gateway
// error (502, 503, 504) is sent again twice with exactly the same content: at
// once, then after about 2 seconds. Writes carry an Idempotency-Key that stays
// the same for the retries, so the server answers a repeat with the first
// response instead of running it again (server/idempotency.js). Other errors
// aren't retried. While requests are retrying, one shared notice at the bottom
// right says so (not when the immediate retry succeeds within half a second);
// when both retries fail, the error names the action, the reason and the
// retries.
import { setState } from './store.js';
import { t } from './i18n.js';

export const RETRY_DELAYS_MS = [0, 2000];
const QUIET_MS = 500;
const NOTICE_ID = 'retry-notice';

/** Whether a failure is retried: no response (status 0) or a gateway error. */
export const retryable = (status, data = null) => !(data && data.aborted) && (status === 0 || status === 502 || status === 503 || status === 504);

/** What a failed attempt's status means: its name and the reason, in this language. */
export function failureReason(status) {
  if (status === 502) return { name: '502 Bad Gateway', reason: t('the proxy in front of the server couldn’t reach the backend') };
  if (status === 503) return { name: '503 Service Unavailable', reason: t('the backend is temporarily unavailable') };
  if (status === 504) return { name: '504 Gateway Timeout', reason: t('the proxy timed out waiting for the backend') };
  return { name: t('No response'), reason: t('the network dropped or the connection was cut') };
}

/** The action a request stands for, for the final error ("Send failed: …"). */
export function actionOf(method, url) {
  const p = String(url || '').split('?')[0];
  if (/^\/api\/agents\/(send|goal|rewind-send|queue|steer|btw)/.test(p)) return t('Send');
  if (p === '/api/drafts/attachment' || p === '/api/drafts/attachment/copy') return t('Image upload');
  if (/upload/.test(p)) return t('Upload');
  if (/\/(save|write)$/.test(p) || p === '/api/repo/file') return t('Save');
  if (method === 'GET' || method === 'HEAD') return t('Loading');
  return t('The request');
}

/** The error after both retries failed. */
export function finalMessage(action, status) {
  const f = failureReason(status);
  return t('{a} failed: {s}, {r}. Retried 2 times; the action was cancelled.', { a: action, s: f.name, r: f.reason });
}

/**
 * The shared notice's text for the requests retrying now ([{ status, attempt,
 * until }]), or null while none has been retrying for half a second.
 */
export function noticeText(list, now = Date.now()) {
  const shown = list.filter((x) => now - x.since >= QUIET_MS || x.attempt >= 2);
  if (!shown.length) return null;
  const second = shown.filter((x) => x.attempt >= 2);
  const secs = second.length ? Math.max(0, Math.ceil((Math.min(...second.map((x) => x.until)) - now) / 1000)) : 0;
  if (shown.length === 1) {
    const x = shown[0];
    if (x.attempt >= 2) return t('Retrying for the 2nd time ({s}s)', { s: secs });
    return t('Connection failed ({s}), retrying for the 1st time…', { s: failureReason(x.status).name });
  }
  if (second.length) return t('{n} requests failed to connect, retrying for the 2nd time ({s}s)', { n: shown.length, s: secs });
  return t('{n} requests failed to connect, retrying for the 1st time…', { n: shown.length });
}

const active = new Set();
let ticker = 0;
function render() {
  const text = noticeText([...active]);
  setState((s) => {
    const rest = (s.toasts || []).filter((x) => x.id !== NOTICE_ID);
    return { toasts: text ? [...rest, { id: NOTICE_ID, message: text, kind: 'info', retry: true }] : rest };
  });
  if (!active.size) { clearInterval(ticker); ticker = 0; }
  else if (!ticker) ticker = setInterval(render, 250);
}

const sleep = (ms, signal) => new Promise((resolve) => {
  if (!ms) { resolve(); return; }
  const h = setTimeout(resolve, ms);
  if (signal) signal.addEventListener('abort', () => { clearTimeout(h); resolve(); }, { once: true });
});

/**
 * Run `attempt()` (one try; rejects with { status, data }) with the retries.
 * accepted(): true once the server is known to have taken the first try (a
 * live event for a send's task): retrying stops, and it counts as a success
 * ({ accepted: true }). onRetry(): before each retry (an upload starts again
 * from zero). signal: a cancelled upload isn't retried.
 */
export async function withRetries(attempt, { method = 'GET', url = '', accepted = null, onRetry = null, signal = null, makeError = null } = {}) {
  let entry = null;
  const done = () => { if (entry) { active.delete(entry); entry = null; render(); } };
  for (let i = 0; ; i += 1) {
    try {
      const out = await attempt();
      done();
      return out;
    } catch (e) {
      const status = e && typeof e.status === 'number' ? e.status : 0;
      if (!retryable(status, e && e.data) || (signal && signal.aborted)) { done(); throw e; }
      if (i >= RETRY_DELAYS_MS.length) {
        done();
        const msg = finalMessage(actionOf(method, url), status);
        throw makeError ? makeError(status, msg, { ...(e.data && typeof e.data === 'object' ? e.data : {}), retried: RETRY_DELAYS_MS.length }) : Object.assign(new Error(msg), { status });
      }
      const wait = RETRY_DELAYS_MS[i];
      if (!entry) { entry = { since: Date.now(), status, attempt: 1, until: 0 }; active.add(entry); }
      entry.status = status;
      entry.attempt = i + 1;
      entry.until = Date.now() + wait;
      render();
      await sleep(wait, signal);
      if (signal && signal.aborted) { done(); throw e; }
      if (accepted && accepted()) { done(); return { accepted: true }; }
      if (onRetry) onRetry(i + 1);
    }
  }
}

/** A new idempotency key (also where crypto.randomUUID is unavailable: plain HTTP). */
export function newRequestKey() {
  const c = typeof crypto !== 'undefined' ? crypto : null;
  if (c && c.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && c.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i += 1) b[i] = Math.floor(Math.random() * 256);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}
