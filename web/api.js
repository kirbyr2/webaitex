// HTTP and WebSocket client. Every request is retried twice when it gets no
// response or a gateway error (web/retry.js, update29); writes carry an
// Idempotency-Key, the same for their retries, so the server runs them once.
import { withRetries, newRequestKey } from './retry.js';
import { PAGE_HEADER, pageAddress } from './pageaddress.js';

export class ApiError extends Error {
  constructor(status, message, data) { super(message); this.status = status; this.data = data; }
}

let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

const isWrite = (method) => method !== 'GET' && method !== 'HEAD';

/**
 * One request with its retries. idempotencyKey: the key of a write (a send's
 * clientTaskId), else a new one; accepted(): the server is known to have taken
 * it (a send's task started), so a retry isn't needed.
 */
function request(method, url, body, { raw = false, headers = {}, idempotencyKey = null, accepted = null, signal = undefined } = {}) {
  const opts = { method, headers: { ...headers }, credentials: 'same-origin', signal };
  if (isWrite(method)) opts.headers['Idempotency-Key'] = idempotencyKey || newRequestKey();
  if (body !== undefined) {
    if (raw) opts.body = body;
    else { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  }
  return withRetries(() => requestOnce(url, opts), { method, url, accepted, makeError: (status, msg, data) => new ApiError(status, msg, data) });
}

async function requestOnce(url, opts) {
  let res;
  try { res = await fetch(url, opts); } catch (e) { throw new ApiError(0, e && e.message ? e.message : 'Network error', opts.signal?.aborted ? { aborted: true } : undefined); }
  let data = null;
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) data = await res.json();
  else data = await res.text();
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/login') && !url.startsWith('/api/session/')) onUnauthorized(data);
    // A reverse proxy that drops the port (or the host) from Host: the sign-in screen explains it.
    if (res.status === 403 && data && /mismatch$/.test(data.reason || '') && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('webaitex:origin-rejected', { detail: data }));
    // Local mode refused this page (update37): a hard cut-off, the refusal page only.
    if (res.status === 403 && data && data.refused === 'local' && data.kind && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('webaitex:local-refused', { detail: data }));
    throw new ApiError(res.status, (data && data.error) || res.statusText, data);
  }
  return data;
}

const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== '')).toString();

export const api = {
  /** opts.signal: given up by the page (not retried). */
  get: (path, params = {}, { signal } = {}) => request('GET', `${path}${Object.keys(params).length ? `?${qs(params)}` : ''}`, undefined, { signal }),
  /** POST JSON; opts { idempotencyKey, accepted } (see request). */
  post: (path, body = {}, opts = {}) => request('POST', path, body, opts),
  put: (path, body = {}) => request('PUT', path, body),
  upload: (params, file) => request('PUT', `/api/repo/upload?${qs(params)}`, file, { raw: true, headers: { 'Content-Type': 'application/octet-stream' } }),
  /** Upload an image attachment of a draft (its original bytes). */
  attachment: (params, blob) => request('PUT', `/api/drafts/attachment?${qs(params)}`, blob, { raw: true, headers: { 'Content-Type': 'application/octet-stream' } }),
  /** PUT a raw body (a file) to a URL with query parameters. */
  putRaw: (path, params, body) => request('PUT', `${path}?${qs(params)}`, body, { raw: true, headers: { 'Content-Type': 'application/octet-stream' } }),
  /**
   * PUT a raw body with upload progress and cancellation (XMLHttpRequest:
   * fetch reports no upload progress). onProgress(loadedBytes); signal aborts.
   * Rejects with ApiError (status 0, data { aborted: true } when canceled).
   */
  putRawProgress: (path, params, body, { onProgress, signal } = {}) => {
    const url = `${path}?${qs(params)}`;
    const key = newRequestKey();
    // A retried upload starts again from zero.
    return withRetries(() => putOnce(url, key, body, { onProgress, signal }), { method: 'PUT', url, signal, onRetry: () => onProgress && onProgress(0), makeError: (status, msg, data) => new ApiError(status, msg, data) });
  },
  rawUrl: (params) => `/api/raw?${qs(params)}`,
  url: (path, params) => `${path}?${qs(params)}`,
};

/** One upload attempt with progress (XMLHttpRequest: fetch reports no upload progress). */
function putOnce(url, key, body, { onProgress, signal }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('Idempotency-Key', key);
    xhr.setRequestHeader(PAGE_HEADER, pageAddress());
    const off = () => signal && signal.removeEventListener('abort', abort);
    const abort = () => xhr.abort();
    if (signal) { if (signal.aborted) { reject(new ApiError(0, 'Canceled', { aborted: true })); return; } signal.addEventListener('abort', abort); }
    if (onProgress) xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      off();
      let data = xhr.responseText;
      if ((xhr.getResponseHeader('content-type') || '').includes('application/json')) { try { data = JSON.parse(data); } catch { /* text */ } }
      if (xhr.status >= 200 && xhr.status < 300) { if (onProgress) onProgress(body.size || 0); resolve(data); return; }
      if (xhr.status === 401) onUnauthorized(data);
      reject(new ApiError(xhr.status, (data && data.error) || xhr.statusText, data));
    };
    xhr.onerror = () => { off(); reject(new ApiError(0, 'Network error')); };
    xhr.onabort = () => { off(); reject(new ApiError(0, 'Canceled', { aborted: true })); };
    xhr.send(body);
  });
}

