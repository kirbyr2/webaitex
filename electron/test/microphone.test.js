// The app's microphone for voice messages (update46): the page that asks gets
// what the app's own hidden page hears, and only it; one at a time; it ends
// with the page. Electron is a stand-in here; the hidden page itself runs in
// Chrome in test/voice.test.js.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createMicrophones, PAGE, PARTITION } = require('../src/shared/microphone');

const tick = () => new Promise((r) => { setTimeout(r, 5); });

/** Electron's parts, and the hidden windows made with them. */
function fakes({ platform = 'linux', status = 'granted', answer = true } = {}) {
  const windows = [];
  const sessions = {};
  const asked = [];
  class BrowserWindow extends EventEmitter {
    constructor(options) { super(); this.options = options; this.gone = false; this.webContents = Object.assign(new EventEmitter(), { ipc: new EventEmitter() }); windows.push(this); }
    isDestroyed() { return this.gone; }
    destroy() { if (!this.gone) { this.gone = true; this.emit('closed'); } }
    async loadFile(f) { this.file = f; }
    say(samples, rate = 48000) { this.webContents.ipc.emit('samples', {}, samples, rate); }
  }
  const m = createMicrophones({
    BrowserWindow, platform,
    session: { fromPartition: (p) => (sessions[p] ||= { setPermissionRequestHandler(fn) { this.request = fn; }, setPermissionCheckHandler(fn) { this.check = fn; } }) },
    systemPreferences: { getMediaAccessStatus: (k) => { asked.push(`status ${k}`); return status; }, askForMediaAccess: async (k) => { asked.push(`ask ${k}`); return answer; } },
  });
  return { m, windows, sessions, asked };
}
function page() {
  const wc = new EventEmitter();
  wc.got = [];
  wc.isDestroyed = () => !!wc.gone;
  wc.send = (ch, id, msg) => { assert.equal(ch, 'desktop:microphone'); wc.got.push([id, msg.ended ? 'ended' : [...msg.samples], ...(msg.rate ? [msg.rate] : [])]); };
  return wc;
}
const none = (wc) => assert.deepEqual(wc.eventNames(), [], 'nothing is left listening to the page');

test('a page asks: a hidden window of the app\'s own listens and its sound goes to that page alone, until it is ended', async () => {
  const { m, windows, sessions } = fakes();
  const [a, b] = [page(), page()];
  const opened = m.open(a, 1);
  await tick();
  assert.equal(windows.length, 1);
  const [w] = windows;
  assert.equal(w.file, PAGE);
  assert.ok(fs.existsSync(PAGE));
  assert.equal(w.options.show, false);
  const p = w.options.webPreferences;
  assert.deepEqual([p.partition, p.sandbox, p.contextIsolation, p.nodeIntegration, p.backgroundThrottling], [PARTITION, true, true, false, false]);
  assert.ok(fs.existsSync(p.preload));
  assert.ok(!PARTITION.startsWith('persist:'));
  w.say(new Float32Array([0.5, -0.5]));
  assert.deepEqual(await opened, {});
  w.say(new Float32Array([0.25]), 44100);
  w.say('not samples');
  assert.deepEqual(a.got, [[1, [0.5, -0.5], 48000], [1, [0.25], 44100]]);
  // Another window's page records at the same time, each its own.
  const other = m.open(b, 1);
  await tick();
  windows[1].say(new Float32Array([1]));
  await other;
  assert.deepEqual([a.got.length, b.got], [2, [[1, [1], 48000]]]);
  m.close(a, 7); // (another one's)
  assert.equal(w.gone, false);
  m.close(a, 1);
  assert.deepEqual([w.gone, windows[1].gone], [true, false]);
  w.say(new Float32Array([1]));
  assert.equal(a.got.length, 2, 'it says nothing when it was ended by the page');
  none(a);
  // Its session gets sound and nothing else.
  const s = sessions[PARTITION];
  const ask = (permission, details) => { let r; s.request({}, permission, (x) => { r = x; }, details); return r; };
  assert.deepEqual([ask('media', { mediaTypes: ['audio'] }), ask('media', { mediaTypes: ['audio', 'video'] }), ask('media', { mediaTypes: ['video'] }), ask('media', {}), ask('geolocation', {}), ask('notifications')], [true, false, false, false, false, false]);
  assert.deepEqual([s.check({}, 'media', '', { mediaType: 'audio' }), s.check({}, 'media', '', { mediaType: 'video' }), s.check({}, 'notifications', '', {})], [true, false, false]);
});

