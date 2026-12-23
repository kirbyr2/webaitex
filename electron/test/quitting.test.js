'use strict';
// Quitting and the end of the session (quitting.js, update37).
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setupQuitting, FORCE_AFTER_MS } = require('../src/shared/quitting');

/** An app that quits as Electron does: before-quit, the windows close, will-quit, gone unless one was prevented. */
function setup({ stopMs = 20, page = null } = {}) {
  const app = new EventEmitter();
  const log = [];
  const timers = [];
  const signals = new EventEmitter();
  const power = new EventEmitter();
  const win = new EventEmitter();
  app.exit = () => log.push('exit');
  app.quit = () => {
    app.emit('before-quit');
    if (page && !page()) { log.push('kept'); return; }
    let held = false;
    app.emit('will-quit', { preventDefault: () => { held = true; } });
    log.push(held ? 'held' : 'gone');
  };
  const q = setupQuitting({ app, signals, timers: { setTimeout: (fn, ms) => timers.push([fn, ms]) }, stopServers: () => { log.push('stop'); return new Promise((r) => { const id = setTimeout(() => { log.push('stopped'); r(); }, stopMs); if (stopMs > 1000) id.unref(); }); } });
  q.watchPower(power);
  q.watchWindow(win);
  return { app, q, log, timers, signals, power, win };
}
const later = (ms) => new Promise((r) => setTimeout(r, ms));

test('Quit from the menu waits for the servers, once', async () => {
  const s = setup();
  s.q.quit();
  assert.deepEqual(s.log, ['held']);
  await later(60);
  assert.deepEqual(s.log, ['held', 'stop', 'stopped', 'gone']);
});

test('a shutdown, restart or logout quits at once on every system: no hold, no wait, and a page that hangs is left after two seconds', async () => {
  for (const go of [(s) => s.power.emit('shutdown'), (s) => s.win.emit('session-end'), (s) => s.signals.emit('SIGTERM')]) {
    const s = setup({ stopMs: 100000 });
    go(s);
    assert.deepEqual(s.log, ['gone']);
    assert.ok(s.q.unattended(true) && s.q.unattended(false), 'pages do not ask');
    assert.equal(s.timers[0][1], FORCE_AFTER_MS);
    s.timers[0][0]();
    assert.deepEqual(s.log.filter((x) => x !== 'stop'), ['gone', 'exit']);
    go(s); // told twice
    assert.equal(s.timers.length, 1);
  }
});

test('a quit from the system without an announcement is not held either, and asks nothing', () => {
  const s = setup();
  s.app.quit();
  assert.deepEqual(s.log, ['gone']);
  assert.equal(s.q.unattended(true), true);
});

test('a shutdown during a quit that waits for the servers ends it', () => {
  const s = setup({ stopMs: 100000 });
  s.q.quit();
  s.power.emit('shutdown');
  assert.deepEqual(s.log.filter((x) => x !== 'stop'), ['held', 'exit']);
});

test('Stay keeps the app open; a page asks for the user\'s quit, and a later shutdown is not held', () => {
  let stay = true;
  const s = setup({ page: () => !stay });
  assert.equal(s.q.unattended(false), false);
  s.q.quit();
  assert.equal(s.q.unattended(true), false, 'the dialog shows');
  s.q.stayed();
  stay = false;
  s.power.emit('shutdown');
  assert.deepEqual(s.log.filter((x) => x !== 'stop'), ['kept', 'gone']);
});

test('the server the app started ends with it when the app is gone at once', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-quit-'));
  try {
    fs.mkdirSync(path.join(dir, 'bin'));
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
    // A server that saves on SIGTERM, slowly.
    fs.writeFileSync(path.join(dir, 'bin', 'webaitex.js'), `import fs from 'node:fs';\nprocess.on('SIGTERM', () => setTimeout(() => { fs.writeFileSync(${JSON.stringify(path.join(dir, 'saved'))}, 'x'); process.exit(0); }, 300));\nsetInterval(() => {}, 1000);\nconsole.log('WebAiTeX 0 listening on http://127.0.0.1:1');\n`);
    fs.writeFileSync(path.join(dir, 'app.cjs'), `const { startBackend } = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'shared', 'backend.js'))});\nstartBackend({ checkout: ${JSON.stringify(dir)}, node: process.execPath, env: {}, port: 1 }, { logFile: ${JSON.stringify(path.join(dir, 'log'))} }).then((b) => { b.stop(); process.exit(0); });\n`);
    await new Promise((resolve) => spawn(process.execPath, [path.join(dir, 'app.cjs')], { stdio: 'ignore' }).on('exit', resolve));
    assert.ok(!fs.existsSync(path.join(dir, 'saved')), 'the app did not wait');
    for (let i = 0; i < 60 && !fs.existsSync(path.join(dir, 'saved')); i++) await later(50);
    assert.ok(fs.existsSync(path.join(dir, 'saved')), 'the server stopped cleanly by itself');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
