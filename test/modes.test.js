// Authenticated and local operating modes: run with `npm test`.
// Each server runs in its own process with a temporary configuration
// directory, so the user's settings and sessions are never touched.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { isLoopbackAddress, isLoopbackHost, isLocalHostHeader, peerUids } from '../server/localmode.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'webaitex.js');
const children = [];
const tempDirs = [];

function tempConfig() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-test-'));
  tempDirs.push(dir);
  return dir;
}

/** Start a server on a free port; resolves with its base URL once it listens. */
function startServer(args, extraEnv = {}) {
  const cfg = tempConfig();
  const child = spawn(process.execPath, [CLI, 'serve', '--port', '0', ...args], {
    env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg, WEBAITEX_MODE: '', ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${out}`)), 15000);
    const onData = (d) => {
      out += d;
      const m = /listening on (http:\/\/[^\s]+)/.exec(out);
      if (m) { clearTimeout(timer); resolve({ base: m[1], log: () => out, cfg, child }); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited (${code}):\n${out}`)); });
  });
}

after(() => {
  for (const c of children) c.kill('SIGTERM');
  for (const d of tempDirs) fs.rmSync(d, { recursive: true, force: true });
});

const get = (url, headers = {}) => fetch(url, { headers });

/** A GET with headers fetch() does not let us set (Host). */
function rawGet(url, headers) {
  return new Promise((resolve, reject) => {
    http.get(url, { headers }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
  });
}

test('loopback helpers', () => {
  for (const a of ['127.0.0.1', '127.9.9.9', '::1', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1']) assert.ok(isLoopbackAddress(a), a);
  for (const a of ['10.0.0.1', '192.168.1.2', '::', '::2', 'fe80::1', '::ffff:10.0.0.1', '', undefined, 'localhost']) assert.ok(!isLoopbackAddress(a), String(a));
  for (const h of ['127.0.0.1', 'localhost', '::1', '[::1]', ' LOCALHOST ']) assert.ok(isLoopbackHost(h), h);
  for (const h of ['0.0.0.0', '::', '192.168.1.2', 'example.com', '']) assert.ok(!isLoopbackHost(h), h);
  for (const h of ['localhost:9328', '127.0.0.1:9328', '[::1]:9328', 'app.localhost:1', 'LOCALHOST']) assert.ok(isLocalHostHeader(h), h);
  for (const h of ['evil.example', '127.0.0.1.nip.io', 'localhost.evil.example:9328', '', undefined]) assert.ok(!isLocalHostHeader(h), String(h));
});

test('peer user lookup reads the socket tables (Linux)', { skip: process.platform !== 'linux' }, () => {
  // Our connection: local port 9328 (0x2470), remote port 40000 (0x9C40). The
  // peer socket is the entry whose local port is 40000 and remote port 9328.
  const header = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n';
  const table = (uid) => `${header}   0: 0100007F:9C40 0100007F:2470 01 00000000:00000000 00:00000000 00000000  ${uid}        0 1 1 0000000000000000 20 4 30 10 -1\n`
    + '   1: 0100007F:2470 0100007F:9C40 01 00000000:00000000 00:00000000 00000000  1000        0 2 1 0000000000000000 20 4 30 10 -1\n';
  const socket = { localPort: 9328, remotePort: 40000 };
  assert.deepEqual(peerUids(socket, (f) => (f.endsWith('6') ? header : table(1234))), [1234]);
  assert.deepEqual(peerUids(socket, () => header), []);
  assert.equal(peerUids(socket, () => { throw new Error('no /proc'); }), null);
});

test('authenticated mode requires sign-in', async () => {
  const { base } = await startServer([]);
  const auth = await (await get(`${base}/api/auth`)).json();
  assert.equal(auth.mode, 'auth');
  assert.equal(auth.authenticated, false);
  // Before sign-in: the server's version and the one desktop version it requires.
  const required = JSON.parse(fs.readFileSync(new URL('../electron/package.json', import.meta.url), 'utf8')).version;
  assert.equal(auth.version, JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
  assert.equal(auth.desktopVersion, required);
  assert.ok(!('desktopMin' in auth) && !('desktopFeatures' in auth));
  assert.equal((await get(`${base}/api/settings`)).status, 401);
  const visit = await (await fetch(`${base}/api/session/visit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
  assert.equal(visit.authenticated, false);
  // The sign-in flow is available.
  const r = await fetch(`${base}/api/login/request`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 200);
  assert.match((await r.json()).requestId, /^[a-zA-Z0-9]{10}$/);
  // A WebSocket without a session is refused.
  await assert.rejects(new Promise((resolve, reject) => { const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`); ws.on('open', resolve); ws.on('error', reject); }));
});

test('local mode: no sign-in from this computer', async () => {
  const { base, cfg } = await startServer(['--local']);
  const auth = await (await get(`${base}/api/auth`)).json();
  assert.equal(auth.mode, 'local');
  assert.equal(auth.authenticated, true);
  assert.equal(auth.desktopVersion, JSON.parse(fs.readFileSync(new URL('../electron/package.json', import.meta.url), 'utf8')).version);
  const settings = await get(`${base}/api/settings`);
  assert.equal(settings.status, 200);
  assert.equal((await settings.json()).configDir, cfg);
  assert.equal((await get(base.replace('127.0.0.1', 'localhost') + '/api/settings')).status, 200);
  assert.equal((await get(`${base}/api/settings`, { 'Sec-Fetch-Site': 'same-origin' })).status, 200);
  // The workbench page can be opened from a link on another site.
  assert.equal((await get(`${base}/`, { 'Sec-Fetch-Site': 'cross-site' })).status, 200);
  // A WebSocket from the workbench's origin connects.
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, { headers: { Origin: base } });
    ws.on('open', () => { ws.close(); resolve(); });
    ws.on('error', reject);
  });
  // No sign-in, sessions are never stored.
  assert.equal(fs.existsSync(path.join(cfg, 'sessions.json')), false);
});

