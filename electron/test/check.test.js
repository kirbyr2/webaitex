'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { checkServer, describeNetError } = require('../src/remote/check');

function server(handler) {
  return new Promise((resolve) => { const s = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(s)); });
}
const base = (s) => `http://127.0.0.1:${s.address().port}/`;

test('a WebAiTeX server, a local-mode server, and something else', async () => {
  const s = await server((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url !== '/api/auth') { res.statusCode = 404; return res.end('{}'); }
    if (req.headers.host.startsWith('127.0.0.1')) return res.end(JSON.stringify({ version: '0.2.2', mode: 'auth', authenticated: false }));
    return res.end('{}');
  });
  const r = await checkServer(base(s), { fetchImpl: fetch });
  assert.equal(r.ok, true);
  assert.equal(r.info.version, '0.2.2');
  s.close();

  const local = await server((req, res) => { res.statusCode = 403; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ error: 'Local mode accepts connections from this computer only.' })); });
  assert.deepEqual(await checkServer(base(local), { fetchImpl: fetch }), { ok: false, key: 'errLocalMode' });
  local.close();

  const other = await server((req, res) => { res.statusCode = 200; res.end('<html>hello</html>'); });
  assert.deepEqual(await checkServer(base(other), { fetchImpl: fetch }), { ok: false, key: 'errNotWebaitex', vars: { status: 200 } });
  other.close();
});

test('timeouts and cancelling', async () => {
  const slow = await server(() => { /* never answers */ });
  assert.equal((await checkServer(base(slow), { fetchImpl: fetch, timeoutMs: 300 })).key, 'errTimeout');
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 100);
  assert.deepEqual(await checkServer(base(slow), { fetchImpl: fetch, signal: ac.signal }), { ok: false, cancelled: true });
  slow.closeAllConnections();
  slow.close();
});

test('network errors from Chromium', async () => {
  const cases = {
    'net::ERR_CONNECTION_REFUSED': 'errRefused', 'net::ERR_NAME_NOT_RESOLVED': 'errNotFound', 'net::ERR_CONNECTION_TIMED_OUT': 'errTimeout',
    'net::ERR_CERT_AUTHORITY_INVALID': 'errCertificate', 'net::ERR_CERT_COMMON_NAME_INVALID': 'errCertificate', 'net::ERR_SSL_PROTOCOL_ERROR': 'errTls',
    'net::ERR_ADDRESS_UNREACHABLE': 'errRefused', 'net::ERR_INTERNET_DISCONNECTED': 'errOther',
  };
  for (const [msg, key] of Object.entries(cases)) assert.equal(describeNetError(new Error(msg)).key, key, msg);
  assert.deepEqual(describeNetError(new Error('net::ERR_CERT_DATE_INVALID')).vars, { code: 'ERR_CERT_DATE_INVALID' });
  const failing = async () => { throw new Error('net::ERR_CERT_AUTHORITY_INVALID'); };
  assert.equal((await checkServer('https://example.invalid/', { fetchImpl: failing })).key, 'errCertificate');
});
