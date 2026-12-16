// Safety for beginners (update37): which addresses are this computer, local
// mode's refusals (a proxy or tunnel that rewrites the Host to 127.0.0.1 gets
// 403 and no way through), the start warning, and sign-in mode's banner about
// unencrypted HTTP; in the server's checks and in headless Chrome.
import './fixtures/pageaddress.mjs';
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { isLoopbackName, isLoopbackIp, isInternalName, parseHosts, pageAddressOf } from '../shared/loopback.js';
import { localCheck, setHostsReader, serverSignals, localModeWarning } from '../server/localmode.js';
import { checkSettings } from '../server/settings.js';
import { findChrome, launchBrowser } from './fixtures/browser.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'webaitex.js');
const children = [];
const tempDirs = [];
const closers = [];
const tempDir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-safety-')); tempDirs.push(d); return d; };

function startServer(args, cfg = tempDir()) {
  const child = spawn(process.execPath, [CLI, 'serve', '--port', '0', ...args], {
    env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg, WEBAITEX_MODE: '', SSH_CONNECTION: '', SSH_CLIENT: '', SSH_TTY: '' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${out}`)), 15000);
    const onData = (d) => {
      out += d;
      const m = /listening on (http:\/\/[^\s]+)/.exec(out);
      if (m) { clearTimeout(timer); resolve({ base: m[1].replace(/\/$/, ''), port: Number(/:(\d+)$/.exec(m[1].replace(/\/$/, ''))[1]), cfg, log: () => out }); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited (${code}):\n${out}`)); });
  });
}

/**
 * A reverse proxy or tunnel as a beginner might set one up: it listens at
 * listenHost and forwards to the server with the Host rewritten to
 * 127.0.0.1:port and no forwarding headers.
 */
