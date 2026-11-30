// Native notifications and running in the background.
//
// WebAiTeX's pages keep receiving notification events over their existing
// WebSocket connection while the window is minimized or hidden. The page
// decides what to show (it applies the event selection, the pause and the
// sound setting, and deduplicates across tabs) and asks the app, through the
// preload bridge, for a native notification when the window is not in use.
// Clicking one restores the window and tells the page which event it was, so
// the page opens its repository, document or agent conversation.
//
// No push service is involved: notifications arrive only while the app runs
// and is connected. Closing the window can keep the app running in the
// background (a tray or menu bar icon); Quit stops it and its notifications.
'use strict';

const MAX_TITLE = 200;
const MAX_BODY = 600;
const MAX_LIVE = 20;

/** Closing the window keeps the app running by default where a tray or menu bar icon is dependable. */
const defaultKeepInBackground = (platform) => platform === 'darwin' || platform === 'win32';

/**
 * What closing the main window does: 'hide' (keep running in the background)
 * or 'close' (close it; the edition decides whether the app quits).
 */
function closeAction({ quitting, keepInBackground }) {
  return !quitting && keepInBackground ? 'hide' : 'close';
}

/** A notification request from a page, checked and trimmed; null when malformed. */
function cleanNotification(p) {
  if (!p || typeof p !== 'object') return null;
  const str = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').slice(0, n) : '');
  const id = str(p.id, 100);
  const title = str(p.title, MAX_TITLE).trim();
  if (!id || !/^[\w.:-]+$/.test(id) || !title) return null;
  return { id, title, body: str(p.body, MAX_BODY), silent: p.silent === true };
}

/** Windows: the app's notification identity for this user (an unpackaged app registers its AppUserModelID). */
function windowsAumidCommands({ aumid, appName, icon }) {
  const key = `HKCU\\Software\\Classes\\AppUserModelId\\${aumid}`;
  const cmds = [['add', key, '/v', 'DisplayName', '/t', 'REG_SZ', '/d', appName, '/f']];
  if (icon) cmds.push(['add', key, '/v', 'IconUri', '/t', 'REG_SZ', '/d', icon, '/f']);
  return cmds;
}

/** The tray or menu bar icon's menu (an Electron menu template). */
function trayMenuTemplate({ t, appName, keepInBackground, actions }) {
  return [
    { id: 'tray-show', label: t('trayShow', { app: appName }), click: actions.show },
    { type: 'separator' },
    { id: 'tray-keep', type: 'checkbox', label: t('trayKeep'), checked: !!keepInBackground, click: (item) => actions.setKeepInBackground(item.checked) },
    { type: 'separator' },
    { id: 'tray-quit', label: t('quit', { app: appName }), click: actions.quit },
  ];
}

/**
 * Wire notifications, the tray icon and close-to-background into a shell.
 * electron: the Electron module; shell: { store, t, icon, window, isAppUrl, appName }.
 */
