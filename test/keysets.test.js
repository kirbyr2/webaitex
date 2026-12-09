// Keyboard shortcuts: one set for macOS, one for Windows and Linux (update17 §5).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { keySetOf, keyBinding, keyBindings, keyDefault, keyBindingPatch, keyConflict, KEY_ACTIONS } from '../web/prefs.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dirs = [];
after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

test('which set a client uses: mac for the desktop app on macOS and macOS / iPadOS / iOS browsers, other for the rest', () => {
  assert.equal(keySetOf({ desktopPlatform: 'darwin' }), 'mac');
  assert.equal(keySetOf({ desktopPlatform: 'win32', platform: 'MacIntel' }), 'other', 'the desktop app decides by its platform');
  assert.equal(keySetOf({ desktopPlatform: 'linux' }), 'other');
  assert.equal(keySetOf({ platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }), 'mac');
  assert.equal(keySetOf({ platform: 'iPhone', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' }), 'mac');
  assert.equal(keySetOf({ platform: 'iPad', userAgent: '' }), 'mac');
  assert.equal(keySetOf({ platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }), 'other');
  assert.equal(keySetOf({ platform: 'Linux x86_64', userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }), 'other');
  assert.equal(keySetOf({ platform: 'Linux armv81', userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)' }), 'other');
  assert.equal(keySetOf({ platform: '', userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)' }), 'other');
  assert.equal(keySetOf({}), 'other');
});

const state = (keyBindings) => ({ settings: { keyBindings } });

test('keyBinding reads only the client’s set and falls back to its platform’s default', () => {
  const s = state({ mac: { sync: 'Mod+Ctrl+K', viewSource: '' }, other: { returnSwap: 'Alt+Shift+Y' } });
  assert.equal(keyBinding('sync', s, 'mac'), 'Mod+Ctrl+K');
  assert.equal(keyBinding('sync', s, 'other'), 'Mod+Alt+J', 'the Windows / Linux default');
  assert.equal(keyBinding('viewSource', s, 'mac'), null, 'None');
  assert.equal(keyBinding('viewSource', s, 'other'), 'Alt+Shift+X');
  assert.equal(keyBinding('returnSwap', s, 'mac'), 'Mod+Ctrl+Z');
  assert.equal(keyBinding('returnSwap', s, 'other'), 'Alt+Shift+Y');
  assert.equal(keyBindings(s, 'other').sync, 'Mod+Alt+J');
  // The earlier map shared by every client is not read.
  const old = state({ sync: 'Mod+Ctrl+K' });
  assert.equal(keyBinding('sync', old, 'mac'), 'Mod+Ctrl+J');
  assert.equal(keyBinding('sync', old, 'other'), 'Mod+Alt+J');
  for (const a of KEY_ACTIONS) assert.ok(keyDefault(a.id, 'mac') && keyDefault(a.id, 'other'), a.id);
});

test('saving sends one action of one set; recording the platform’s default removes the entry; None is kept', () => {
  assert.deepEqual(keyBindingPatch('sync', 'Mod+Ctrl+K', 'mac'), { keyBindings: { set: 'mac', id: 'sync', keys: 'Mod+Ctrl+K' } });
  assert.deepEqual(keyBindingPatch('sync', 'Mod+Ctrl+J', 'mac'), { keyBindings: { set: 'mac', id: 'sync', keys: null } });
  assert.deepEqual(keyBindingPatch('sync', 'Mod+Alt+J', 'other'), { keyBindings: { set: 'other', id: 'sync', keys: null } });
  assert.deepEqual(keyBindingPatch('sync', 'Mod+Alt+J', 'mac'), { keyBindings: { set: 'mac', id: 'sync', keys: 'Mod+Alt+J' } }, 'another platform’s default is an entry');
  assert.deepEqual(keyBindingPatch('sync', '', 'other'), { keyBindings: { set: 'other', id: 'sync', keys: '' } });
  assert.deepEqual(keyBindingPatch('sync', null, 'other'), { keyBindings: { set: 'other', id: 'sync', keys: null } });
});

test('a conflict is found only within the same set', () => {
  const s = state({ mac: { viewSource: 'Mod+Ctrl+K' }, other: { viewSource: 'Alt+Shift+K' } });
  assert.ok(keyConflict('sync', 'Alt+Shift+A', s, [], 'other'), 'the Windows / Linux default of Documents: Previous tab');
  assert.equal(keyConflict('sync', 'Alt+Shift+A', s, [], 'mac'), null, 'not a macOS shortcut');
  assert.ok(keyConflict('sync', 'Mod+Ctrl+K', s, [], 'mac'));
  assert.equal(keyConflict('sync', 'Mod+Ctrl+K', s, [], 'other'), null, 'the macOS entry does not count on Windows');
  assert.ok(keyConflict('sync', 'Alt+Shift+K', s, [], 'other'));
  assert.equal(keyConflict('sync', 'Alt+Shift+K', s, [], 'mac'), null);
});

// The server (the same checks as PUT /api/settings, through `webaitex config`).
const CLI = path.join(ROOT, 'bin', 'webaitex.js');
const env = (dir) => ({ ...process.env, WEBAITEX_CONFIG_DIR: dir, WEBAITEX_MODE: '' });
const set = (dir, v) => spawnSync(process.execPath, [CLI, 'config', 'set', 'keyBindings', JSON.stringify(v)], { env: env(dir), encoding: 'utf8' });
const saved = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).keyBindings;
const loaded = (dir) => JSON.parse(spawnSync(process.execPath, ['--input-type=module', '-e', "import('./server/config.js').then((m) => console.log(JSON.stringify(m.loadConfig().keyBindings)))"], { cwd: ROOT, env: env(dir), encoding: 'utf8' }).stdout);

test('the server merges one action into one set and leaves the other set unchanged; reset clears only that set; bad input is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-keys-'));
  dirs.push(dir);
  // The earlier shared map is not read: both sets start empty.
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ keyBindings: { sync: 'Mod+Ctrl+K' } }));
  assert.deepEqual(loaded(dir), { mac: {}, other: {} });
  const ok = (v) => { const r = set(dir, v); assert.equal(r.status, 0, r.stderr); };
  ok({ set: 'mac', id: 'sync', keys: 'Mod+Ctrl+K' });
  assert.deepEqual(saved(dir), { mac: { sync: 'Mod+Ctrl+K' }, other: {} });
  ok({ set: 'other', id: 'sync', keys: 'Alt+Shift+K' });
  ok({ set: 'other', id: 'viewSource', keys: '' });
  assert.deepEqual(saved(dir), { mac: { sync: 'Mod+Ctrl+K' }, other: { sync: 'Alt+Shift+K', viewSource: '' } });
  ok({ set: 'mac', id: 'sync', keys: null });
  assert.deepEqual(saved(dir), { mac: {}, other: { sync: 'Alt+Shift+K', viewSource: '' } }, 'null removes the entry');
  ok({ set: 'mac', id: 'openSettings', keys: 'Mod+,' });
  ok({ set: 'other', reset: true });
  assert.deepEqual(saved(dir), { mac: { openSettings: 'Mod+,' }, other: {} }, 'reset clears only that set');
  for (const v of [{ set: 'linux', id: 'sync', keys: 'Alt+K' }, { set: 'mac', id: 'sync', keys: 'K' }, { set: 'mac', id: 'sync', keys: 'Mod+Ctrl+Shift+Alt+Meta+K' },
    { set: 'mac', id: '../x', keys: 'Mod+K' }, { set: 'mac', id: 'sync' }, { sync: 'Mod+K' }, { mac: { sync: 'Mod+K' }, other: {} }, { set: 'mac', reset: 'yes' }, { set: 'mac', reset: true, id: 'sync' }]) {
    const r = set(dir, v);
    assert.notEqual(r.status, 0, JSON.stringify(v));
  }
  assert.deepEqual(saved(dir), { mac: { openSettings: 'Mod+,' }, other: {} });
});
