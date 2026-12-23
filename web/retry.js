// Retrying requests (update29). A request that got no response or a gateway
// error (502, 503, 504) is sent again twice with exactly the same content: at
// once, then after about 2 seconds. Writes carry an Idempotency-Key that stays
// the same for the retries, so the server answers a repeat with the first
// response instead of running it again (server/idempotency.js). Other errors
// aren't retried. When both retries fail, the error names the action, the
// reason and the retries.
//
// The notice (update30): the first retry is silent unless it hangs for
// HANG_MS; before the second retry a countdown shows (one notice for every
// request waiting); once shown the notice stays at least MIN_SHOW_MS. Every
// retryable failure is logged: the console at once, the service log in a
// batch once the request ends (POST /api/client-log/retries, not retried;
// at most LOG_MAX entries wait when a report fails).
import { setState } from './store.js';
import { t } from './i18n.js';

export const RETRY_DELAYS_MS = [0, 2000];
export const HANG_MS = 3000;
export const MIN_SHOW_MS = 2000;
export const LOG_MAX = 200;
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
  if (p === '/api/repo/undo') return t('Undo');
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
 * The notice's text for the requests retrying now ([{ status, phase, since,
 * until }]: phase 'first' while the first retry runs (shown once it has run
 * HANG_MS), 'wait' counting down to the second, 'second' while it runs), or
 * null when nothing is to be shown.
 */
export function noticeText(list, now = Date.now()) {
  const shown = list.filter((x) => x.phase !== 'first' || now - x.since >= HANG_MS);
  if (!shown.length) return null;
  const second = shown.filter((x) => x.phase !== 'first');
  const waiting = second.filter((x) => x.phase === 'wait');
  const secs = waiting.length ? Math.max(0, Math.ceil((Math.min(...waiting.map((x) => x.until)) - now) / 1000)) : 0;
  if (shown.length === 1) {
    const x = shown[0];
    if (x.phase === 'wait') return t('Retrying for the 2nd time ({s}s)', { s: secs });
    if (x.phase === 'second') return t('Retrying for the 2nd time…');
    return t('Connection failed ({s}), retrying for the 1st time…', { s: failureReason(x.status).name });
  }
  if (waiting.length) return t('{n} requests failed to connect, retrying for the 2nd time ({s}s)', { n: shown.length, s: secs });
  if (second.length) return t('{n} requests failed to connect, retrying for the 2nd time…', { n: shown.length });
  return t('{n} requests failed to connect, retrying for the 1st time…', { n: shown.length });
}

/** What the notice shows now, kept at least MIN_SHOW_MS once it appeared: { text, shownAt }. */
export function heldNotice(text, last, now = Date.now()) {
  if (text) return { text, shownAt: last && last.text ? last.shownAt : now };
  if (last && last.text && now - last.shownAt < MIN_SHOW_MS) return last;
  return { text: null, shownAt: 0 };
}

const active = new Set();
let ticker = 0;
let shownState = { text: null, shownAt: 0 };
function render() {
  const now = Date.now();
  shownState = heldNotice(noticeText([...active], now), shownState, now);
  const text = shownState.text;
  setState((s) => {
    const rest = (s.toasts || []).filter((x) => x.id !== NOTICE_ID);
    return { toasts: text ? [...rest, { id: NOTICE_ID, message: text, kind: 'info', retry: true }] : rest };
  });
  if (!active.size && !text) { clearInterval(ticker); ticker = 0; }
  else if (!ticker) ticker = setInterval(render, 250);
}

// ---- The failure log (update30).
const logBuffer = [];
let reporting = false;
const clientKind = () => (typeof window !== 'undefined' && window.webaitexDesktop ? 'desktop' : 'browser');
/** An entry's line (the console and the service log print the same). */
export function logLine(e) {
  return `retryable failure: ${e.method} ${e.path} ${e.status} on attempt ${e.attempt} after ${e.ms} ms; ${e.outcome}; ${e.client}; ${new Date(e.at).toISOString()}`;
}
/** Keep entries for the report, the oldest dropped past LOG_MAX. */
export function bufferLog(entries, buf = logBuffer) {
  buf.push(...entries);
  if (buf.length > LOG_MAX) buf.splice(0, buf.length - LOG_MAX);
  return buf;
}
/** Send the waiting entries, one report at a time; a failed report keeps them and isn't itself logged or retried. */
async function reportLog() {
  if (reporting || !logBuffer.length || typeof fetch === 'undefined') return;
  reporting = true;
  const batch = logBuffer.slice();
  try {
    const r = await fetch('/api/client-log/retries', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entries: batch }) });
    if (r.ok) { for (const e of batch) { const i = logBuffer.indexOf(e); if (i >= 0) logBuffer.splice(i, 1); } }
  } catch { /* kept for the next report */ } finally { reporting = false; }
}
/** A request ended: its failures get its outcome and go to the console and the service log. */
function logRequest(fails, outcome) {
  if (!fails.length) { if (logBuffer.length) reportLog(); return; }
  for (const f of fails) { f.outcome = outcome; try { console.warn(`WebAiTeX ${logLine(f)}`); } catch { /* none */ } }
  bufferLog(fails);
  reportLog();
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
  const fails = [];
  const path = String(url || '').split('?')[0].replace(/^https?:\/\/[^/]+/, '');
  const succeeded = (i) => (i === 1 ? 'first retry succeeded' : i === 2 ? 'second retry succeeded' : 'succeeded');
  const done = (outcome) => { if (entry) { active.delete(entry); entry = null; render(); } logRequest(fails, outcome); };
  for (let i = 0; ; i += 1) {
    const started = Date.now();
    if (entry) { entry.phase = i === 1 ? 'first' : 'second'; entry.since = started; render(); }
    try {
      const out = await attempt();
      done(succeeded(i));
      return out;
    } catch (e) {
      const status = e && typeof e.status === 'number' ? e.status : 0;
      if (!retryable(status, e && e.data)) { done(signal && signal.aborted ? 'cancelled' : 'failed'); throw e; }
      fails.push({ at: started, method, path, status: status ? String(status) : 'no response', attempt: i + 1, ms: Date.now() - started, client: clientKind(), outcome: '' });
      if (signal && signal.aborted) { done('cancelled'); throw e; }
      if (i >= RETRY_DELAYS_MS.length) {
        done('failed');
        const msg = finalMessage(actionOf(method, url), status);
        throw makeError ? makeError(status, msg, { ...(e.data && typeof e.data === 'object' ? e.data : {}), retried: RETRY_DELAYS_MS.length }) : Object.assign(new Error(msg), { status });
      }
      const wait = RETRY_DELAYS_MS[i];
      if (!entry) { entry = { since: Date.now(), status, phase: 'first', until: 0 }; active.add(entry); }
      entry.status = status;
      // Before the second retry: its countdown.
      if (wait) { entry.phase = 'wait'; entry.until = Date.now() + wait; render(); }
      await sleep(wait, signal);
      if (signal && signal.aborted) { done('cancelled'); throw e; }
      if (accepted && accepted()) { done('accepted by the server'); return { accepted: true }; }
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