test('local mode has no share links; authenticated mode keeps them', async () => {
  const { base } = await startServer(['--local']);
  const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
  assert.equal((await get(`${base}/api/shares`)).status, 403);
  assert.equal((await post('/api/shares', { repo: '/tmp', path: 'a.tex' })).status, 403);
  assert.equal((await post('/api/shares/for-path', { path: '/tmp/a.tex' })).status, 403);
  assert.equal((await post('/api/shares/revoke', { id: 'x' })).status, 403);
  assert.equal((await get(`${base}/s/0b8f3c1e-0000-4000-8000-000000000000`)).status, 404);
  assert.equal((await get(`${base}/api/share/info?id=x`)).status, 404);
  assert.equal((await get(`${base}/api/share/text?id=x`)).status, 404);
  // Authenticated mode: the share page is served and the share routes exist (they need sign-in).
  const auth = await startServer([]);
  assert.equal((await get(`${auth.base}/s/0b8f3c1e-0000-4000-8000-000000000000`)).status, 200);
  assert.equal((await get(`${auth.base}/api/shares`)).status, 401);
});

test('local mode: every share-link menu item is hidden, direct and WebAiTeX links stay', () => {
  const files = ['web/links.js', 'web/components/DocToolbar.jsx', 'web/mobile/MobileApp.jsx', 'web/repository-browser/HomeBrowser.jsx'];
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    for (const line of src.split('\n').filter((l) => /t\('(Share file…|Create share link…)'\)/.test(l) && !/^\s*(\/\/|\*)/.test(l))) {
      assert.match(line, /sharingAvailable\(\)/, `${f}: ${line.trim()}`);
    }
  }
  const links = fs.readFileSync(path.join(ROOT, 'web/links.js'), 'utf8');
  assert.match(links, /export const sharingAvailable = \(\) => getState\(\)\.auth\?\.mode !== 'local'/);
  assert.match(links, /label: t\('Copy direct link'\), action: 'copy-direct-link', \.\.\.off,/);
  assert.match(links, /label: t\('Copy WebAiTeX link'\), action: 'copy-webaitex-link', \.\.\.off,/);
  const settings = fs.readFileSync(path.join(ROOT, 'web/components/Settings.jsx'), 'utf8');
  assert.match(settings, /!localMode\(\) && \{ id: 'sharing'/);
});

