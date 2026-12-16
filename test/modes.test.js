// Authenticated and local operating modes: run with `npm test`.
// Each server runs in its own process with a temporary configuration
// directory, so the user's settings and sessions are never touched.
import './fixtures/pageaddress.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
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
  assert.equal(await rawGet(`${base}/api/settings`, { Host: `localhost:${port}`, 'X-WebAiTeX-Page': `http://localhost:${port}` }), 200);
  // Workbench data needs the page's address (update37): a proxy that rewrites the Host is no browser of this computer.
  assert.equal(await rawGet(`${base}/api/settings`, { Host: `localhost:${port}` }), 403);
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

/** A real PNG of w × h (transparent), with extra bytes in a text chunk to make it bigger. */
function png(w, h, pad = 0) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    ...(pad ? [chunk('tEXt', Buffer.concat([Buffer.from('pad\0'), crypto.randomBytes(pad)]))] : []), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('agentAppearance: per harness, off by default, merged, validated; switching off keeps the values; an icon must be uploaded first', async () => {
  const { base, cfg } = await startServer(['--local']);
  const put = async (v) => fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ agentAppearance: v }) });
  const initial = (await (await get(`${base}/api/settings`)).json()).settings.agentAppearance;
  assert.deepEqual(initial, { codex: { enabled: false, name: '', icon: '' }, claude: { enabled: false, name: '', icon: '' }, antigravity: { enabled: false, name: '', icon: '' } });
  const icon = (await (await fetch(`${base}/api/icons`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: png(256, 256) })).json()).name;
  assert.match(icon, /^[0-9a-f]{20}\.png$/);
  let r = await put({ codex: { enabled: true, name: '  Qwen ', icon } });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).settings.agentAppearance.codex, { enabled: true, name: 'Qwen', icon });
  r = await (await put({ codex: { enabled: false } })).json();
  assert.deepEqual(r.settings.agentAppearance.codex, { enabled: false, name: 'Qwen', icon }, 'the values are kept');
  assert.deepEqual(r.settings.agentAppearance.claude, { enabled: false, name: '', icon: '' }, 'each harness its own');
  assert.equal((await put({ claude: { icon: '' } })).status, 200, 'a blank icon: the native one');
  for (const bad of [{ codex: { icon: '🐼' } }, { codex: { icon: 'ffffffffffffffffffff.png' } }, { codex: { icon: '../config.json' } }, { codex: { emoji: '🐼' } },
    { codex: { name: 'x'.repeat(41) } }, { codex: { enabled: 'yes' } }, { opencode: {} }, { codex: { model: 'x' } }]) {
    assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cfg, 'config.json'), 'utf8')).agentAppearance.codex, { enabled: false, name: 'Qwen', icon });
});

test('icons: the server takes only a PNG of at most 256 × 256 and 512 KB, stores it in icons/ and serves it; the avatar is default, none or an upload', async () => {
  const { base, cfg } = await startServer(['--local']);
  const upload = (body) => fetch(`${base}/api/icons`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body });
  const ok = await upload(png(200, 80));
  assert.equal(ok.status, 200);
  const { name } = await ok.json();
  const stored = path.join(cfg, 'icons', name);
  assert.ok(fs.existsSync(stored));
  const served = await get(`${base}/api/icons?name=${name}`);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), fs.readFileSync(stored));
  assert.equal((await upload(png(200, 80))).status, 200, 'the same image again: the same name');
  assert.deepEqual(fs.readdirSync(path.join(cfg, 'icons')), [name]);
  // Refused: not a PNG (SVG, JPEG, text), larger than 256 px, larger than 512 KB.
  assert.equal((await upload(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'))).status, 400);
  assert.equal((await upload(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).status, 400);
  assert.equal((await upload(png(257, 10))).status, 400);
  assert.equal((await upload(png(10, 300))).status, 400);
  assert.equal((await upload(png(64, 64, 600 * 1024))).status, 413);
  assert.deepEqual(fs.readdirSync(path.join(cfg, 'icons')), [name], 'nothing refused was stored');
  assert.equal((await get(`${base}/api/icons?name=..%2Fconfig.json`)).status, 404);
  assert.equal((await get(`${base}/api/icons?name=ffffffffffffffffffff.png`)).status, 404);
  // The avatar.
  const set = (v) => fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userAvatar: v }) });
  assert.equal((await (await get(`${base}/api/settings`)).json()).settings.userAvatar, 'default');
  assert.equal((await (await set(name)).json()).settings.userAvatar, name);
  assert.equal((await (await set(null)).json()).settings.userAvatar, null);
  assert.equal((await (await set('default')).json()).settings.userAvatar, 'default');
  for (const bad of ['✍🏻', 'ffffffffffffffffffff.png', '', 3]) assert.equal((await set(bad)).status, 400, JSON.stringify(bad));
  const emoji = await (await fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userEmoji: '✍🏻' }) })).json();
  assert.ok(!('userEmoji' in emoji.settings), 'no emoji setting any more');
  assert.ok(!('userEmoji' in JSON.parse(fs.readFileSync(path.join(cfg, 'config.json'), 'utf8'))));
});

test('Restore all default settings: the default avatar, no uploaded model icons (names and switches stay); old emoji settings are ignored', async () => {
  const cfg = tempConfig();
  fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ userEmoji: '🐼', agentAppearance: { codex: { enabled: true, name: 'Qwen', emoji: '🐼' } } }));
  const { base } = await startServer(['--local'], { WEBAITEX_CONFIG_DIR: cfg });
  let s = (await (await get(`${base}/api/settings`)).json()).settings;
  assert.equal(s.userAvatar, 'default', 'an old emoji: the default avatar');
  assert.ok(!('userEmoji' in s));
  assert.deepEqual(s.agentAppearance.codex, { enabled: true, name: 'Qwen', icon: '' }, 'an old emoji: the native icon');
  const json = { 'Content-Type': 'application/json' };
  const up = async (w) => (await (await fetch(`${base}/api/icons`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, body: png(w, w) })).json()).name;
  const a = await up(32);
  const b = await up(48);
  await fetch(`${base}/api/settings`, { method: 'PUT', headers: json, body: JSON.stringify({ userAvatar: a, agentAppearance: { codex: { icon: b }, claude: { enabled: true, icon: b } } }) });
  const r = await (await fetch(`${base}/api/settings/restore-defaults`, { method: 'POST', headers: json, body: '{}' })).json();
  assert.equal(r.settings.userAvatar, 'default');
  assert.deepEqual(r.settings.agentAppearance, { codex: { enabled: true, name: 'Qwen', icon: '' }, claude: { enabled: true, name: '', icon: '' }, antigravity: { enabled: false, name: '', icon: '' } });
});
