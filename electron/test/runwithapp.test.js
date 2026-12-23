// Run this server with the app: the login shell's environment, the checkout,
// Node.js against engines, and when servers start and stop.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MARK, envCommand, parseMarkedEnv, readShellEnv, satisfies, findNode, FALLBACK_PATH } = require('../src/shared/shellenv');
const { checkCheckout, guideUrl } = require('../src/shared/checkout');
const { createRunner, RunError, STOP_AFTER_MS } = require('../src/shared/runner');
const { prepareServer } = require('../src/shared/localserver');

// ---- the shell environment

test('the marked environment is parsed (NUL-separated, noise around it ignored)', () => {
  const out = `Last login: today\nmotd${MARK}PATH=/opt/homebrew/bin:/usr/bin\0HTTPS_PROXY=http://p:3128\0MULTI=a\nb\0EMPTY=\0${MARK}bye`;
  assert.deepEqual(parseMarkedEnv(out), { PATH: '/opt/homebrew/bin:/usr/bin', HTTPS_PROXY: 'http://p:3128', MULTI: 'a\nb', EMPTY: '' });
  assert.equal(parseMarkedEnv('no markers'), null);
  assert.match(envCommand(), /env -0/);
});

test('the login shell is read with -l -i -c, and only PATH and the proxies are kept', async () => {
  const calls = [];
  const run = async (cmd, args, opts) => { calls.push({ cmd, args, opts }); return { stdout: `${MARK}PATH=/a:/b\0HOME=/home/u\0http_proxy=x\0SECRET=s\0${MARK}` }; };
  const r = await readShellEnv({ platform: 'darwin', shell: '/bin/zsh', run });
  assert.deepEqual(r, { env: { PATH: '/a:/b', http_proxy: 'x' }, error: null });
  assert.equal(calls[0].cmd, '/bin/zsh');
  assert.deepEqual(calls[0].args.slice(0, 3), ['-l', '-i', '-c']);
  assert.equal(calls[0].opts.timeout, 10000, 'a 10 s timeout');
  await readShellEnv({ platform: 'win32', run });
  assert.equal(calls[1].cmd, 'wsl.exe');
  assert.deepEqual(calls[1].args.slice(0, 3), ['--exec', 'bash', '-lic'], 'Windows: bash -lic in the default WSL distribution');
});

test('a shell that times out or prints nothing: a default PATH, and why', async () => {
  const timeout = await readShellEnv({ platform: 'linux', shell: '/bin/bash', run: async () => { const e = new Error('Command failed'); e.killed = true; throw e; } });
  assert.equal(timeout.env.PATH, FALLBACK_PATH);
  assert.match(timeout.error, /timed out after 10 s/);
  const empty = await readShellEnv({ platform: 'linux', shell: '/bin/bash', run: async () => ({ stdout: 'oops' }) });
  assert.equal(empty.env.PATH, FALLBACK_PATH);
  assert.match(empty.error, /printed no environment/);
  // A real shell (this computer's /bin/sh): PATH comes back.
  const real = await readShellEnv({ platform: process.platform, shell: '/bin/sh' });
  assert.ok(real.env.PATH && real.env.PATH.includes('/'), JSON.stringify(real));
});

test('Node.js from the PATH, checked against engines', () => {
  const have = new Set(['/opt/node/bin/node', '/usr/bin/node']);
  assert.equal(findNode('/x:/opt/node/bin:/usr/bin', { exists: (p) => have.has(p) }), '/opt/node/bin/node');
  assert.equal(findNode('/x:relative', { exists: () => true }), '/x/node');
  assert.equal(findNode('/x', { exists: () => false }), null);
  assert.equal(satisfies('v22.12.0', '>=22.12.0'), true);
  assert.equal(satisfies('v22.11.9', '>=22.12.0'), false);
  assert.equal(satisfies('v24.1.0', '>=22.12.0'), true);
  assert.equal(satisfies('v20.18.0', '>=20'), true);
  assert.equal(satisfies('v18.0.0', '>=20 || >=18.19'), false);
  assert.equal(satisfies('v18.20.0', '>=20 || >=18.19'), true);
  assert.equal(satisfies('v22.1.0', '^22'), true);
  assert.equal(satisfies('v23.0.0', '^22'), false);
  assert.equal(satisfies('', '>=20'), false);
  const engines = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')).engines.node;
  assert.equal(satisfies(process.version, engines), true, `this Node.js satisfies the checkout's engines (${engines})`);
});

