'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { closeAction, cleanNotification, clickTarget, trayMenuTemplate, defaultKeepInBackground, canKeepInBackground, windowsAumidCommands } = require('../src/shared/background');
const { buildMenuTemplate } = require('../src/shared/menu');
const { LANGUAGES, translate } = require('../src/shared/i18n');

test('macOS: closing the last window hides it only when the app keeps running and is not quitting', () => {
  assert.equal(closeAction({ quitting: false, keepInBackground: true, platform: 'darwin' }), 'hide');
  assert.equal(closeAction({ quitting: true, keepInBackground: true, platform: 'darwin' }), 'close', 'Quit always quits');
  assert.equal(closeAction({ quitting: false, keepInBackground: false, platform: 'darwin' }), 'close');
  assert.equal(defaultKeepInBackground('darwin'), true);
  assert.equal(canKeepInBackground('darwin'), true);
});

test('Windows and Linux: closing the last window always closes it (the app quits), whatever was stored', () => {
  for (const platform of ['win32', 'linux']) {
    assert.equal(defaultKeepInBackground(platform), false, platform);
    assert.equal(canKeepInBackground(platform), false, platform);
    for (const quitting of [false, true]) for (const keepInBackground of [false, true]) {
      assert.equal(closeAction({ quitting, keepInBackground, platform }), 'close', `${platform} ${quitting} ${keepInBackground}`);
    }
  }
});

