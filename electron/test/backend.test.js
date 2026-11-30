'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { BOOT, ConfigError, backendCommand, listeningUrl, probe, readLocalConfig, startBackend } = require('../src/local/backend');

const checkout = path.resolve(__dirname, '..', '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'wtx-desktop-'));
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('desktop.json: defaults, overrides and errors', () => {
  const dir = tmp();
  const f = path.join(dir, 'desktop.json');
  assert.throws(() => readLocalConfig(f, {}), ConfigError);
  fs.writeFileSync(f, JSON.stringify({ checkout: '/opt/webaitex/', node: '/usr/bin/node' }));
  assert.deepEqual(readLocalConfig(f, {}), { checkout: '/opt/webaitex', node: '/usr/bin/node', path: '/usr/local/bin:/usr/bin:/bin', port: 9328, mode: 'local', wslDistro: '' });
  assert.equal(readLocalConfig(f, { WEBAITEX_DESKTOP_MODE: 'auth', WEBAITEX_DESKTOP_PORT: '9400' }).mode, 'auth');
  assert.equal(readLocalConfig(f, { WEBAITEX_DESKTOP_PORT: '9400' }).port, 9400);
  assert.throws(() => readLocalConfig(f, { WEBAITEX_DESKTOP_MODE: 'open' }), /mode/);
  assert.throws(() => readLocalConfig(f, { WEBAITEX_DESKTOP_PORT: '70000' }), /port/);
  fs.writeFileSync(f, JSON.stringify({ checkout: 'relative', node: '/usr/bin/node' }));
  assert.throws(() => readLocalConfig(f, {}), /checkout/);
  fs.writeFileSync(f, JSON.stringify({ checkout: '/x', node: '/n', wslDistro: 'Ubuntu; rm' }));
  assert.throws(() => readLocalConfig(f, {}, 'win32'), /wslDistro/);
  fs.rmSync(dir, { recursive: true });
});

test('the backend command on Linux / macOS and on Windows (WSL 2)', () => {
  const cfg = { checkout: '/home/u/.local/share/webaitex', node: '/usr/bin/node', path: '/usr/bin:/bin', port: 9400, mode: 'local', wslDistro: 'Ubuntu-24.04' };
  const posix = backendCommand(cfg, { platform: 'linux', env: { HOME: '/home/u' }, home: '/home/u' });
  assert.equal(posix.command, '/usr/bin/node');
  assert.equal(posix.args[0], '-e');
  assert.equal(posix.options.cwd, '/home/u');
  const spec = JSON.parse(Buffer.from(posix.args[3], 'base64').toString());
  assert.deepEqual(spec.argv, ['/home/u/.local/share/webaitex/bin/webaitex.js', 'serve', '--port', '9400', '--local']);
  assert.deepEqual(spec.env, { PATH: '/usr/bin:/bin', WEBAITEX_MODE: 'local' });
  const win = backendCommand({ ...cfg, mode: 'auth' }, { platform: 'win32', env: {} });
  assert.equal(win.command, 'wsl.exe');
  assert.deepEqual(win.args.slice(0, 6), ['-d', 'Ubuntu-24.04', '--cd', '~', '--exec', '/usr/bin/node']);
  assert.ok(win.options.windowsHide);
  const wspec = JSON.parse(Buffer.from(win.args.at(-1), 'base64').toString());
  assert.ok(!wspec.argv.includes('--local'));
  // Every argument passes a Windows command line unquoted.
  for (const a of win.args) assert.match(a, /^[^\s"]+$/);
  assert.equal(BOOT.includes(' '), false);
  assert.equal(backendCommand({ ...cfg, wslDistro: '' }, { platform: 'win32', env: {} }).args[0], '--cd');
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
    const cfg = { checkout, node: process.execPath, path: process.env.PATH, port, mode: 'local', wslDistro: '' };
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
    const cfg = { checkout, node: process.execPath, path: process.env.PATH, port, mode: 'local', wslDistro: '' };
    const app = `const { startBackend } = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'local', 'backend.js'))});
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
  const cfg = { checkout: dir, node: process.execPath, path: process.env.PATH, port: await freePort(), mode: 'local', wslDistro: '' };
  await assert.rejects(startBackend(cfg, { logFile: path.join(dir, 'b.log') }), /exit code 3[\s\S]*boom: no TeX here/);
  fs.rmSync(dir, { recursive: true });
});

test('desktop-config.js creates, keeps and updates desktop.json', () => {
  const { serverPath, parseArgs } = require('../scripts/desktop-config');
  assert.equal(serverPath({ envPath: '/usr/bin:/opt/n/bin:/usr/bin:relative:/mnt/c/Windows', nodePath: '/opt/n/bin/node', platform: 'linux', wsl: true }), '/opt/n/bin:/usr/bin');
  assert.equal(serverPath({ envPath: '/usr/bin:/mnt/c/x', nodePath: '/usr/bin/node', platform: 'linux', wsl: false }), '/usr/bin:/mnt/c/x');
  assert.equal(serverPath({ envPath: '/usr/bin', nodePath: '/opt/homebrew/bin/node', platform: 'darwin', wsl: false, texbin: true }), '/opt/homebrew/bin:/usr/bin:/Library/TeX/texbin');
  assert.throws(() => parseArgs(['--mode', 'open']), /mode/);
  assert.throws(() => parseArgs(['--port', '0']), /port/);
  assert.equal(parseArgs(['--mode', 'authenticated']).mode, 'auth');

  const dir = tmp();
  const f = path.join(dir, 'd', 'desktop.json');
  const script = path.join(__dirname, '..', 'scripts', 'desktop-config.js');
  const run = (...args) => require('node:child_process').execFileSync(process.execPath, [script, '--file', f, ...args], { encoding: 'utf8', env: { ...process.env, WSL_DISTRO_NAME: '' } });
  run();
  let c = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.deepEqual([c.checkout, c.node, c.port, c.mode], [checkout, process.execPath, 9328, 'local']);
  assert.equal(c.path.split(':')[0], path.dirname(process.execPath));
  assert.equal(readLocalConfig(f, {}).checkout, checkout);
  // Changing the mode keeps the rest, including a hand-edited path.
  fs.writeFileSync(f, JSON.stringify({ ...c, path: '/custom/bin', port: 9400 }));
  run('--mode', 'auth');
  c = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.deepEqual([c.mode, c.port, c.path], ['auth', 9400, '/custom/bin']);
  run('--refresh');
  c = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.deepEqual([c.mode, c.port], ['auth', 9400]);
  assert.notEqual(c.path, '/custom/bin');
  fs.rmSync(dir, { recursive: true });
});
