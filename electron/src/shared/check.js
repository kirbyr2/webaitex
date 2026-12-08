// Whether a WebAiTeX server answers at an address, and a readable reason
// when it does not. Uses the fetch it is given (Electron's net.fetch: the
// system's proxy settings and normal TLS certificate validation).
'use strict';

/** { ok: true, info } or { ok: false, key, vars } (a string key of i18n.js). */
async function checkServer(baseUrl, { fetchImpl, signal, timeoutMs = 15000 }) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const both = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let res;
  try {
    res = await fetchImpl(new URL('api/auth', baseUrl).href, { signal: both, redirect: 'manual', cache: 'no-store', headers: { accept: 'application/json' } });
  } catch (e) {
    if (signal && signal.aborted) return { ok: false, cancelled: true };
    if (timeout.aborted) return { ok: false, key: 'errTimeout' };
    return { ok: false, ...describeNetError(e) };
  }
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  if (res.ok && body && typeof body.version === 'string') return { ok: true, info: body };
  if (res.status === 403 && body && typeof body.error === 'string' && /local mode|this computer/i.test(body.error)) return { ok: false, key: 'errLocalMode' };
  return { ok: false, key: 'errNotWebaitex', vars: { status: res.status || '?' } };
}

/** A Chromium network error (net::ERR_…) as a message key. */
function describeNetError(e) {
  const text = String((e && (e.message || e.code)) || e);
  const m = /(?:net::)?(ERR_[A-Z0-9_]+)/.exec(text);
  const code = m ? m[1] : text;
  if (/^ERR_CONNECTION_REFUSED$|^ERR_ADDRESS_UNREACHABLE$/.test(code)) return { key: 'errRefused', vars: { code } };
  if (/^ERR_NAME_NOT_RESOLVED$|^ERR_NAME_RESOLUTION_FAILED$/.test(code)) return { key: 'errNotFound', vars: { code } };
  if (/TIMED_OUT$/.test(code)) return { key: 'errTimeout', vars: { code } };
  if (/^ERR_CERT_|^ERR_BAD_SSL_CLIENT_AUTH_CERT$/.test(code)) return { key: 'errCertificate', vars: { code } };
  if (/^ERR_SSL_|^ERR_TLS_|^ERR_EMPTY_RESPONSE$/.test(code)) return { key: 'errTls', vars: { code } };
  return { key: 'errOther', vars: { code } };
}

module.exports = { checkServer, describeNetError };