// ---- the checkout

test('checkout detection: valid, missing, not installed, not built, each with its command', () => {
  const ok = new Set(['/c/bin/webaitex.js', '/c/node_modules/ws/package.json', '/c/dist/index.html']);
  assert.deepEqual(checkCheckout('/c', { exists: (p) => ok.has(p) }), { ok: true });
  const missing = checkCheckout('/c', { exists: () => false });
  assert.equal(missing.missing, 'checkout');
  assert.equal(missing.command, 'git clone https://github.com/kirbyr2/webaitex.git /c && cd /c && scripts/install.sh');
  const deps = checkCheckout('/c/', { exists: (p) => p === '/c/bin/webaitex.js' });
  assert.deepEqual(deps, { ok: false, missing: 'deps', command: 'cd /c && scripts/install.sh' });
  const build = checkCheckout('/c', { exists: (p) => p !== '/c/dist/index.html' });
  assert.deepEqual(build, { ok: false, missing: 'build', command: 'cd /c && scripts/install.sh' });
  assert.equal(checkCheckout('/my papers/wt', { exists: () => false }).command.includes('"/my papers/wt"'), true, 'a path with a space is quoted');
  // This repository is a valid checkout once installed and built.
  const here = path.resolve(__dirname, '..', '..');
  const r = checkCheckout(here, { exists: fs.existsSync });
  assert.ok(r.ok || ['deps', 'build'].includes(r.missing));
});

test('guide links: the app\'s language when that guide exists, else English, at the section', () => {
  assert.equal(guideUrl('zh-Hant', 'this-computer'), 'https://github.com/kirbyr2/webaitex/blob/main/docs/install/zh-Hant.md#this-computer');
  assert.equal(guideUrl('es', 'vps'), 'https://github.com/kirbyr2/webaitex/blob/main/docs/install/en.md#vps');
  for (const lang of ['en', 'zh', 'zh-Hant', 'ja', 'fr', 'de', 'ru']) {
    const doc = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'install', `${lang}.md`), 'utf8');
    for (const id of ['app', 'this-computer', 'vps', 'update']) assert.ok(doc.includes(`<a id="${id}"></a>`), `${lang}.md has the anchor ${id}`);
  }
});

// ---- preparing a server

test('prepare: the checkout, then Node.js from the login shell checked against engines', async () => {
  const files = new Map([
    ['/home/u/.local/share/webaitex/bin/webaitex.js', ''],
    ['/home/u/.local/share/webaitex/node_modules/ws/package.json', ''],
    ['/home/u/.local/share/webaitex/dist/index.html', ''],
    ['/home/u/.local/share/webaitex/package.json', JSON.stringify({ engines: { node: '>=22.12.0' } })],
  ]);
  let version = 'v22.12.0';
  const host = {
    home: async () => '/home/u',
    exists: async (p) => files.has(p),
    read: async (p) => files.get(p),
    run: async (cmd, args) => (cmd === 'env' ? { code: 0, stdout: '/usr/local/bin/node\n' } : { code: 0, stdout: `${version}\n` }),
  };
  const shellEnv = async () => ({ env: { PATH: '/usr/local/bin:/usr/bin' }, error: null });
  // Windows-style (inside WSL): node is looked up with `command -v` there.
  const cfg = await prepareServer({ checkout: null }, { platform: 'win32', host, shellEnv });
  assert.deepEqual(cfg, { checkout: '/home/u/.local/share/webaitex', node: '/usr/local/bin/node', env: { PATH: '/usr/local/bin:/usr/bin' }, envError: null });
  version = 'v20.0.0';
  await assert.rejects(prepareServer({ checkout: null }, { platform: 'win32', host, shellEnv }), (e) => e instanceof RunError && e.key === 'nodeVersion' && e.vars.range === '>=22.12.0');
  files.delete('/home/u/.local/share/webaitex/dist/index.html');
  await assert.rejects(prepareServer({ checkout: '~/.local/share/webaitex' }, { platform: 'win32', host, shellEnv }), (e) => e.key === 'checkout_build' && e.command === 'cd /home/u/.local/share/webaitex && scripts/install.sh');
  // No node on the PATH: the server list shows it, with the guide.
  const none = { ...host, exists: async (p) => p.endsWith('webaitex.js') || p.endsWith('ws/package.json') || p.endsWith('index.html'), run: async () => ({ code: 1, stdout: '' }) };
  await assert.rejects(prepareServer({ checkout: '/c' }, { platform: 'win32', host: none, shellEnv }), (e) => e.key === 'noNode' && e.guide === 'this-computer');
});