// ---------------------------------------------------------------------------
// WebSocket with automatic reconnect.

const WAKE_PING_MS = 4000;

export class Live {
  constructor() {
    this.handlers = new Set();
    this.repo = null;
    this.ws = null;
    this.closed = false;
    this.retry = 500;
    // The connection as the desktop title bar shows it: idle | connecting | connected | reconnecting | disconnected.
    this.state = 'idle';
  }

  setConnState(state) { if (this.state !== state) { this.state = state; this.emit({ type: 'conn-state', state }); } }

  connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    clearTimeout(this.timer);
    this.ws = ws;
    this.watchWake();
    this.setConnState(this.state === 'idle' || this.state === 'connecting' ? 'connecting' : 'reconnecting');
    // A connection given up on (wake) does not report again.
    const mine = (fn) => (e) => { if (this.ws === ws) fn(e); };
    ws.onopen = mine(() => {
      this.retry = 500;
      this.setConnState('connected');
      this.sendUploads(); // (first: the queues in the answer to subscribe know them)
      if (this.repo) this.subscribe(this.repo, this.directoryOnly);
      this.emit({ type: 'connected' });
    });
    ws.onmessage = mine((e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      this.emit(msg);
    });
    ws.onclose = mine((e) => {
      this.setConnState('disconnected');
      this.emit({ type: 'disconnected', code: e.code });
      if (e.code === 4401) { this.ws = null; onUnauthorized(); return; }
      if (!this.closed) this.timer = setTimeout(() => this.connect(), this.retry = Math.min(this.retry * 2, 10000));
    });
  }

  /** Back on the page (a phone unlocked, another app left) or on the network: connect now, or make sure the connection still works. */
  watchWake() {
    if (this.watching || typeof document === 'undefined') return;
    this.watching = true;
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.wake(); });
    window.addEventListener('pageshow', (e) => { if (e.persisted) { this.sendUploads(); this.wake(); } });
    window.addEventListener('online', () => this.wake());
  }

  async wake() {
    if (this.closed || !this.ws) return;
    const ws = this.ws;
    if (ws.readyState === 1) {
      if (await this.ping(WAKE_PING_MS) != null || this.ws !== ws || ws.readyState !== 1) return;
      // No answer: a connection that broke while the page slept can take minutes to say so.
      this.ws = null;
      try { ws.close(); } catch { /* broken */ }
      this.setConnState('disconnected');
      this.emit({ type: 'disconnected', code: 1006 });
      this.connect();
    } else if (ws.readyState === 3 && this.state === 'disconnected') { this.retry = 500; this.connect(); }
  }

  subscribe(repo, directoryOnly = false) {
    this.repo = repo;
    this.directoryOnly = directoryOnly;
    // The time zone goes along: the server's notices show times in the zone of the browser last used.
    let timeZone;
    try { timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { timeZone = undefined; }
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify({ type: repo ? 'subscribe' : 'unsubscribe', repo, directoryOnly, timeZone }));
    this.sendDocs();
  }

  /** The TeX documents this page has open (their roots), sent now and again on every new connection. */
  setDocs(repo, page, roots) {
    this.docs = { repo, page, roots };
    this.sendDocs();
  }

  /** The images this page still uploads ([{ id, error }], error: why one failed), sent now and again on every new connection (imageuploads.js). */
  setUploads(page, images) {
    this.uploads = { page, images };
    this.sendUploads();
  }

  sendUploads() {
    const { uploads } = this;
    if (uploads && this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify({ type: 'uploads', ...uploads }));
  }

  /** The page is being left or reloaded (pagehide). */
  leaving() { if (this.ws && this.ws.readyState === 1) this.ws.send('{"type":"leaving"}'); }

  sendDocs() {
    const { docs } = this;
    if (docs && docs.repo && docs.repo === this.repo && !this.directoryOnly && this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify({ type: 'docs', ...docs }));
  }

  /**
   * One ping over this WebSocket, on demand: resolves the round-trip time in
   * ms when the pong arrives, or null (not connected, or no pong within 5 s).
   */
  ping(timeoutMs = 5000) {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) return Promise.resolve(null);
    if (this.pending) return this.pending;
    const t0 = performance.now();
    this.pending = new Promise((resolve) => {
      let off = null;
      const done = (v) => { clearTimeout(timer); if (off) off(); this.pending = null; resolve(v); };
      const timer = setTimeout(() => done(null), timeoutMs);
      off = this.on((msg) => {
        if (msg.type === 'pong') done(Math.max(0, Math.round(performance.now() - t0)));
        else if (msg.type === 'disconnected') done(null);
      });
      try { ws.send('{"type":"ping"}'); } catch { done(null); }
    });
    return this.pending;
  }

  on(fn) { this.handlers.add(fn); return () => this.handlers.delete(fn); }
  emit(msg) {
    for (const h of this.handlers) {
      try { h(msg); } catch (err) { console.error('live handler failed for', msg.type, err); }
    }
  }
  close() { this.closed = true; if (this.ws) this.ws.close(); }
}

export const live = new Live();
