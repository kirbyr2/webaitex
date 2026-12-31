// webaitex config get/set/unset: validated like web Settings, with the
// lockout undo command; a running server applies the change itself.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSettings } from '../server/settings.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'webaitex.js');
const dirs = [];
const kids = [];
after(() => { for (const k of kids) k.kill('SIGTERM'); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

function cfgDir() { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-test-')); dirs.push(d); return d; }
const run = (dir, ...a) => spawnSync(process.execPath, [CLI, 'config', ...a], { env: { ...process.env, WEBAITEX_CONFIG_DIR: dir, WEBAITEX_MODE: '' }, encoding: 'utf8' });
const saved = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));

test('set, get and unset without a running server', () => {
  const dir = cfgDir();
  const s = run(dir, 'set', 'port', '9400');
  assert.equal(s.status, 0, s.stderr);
  assert.match(s.stdout, /port: 9328 -> 9400/);
  assert.match(s.stdout, /undo it with: env WEBAITEX_CONFIG_DIR=\S+ webaitex config set port 9328/);
  assert.equal(saved(dir).port, 9400);
  assert.equal(run(dir, 'get', 'port').stdout.trim(), '9400');
  assert.equal(run(dir, 'unset', 'port').status, 0);
  assert.equal(saved(dir).port, 9328); // back to the default
});

test('invalid values and unknown keys are refused', () => {
  const dir = cfgDir();
  const bad = run(dir, 'set', 'port', '70000');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /Not saved/);
  assert.equal(run(dir, 'set', 'cookieSecure', 'sometimes').status, 1);
  assert.equal(run(dir, 'set', 'fileBrowserRoot', 'relative/path').status, 1);
  assert.equal(run(dir, 'set', 'nonsense', '1').status, 2);
  assert.equal(run(dir, 'get').status, 2);
});

test('the same checks as web Settings', async () => {
  await assert.rejects(checkSettings({ port: 0.5 }, { local: false }));
  await assert.rejects(checkSettings({ trustProxy: 'yes' }, { local: false }));
  await assert.rejects(checkSettings({ fileBrowserRoot: '/definitely/not/here' }, { local: false }));
  assert.deepEqual(await checkSettings({ cookieSecure: 'auto' }, { local: false }), { cookieSecure: 'auto' });
});

test('a running server applies the change and broadcasts it', async () => {
  const dir = cfgDir();
  const child = spawn(process.execPath, [CLI, 'serve', '--port', '0'], { env: { ...process.env, WEBAITEX_CONFIG_DIR: dir, WEBAITEX_MODE: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  kids.push(child);
  await new Promise((resolve, reject) => {
    let out = '';
    const t = setTimeout(() => reject(new Error(out)), 15000);
    const on = (d) => { out += d; if (/listening on/.test(out)) { clearTimeout(t); resolve(); } };
    child.stdout.on('data', on);
    child.stderr.on('data', on);
  });
  const r = await new Promise((resolve) => {
    const c = spawn(process.execPath, [CLI, 'config', 'set', 'sessionDays', '7'], { env: { ...process.env, WEBAITEX_CONFIG_DIR: dir, WEBAITEX_MODE: '' } });
    let out = '';
    c.stdout.on('data', (d) => { out += d; });
    c.on('exit', (code) => resolve({ code, out }));
  });
  assert.equal(r.code, 0);
  assert.match(r.out, /sessionDays: 180 -> 7/);
  assert.match(r.out, /In effect now/);
  assert.equal(saved(dir).sessionDays, 7);
});
