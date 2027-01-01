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
// and is connected. On macOS, closing the windows can keep the app running in
// the background (a menu bar icon); Quit stops it and its notifications. On
// Windows and Linux, as with Chrome, closing the last window quits the app.
'use strict';

const MAX_TITLE = 200;
const MAX_BODY = 600;
const MAX_LIVE = 20;

/** Only macOS keeps the app running with its windows closed (the menu bar icon); elsewhere the last window quits it. */
const canKeepInBackground = (platform) => platform === 'darwin';
/** Closing the window keeps the app running by default: macOS only. */
const defaultKeepInBackground = (platform) => canKeepInBackground(platform);

/**
 * What closing the last window does: 'hide' (keep running in the background,
 * macOS only) or 'close' (close it; on macOS the app stays in the Dock,
 * elsewhere it quits).
 */
function closeAction({ quitting, keepInBackground, platform = process.platform }) {
  return canKeepInBackground(platform) && !quitting && keepInBackground ? 'hide' : 'close';
}

/** A notification request from a page, checked and trimmed; null when malformed. */
function cleanNotification(p) {
  if (!p || typeof p !== 'object') return null;
  const str = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').slice(0, n) : '');
  const id = str(p.id, 100);
  const title = str(p.title, MAX_TITLE).trim();
  if (!id || !/^[\w.:-]+$/.test(id) || !title) return null;
  const repo = typeof p.repo === 'string' && p.repo.startsWith('/') && p.repo.length < 4096 ? p.repo : null;
  // The event the click opens (handed to whichever window opens it): small, plain JSON only.
  let event = null;
  if (p.event && typeof p.event === 'object') {
    try { const j = JSON.stringify(p.event); if (j.length <= 4096) event = JSON.parse(j); } catch { event = null; }
  }
  return { id, title, body: str(p.body, MAX_BODY), silent: p.silent === true, repo, event };
}

/**
 * Where a notification's click goes: the window that shows its repository,
 * else the window that showed the notification (if still open), else the
 * last used one. windows: [{ id, repo, lastUsed }].
 */