function startProxy(port, listenHost) {
  const srv = http.createServer((req, res) => {
    const headers = { ...req.headers, host: `127.0.0.1:${port}` };
    const up = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  srv.on('upgrade', (req, socket, head) => {
    const up = net.connect(port, '127.0.0.1', () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`, ...Object.entries({ ...req.headers, host: `127.0.0.1:${port}` }).map(([k, v]) => `${k}: ${v}`), '', ''];
      up.write(lines.join('\r\n'));
      up.write(head);
      up.pipe(socket); socket.pipe(up);
    });
    up.on('error', () => socket.destroy());
  });
  return new Promise((resolve) => srv.listen(0, listenHost, () => { closers.push(() => srv.close()); resolve(srv.address().port); }));
}

/** An IPv4 address of this computer that isn't loopback (a LAN or cloud address), or null. */
const lanIp = () => Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal)?.address || null;

/** A raw request (Host and other headers fetch() doesn't let us set): { status, body }. */
function raw(url, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request(url, { method, headers }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch { j = null; } resolve({ status: res.statusCode, body: j, text: b, headers: res.headers }); }); });
    r.on('error', reject);
    r.end();
  });
}

let browser = null;
const CHROME = findChrome();
before(async () => { if (CHROME) browser = await launchBrowser(CHROME); });
after(async () => {
  if (browser) await browser.close();
  for (const c of closers) c();
  for (const c of children) c.kill('SIGTERM');
  for (const d of tempDirs) fs.rmSync(d, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------

const HOSTS = [
  '127.0.0.1 localhost',
  '::1 localhost ip6-localhost',
  '127.0.1.1 oracle.local oracle # this computer, by an internal name',
  '127.0.0.1 tex.example.com # a public domain pointed at loopback',
  '10.0.0.7 nas.local',
  '::1 box.internal',
  '127.0.0.1 mixed.test',
  '10.0.0.8 mixed.test',
].join('\n');

test('loopback: 127.0.0.0/8, ::1, localhost and *.localhost, and internal names the hosts file maps to loopback', () => {
  for (const h of ['127.0.0.1', '127.1.2.3', '::1', '[::1]', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1', '::ffff:7f00:1', 'localhost', 'LocalHost.', 'tex.localhost']) assert.equal(isLoopbackName(h, ''), true, h);
  for (const h of ['10.0.0.1', '192.168.1.2', '::', '::2', '::ffff:10.0.0.1', '0.0.0.0', 'example.com', '127.0.0.1.nip.io', 'localhost.example.com', '']) assert.equal(isLoopbackName(h, ''), false, h);
  assert.equal(isLoopbackIp('127.0.0.1'), true);
  assert.equal(isInternalName('oracle.local'), true);
  assert.equal(isInternalName('local'), false);
  assert.equal(isInternalName('a.home.arpa'), true);
  // An internal name: only when the hosts file maps it to loopback (and nothing else).
  assert.equal(isLoopbackName('oracle.local', HOSTS), true);
  assert.equal(isLoopbackName('ORACLE.LOCAL.', HOSTS), true);
  assert.equal(isLoopbackName('box.internal', HOSTS), true);
  assert.equal(isLoopbackName('nas.local', HOSTS), false, 'mapped to a LAN address');
  assert.equal(isLoopbackName('mixed.test', HOSTS), false, 'also mapped elsewhere');
  assert.equal(isLoopbackName('dns-only.local', HOSTS), false, 'not in the hosts file: the resolver (DNS) does not count');
  // A public domain mapped to loopback in the hosts file is not loopback (DNS rebinding).
  assert.equal(isLoopbackName('tex.example.com', HOSTS), false);
  assert.equal(isLoopbackName('oracle', HOSTS), false, 'not an internal name');
  assert.deepEqual(parseHosts(HOSTS).get('oracle.local'), ['127.0.1.1']);
  // The hosts file is read only when an internal name needs it.
  let reads = 0;
  assert.equal(isLoopbackName('127.0.0.1', () => { reads += 1; return ''; }), true);
  assert.equal(reads, 0);
  assert.deepEqual(pageAddressOf('http://127.0.0.1:9328/a?b'), { scheme: 'http', host: '127.0.0.1', port: '9328', text: 'http://127.0.0.1:9328', origin: 'http://127.0.0.1:9328' });
  assert.equal(pageAddressOf('https://tex.example.com/x').text, 'https://tex.example.com');
  assert.equal(pageAddressOf('file:///etc'), null);
});

test('local mode: the page address and what the server sees decide, with one set of rules', () => {
  setHostsReader(() => HOSTS);
  const req = (headers, peer = '127.0.0.1') => ({ headers: { host: '127.0.0.1:9328', ...headers }, socket: { remoteAddress: peer } });
  const check = (r, opts = {}) => localCheck(r, { strict: true, data: true, checkPeerUser: false, ...opts });
  const page = (p, extra = {}, peer) => req({ 'x-webaitex-page': p, ...extra }, peer);
  // Allowed, nothing shown: loopback page and peer, SSH tunnels included, internal names in the hosts file.
  assert.equal(check(page('http://127.0.0.1:9328')), null);
  assert.equal(check(page('http://localhost:9328', { host: 'localhost:9328' })), null);
  assert.equal(check(page('http://[::1]:9328', { host: '[::1]:9328' }), '::1'), null);
  assert.equal(check(page('http://127.0.0.1:19328', { host: '127.0.0.1:19328' })), null, 'an SSH tunnel: ssh -L 19328:127.0.0.1:9328');
  assert.equal(check(page('http://oracle.local:9328', { host: 'oracle.local:9328' })), null);
  // Refused: the page is not this computer (HTTPS domains included), even when the Host says 127.0.0.1.
  for (const p of ['https://tex.example.com', 'http://192.0.2.5:9328', 'http://dns-only.local:9328', 'http://nas.local:9328']) {
    const r = check(page(p));
    assert.equal(r && r.kind, 'address', p);
    assert.equal(r.code, 'address');
    assert.equal(r.address, pageAddressOf(p).text, 'scheme, host and port only');
    assert.match(r.danger, /^Danger! Local mode has no sign-in protection\./);
  }
  // The browser's Origin counts as the page address too.
  assert.equal(check(req({ origin: 'https://tex.example.com' })).kind, 'address');
  // Refused, it looks like a proxy: no address reported, a peer elsewhere, forwarding headers.
  assert.equal(check(req({ 'sec-fetch-site': 'same-origin' })).code, 'no-address');
  assert.equal(check(req({})).code, 'no-address', 'a request that reports no address');
  assert.equal(check(page('http://127.0.0.1:9328', {}, '203.0.113.9')).code, 'peer');
  assert.equal(check(page('http://127.0.0.1:9328', { 'x-forwarded-for': '203.0.113.9' })).code, 'forwarded');
  // The Host names another computer (DNS rebinding): the address it names.
  assert.equal(check(req({ host: 'rebind.example:9328', 'x-webaitex-page': 'http://127.0.0.1:9328' })).address, 'http://rebind.example:9328');
  assert.equal(check(req({ host: 'rebind.example:9328' }), { data: false }).kind, 'address');
  // Pages and assets (no workbench data) need no address.
  assert.equal(check(req({}), { strict: false, data: false }), null);
  // A passed check gives a pass cookie; with it, loads the browser makes itself pass without the header.
  let cookie = null;
  assert.equal(check(page('http://127.0.0.1:9328'), { setCookie: (c) => { cookie = c; } }), null);
  assert.match(cookie, /^webaitex_local_9328=[\w-]+; Path=\/; HttpOnly; SameSite=Strict$/);
  const pass = cookie.split(';')[0];
  assert.equal(check(req({ cookie: pass }), { strict: false }), null);
  assert.equal(check(req({ cookie: 'webaitex_local_9328=forged' }), { strict: false }).code, 'no-address');
  // The pass is not trusted from elsewhere: a proxied request with it is still refused.
  assert.equal(check(req({ cookie: pass, 'x-forwarded-for': '203.0.113.9' }), { strict: false }).code, 'forwarded');
  setHostsReader(() => { try { return fs.readFileSync('/etc/hosts', 'utf8'); } catch { return ''; } });
});

test('local mode: the start warning where it looks like a VPS, and nowhere else', () => {
  const none = { readFile: () => '', readdir: () => [] };
  assert.deepEqual(serverSignals({ env: { SSH_CONNECTION: '1 2 3 4' }, platform: 'darwin', ...none }), ['an SSH session']);
  assert.deepEqual(serverSignals({ env: {}, platform: 'linux', ...none }), ['Linux without a desktop']);
  assert.deepEqual(serverSignals({ env: {}, platform: 'darwin', cfg: { tlsCert: '/etc/cert.pem' }, ...none }), ['a TLS certificate in the configuration']);
  // A Mac, Windows (the server in WSL 2) and desktop Linux: nothing.
  assert.deepEqual(serverSignals({ env: {}, platform: 'darwin', ...none }), []);
  assert.deepEqual(serverSignals({ env: { WSL_DISTRO_NAME: 'Ubuntu' }, platform: 'linux', ...none }), []);
  assert.deepEqual(serverSignals({ env: {}, platform: 'linux', readFile: () => 'Linux version 6.6 (microsoft-standard-WSL2)', readdir: () => [] }), []);
  assert.deepEqual(serverSignals({ env: { DISPLAY: ':0' }, platform: 'linux', ...none }), []);
  assert.deepEqual(serverSignals({ env: { XDG_RUNTIME_DIR: '/run/user/1000' }, platform: 'linux', readFile: () => '', readdir: (d) => (d === '/run/user/1000' ? ['wayland-0'] : []) }), [], 'a desktop session, even for a service without DISPLAY');
  assert.deepEqual(serverSignals({ env: {}, platform: 'linux', readFile: () => '', readdir: (d) => (d === '/tmp/.X11-unix' ? ['X0'] : []) }), []);
  assert.equal(localModeWarning([]), null);
  const w = localModeWarning(['an SSH session']);
  assert.match(w, /WARNING: local mode has no sign-in/);
  assert.match(w, /without --local/);
});

test('local mode: a public address saved for sign-in mode still listens on loopback, and the warning shows on a headless server', async () => {
  const cfg = tempDir();
  fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ host: '0.0.0.0' }));
  const s = await startServer(['--local'], cfg);
  assert.match(s.base, /^http:\/\/127\.0\.0\.1:/);
  assert.match(s.log(), /ignoring the saved host 0\.0\.0\.0/);
  const ip = lanIp();
  if (ip) await assert.rejects(fetch(`http://${ip}:${s.port}/api/auth`), 'nothing listens beyond loopback');
  const headless = serverSignals().length > 0;
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(/WARNING: local mode has no sign-in/.test(s.log()), headless);
});

test('local mode over HTTP: refusals as JSON with the reason, the page itself 403 without data, WebSockets by Origin', async () => {
  const s = await startServer(['--local']);
  const r = await raw(`${s.base}/api/settings`, { headers: { 'X-WebAiTeX-Page': 'https://tex.example.com', Host: `127.0.0.1:${s.port}` } });
  assert.equal(r.status, 403);
  assert.equal(r.body.refused, 'local');
  assert.equal(r.body.kind, 'address');
  assert.equal(r.body.address, 'https://tex.example.com');
  assert.equal(r.body.settings, undefined);
  // A proxy that rewrites the Host and drops the forwarding headers, with a browser behind it: no address.
  const proxied = await raw(`${s.base}/api/settings`, { headers: { 'Sec-Fetch-Site': 'same-origin' } });
  assert.equal(proxied.status, 403);
  assert.equal(proxied.body.code, 'no-address');
  // Repository files and the raw API need the address, or the pass cookie of a passed check.
  assert.equal((await raw(`${s.base}/r/x/y.pdf`)).status, 403);
  const ok = await raw(`${s.base}/api/auth`, { headers: { 'X-WebAiTeX-Page': s.base } });
  assert.equal(ok.status, 200);
  const cookie = String(ok.headers['set-cookie']).split(';')[0];
  assert.match(cookie, new RegExp(`^webaitex_local_${s.port}=`));
  assert.notEqual((await raw(`${s.base}/r/x/y.pdf`, { headers: { Cookie: cookie } })).status, 403);
  // The page and its scripts: served (the page 403 when refused, for its refusal page); no workbench data in them.
  assert.equal((await raw(`${s.base}/`)).status, 200);
  const page = await raw(`${s.base}/`, { headers: { 'X-Forwarded-For': '203.0.113.9' } });
  assert.equal(page.status, 403);
  assert.match(page.text, /<div id="app">/);
  // WebSockets: the browser's Origin is the page's address.
  const ws = (origin) => new Promise((resolve) => { const w = new WebSocket(`${s.base.replace('http', 'ws')}/ws`, { headers: origin ? { Origin: origin } : {} }); w.on('open', () => { w.close(); resolve(true); }); w.on('error', () => resolve(false)); });
  assert.equal(await ws(s.base), true);
  assert.equal(await ws(null), false, 'no Origin, no pass');
  const viaProxy = await startProxy(s.port, '127.0.0.1');
  const wsVia = (origin) => new Promise((resolve) => { const w = new WebSocket(`ws://127.0.0.1:${viaProxy}/ws`, { headers: { Origin: origin } }); w.on('open', () => { w.close(); resolve(true); }); w.on('error', () => resolve(false)); });
  assert.equal(await wsVia('https://tex.example.com'), false, 'a proxy rewriting the Host: the Origin is the public address');
});

test('sign-in mode: the unencrypted-HTTP banner, Don’t show again by exact address, and the switch that forgets them', async () => {
  const cfg = tempDir();
  fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ httpWarningDismissed: ['http://192.0.2.5:9328'] }));
  const s = await startServer([], cfg);
  const auth = async (pageAddr) => (await (await fetch(`${s.base}/api/auth`, { headers: { 'X-WebAiTeX-Page': pageAddr } })).json()).httpWarning || null;
  assert.deepEqual(await auth('http://192.0.2.5:9329'), { address: 'http://192.0.2.5:9329' });
  assert.deepEqual(await auth('http://tex.example.com'), { address: 'http://tex.example.com' });
  assert.equal(await auth('http://192.0.2.5:9328'), null, 'Don’t show again at this exact address');
  assert.equal(await auth('https://tex.example.com'), null);
  assert.equal(await auth(s.base), null, 'loopback');
  assert.equal(await auth('http://localhost:9328'), null);
  // The dismissal needs a session; the sign-in page only closes the banner.
  assert.equal((await fetch(`${s.base}/api/settings/http-warning/dismiss`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: s.base }, body: JSON.stringify({ address: 'http://192.0.2.5:9329' }) })).status, 401);
  // Turning the warning on again forgets the remembered addresses.
  assert.deepEqual(await checkSettings({ httpWarning: true }), { httpWarning: true, httpWarningDismissed: [] });
  assert.deepEqual(await checkSettings({ httpWarning: false }), { httpWarning: false });
  await assert.rejects(checkSettings({ httpWarning: 'yes' }));
});

