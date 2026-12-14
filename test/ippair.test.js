// Both addresses of a sign-in or a visit on one line (update28): the
// browser-reported outbound IP (Cloudflare) and the request source IP (the
// direct peer the backend saw), in the CLI, the web UI and Telegram.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.WEBAITEX_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-ippair-'));
const { peerAddress, ipPairLine, ipPairValue, IP_PAIR_LABEL } = await import('../shared/ip.js');
const auth = await import('../server/auth.js');
const { messageText } = await import('../server/notify.js');

test('the line: both labels before one colon, both addresses after it in the same order, " / " between them', () => {
  assert.equal(ipPairLine('38.181.82.183', '127.0.0.1'), 'Browser outbound IP (Cloudflare)/Request source IP : 38.181.82.183 / 127.0.0.1');
  assert.equal(ipPairLine('2001:db8::42', '127.0.0.1'), 'Browser outbound IP (Cloudflare)/Request source IP : 2001:db8::42 / 127.0.0.1');
  assert.equal(ipPairLine('2001:db8::42', '::1'), 'Browser outbound IP (Cloudflare)/Request source IP : 2001:db8::42 / ::1');
  assert.equal(ipPairLine('127.0.0.1', '2606:4700:4700::1111'), `${IP_PAIR_LABEL} : 127.0.0.1 / 2606:4700:4700::1111`);
  // A missing one is Unavailable, the other stays; equal addresses keep both labels.
  assert.equal(ipPairValue(null, '10.1.2.3'), 'Unavailable / 10.1.2.3');
  assert.equal(ipPairValue('203.0.113.9', null), '203.0.113.9 / Unavailable');
  assert.equal(ipPairLine('1.1.1.1', '1.1.1.1'), `${IP_PAIR_LABEL} : 1.1.1.1 / 1.1.1.1`);
});

test('the request source IP: IPv4-mapped shown as IPv4, IPv6 kept in full, compressed and loopback forms too', () => {
  assert.equal(peerAddress('::ffff:127.0.0.1'), '127.0.0.1');
  assert.equal(peerAddress('::FFFF:192.168.1.20'), '192.168.1.20');
  assert.equal(peerAddress('::1'), '::1');
  assert.equal(peerAddress('2001:0db8:0000:0000:0000:0000:0000:0042'), '2001:0db8:0000:0000:0000:0000:0000:0042');
  assert.equal(peerAddress('2001:db8::42'), '2001:db8::42');
  assert.equal(peerAddress('10.0.0.7'), '10.0.0.7');
  assert.equal(peerAddress(undefined), null);
  assert.equal(peerAddress('not an address'), null);
});

test('a session keeps the first pair; a visit updates only the current pair', () => {
  const { session: s } = auth.issueSession({ ip: '10.0.0.1', userAgent: 'test', browserIp: '38.181.82.183', peerIp: '127.0.0.1' }, 'Passkey');
  assert.equal(s.browserIp, '38.181.82.183');
  assert.equal(s.peerIp, '127.0.0.1');
  auth.restoreVisit(s, '10.0.0.1', '2606:4700:4700::1111', '::1');
  assert.equal(s.browserIp, '38.181.82.183', 'the first outbound IP stays');
  assert.equal(s.peerIp, '127.0.0.1', 'the first source IP stays');
  assert.equal(s.currentIp, '2606:4700:4700::1111');
  assert.equal(s.currentPeerIp, '::1');
  // A failed Cloudflare lookup: the source IP is still recorded.
  auth.restoreVisit(s, '10.0.0.1', null, '127.0.0.1');
  assert.equal(s.currentIp, null);
  assert.equal(s.currentPeerIp, '127.0.0.1');
});

test('Telegram and e-mail: sign-in and return visits show First and Current pairs; a code request shows its pair', () => {
  const log = messageText('loginLog', { method: 'Session restored', at: Date.now(), device: 'Chrome on macOS', firstIp: '38.181.82.183', firstPeerIp: '127.0.0.1', currentIp: null, currentPeerIp: '::1' });
  assert.match(log, /First visit — Browser outbound IP \(Cloudflare\)\/Request source IP : 38\.181\.82\.183 \/ 127\.0\.0\.1/);
  assert.match(log, /Current visit — Browser outbound IP \(Cloudflare\)\/Request source IP : Unavailable \/ ::1/);
  const code = messageText('loginCode', { code: '123456', minutes: 10, ip: '2606:4700::1', peerIp: '127.0.0.1', device: 'Safari on iOS' });
  assert.match(code, /Browser outbound IP \(Cloudflare\)\/Request source IP : 2606:4700::1 \/ 127\.0\.0\.1/);
});

test('a sign-in request keeps the pair of the browser request that started it (shown by webaitex login)', () => {
  const r = auth.startLogin({ ip: '10.0.0.1', userAgent: 'x', browserIp: '38.181.82.183', peerIp: '::1' });
  const req = auth.inspectLogin(r.id);
  assert.equal(req.browserIp, '38.181.82.183');
  assert.equal(req.peerIp, '::1');
});