function clickTarget({ windows, repo, sourceId }) {
  const showing = repo && windows.filter((w) => w.repo === repo).sort((a, b) => b.lastUsed - a.lastUsed)[0];
  if (showing) return showing.id;
  if (windows.some((w) => w.id === sourceId)) return sourceId;
  const last = windows.slice().sort((a, b) => b.lastUsed - a.lastUsed)[0];
  return last ? last.id : null;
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
 * electron: the Electron module; shell: { platform (default process.platform), store, t, icon, entries(), lastEntry(), showEntry(e), entryOf(win), fromApp(ev), appName, reopen }.
 */
function setupBackground(electron, shell) {
  const { app, ipcMain, Notification, Tray, Menu, nativeImage } = electron;
  const platform = shell.platform || process.platform;
  const live = new Map(); // id -> Notification (kept referenced until clicked or closed)
  let tray = null;
  let quitting = false;
  let hintShown = !!shell.store.get('backgroundHintShown');
  const keep = () => {
    if (!canKeepInBackground(platform)) return false; // a stored choice is not read here
    const v = shell.store.get('keepInBackground');
    return typeof v === 'boolean' ? v : defaultKeepInBackground(platform);
  };

  /** Tray Show, a click: the last used window (a new one when none is open). */
  function showWindow() {
    const e = shell.lastEntry();
    if (!e) { if (shell.reopen) shell.reopen(); return; }
    shell.showEntry(e);
  }

  function trayImage() {
    if (!shell.icon) return null;
    const img = nativeImage.createFromPath(shell.icon);
    return img.isEmpty() ? null : img.resize({ width: 18, height: 18, quality: 'best' });
  }

  /** The menu bar icon (macOS, while keeping running in the background); no tray icon elsewhere. */
  function updateTray() {
    if (!app.isReady()) return;
    if (!keep()) { if (tray) { tray.destroy(); tray = null; } return; }
    const img = trayImage();
    if (!img) return;
    if (!tray) tray = new Tray(img);
    tray.setToolTip(shell.appName());
    tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate({
      t: shell.t, appName: shell.appName(), keepInBackground: keep(),
      actions: { show: showWindow, setKeepInBackground, quit: shell.quit || (() => app.quit()) },
    })));
  }

  function setKeepInBackground(on) {
    if (!canKeepInBackground(platform)) return;
    shell.store.set('keepInBackground', !!on);
    updateTray();
    if (shell.onChange) shell.onChange();
  }

  // Show System Notifications (the menu bar; this computer's setting).
  const systemNotifications = () => shell.store.get('systemNotifications') !== false;
  function setSystemNotifications(on) {
    shell.store.set('systemNotifications', !!on);
    if (shell.onChange) shell.onChange();
  }

  /** A native notification, only while no WebAiTeX window is in focus (the focused window shows a popup). */
  function notify(p, source) {
    if (!Notification.isSupported() || !systemNotifications()) return false;
    if (shell.entries().some((e) => e.win.isFocused() && e.win.isVisible())) return false;
    const n = new Notification({ title: p.title, body: p.body, silent: p.silent, ...(shell.icon && platform !== 'darwin' ? { icon: shell.icon } : {}) });
    const forget = () => live.delete(p.id);
    const sourceId = source ? source.id : null;
    n.on('click', () => {
      forget();
      const list = shell.entries();
      const id = clickTarget({ windows: list.map((e) => ({ id: e.id, repo: e.repo, lastUsed: e.lastUsed })), repo: p.repo, sourceId });
      const e = list.find((x) => x.id === id);
      if (!e) { if (shell.reopen) shell.reopen(); return; }
      shell.showEntry(e);
      e.win.webContents.send('desktop:notification-click', p.id, p.event);
    });
    n.on('close', forget);
    n.on('failed', forget);
    if (live.has(p.id)) live.get(p.id).close();
    live.set(p.id, n);
    while (live.size > MAX_LIVE) live.delete(live.keys().next().value);
    n.show();
    return true;
  }

  // Only WebAiTeX's own pages (the window's server, main frame) may use the bridge.
  const fromApp = (ev) => shell.fromApp(ev);
  ipcMain.handle('desktop:state', (ev) => {
    if (!fromApp(ev)) throw new Error('not allowed');
    return { notifications: Notification.isSupported(), systemNotifications: systemNotifications(), keepInBackground: keep(), platform: platform };
  });
  ipcMain.handle('desktop:notify', (ev, payload) => {
    if (!fromApp(ev)) throw new Error('not allowed');
    const p = cleanNotification(payload);
    return p ? notify(p, shell.entryOf(electron.BrowserWindow.fromWebContents(ev.sender))) : false;
  });
  ipcMain.handle('desktop:set-keep-in-background', (ev, on) => {
    if (!fromApp(ev) || typeof on !== 'boolean') throw new Error('not allowed');
    setKeepInBackground(on);
    return keep();
  });

  app.on('before-quit', () => { quitting = true; });

  if (platform === 'win32' && shell.aumid) {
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
    setSystemNotifications,
    systemNotifications,
    get quitting() { return quitting; },
    /** A page kept the app open: closing the last window hides it again. */
    stayed() { quitting = false; },
    /**
     * Attach to a window: on macOS, closing the last open window hides it while
     * the app keeps running in the background; other windows close.
     */
    attach(win) {
      win.on('close', (e) => {
        const others = shell.entries().filter((x) => x.win !== win && x.win.isVisible());
        if (others.length || closeAction({ quitting, keepInBackground: keep(), platform: platform }) !== 'hide') return;
        e.preventDefault();
        if (shell.onHide) shell.onHide(win);
        if (win.isFullScreen()) { win.once('leave-full-screen', () => win.hide()); win.setFullScreen(false); } else win.hide();
        if (!hintShown && Notification.isSupported()) {
          hintShown = true;
          shell.store.set('backgroundHintShown', true);
          new Notification({ title: shell.t('backgroundTitle', { app: shell.appName() }), body: shell.t('backgroundBodyMac', { app: shell.appName() }), silent: true }).show();
        }
      });
    },
  };
}

module.exports = { setupBackground, closeAction, cleanNotification, clickTarget, trayMenuTemplate, defaultKeepInBackground, canKeepInBackground, windowsAumidCommands };