test('local mode refuses requests that do not come from this computer\'s browser', async () => {
  const { base } = await startServer(['--local']);
  const port = new URL(base).port;
  const cases = [
    ['reverse proxy (X-Forwarded-For)', { 'X-Forwarded-For': '203.0.113.9' }],
    ['reverse proxy (Forwarded)', { Forwarded: 'for=203.0.113.9' }],
    ['reverse proxy (X-Real-IP)', { 'X-Real-IP': '203.0.113.9' }],
    ['cross-site fetch', { 'Sec-Fetch-Site': 'cross-site' }],
    ['same-site fetch from another port', { 'Sec-Fetch-Site': 'same-site' }],
    ['foreign Origin', { Origin: 'http://evil.example' }],
  ];
  // DNS rebinding: a foreign site's name resolved to 127.0.0.1.
  assert.equal(await rawGet(`${base}/api/settings`, { Host: `rebind.example:${port}` }), 403);
  assert.equal(await rawGet(`${base}/`, { Host: `rebind.example:${port}` }), 403);
  assert.equal(await rawGet(`${base}/api/settings`, { Host: `localhost:${port}` }), 200);
  for (const [what, headers] of cases) {
    const r = await get(`${base}/api/settings`, headers);
    assert.equal(r.status, 403, what);
  }
  // State-changing request from another origin.
  const post = await fetch(`${base}/api/settings/restore-defaults`, { method: 'POST', headers: { Origin: 'http://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(post.status, 403);
  // Sign-in routes do not exist in local mode.
  const login = await fetch(`${base}/api/login/request`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(login.status, 400);
  // The listening address cannot be moved off this computer.
  const host = await fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ host: '0.0.0.0' }) });
  assert.equal(host.status, 400);
  const ok = await fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ host: 'localhost' }) });
  assert.equal(ok.status, 200);
  // WebSockets from other origins are refused.
  await assert.rejects(new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, { headers: { Origin: 'http://evil.example' } });
    ws.on('open', resolve); ws.on('error', reject);
  }));
});

test('local mode via WEBAITEX_MODE and status output', async () => {
  const { base, cfg } = await startServer([], { WEBAITEX_MODE: 'local' });
  assert.equal((await (await get(`${base}/api/auth`)).json()).mode, 'local');
  const st = spawnSync(process.execPath, [CLI, 'status'], { env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg }, encoding: 'utf8' });
  assert.equal(st.status, 0, st.stderr);
  assert.match(st.stdout, /Mode: local/);
});

test('local mode will not listen beyond this computer', () => {
  const cfg = tempConfig();
  const r = spawnSync(process.execPath, [CLI, 'serve', '--local', '--host', '0.0.0.0', '--port', '0'], { env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg }, encoding: 'utf8', timeout: 15000 });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /not a loopback address/);
});

test('local mode ignores a non-loopback host saved for authenticated mode', async () => {
  const cfg = tempConfig();
  fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ host: '0.0.0.0' }));
  const child = spawn(process.execPath, [CLI, 'serve', '--local', '--port', '0'], { env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg, WEBAITEX_MODE: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  const out = await new Promise((resolve, reject) => {
    let s = '';
    child.stdout.on('data', (d) => { s += d; if (/WebAiTeX .* listening on/.test(s)) resolve(s); });
    child.on('exit', () => reject(new Error(s)));
  });
  assert.match(out, /listening on http:\/\/127\.0\.0\.1:\d+/);
});