test('headless Chrome: a proxy that rewrites the Host to 127.0.0.1 gets the refusal page and no way through; a tunnel on loopback works', { skip: !CHROME && 'Chrome not found' }, async () => {
  const s = await startServer(['--local']);
  const ip = lanIp();
  assert.ok(ip, 'a non-loopback address of this computer');
  // The proxy listens on every address, the way a misconfigured one would.
  const proxyPort = await startProxy(s.port, '0.0.0.0');
  const page = await browser.newPage(`http://${ip}:${proxyPort}/`);
  try {
    await page.waitFor('!!document.querySelector("[data-local-refusal]")', 20000);
    assert.equal(await page.eval('document.querySelector("[data-local-refusal]").dataset.localRefusal'), 'address');
    assert.equal(await page.eval('document.querySelector("[data-refusal-address]").textContent'), `http://${ip}:${proxyPort}`);
    const text = await page.eval('document.body.innerText');
    assert.match(text, /Danger! Local mode has no sign-in protection\./);
    assert.match(text, /If you run WebAiTeX on a VPS,/);
    assert.match(text, /ngrok, cloudflared or Tailscale Serve/);
    assert.equal(await page.eval('!!document.querySelector("[data-activity], .activity-bar, button")'), false, 'no workbench, no continue button');
    // Reloading asks again, and is refused the same way.
    await page.eval('location.reload()');
    await new Promise((r) => setTimeout(r, 500));
    await page.waitFor('!!document.querySelector("[data-local-refusal]")', 20000);
    // Workbench data through the proxy, as the page would ask: refused.
    assert.equal(await page.eval(`fetch('/api/settings').then((r) => r.status)`), 403);
    assert.equal(await page.eval(`fetch('/r/x/y.pdf').then((r) => r.status)`), 403);
  } finally { await page.close(); }
  // The same proxy on this computer's loopback (like an SSH tunnel): the workbench opens, no warning.
  const tunnel = await startProxy(s.port, '127.0.0.1');
  const ok = await browser.newPage(`http://127.0.0.1:${tunnel}/`);
  try {
    await ok.waitFor('!!document.querySelector("[data-activity]")', 20000);
    assert.equal(await ok.eval('!!document.querySelector("[data-local-refusal], .http-warning")'), false);
  } finally { await ok.close(); }
});