test('it ends with its page: closed, crashed or reloaded, but not when a frame in it loads; a second one ends the first; taken away by the system or its window hidden, the page is told', async () => {
  const { m, windows } = fakes();
  const run = async (wc, id) => { const o = m.open(wc, id); await tick(); const w = windows.at(-1); w.say(new Float32Array([1])); assert.deepEqual(await o, {}); return w; };
  for (const leave of [(wc) => wc.emit('destroyed'), (wc) => wc.emit('render-process-gone'), (wc) => wc.emit('did-start-navigation', {}, 'http://x/', false, true), (wc) => wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })]) {
    const wc = page();
    const w = await run(wc, 1);
    wc.emit('did-start-navigation', {}, 'http://x/#y', true, true);
    wc.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false }, 'http://x/frame', false, false);
    assert.equal(w.gone, false);
    leave(wc);
    assert.equal(w.gone, true);
    none(wc);
  }
  const wc = page();
  const first = await run(wc, 1);
  const second = await run(wc, 2);
  assert.deepEqual([first.gone, second.gone], [true, false]);
  second.webContents.ipc.emit('ended', {});
  assert.deepEqual([second.gone, wc.got.at(-1)], [true, [2, 'ended']]);
  const third = await run(wc, 3);
  third.webContents.emit('render-process-gone');
  assert.deepEqual(wc.got.at(-1), [3, 'ended']);
  await run(wc, 4);
  m.interrupt(wc);
  assert.deepEqual([windows.at(-1).gone, wc.got.at(-1)], [true, [4, 'ended']]);
  m.interrupt(wc);
  none(wc);
});

test('why there is none: refused, no microphone, in use; ended before it began', async () => {
  for (const [name, error] of [['NotAllowedError', 'denied'], ['NotFoundError', 'none'], ['NotReadableError', 'busy'], ['undefined', 'busy']]) {
    const { m, windows } = fakes();
    const wc = page();
    const o = m.open(wc, 1);
    await tick();
    windows[0].webContents.ipc.emit('failed', {}, name);
    assert.deepEqual([await o, windows[0].gone, wc.got], [{ error }, true, []]);
    none(wc);
  }
  const { m, windows } = fakes();
  const wc = page();
  const o = m.open(wc, 1);
  await tick();
  m.close(wc, 1);
  assert.ok((await o).error);
  assert.equal(windows[0].gone, true);
});

test('macOS is asked first, and says what it was told', async () => {
  let f = fakes({ platform: 'darwin', status: 'not-determined', answer: false });
  assert.deepEqual(await f.m.open(page(), 1), { error: 'denied' });
  assert.deepEqual([f.windows.length, f.asked], [0, ['status microphone', 'ask microphone']]);
  f = fakes({ platform: 'darwin', status: 'not-determined', answer: true });
  f.m.open(page(), 1);
  await tick();
  assert.equal(f.windows.length, 1);
  f = fakes({ platform: 'darwin' });
  f.m.open(page(), 1);
  await tick();
  assert.deepEqual([f.windows.length, f.asked], [1, ['status microphone']]);
  // What macOS shows then; without it the system ends an app that asks.
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'package.mjs'), 'utf8'), /NSMicrophoneUsageDescription: '[^']+'/);
});

test('the bridge: the page\'s recording gets its sound, and a refusal its reason', async () => {
  const ipc = new EventEmitter();
  const calls = [];
  let result = {};
  const exposed = {};
  const electron = {
    contextBridge: { exposeInMainWorld: (name, api) => { exposed[name] = api; } },
    webUtils: {},
    ipcRenderer: { sendSync: () => null, on: (ch, fn) => ipc.on(ch, fn), send: (...a) => calls.push(a), invoke: async (...a) => { calls.push(a); return result; } },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'shared', 'preload.js'), 'utf8'), { require: () => electron, process: { argv: [], platform: 'linux' }, window: { addEventListener() {} }, location: { protocol: 'http:', pathname: '/' } });
  const bridge = exposed.webaitexDesktop;
  const got = [];
  const { id } = await bridge.openMicrophone((m) => got.push(m.ended ? 'ended' : [m.samples.length, m.rate]));
  ipc.emit('desktop:microphone', {}, id, { samples: new Float32Array(3), rate: 48000 });
  ipc.emit('desktop:microphone', {}, id + 1, { samples: new Float32Array(4), rate: 48000 });
  ipc.emit('desktop:microphone', {}, id, { ended: true });
  ipc.emit('desktop:microphone', {}, id, { samples: new Float32Array(3), rate: 48000 });
  assert.deepEqual(got, [[3, 48000], 'ended']);
  result = { error: 'denied' };
  assert.equal((await bridge.openMicrophone(() => assert.fail('nothing comes'))).error, 'denied');
  ipc.emit('desktop:microphone', {}, id + 1, { samples: new Float32Array(3), rate: 48000 });
  bridge.closeMicrophone(id);
  assert.deepEqual(calls.filter(([ch]) => /microphone/.test(ch)), [['desktop:microphone-open', 1], ['desktop:microphone-open', 2], ['desktop:microphone-close', 1]]);
});