test('command-line validation', () => {
  const env = { ...process.env, WEBAITEX_CONFIG_DIR: tempConfig() };
  const bad = spawnSync(process.execPath, [CLI, 'serve', '--lcoal'], { env, encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /Unknown option: --lcoal/);
  const mode = spawnSync(process.execPath, [CLI, 'serve'], { env: { ...env, WEBAITEX_MODE: 'open' }, encoding: 'utf8' });
  assert.equal(mode.status, 2);
  const help = spawnSync(process.execPath, [CLI, '--help'], { env, encoding: 'utf8' });
  assert.match(help.stdout, /--local/);
});

test('environment file: proxy settings for the service', async () => {
  const { loadEnvironmentFile } = await import('../server/envfile.js');
  const dir = tempConfig();
  const file = path.join(dir, 'environment');
  assert.deepEqual(loadEnvironmentFile(file, {}), []); // no file
  fs.writeFileSync(file, [
    '# proxy for the AI CLIs',
    'HTTPS_PROXY=http://proxy.example:3128',
    'export http_proxy="http://proxy.example:3128"',
    "NO_PROXY='example.org'",
    'PATH=/should/not/replace',
    'not a variable',
    '',
  ].join('\n'));
  const env = { PATH: '/usr/bin' };
  const applied = loadEnvironmentFile(file, env);
  assert.deepEqual(applied, ['HTTPS_PROXY', 'http_proxy', 'NO_PROXY']);
  assert.equal(env.PATH, '/usr/bin');
  assert.equal(env.HTTPS_PROXY, 'http://proxy.example:3128');
  assert.equal(env.http_proxy, 'http://proxy.example:3128');
  assert.equal(env.NO_PROXY, 'example.org,localhost,127.0.0.1,::1');
  assert.equal(env.no_proxy, 'localhost,127.0.0.1,::1');
  // The server reports the names it applied (never the values).
  fs.writeFileSync(path.join(dir, 'environment'), 'HTTPS_PROXY=http://user:secret@proxy.example:3128\n');
  const child = spawn(process.execPath, [CLI, 'serve', '--local', '--port', '0'], { env: { ...process.env, WEBAITEX_CONFIG_DIR: dir, WEBAITEX_MODE: '', HTTPS_PROXY: '', https_proxy: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  const out = await new Promise((resolve, reject) => {
    let s = '';
    child.stdout.on('data', (d) => { s += d; if (/WebAiTeX .* listening on/.test(s)) resolve(s); });
    child.on('exit', () => reject(new Error(s)));
  });
  assert.match(out, /Environment from .*environment: HTTPS_PROXY/);
  assert.doesNotMatch(out, /secret/);
});

test('the server stores no interface language: each device keeps its own', async () => {
  const { base, cfg } = await startServer(['--local']);
  const json = { 'Content-Type': 'application/json' };
  const auth = await (await get(`${base}/api/auth`)).json();
  assert.ok(!('language' in auth));
  const put = await (await fetch(`${base}/api/settings`, { method: 'PUT', headers: json, body: JSON.stringify({ language: 'de', swapPanels: true }) })).json();
  assert.ok(!('language' in put.settings));
  assert.equal(put.settings.swapPanels, true);
  const saved = JSON.parse(fs.readFileSync(path.join(cfg, 'config.json'), 'utf8'));
  assert.ok(!('language' in saved));
  const restored = await (await fetch(`${base}/api/settings/restore-defaults`, { method: 'POST', headers: json, body: '{}' })).json();
  assert.ok(!restored.keys.includes('language'));
  // The CLI refuses it like any unknown setting.
  const r = spawnSync(process.execPath, [CLI, 'config', 'set', 'language', 'de'], { env: { ...process.env, WEBAITEX_CONFIG_DIR: tempConfig() }, encoding: 'utf8' });
  assert.notEqual(r.status, 0);
});

test('agentAppearance: per harness, off by default, merged, validated; switching off keeps the values', async () => {
  const { base, cfg } = await startServer(['--local']);
  const put = async (v) => fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentAppearance: v }) });
  const initial = (await (await get(`${base}/api/settings`)).json()).settings.agentAppearance;
  assert.deepEqual(initial, { codex: { enabled: false, name: '', emoji: '' }, claude: { enabled: false, name: '', emoji: '' } });
  let r = await put({ codex: { enabled: true, name: '  Qwen ', emoji: '🐼' } });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).settings.agentAppearance.codex, { enabled: true, name: 'Qwen', emoji: '🐼' });
  r = await (await put({ codex: { enabled: false } })).json();
  assert.deepEqual(r.settings.agentAppearance.codex, { enabled: false, name: 'Qwen', emoji: '🐼' }, 'the values are kept');
  assert.deepEqual(r.settings.agentAppearance.claude, { enabled: false, name: '', emoji: '' }, 'each harness its own');
  assert.equal((await put({ claude: { emoji: '' } })).status, 200, 'a blank emoji: the native icon');
  for (const bad of [{ codex: { emoji: 'ab' } }, { codex: { emoji: '🐼🐼' } }, { codex: { name: 'x'.repeat(41) } }, { codex: { enabled: 'yes' } }, { opencode: {} }, { codex: { model: 'x' } }]) {
    assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cfg, 'config.json'), 'utf8')).agentAppearance.codex, { enabled: false, name: 'Qwen', emoji: '🐼' });
});