function setupBackground(electron, shell) {
  const { app, ipcMain, Notification, Tray, Menu, nativeImage } = electron;
  const live = new Map(); // id -> Notification (kept referenced until clicked or closed)
  let tray = null;
  let quitting = false;
  let hintShown = !!shell.store.get('backgroundHintShown');
  const keep = () => {
    const v = shell.store.get('keepInBackground');
    return typeof v === 'boolean' ? v : defaultKeepInBackground(process.platform);
  };

  function showWindow() {
    const win = shell.window;
    if (!win || win.isDestroyed()) { if (shell.reopen) shell.reopen(); return; }
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.focus();
    if (process.platform === 'darwin' && app.dock) app.dock.show();
  }

  function trayImage() {
    if (!shell.icon) return null;
    const size = process.platform === 'darwin' ? 18 : process.platform === 'win32' ? 16 : 22;
    const img = nativeImage.createFromPath(shell.icon);
    return img.isEmpty() ? null : img.resize({ width: size, height: size, quality: 'best' });
  }

  function updateTray() {
    if (!app.isReady()) return;
    if (!keep()) { if (tray) { tray.destroy(); tray = null; } return; }
    const img = trayImage();
    if (!img) return;
    if (!tray) {
      tray = new Tray(img);
      tray.on('click', () => { if (process.platform !== 'darwin') showWindow(); });
    }
    tray.setToolTip(shell.appName());
    tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate({
      t: shell.t, appName: shell.appName(), keepInBackground: keep(),
      actions: { show: showWindow, setKeepInBackground, quit: () => app.quit() },
    })));
  }

  function setKeepInBackground(on) {
    shell.store.set('keepInBackground', !!on);
    updateTray();
    if (shell.onChange) shell.onChange();
  }

  function notify(p) {
    if (!Notification.isSupported()) return false;
    const n = new Notification({ title: p.title, body: p.body, silent: p.silent, ...(shell.icon && process.platform !== 'darwin' ? { icon: shell.icon } : {}) });
    const forget = () => live.delete(p.id);
    n.on('click', () => {
      forget();
      showWindow();
      const win = shell.window;
      if (win && !win.isDestroyed()) win.webContents.send('desktop:notification-click', p.id);
    });
    n.on('close', forget);
    n.on('failed', forget);
    if (live.has(p.id)) live.get(p.id).close();
    live.set(p.id, n);
    while (live.size > MAX_LIVE) live.delete(live.keys().next().value);
    n.show();
    return true;
  }

  // Only WebAiTeX's own pages (the server origin) may use the bridge.
  const fromApp = (ev) => !!(ev.senderFrame && ev.senderFrame === ev.sender.mainFrame && shell.isAppUrl(ev.senderFrame.url));
  ipcMain.handle('desktop:state', (ev) => {
    if (!fromApp(ev)) throw new Error('not allowed');
    return { notifications: Notification.isSupported(), keepInBackground: keep(), platform: process.platform, edition: shell.edition };
  });
  ipcMain.handle('desktop:notify', (ev, payload) => {
    if (!fromApp(ev)) throw new Error('not allowed');
    const p = cleanNotification(payload);
    return p ? notify(p) : false;
  });
  ipcMain.handle('desktop:set-keep-in-background', (ev, on) => {
    if (!fromApp(ev) || typeof on !== 'boolean') throw new Error('not allowed');
    setKeepInBackground(on);
    return keep();
  });

  app.on('before-quit', () => { quitting = true; });

  if (process.platform === 'win32' && shell.aumid) {
    const { execFile } = require('node:child_process');
    for (const args of windowsAumidCommands({ aumid: shell.aumid, appName: shell.appName(), icon: shell.icon })) {
      execFile('reg.exe', args, { windowsHide: true }, () => { /* best effort: notifications may still work */ });
    }
  }

  return {
    showWindow,
    updateTray,
    setKeepInBackground,
    keepInBackground: keep,
    get quitting() { return quitting; },
    /** Attach to the main window: closing it hides it while the app keeps running in the background. */
    attach(win) {
      win.on('close', (e) => {
        if (closeAction({ quitting, keepInBackground: keep() }) !== 'hide') return;
        e.preventDefault();
        if (win.isFullScreen()) { win.once('leave-full-screen', () => win.hide()); win.setFullScreen(false); } else win.hide();
        if (!hintShown && Notification.isSupported()) {
          hintShown = true;
          shell.store.set('backgroundHintShown', true);
          new Notification({ title: shell.t('backgroundTitle', { app: shell.appName() }), body: shell.t(process.platform === 'darwin' ? 'backgroundBodyMac' : 'backgroundBody', { app: shell.appName() }), silent: true }).show();
        }
      });
    },
  };
}

module.exports = { setupBackground, closeAction, cleanNotification, trayMenuTemplate, defaultKeepInBackground, windowsAumidCommands };
