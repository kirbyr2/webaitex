'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { BOOT, backendCommand, listeningUrl, probe, startBackend } = require('../src/shared/backend');

const checkout = path.resolve(__dirname, '..', '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wtx-desktop-'));
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('the backend command on Linux / macOS and on Windows (WSL 2): always local mode', () => {
  const cfg = { checkout: '/home/u/.local/share/webaitex', node: '/usr/bin/node', env: { PATH: '/usr/bin:/bin', HTTPS_PROXY: 'http://proxy:3128' }, port: 9400 };
  const posix = backendCommand(cfg, { platform: 'linux', env: { HOME: '/home/u' }, home: '/home/u' });
  assert.equal(posix.command, '/usr/bin/node');
  assert.equal(posix.args[0], '-e');
  assert.equal(posix.options.cwd, '/home/u');
  const spec = JSON.parse(Buffer.from(posix.args[3], 'base64').toString());
  assert.deepEqual(spec.argv, ['/home/u/.local/share/webaitex/bin/webaitex.js', 'serve', '--port', '9400', '--local']);
  assert.deepEqual(spec.env, { PATH: '/usr/bin:/bin', HTTPS_PROXY: 'http://proxy:3128', WEBAITEX_MODE: 'local', WEBAITEX_MANAGED_BY: 'desktop' }, 'the login shell\'s PATH and proxies; the app restarts it');
  const win = backendCommand(cfg, { platform: 'win32', env: {} });
  assert.equal(win.command, 'wsl.exe');
  assert.deepEqual(win.args.slice(0, 4), ['--cd', '~', '--exec', '/usr/bin/node'], 'the default WSL distribution');
  assert.ok(win.options.windowsHide);
  const wspec = JSON.parse(Buffer.from(win.args.at(-1), 'base64').toString());
  assert.ok(wspec.argv.includes('--local'));
  // Every argument passes a Windows command line unquoted.
  for (const a of win.args) assert.match(a, /^[^\s"]+$/);
  assert.equal(BOOT.includes(' '), false);
});

test('listening lines', () => {
  assert.equal(listeningUrl('WebAiTeX 0.2.2 listening on http://127.0.0.1:9328 (local mode: …)'), 'http://127.0.0.1:9328/');
  assert.equal(listeningUrl('WebAiTeX 0.2.2 listening on http://localhost:9400 (authenticated mode)'), 'http://127.0.0.1:9400/');
  assert.equal(listeningUrl('WebAiTeX 0.2.2 listening on http://0.0.0.0:9400 (authenticated mode)'), 'http://127.0.0.1:9400/');
  assert.equal(listeningUrl('WebAiTeX 0.2.2 listening on http://[::]:9400 (authenticated mode)'), 'http://127.0.0.1:9400/');
  assert.equal(listeningUrl('Local mode: ignoring the saved host 0.0.0.0; listening on 127.0.0.1.'), null);
});

test('runs the WebAiTeX server while needed and stops its process group', { timeout: 90000 }, async () => {
  // A short config folder (the control socket path has a length limit).
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd'));
  const saved = process.env.WEBAITEX_CONFIG_DIR;
  process.env.WEBAITEX_CONFIG_DIR = configDir;
  try {
    const port = await freePort();
    const cfg = { checkout, node: process.execPath, env: { PATH: process.env.PATH }, port };
    const logFile = path.join(configDir, 'backend.log');
    let unexpected = null;
    const b = await startBackend(cfg, { logFile, onExit: (code) => { unexpected = code; } });
    assert.equal(b.url, `http://127.0.0.1:${port}/`);
    const info = await probe(b.url);
    assert.equal(info.mode, 'local');
    const pid = Number(/server pid (\d+)/.exec(fs.readFileSync(logFile, 'utf8'))[1]);
    assert.ok(alive(pid));
    await b.stop();
    assert.equal(await probe(b.url), null);
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(!alive(pid), 'the server stopped');
    assert.equal(unexpected, null, 'a requested stop is not reported');
  } finally {
    if (saved === undefined) delete process.env.WEBAITEX_CONFIG_DIR; else process.env.WEBAITEX_CONFIG_DIR = saved;
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test('the server stops when the app dies without stopping it', { timeout: 90000 }, async () => {
  // A stand-in for the app: it starts the supervisor, then is killed with SIGKILL.
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd'));
  try {
    const port = await freePort();
    const cfg = { checkout, node: process.execPath, env: { PATH: process.env.PATH }, port };
    const app = `const { startBackend } = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'shared', 'backend.js'))});
      startBackend(${JSON.stringify(cfg)}, { logFile: ${JSON.stringify(path.join(configDir, 'b.log'))} }).then((b) => console.log('READY ' + b.url));`;
    const child = spawn(process.execPath, ['-e', app], { env: { ...process.env, WEBAITEX_CONFIG_DIR: configDir }, stdio: ['ignore', 'pipe', 'inherit'] });
    const url = await new Promise((resolve, reject) => {
      child.stdout.on('data', (d) => { const m = /READY (\S+)/.exec(String(d)); if (m) resolve(m[1]); });
      child.on('exit', () => reject(new Error('stand-in exited')));
    });
    assert.ok(await probe(url));
    child.kill('SIGKILL');
    let gone = false;
    for (let i = 0; i < 40 && !gone; i++) { await new Promise((r) => setTimeout(r, 250)); gone = (await probe(url)) === null; }
    assert.ok(gone, 'the server stopped after the app was killed');
  } finally {
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test('a server that fails to start is reported', { timeout: 30000 }, async () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.writeFileSync(path.join(dir, 'bin', 'webaitex.js'), 'console.error("boom: no TeX here"); process.exit(3);');
  const cfg = { checkout: dir, node: process.execPath, env: { PATH: process.env.PATH }, port: await freePort() };
  await assert.rejects(startBackend(cfg, { logFile: path.join(dir, 'b.log') }), /exit code 3[\s\S]*boom: no TeX here/);
  fs.rmSync(dir, { recursive: true });
});