test('notification requests from pages are checked and trimmed', () => {
  assert.deepEqual(cleanNotification({ id: 'n1', title: 'Claude Code finished', body: 'paper', silent: true, extra: 1 }), { id: 'n1', title: 'Claude Code finished', body: 'paper', silent: true, repo: null, event: null });
  // The repository (absolute on the server) and the event the click opens: plain JSON, small.
  const withRepo = cleanNotification({ id: 'n3', title: 'x', repo: '/home/u/papers/a', event: { kind: 'agent', sessionId: 's1', fn: () => 1 } });
  assert.equal(withRepo.repo, '/home/u/papers/a');
  assert.deepEqual(withRepo.event, { kind: 'agent', sessionId: 's1' });
  assert.equal(cleanNotification({ id: 'n4', title: 'x', repo: 'relative/path' }).repo, null);
  assert.equal(cleanNotification({ id: 'n5', title: 'x', event: { big: 'y'.repeat(5000) } }).event, null);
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

test('a notification click goes to the window that shows its repository, else the one that showed it', () => {
  const windows = [{ id: 1, repo: '/p/a', lastUsed: 5 }, { id: 2, repo: '/p/b', lastUsed: 9 }, { id: 3, repo: '/p/a', lastUsed: 7 }];
  assert.equal(clickTarget({ windows, repo: '/p/a', sourceId: 2 }), 3, 'the last used of the windows showing it');
  assert.equal(clickTarget({ windows, repo: '/p/c', sourceId: 1 }), 1, 'no window shows it: the source window');
  assert.equal(clickTarget({ windows, repo: null, sourceId: 4 }), 2, 'the source closed: the last used window');
  assert.equal(clickTarget({ windows: [], repo: '/p/a', sourceId: 1 }), null);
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
    // macOS: the item is in the app menu's settings (the first menu is the app's own).
    const keep = buildMenuTemplate({ platform: 'darwin', appName: 'WebAiTeX', t, keepInBackground: false, actions: { ...actions, closeWindow() {} } })
      .flatMap((menu) => menu.submenu || []).find((i) => i.id === 'keep-in-background');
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
  const BrowserWindow = { fromWebContents: (wc) => wc.owner };
  return { electron: { app, ipcMain, Notification, Tray, Menu, nativeImage, BrowserWindow }, handlers, shown, trays, app };
}

function fakeWindow() {
  const { EventEmitter } = require('node:events');
  const sent = [];
  const w = Object.assign(new EventEmitter(), {
    visible: true, minimized: false, focused: false, sent,
    isDestroyed: () => false, isMinimized: () => w.minimized, restore() { w.minimized = false; }, isVisible: () => w.visible, isFocused: () => w.focused,
    show() { w.visible = true; }, hide() { w.visible = false; }, focus() { w.focused = true; }, isFullScreen: () => false,
    webContents: { send: (ch, ...a) => sent.push([ch, ...a]) },
  });
  w.webContents.owner = w;
  return w;
}

test('background (macOS): bridge for the server origin only, clicks go to the right window, the last window hides until Quit', async () => {
  const { setupBackground } = require('../src/shared/background');
  const f = fakeElectron();
  const data = {};
  const store = { get: (k) => data[k], set: (k, v) => { data[k] = v; } };
  const w1 = fakeWindow();
  const w2 = fakeWindow();
  const entries = [{ id: 1, win: w1, repo: '/p/a', lastUsed: 1 }, { id: 2, win: w2, repo: '/p/b', lastUsed: 2 }];
  const showEntry = (e) => { if (e.win.isMinimized()) e.win.restore(); e.win.show(); e.win.focus(); };
  let changed = 0;
  const bg = setupBackground(f.electron, {
    platform: 'darwin', store, t: (k, v) => translate('en', k, v), icon: '/icon.png',
    entries: () => entries.filter((e) => !e.closed), lastEntry: () => entries.filter((e) => !e.closed).sort((a, b) => b.lastUsed - a.lastUsed)[0], showEntry,
    entryOf: (win) => entries.find((e) => e.win === win) || null,
    // The window's own server, main frame only (app.js: popupOwner + isServerUrl).
    fromApp: (e) => !!e.senderFrame && e.senderFrame === e.sender.mainFrame && e.senderFrame.url.startsWith('https://tex.example.com/'),
    appName: () => 'WebAiTeX', onChange: () => { changed += 1; },
  });
  const mainFrame = { url: 'https://tex.example.com/' };
  const from = (win) => ({ senderFrame: mainFrame, sender: { mainFrame, owner: win } });
  const ev = (url, frame = { url }) => ({ senderFrame: frame, sender: { mainFrame: url === mainFrame.url ? mainFrame : frame } });
  // Other origins and subframes are refused.
  await assert.throws(() => f.handlers['desktop:notify'](ev('https://evil.example/'), { id: 'n1', title: 'x' }), /not allowed/);
  await assert.throws(() => f.handlers['desktop:notify']({ senderFrame: { url: 'https://tex.example.com/frame' }, sender: { mainFrame } }, { id: 'n1', title: 'x' }), /not allowed/);
  const state = f.handlers['desktop:state'](from(w1));
  assert.equal(state.notifications, true);
  assert.equal(state.systemNotifications, true);
  assert.equal(state.keepInBackground, true, 'macOS keeps running by default');
  // A focused WebAiTeX window shows its own popup: no native notification.
  w1.focused = true;
  assert.equal(f.handlers['desktop:notify'](from(w1), { id: 'n0', title: 'x' }), false);
  w1.focused = false;
  // From window 2, about repository /p/a: the click goes to window 1, which shows /p/a.
  w1.minimized = true;
  w1.visible = false;
  assert.equal(f.handlers['desktop:notify'](from(w2), { id: 'n7', title: 'Claude Code is waiting for you', body: 'Approval', silent: true, repo: '/p/a', event: { kind: 'agent' } }), true);
  const n = f.shown.at(-1);
  assert.equal(n.o.title, 'Claude Code is waiting for you');
  assert.equal(n.o.silent, true);
  n.emit('click');
  assert.equal(w1.minimized, false);
  assert.equal(w1.visible, true);
  assert.equal(w1.focused, true);
  assert.deepEqual(w1.sent, [['desktop:notification-click', 'n7', { kind: 'agent' }]]);
  assert.deepEqual(w2.sent, []);
  w1.focused = false;
  // No window shows the repository: the window that sent it.
  f.handlers['desktop:notify'](from(w2), { id: 'n8', title: 'x', repo: '/p/zzz' });
  f.shown.at(-1).emit('click');
  assert.deepEqual(w2.sent.at(-1), ['desktop:notification-click', 'n8', null]);
  w2.focused = false;
  // Show System Notifications off: none, from any window.
  bg.setSystemNotifications(false);
  assert.ok(changed > 0);
  assert.equal(f.handlers['desktop:notify'](from(w2), { id: 'n9', title: 'x' }), false);
  // Keep running in the background: closing a window closes it while another is open;
  // the last one hides (once announcing it); Quit closes.
  f.handlers['desktop:set-keep-in-background'](from(w1), true);
  assert.equal(data.keepInBackground, true);
  bg.updateTray();
  assert.ok(f.trays.length && !f.trays.at(-1).destroyed, 'tray icon shown');
  bg.attach(w1);
  bg.attach(w2);
  let prevented = false;
  w2.emit('close', { preventDefault: () => { prevented = true; } });
  assert.ok(!prevented, 'another window is open: this one closes');
  entries[1].closed = true;
  w1.emit('close', { preventDefault: () => { prevented = true; } });
  assert.ok(prevented);
  assert.equal(w1.visible, false);
  assert.equal(f.shown.at(-1).o.title, 'WebAiTeX is still running');
  assert.equal(data.backgroundHintShown, true);
  f.app.quit();
  prevented = false;
  w1.emit('close', { preventDefault: () => { prevented = true; } });
  assert.ok(!prevented, 'Quit closes the window');
  // Turning it off removes the tray icon.
  f.handlers['desktop:set-keep-in-background'](from(w1), false);
  assert.ok(f.trays.at(-1).destroyed);
  assert.throws(() => f.handlers['desktop:set-keep-in-background'](from(w1), 'yes'), /not allowed/);
});

test('background (Windows and Linux): no tray icon, a stored Keep Running is not read, closing the last window closes it', () => {
  const { setupBackground } = require('../src/shared/background');
  for (const platform of ['win32', 'linux']) {
    const f = fakeElectron();
    const data = { keepInBackground: true }; // stored by an earlier version: ignored
    const store = { get: (k) => data[k], set: (k, v) => { data[k] = v; } };
    const w1 = fakeWindow();
    const entries = [{ id: 1, win: w1, repo: '/p/a', lastUsed: 1 }];
    const mainFrame = { url: 'https://tex.example.com/' };
    const from = (win) => ({ senderFrame: mainFrame, sender: { mainFrame, owner: win } });
    const bg = setupBackground(f.electron, {
      platform, store, t: (k, v) => translate('en', k, v), icon: '/icon.png',
      entries: () => entries, lastEntry: () => entries[0], showEntry: () => {}, entryOf: () => entries[0],
      fromApp: () => true, appName: () => 'WebAiTeX',
    });
    assert.equal(f.handlers['desktop:state'](from(w1)).keepInBackground, false, platform);
    assert.equal(bg.keepInBackground(), false);
    assert.equal(f.handlers['desktop:set-keep-in-background'](from(w1), true), false, 'cannot be turned on');
    bg.updateTray();
    assert.equal(f.trays.length, 0, `${platform}: no tray icon`);
    bg.attach(w1);
    let prevented = false;
    w1.emit('close', { preventDefault: () => { prevented = true; } });
    assert.ok(!prevented, `${platform}: the last window closes (window-all-closed quits)`);
    assert.ok(!f.shown.some((n) => n.o.title === 'WebAiTeX is still running'), 'no "still running" notice');
  }
});

test('Windows: the notification identity is registered for this user only', () => {
  const cmds = windowsAumidCommands({ aumid: 'io.github.kirbyr2.webaitex', appName: 'WebAiTeX', icon: 'C:\\app\\icon.png' });
  assert.deepEqual(cmds.map((c) => c[1]), ['HKCU\\Software\\Classes\\AppUserModelId\\io.github.kirbyr2.webaitex', 'HKCU\\Software\\Classes\\AppUserModelId\\io.github.kirbyr2.webaitex']);
  assert.deepEqual(cmds[0].slice(2), ['/v', 'DisplayName', '/t', 'REG_SZ', '/d', 'WebAiTeX', '/f']);
  assert.equal(windowsAumidCommands({ aumid: 'x', appName: 'A' }).length, 1);
});
