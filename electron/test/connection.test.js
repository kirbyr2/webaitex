'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeConnection, buildUrl, defaultPort, isLoopbackHost } = require('../src/shared/connection');

const url = (protocol, host, port) => {
  const r = normalizeConnection({ protocol, host, port });
  assert.ok(r.ok, `${protocol} ${host} ${port}: ${r.error}`);
  return r.url;
};

test('default ports and URLs', () => {
  assert.equal(defaultPort('http'), 80);
  assert.equal(defaultPort('https'), 443);
  assert.equal(url('https', 'example.org', ''), 'https://example.org/');
  assert.equal(url('https', 'example.org', 443), 'https://example.org/');
  assert.equal(url('http', 'example.org', '80'), 'http://example.org/');
  assert.equal(url('http', 'example.org', 443), 'http://example.org:443/');
  assert.equal(url('https', 'Paper.Example.ORG', 8443), 'https://paper.example.org:8443/');
  assert.equal(url('http', '192.0.2.10', 9328), 'http://192.0.2.10:9328/');
  assert.equal(url('http', 'localhost', 9328), 'http://localhost:9328/');
  assert.equal(url('https', 'bücher.example', 443), 'https://xn--bcher-kva.example/');
});

test('IPv6 addresses get brackets, typed with or without them', () => {
  assert.equal(url('http', '::1', 9328), 'http://[::1]:9328/');
  assert.equal(url('https', '[2001:DB8::1]', 443), 'https://[2001:db8::1]/');
  assert.equal(url('https', '2001:db8:0:0:0:0:0:1', 8443), 'https://[2001:db8::1]:8443/');
  assert.equal(url('http', 'fe80::1', 80), 'http://[fe80::1]/');
  const r = normalizeConnection({ protocol: 'https', host: '[2001:db8::1]', port: 443 });
  assert.equal(r.connection.host, '2001:db8::1');
  assert.equal(buildUrl(r.connection), 'https://[2001:db8::1]/');
});

test('invalid hosts and ports are refused', () => {
  const bad = (protocol, host, port, field) => {
    const r = normalizeConnection({ protocol, host, port });
    assert.equal(r.ok, false, `${host} ${port}`);
    assert.equal(r.field, field, `${host} ${port}`);
  };
  bad('https', '', 443, 'host');
  bad('https', '   ', 443, 'host');
  bad('https', 'https://example.org', 443, 'host');
  bad('https', 'example.org:8443', 443, 'host');
  bad('https', 'example.org/path', 443, 'host');
  bad('https', 'user@example.org', 443, 'host');
  bad('https', '[example.org]', 443, 'host');
  bad('https', '2001:db8::1::2', 443, 'host');
  bad('https', '999.1.1.1', 443, 'host');
  bad('https', '-bad.example', 443, 'host');
  bad('https', 'a b', 443, 'host');
  bad('https', 'example.org', 0, 'port');
  bad('https', 'example.org', 65536, 'port');
  bad('https', 'example.org', '12.5', 'port');
  bad('https', 'example.org', '-1', 'port');
  bad('https', 'example.org', 'abc', 'port');
  bad('ftp', 'example.org', 21, 'protocol');
  assert.ok(normalizeConnection({ protocol: 'https', host: 'example.org', port: 65535 }).ok);
  assert.ok(normalizeConnection({ protocol: 'https', host: 'example.org', port: '1' }).ok);
});

test('loopback hosts', () => {
  for (const h of ['localhost', 'app.localhost', '127.0.0.1', '127.1.2.3', '::1', '[::1]']) assert.ok(isLoopbackHost(h), h);
  for (const h of ['example.org', '192.0.2.1', '2001:db8::1', 'localhost.example.org']) assert.ok(!isLoopbackHost(h), h);
});
