'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { closeAction, cleanNotification, trayMenuTemplate, defaultKeepInBackground, windowsAumidCommands } = require('../src/shared/background');
const { buildMenuTemplate } = require('../src/shared/menu');
const { LANGUAGES, translate } = require('../src/shared/i18n');

test('closing the window hides it only when the app keeps running and is not quitting', () => {
  assert.equal(closeAction({ quitting: false, keepInBackground: true }), 'hide');
  assert.equal(closeAction({ quitting: true, keepInBackground: true }), 'close', 'Quit always quits');
  assert.equal(closeAction({ quitting: false, keepInBackground: false }), 'close');
  assert.equal(defaultKeepInBackground('darwin'), true);
  assert.equal(defaultKeepInBackground('win32'), true);
  assert.equal(defaultKeepInBackground('linux'), false, 'not every Linux desktop shows tray icons');
});

test('notification requests from pages are checked and trimmed', () => {
  assert.deepEqual(cleanNotification({ id: 'n1', title: 'Claude Code finished', body: 'paper', silent: true, extra: 1 }), { id: 'n1', title: 'Claude Code finished', body: 'paper', silent: true });
  assert.equal(cleanNotification({ id: 'n1', title: '' }), null);
  assert.equal(cleanNotification({ id: '../x y', title: 'x' }), null);
  assert.equal(cleanNotification(null), null);
  assert.equal(cleanNotification('x'), null);
  const long = cleanNotification({ id: 'n2', title: 'x'.repeat(1000), body: `a\u0007b${'y'.repeat(5000)}` });
  assert.equal(long.title.length, 200);
  assert.equal(long.body.length, 600);
  assert.ok(long.body.startsWith('a b'));
  assert.equal(long.silent, false);
});

test('tray menu and the File menu item are translated', () => {
  const calls = [];
  const actions = { show: () => calls.push('show'), quit: () => calls.push('quit'), setKeepInBackground: (v) => calls.push(`keep:${v}`) };
  for (const lang of LANGUAGES) {
    const t = (k, v) => translate(lang, k, v);
    const tray = trayMenuTemplate({ t, appName: 'WebAiTeX', keepInBackground: true, actions });
    for (const i of tray) if (i.label) assert.ok(!/\{\w+\}/.test(i.label), `${lang}: ${i.label}`);
    assert.deepEqual(tray.filter((i) => i.id).map((i) => i.id), ['tray-show', 'tray-keep', 'tray-quit']);
    assert.equal(tray.find((i) => i.id === 'tray-keep').checked, true);
    const file = buildMenuTemplate({ platform: 'linux', edition: 'local', appName: 'WebAiTeX', t, keepInBackground: false, actions: { ...actions, closeWindow() {} } })[0].submenu;
    const keep = file.find((i) => i.id === 'keep-in-background');
    assert.equal(keep.type, 'checkbox');
    assert.equal(keep.checked, false);
    assert.equal(keep.label, t('trayKeep'));
  }
  const tray = trayMenuTemplate({ t: (k, v) => translate('en', k, v), appName: 'WebAiTeX', keepInBackground: false, actions });
  tray.find((i) => i.id === 'tray-keep').click({ checked: true });
  tray.find((i) => i.id === 'tray-show').click();
  tray.find((i) => i.id === 'tray-quit').click();
  assert.deepEqual(calls, ['keep:true', 'show', 'quit']);
  assert.equal(tray.find((i) => i.id === 'tray-show').label, 'Show WebAiTeX');
  assert.equal(translate('zh', 'trayKeep'), '关闭窗口后继续运行');
});

/** A stand-in for the parts of Electron that setupBackground uses (Electron itself is not needed). */
function fakeElectron() {
  const { EventEmitter } = require('node:events');
  const handlers = {};
  const shown = [];
  class Notification extends EventEmitter {
    static isSupported() { return true; }
    constructor(o) { super(); this.o = o; }
    show() { shown.push(this); }
    close() { this.emit('close'); }
  }
  const app = Object.assign(new EventEmitter(), { isReady: () => true, quit() { app.emit('before-quit'); } });
  const trays = [];
  class Tray { constructor() { trays.push(this); this.destroyed = false; } on() {} setToolTip(s) { this.tip = s; } setContextMenu(m) { this.menu = m; } destroy() { this.destroyed = true; } }
  const nativeImage = { createFromPath: () => ({ isEmpty: () => false, resize: () => ({}) }) };
  const Menu = { buildFromTemplate: (t) => t };
  const ipcMain = { handle: (ch, fn) => { handlers[ch] = fn; } };
  return { electron: { app, ipcMain, Notification, Tray, Menu, nativeImage }, handlers, shown, trays, app };
}