// ---- start, attach and stop

function fakeTimers() {
  let now = 0;
  const list = [];
  return {
    setTimeout: (fn, ms) => { const t = { fn, at: now + ms, done: false }; list.push(t); return t; },
    clearTimeout: (t) => { if (t) t.done = true; },
    advance(ms) { now += ms; for (const t of list) if (!t.done && t.at <= now) { t.done = true; t.fn(); } },
  };
}

function harness({ answering = false } = {}) {
  const timers = fakeTimers();
  const log = [];
  const runner = createRunner({
    probe: async () => answering,
    prepare: async (s) => ({ checkout: '/c', node: '/n', env: { PATH: '/bin' }, port: s.address.port }),
    start: async (s) => { log.push(`start ${s.id}`); return { url: 'u', stop: async () => { log.push(`stop ${s.id}`); } }; },
    timers,
  });
  return { runner, timers, log };
}
const local = { id: 'a', address: { protocol: 'http', host: '127.0.0.1', port: 9328 }, run: true };
const flush = () => new Promise((r) => setImmediate(r));

test('a server run with the app starts with its first window and stops 30 s after its last one', async () => {
  const { runner, timers, log } = harness();
  assert.equal(STOP_AFTER_MS, 30000);
  await runner.acquire(local, 1, 'http://127.0.0.1:9328/');
  await runner.acquire(local, 2, 'http://127.0.0.1:9328/');
  assert.deepEqual(log, ['start a'], 'started once');
  runner.release('a', 1);
  timers.advance(60000);
  assert.deepEqual(log, ['start a'], 'a window still uses it');
  runner.release('a', 2);
  timers.advance(29999);
  await flush();
  assert.deepEqual(log, ['start a']);
  timers.advance(1);
  await flush();
  assert.deepEqual(log, ['start a', 'stop a']);
  assert.equal(runner.started('a'), false);
});

test('a window that comes back in time keeps it running; quitting stops it', async () => {
  const { runner, timers, log } = harness();
  await runner.acquire(local, 1, 'u');
  runner.release('a', 1);
  timers.advance(20000);
  await runner.acquire(local, 3, 'u'); // moved back, or a new window
  timers.advance(60000);
  await flush();
  assert.deepEqual(log, ['start a']);
  await runner.stopAll();
  assert.deepEqual(log, ['start a', 'stop a']);
});

test('a server that already answers is used and never stopped', async () => {
  const { runner, timers, log } = harness({ answering: true });
  const r = await runner.acquire(local, 1, 'u');
  assert.equal(r.attached, true);
  runner.release('a', 1);
  timers.advance(60000);
  await runner.stopAll();
  assert.deepEqual(log, [], 'attached only');
});

test('a failed start is reported and tried again next time', async () => {
  let fail = true;
  const runner = createRunner({
    probe: async () => false,
    prepare: async () => { if (fail) throw new RunError('noNode'); return {}; },
    start: async () => ({ stop: async () => {} }),
    timers: fakeTimers(),
  });
  await assert.rejects(runner.acquire(local, 1, 'u'), (e) => e.key === 'noNode');
  fail = false;
  await runner.acquire(local, 1, 'u');
  assert.equal(runner.started('a'), true);
});

test('quitting the app stops the servers it started (main process wiring)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'shared', 'app.js'), 'utf8');
  assert.match(src, /setupQuitting\(\{ app, stopServers: \(\) => runner\.stopAll\(\) \}\)/);
  assert.match(src, /win\.on\('closed'[\s\S]*runner\.release\(serverId, id\)/);
  assert.ok(os.EOL);
});