test('headless Chrome: sign-in mode over HTTP at another address shows the banner on the sign-in page, with Close only', { skip: !CHROME && 'Chrome not found' }, async () => {
  const s = await startServer(['--host', '0.0.0.0']);
  const ip = lanIp();
  assert.ok(ip);
  const page = await browser.newPage(`http://${ip}:${s.port}/`);
  try {
    await page.waitFor('!!document.querySelector(".http-warning")', 20000);
    assert.equal(await page.eval('document.querySelector(".http-warning").dataset.httpWarning'), `http://${ip}:${s.port}`);
    assert.match(await page.eval('document.querySelector(".http-warning").innerText'), /Danger! This connection is not encrypted\./);
    assert.equal(await page.eval('!!document.querySelector("[data-action=http-warning-never]")'), false, 'the sign-in page has Close only');
    await page.click('[data-action=http-warning-close]');
    await page.waitFor('!document.querySelector(".http-warning")');
    assert.equal(await page.eval('!!document.querySelector(".login")'), true);
  } finally { await page.close(); }
  // At this computer's loopback address: no banner.
  const local = await browser.newPage(`http://127.0.0.1:${s.port}/`);
  try {
    await local.waitFor('!!document.querySelector(".login")', 20000);
    assert.equal(await local.eval('!!document.querySelector(".http-warning")'), false);
  } finally { await local.close(); }
});