function fakeWindow() {
  const { EventEmitter } = require('node:events');
  const sent = [];
  const w = Object.assign(new EventEmitter(), {
    visible: true, minimized: false, focused: false, sent,
    isDestroyed: () => false, isMinimized: () => w.minimized, restore() { w.minimized = false; }, isVisible: () => w.visible,
    show() { w.visible = true; }, hide() { w.visible = false; }, focus() { w.focused = true; }, isFullScreen: () => false,
    webContents: { send: (ch, ...a) => sent.push([ch, ...a]) },
  });
  return w;
}

test('background: bridge for the server origin only, click restores the window, close hides until Quit', async () => {
  const { setupBackground } = require('../src/shared/background');
  const f = fakeElectron();
  const data = {};
  const store = { get: (k) => data[k], set: (k, v) => { data[k] = v; } };
  const win = fakeWindow();
  const bg = setupBackground(f.electron, {
    store, t: (k, v) => translate('en', k, v), icon: '/icon.png', edition: 'remote', window: win,
    isAppUrl: (u) => u.startsWith('https://tex.example.com/'), appName: () => 'WebAiTeX Remote',
  });
  const mainFrame = { url: 'https://tex.example.com/' };
  const ev = (url, frame = { url }) => ({ senderFrame: frame, sender: { mainFrame: url === mainFrame.url ? mainFrame : frame } });
  // Other origins and subframes are refused.
  await assert.throws(() => f.handlers['desktop:notify'](ev('https://evil.example/'), { id: 'n1', title: 'x' }), /not allowed/);
  await assert.throws(() => f.handlers['desktop:notify']({ senderFrame: { url: 'https://tex.example.com/frame' }, sender: { mainFrame } }, { id: 'n1', title: 'x' }), /not allowed/);
  const state = f.handlers['desktop:state']({ senderFrame: mainFrame, sender: { mainFrame } });
  assert.equal(state.notifications, true);
  assert.equal(state.keepInBackground, defaultKeepInBackground(process.platform));
  // A notification from the app; clicking it restores the window and reports the id to the page.
  win.minimized = true;
  win.visible = false;
  assert.equal(f.handlers['desktop:notify']({ senderFrame: mainFrame, sender: { mainFrame } }, { id: 'n7', title: 'Claude Code is waiting for you', body: 'Approval', silent: true }), true);
  const n = f.shown.at(-1);
  assert.equal(n.o.title, 'Claude Code is waiting for you');
  assert.equal(n.o.silent, true);
  n.emit('click');
  assert.equal(win.minimized, false);
  assert.equal(win.visible, true);
  assert.equal(win.focused, true);
  assert.deepEqual(win.sent, [['desktop:notification-click', 'n7']]);
  // Keep running in the background: close hides (once announcing it), Quit closes.
  f.handlers['desktop:set-keep-in-background']({ senderFrame: mainFrame, sender: { mainFrame } }, true);
  assert.equal(data.keepInBackground, true);
  bg.updateTray();
  assert.ok(f.trays.length && !f.trays.at(-1).destroyed, 'tray icon shown');
  bg.attach(win);
  let prevented = false;
  win.emit('close', { preventDefault: () => { prevented = true; } });
  assert.ok(prevented);
  assert.equal(win.visible, false);
  assert.equal(f.shown.at(-1).o.title, 'WebAiTeX Remote is still running');
  assert.equal(data.backgroundHintShown, true);
  f.app.quit();
  prevented = false;
  win.emit('close', { preventDefault: () => { prevented = true; } });
  assert.ok(!prevented, 'Quit closes the window');
  // Turning it off removes the tray icon.
  f.handlers['desktop:set-keep-in-background']({ senderFrame: mainFrame, sender: { mainFrame } }, false);
  assert.ok(f.trays.at(-1).destroyed);
  assert.throws(() => f.handlers['desktop:set-keep-in-background']({ senderFrame: mainFrame, sender: { mainFrame } }, 'yes'), /not allowed/);
});

test('Windows: the notification identity is registered for this user only', () => {
  const cmds = windowsAumidCommands({ aumid: 'io.github.kirbyr2.webaitex', appName: 'WebAiTeX', icon: 'C:\\app\\icon.png' });
  assert.deepEqual(cmds.map((c) => c[1]), ['HKCU\\Software\\Classes\\AppUserModelId\\io.github.kirbyr2.webaitex', 'HKCU\\Software\\Classes\\AppUserModelId\\io.github.kirbyr2.webaitex']);
  assert.deepEqual(cmds[0].slice(2), ['/v', 'DisplayName', '/t', 'REG_SZ', '/d', 'WebAiTeX', '/f']);
  assert.equal(windowsAumidCommands({ aumid: 'x', appName: 'A' }).length, 1);
});
