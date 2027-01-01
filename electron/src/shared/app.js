// The desktop app: one app, WebAiTeX, with a list of saved servers
// (servers.js). Each window has its own server, fixed when it opens, and each
// saved server its own session partition (persist:server-<id>), so sign-in,
// cookies and storage stay apart, even for two servers on 127.0.0.1. A window
// without a server shows the server list (pages/servers.html). Switching a
// window to another server replaces it with a window on that server, in the
// same place.
//
// Each saved server has a kind, chosen when it's added (servers.js): This
// computer (one folder: projects open with the system's dialogs, and the app
// may run it: it starts that server when a window needs it and stops it 30 s
// after its last window, runner.js) or Another server (its projects open in
// its repository browser; a local root, if set, serves links). The backend
// must report the kind's mode, checked before a server is saved and again on
// every connection (update29). The page learns the kind from the bridge
// (desktop.files). Everything else is one
// behaviour for every server: links, printing, the File menu, sign-in.
//
// Menu actions, About and dialogs go to the focused window and its server; a
// window's own errors and navigation stay with it; a notification's click
// goes to the window that shows its repository, else to the window that
// showed it. Windows are not restored from the last session: opening the app
// and New Window both open one window on the default server, or the server
// list without a default.
'use strict';

const electron = require('electron');
const { app, BrowserWindow, Menu, dialog, ipcMain, screen, session, shell, clipboard, net } = electron;
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { APP_NAME, AUMID } = require('./identity');
const { buildMenuTemplate, dockMenuTemplate, nativeShortcuts, cleanReport, PAGE_ACTIONS, APPEARANCES } = require('./menu');
const { STRINGS, LANGUAGES, normalizeLanguage, pickLanguage, translate } = require('./i18n');
const { createStore } = require('./store');
const { desktopConfigDir } = require('./paths');
const { setupBackground } = require('./background');
const { setupQuitting } = require('./quitting');
const { handleSecondLaunch, bringToFront } = require('./launch');
const { setupProjects } = require('./projects');
const { createVersionTracker } = require('./versions');
const { appDialog, copiedDialog, AGENT_PROMPT } = require('./compat');
const { machineArch } = require('./releasefiles');
const { ensureLauncher, launcherIcon } = require('./linuxlauncher');
const { createNotice } = require('./notice');
const { createRegistry, chooseForActivate, offsetFrom, forgetAppPages } = require('./windows');
const { parseLink, parseServerAddress, serverOrigin, writeDirectLink } = require('./links');
const { routeLink } = require('./linkroute');
const { openPdf } = require('./printpdf');
const { createServerList, displayAddress, originOf, urlOf, partitionOf, kindOf, mismatchOf, linkRoot, serverLabel, KINDS, DEFAULT_CHECKOUT } = require('./servers');
const { DEFAULT_PORTS } = require('./connection');
const { checkServer, pageFetch } = require('./check');
const { readRoot, writeRoot, visitRoot } = require('./serverroot');
const { isLoopbackName } = require('./loopback');

/** This computer's hosts file, read at each check (edits apply at once). */
const HOSTS_FILE = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts') : '/etc/hosts';
const readHosts = () => { try { return fs.readFileSync(HOSTS_FILE, 'utf8'); } catch { return ''; } };
const { createRunner, RunError } = require('./runner');
const { prepareServer, hostFor } = require('./localserver');
const { startBackend, probe } = require('./backend');
const { checkCheckout, guideUrl } = require('./checkout');
const { PROMPTS, STARTS, INSTALL_AGENT_URL } = require('./prompts');
const { createBrowserPasskey, cookieDetails } = require('./browserpasskey');
const { createMicrophones } = require('./microphone');
const { ensureShortcut } = require('./winshortcut');

/** Window backgrounds before the page paints: the default theme's --bg in each scheme (web/styles.css). */
const WINDOW_BG = { light: '#ffffff', dark: '#1d1f24' };

const REPO_URL = 'https://github.com/kirbyr2/webaitex';
const SERVERS_PAGE = path.join(__dirname, '..', 'pages', 'servers.html');
// Browser features WebAiTeX uses; every other permission request is refused (also the microphone:
// voice messages are recorded by a page of the app's own, microphone.js).
const PERMISSIONS = new Set(['clipboard-read', 'clipboard-sanitized-write', 'notifications', 'fullscreen']);
const PAGE_ACTION_IDS = new Set(Object.keys(PAGE_ACTIONS));
/** The session of windows without a server (the server list). */
const LIST_PARTITION = 'persist:servers';

function appIcon() {
  const candidates = [
    path.join(app.getAppPath(), 'assets', 'icon.png'), // a packaged app
    path.join(__dirname, '..', '..', '..', 'branding', 'webaitex-logo-small-512.png'), // run from the checkout
  ];
  return candidates.find((f) => fs.existsSync(f));
}

/** Start the app (call before it is ready); null when another instance runs (it gets this launch's arguments). */
function createApp() {
  const configDir = desktopConfigDir();
  app.setName(APP_NAME);
  // Windows attributes notifications to this ID; the Start menu shortcut carries the same one.
  if (process.platform === 'win32') app.setAppUserModelId(AUMID);
  app.setPath('userData', path.join(configDir, 'electron'));
  if (!app.requestSingleInstanceLock()) {
    app.exit(0);
    return null;
  }
  const store = createStore(path.join(configDir, 'state.json'));
  const icon = appIcon();
  const registry = createRegistry();
  const reports = new Map(); // window id -> the page's last report
  const popupOwner = new Map(); // webContents id of a pop-up -> its window's id

  // ---- language: this device's choice (null: System default), for every window and server
  let systemLanguage = 'en';
  const languageChoice = () => normalizeLanguage(store.get('language')) || null;
  const language = () => languageChoice() || systemLanguage;
  const t = (key, vars) => translate(language(), key, vars);
  function setLanguage(code) {
    const next = code === null ? null : normalizeLanguage(code);
    if (code !== null && !next) return;
    store.set('language', next);
    rebuildMenu();
    const msg = { choice: languageChoice(), language: language() };
    for (const wc of electron.webContents.getAllWebContents()) { try { wc.send('desktop:language-changed', msg); } catch { /* gone */ } }
  }

  // ---- the saved servers
  const servers = createServerList(path.join(configDir, 'servers.json'), { onChange: () => { rebuildMenu(); broadcastServers(); } });
  const server = (id) => (id ? servers.get(id) : null);
  const display = (id) => { const s = server(id); return s ? displayAddress(s.address) : ''; };
  const serverRoot = (id) => { const s = server(id); return s ? s.serverRoot : null; };
  /** The folder here for the server root (links, dialogs): This computer's server root, Another server's local root. */
  const localRoot = (id) => linkRoot(server(id));
  const logFile = (id) => path.join(configDir, 'servers', id, 'backend.log');
  const sessionOf = (id) => {
    const ses = session.fromPartition(id ? partitionOf(id) : LIST_PARTITION);
    setupSession(ses, id);
    return ses;
  };
  const configured = new WeakSet();
  function setupSession(ses, id) {
    if (configured.has(ses)) return;
    configured.add(ses);
    const allowed = (url) => { const s = server(id); try { return !!s && new URL(url).origin === originOf(s.address); } catch { return false; } };
    ses.setPermissionRequestHandler((_wc, permission, cb, details) => cb(PERMISSIONS.has(permission) && allowed(details.requestingUrl)));
    ses.setPermissionCheckHandler((_wc, permission, origin) => PERMISSIONS.has(permission) && allowed(origin));
  }

  // ---- servers run with the app
  const runner = createRunner({
    // The backend's phase: the title bar's dot (local mode) and the server picker follow it.
    onState: (id) => {
      for (const e of liveEntries().filter((x) => x.serverId === id)) { try { e.win.webContents.send('desktop:title-changed'); } catch { /* gone */ } }
      broadcastServers();
    },
    probe: (url) => probe(url),
    prepare: (s) => prepareServer(s),
    start: (s, cfg, { onExit }) => startBackend({ ...cfg, port: s.address.port }, { logFile: logFile(s.id), onExit }),
    onExit: (id, code, tail) => {
      const message = `${t('serverStopped')}${code === null ? '' : ` (exit code ${code})`}\n\n${tail.trim().split('\n').slice(-8).join('\n')}`;
      for (const e of liveEntries().filter((x) => x.serverId === id)) showList(e, { error: { message, log: true } });
    },
  });
  /** A backend run with the app, started (or attached to): throws { message, command, guide, detail } when it can't be. */
  async function startRun(s, user, url) {
    try { await runner.acquire(s, user, url); } catch (e) {
      if (e instanceof RunError) throw { message: t(e.key, e.vars), command: e.command, guide: e.guide, detail: e.detail };
      throw { message: `${t('startFailed')}\n\n${String((e && e.message) || e)}`, log: true };
    }
  }
  /**
   * A local-mode refusal (update37): the backend's reason, translated by its
   * code (its English text otherwise), and with `danger` the notice after it.
   */
  const refusalReason = (f) => {
    const key = { peer: 'refusedPeer', forwarded: 'refusedForwarded', address: 'refusedAddress', 'no-address': 'refusedNoAddress' }[f.code];
    return key ? t(key, { peer: f.peer || '?', address: f.address || '?' }) : f.error || t('errLocalMode');
  };
  const refusalText = (f) => `${refusalReason(f)}\n\n${t('dangerLocalTitle')} ${t('dangerLocalBody')} ${t('dangerLocalUse')}`;
  /** The message of a failed check: a refusal's reason and notice, else the error's. */
  const checkError = (r) => (r.cancelled ? t('errTimeout') : r.refusal && r.refusal.kind ? refusalText(r.refusal) : t(r.key, r.vars));
  /** The message when the backend's mode doesn't match the server's kind (update29), else null. */
  const kindMismatch = (kind, r) => { const key = mismatchOf(kind, r); return key ? t(key) : null; };
  /**
   * The window's server answers in its kind's mode: started if needed (run
   * with the app), then checked. Throws { message, command, guide, mismatch }.
   */
  async function reach(s, user) {
    const url = urlOf(s.address);
    if (s.run) await startRun(s, user, url);
    const ses = sessionOf(s.id);
    const r = await checkServer(url, { fetchImpl: (u, init) => ses.fetch(u, init) });
    const mismatch = kindMismatch(s.kind, r);
    if (mismatch) throw { message: mismatch, mismatch: true };
    if (!r.ok) throw { message: checkError(r), guide: s.kind === 'local' ? 'this-computer' : 'vps' };
    return url;
  }
  /**
   * Check first, then save (update29): a backend run with the app starts
   * first (or is already running), then the address must answer in the
   * kind's mode. { ok: true } or { ok: false, message, command, detail, mismatch }.
   * restart: the app's backend for this server stops first (its address,
   * checkout or Run with the app changed).
   */
  async function verifyServer(c, { restart = false } = {}) {
    const url = urlOf(c.address);
    const user = `verify-${c.id}`;
    const runs = c.kind === 'local' && c.run;
    try {
      if (restart) await runner.stop(c.id);
      if (runs) {
        try { await startRun(c, user, url); } catch (e) { return { ok: false, message: e.message, command: e.command || null, detail: e.detail || null }; }
      }
      const r = await checkServer(url, { fetchImpl: (u, init) => net.fetch(u, init), timeoutMs: 10000 });
      const mismatch = kindMismatch(c.kind, r);
      if (mismatch) return { ok: false, message: mismatch, mismatch: true };
      // Refused by local mode: the backend's reason, the same as the web refusal page says, and the notice (update37).
      if (!r.ok && r.refusal && r.refusal.kind) return { ok: false, message: refusalReason(r.refusal), refusal: true };
      if (!r.ok) return { ok: false, message: t('verifyUnreachable', { address: displayAddress(c.address), reason: r.cancelled ? t('errTimeout') : t(r.key, r.vars) }) };
      return { ok: true };
    } finally {
      if (runs) runner.release(c.id, user);
    }
  }

  // ---- per-server versions and the version notice (one window at a time for all servers)
  const trackers = new Map();
  const notices = new Map();
  let dialogChain = Promise.resolve();
  let dialogParent = null;
  function trackerOf(id) {
    if (!trackers.has(id)) {
      trackers.set(id, createVersionTracker({
        appVersion: app.getVersion(),
        fetchImpl: pageFetch((...a) => net.fetch(...a)),
        onChange: () => rebuildMenu(),
        onChecked: (state) => noticeOf(id).checked(state),
      }));
    }
    return trackers.get(id);
  }
  function noticeOf(id) {
    if (!notices.has(id)) {
      notices.set(id, createNotice({
        present: (state, kind) => presentAppDialog(id, state, kind),
        front: () => { if (dialogParent && !dialogParent.isDestroyed()) showEntry(entryOf(dialogParent)); },
        canShow: () => liveEntries().some((e) => e.serverId === id && e.win.isVisible()),
        isIgnored: (state) => !!state.required && (server(id) || {}).ignoredRequired === state.required,
        ignore: (state) => { if (server(id)) servers.update(id, { ignoredRequired: state.required }); },
        refresh: () => trackerOf(id).refresh(),
      }));
    }
    return notices.get(id);
  }
  const serverUpdateShown = new Set(); // servers whose compatibility dialog asked for a server update in this run
  function presentAppDialog(id, state, kind) {
    const run = async () => {
      const s = server(id);
      // The machine's architecture: an x64 app on arm64 hardware moves to the arm64 build.
      // The server's configuration directory, as a window on it reported it (signed in).
      const configDir = (liveEntries().filter((e) => e.serverId === id).map((e) => reports.get(e.id)).find((r) => r && r.configDir) || {}).configDir || null;
      const d = appDialog(t, { configDir, platform: process.platform, arch: machineArch({ arch: process.arch, translated: !!app.runningUnderARM64Translation }), run: !!(s && s.run), kind: kindOf(s), checkout: s && (s.checkout || DEFAULT_CHECKOUT), appName: APP_NAME, address: id ? display(id) : null, about: kind === 'about', ...state });
      // The window: the focused one when it shows this server, else the last used one on it.
      const f = focusedEntry();
      const onServer = liveEntries().filter((e) => e.serverId === id).sort((a, b) => b.lastUsed - a.lastUsed);
      const e = f && (f.serverId === id || kind === 'about') ? f : onServer[0] || f;
      const win = e ? e.win : null;
      dialogParent = win;
      try {
        const r = await dialog.showMessageBox(win || undefined, {
          type: d.mismatch ? 'warning' : 'info', title: d.title, message: d.message, detail: d.detail,
          buttons: d.buttons, defaultId: d.defaultId, cancelId: d.cancelId, noLink: true, ...(icon ? { icon } : {}),
        });
        const action = d.actions[r.response] || null;
        // The server's own update was asked for here (its version is older than this app needs):
        // the page's update notice leaves it out (update28).
        if (d.mismatch && d.guide && !(s && s.run) && kind !== 'about') serverUpdateShown.add(id);
        if (action === 'copy') {
          clipboard.writeText(d.commands);
          const c = copiedDialog(t, { platform: process.platform });
          const cr = await dialog.showMessageBox(win || undefined, { type: 'info', message: c.message, buttons: c.buttons, defaultId: c.defaultId, cancelId: c.cancelId, noLink: true, ...(icon ? { icon } : {}) });
          if (c.actions[cr.response] === 'terminal') execFile('open', ['-a', 'Terminal'], () => {});
        } else if (action === 'guide' && d.guide) openManager({ guide: d.guide, update: true });
        else if (action === 'download' && d.downloadUrl) shell.openExternal(d.downloadUrl);
        else if (action === 'release' && d.releaseUrl) shell.openExternal(d.releaseUrl);
        // About Current Server: Settings → About Server in the window About came from.
        else if (action === 'server' && win && !win.isDestroyed()) { showEntry(entryOf(win)); win.webContents.send('desktop:menu-action', 'openAboutServer'); }
        else if (action === 'check' && s) setImmediate(() => checkUpdatesNow(s.id));
        return action;
      } finally { dialogParent = null; }
    };
    const p = dialogChain.then(run, run);
    dialogChain = p.catch(() => {});
    return p;
  }
  /**
   * Check for Updates Now in About: the server asks GitHub at once (bypassing
   * its 6-hour schedule), then About shows the result with the required
   * desktop version checked again.
   */
  async function checkUpdatesNow(id) {
    const s = server(id);
    if (!s) return;
    try {
      await pageFetch((u, init) => sessionOf(id).fetch(u, init))(new URL('api/updates/check', urlOf(s.address)).href, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ target: 'webaitex' }) });
    } catch { /* About shows what is known */ }
    const tracker = trackerOf(id);
    tracker.refresh();
    noticeOf(id).about(await tracker.settled(8000));
  }
  async function about() {
    const e = focusedEntry();
    const id = e && e.serverId;
    if (!id) { presentAppDialog(null, { desktop: app.getVersion(), server: null, required: null, status: 'none' }, 'about'); return; }
    const tracker = trackerOf(id);
    const n = noticeOf(id);
    if (n.open) { n.about(tracker.snapshot()); return; }
    if (tracker.snapshot().status === 'unavailable') tracker.refresh();
    n.about(await tracker.settled(3000));
  }

  // ---- windows
  const entryOf = (win) => (win ? registry.byWin(win) : null);
  const liveEntries = () => registry.all().filter((e) => !e.win.isDestroyed());
  function focusedEntry() {
    const f = BrowserWindow.getFocusedWindow();
    const e = f && entryOf(f.getParentWindow ? (f.getParentWindow() || f) : f);
    if (e) return e;
    const live = liveEntries();
    return live.length ? live.reduce((a, b) => (b.lastUsed > a.lastUsed ? b : a)) : null;
  }
  function focusedWin() { const e = focusedEntry(); return e ? e.win : null; }
  function showEntry(e) {
    if (!e || e.win.isDestroyed()) return;
    // Back from the background (the Dock or tray icon, a project): the notice may show again.
    if (!e.win.isVisible() && inBackground() && e.serverId) noticeOf(e.serverId).trigger();
    if (e.win.isMinimized()) e.win.restore();
    if (!e.win.isVisible()) e.win.show();
    e.win.focus();
    if (process.platform === 'darwin' && app.dock) app.dock.show();
  }
  /** Before a window is shown: whether the app was in the background (no window visible). */
  const inBackground = () => !liveEntries().some((e) => e.win.isVisible());

  /** The owning window of any page (a pop-up belongs to the window that opened it). */
  function ownerOf(wc) {
    if (!wc) return null;
    if (popupOwner.has(wc.id)) return registry.get(popupOwner.get(wc.id));
    return entryOf(BrowserWindow.fromWebContents(wc));
  }
  /** A URL of the window's own server. */
  function isServerUrl(e, url) {
    const s = e && server(e.serverId);
    try { return !!s && new URL(url).origin === originOf(s.address); } catch { return false; }
  }
  function isServersPage(url) {
    try {
      const u = new URL(url);
      return u.protocol === 'file:' && path.resolve(decodeURIComponent(u.pathname.replace(/^\/([A-Za-z]:)/, '$1'))) === path.resolve(SERVERS_PAGE);
    } catch { return false; }
  }
  // Only WebAiTeX's own pages (the window's server, main frame) may use the bridge.
  const fromApp = (ev) => !!(ev.senderFrame && ev.senderFrame === ev.sender.mainFrame && isServerUrl(ownerOf(ev.sender), ev.senderFrame.url));
  const guard = (fn) => (ev, ...args) => { if (!fromApp(ev)) throw new Error('not allowed'); return fn(ev, ...args); };

  const titleOf = (e) => {
    if (!e.serverId) return APP_NAME;
    const r = reports.get(e.id);
    const repo = r && r.repo && !r.repo.directoryOnly ? r.repo.name : APP_NAME;
    return `${repo} — ${display(e.serverId)}`;
  };
  const updateTitle = (e) => {
    if (e.win.isDestroyed()) return;
    e.win.setTitle(titleOf(e));
    try { e.win.webContents.send('desktop:title-changed'); } catch { /* loading */ }
  };

  /** The title bar the page draws: macOS keeps its traffic lights, Windows its controls (an overlay); elsewhere the native bar. */
  const TITLE_BAR_HEIGHT = 36;
  const titleBarStyle = () => (process.platform === 'darwin' || process.platform === 'win32' ? process.platform : null);
  const titleBarOverlay = () => (electron.nativeTheme.shouldUseDarkColors
    ? { color: WINDOW_BG.dark, symbolColor: '#e6e6e6', height: TITLE_BAR_HEIGHT }
    : { color: WINDOW_BG.light, symbolColor: '#1c2129', height: TITLE_BAR_HEIGHT });
  function titleBarOptions() {
    const style = titleBarStyle();
    if (style === 'darwin') return { titleBarStyle: 'hidden', trafficLightPosition: { x: 12, y: 11 } };
    if (style === 'win32') return { titleBarStyle: 'hidden', titleBarOverlay: titleBarOverlay() };
    return {};
  }

  const webPreferences = (serverId) => {
    const s = server(serverId);
    return {
      preload: path.join(__dirname, 'preload.js'),
      partition: serverId ? partitionOf(serverId) : LIST_PARTITION,
      // The preload tells the page the app's version and the server's kind (desktop.files).
      additionalArguments: [`--webaitex-version=${app.getVersion()}`, ...(s ? [`--webaitex-kind=${s.kind}`] : []), ...(titleBarStyle() ? [`--webaitex-titlebar=${titleBarStyle()}`] : [])],
      // Hidden or minimized, the page keeps its connection and timers so that notifications arrive.
      backgroundThrottling: false,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      navigateOnDragDrop: false,
    };
  };

  /**
   * A window on a server (serverId), or the server list (null).
   * near: the window to offset from; bounds/state: a replaced window's place;
   * list: what the server list shows ({ error, edit, focus }).
   */
  function createWindow({ serverId = null, near = null, bounds = null, maximized = false, fullscreen = false, list = null, front = false } = {}) {
    let b = bounds;
    if (!b) {
      const prev = near && !near.isDestroyed() ? near.getBounds() : null;
      const area = prev ? screen.getDisplayMatching(prev).workArea : screen.getPrimaryDisplay().workArea;
      b = offsetFrom(prev, area);
    }
    if (serverId) sessionOf(serverId);
    const win = new BrowserWindow({
      ...b,
      minWidth: 640,
      minHeight: 420,
      title: APP_NAME,
      show: false,
      backgroundColor: windowBackground(),
      ...(icon ? { icon } : {}),
      // The page draws the title bar (update28: server menu, status dot, reload); the native controls stay.
      ...titleBarOptions(),
      webPreferences: webPreferences(serverId),
    });
    const back = inBackground(); // the first window at launch, or one opened from the background
    const id = registry.add(win, { serverId });
    const entry = registry.get(id);
    if (maximized) win.maximize();
    if (fullscreen) win.setFullScreen(true);
    // A second launch's window: shown and brought to the front at once (Windows allows that only briefly).
    if (front) bringToFront(app, win);
    win.once('ready-to-show', () => { if (!front) win.show(); if (back && serverId) noticeOf(serverId).trigger(); });
    updateTitle(entry);
    // The window list (macOS Window and Dock menus) shows the repository and server, not the page title.
    win.on('page-title-updated', (ev) => ev.preventDefault());
    win.on('focus', () => { registry.touch(id); rebuildMenu(); });
    // macOS full screen hides the page's title bar until the pointer reaches the top edge (update30).
    for (const ev of ['enter-full-screen', 'leave-full-screen']) win.on(ev, () => { try { win.webContents.send('desktop:title-changed'); } catch { /* loading */ } });
    background.attach(win);
    quitting.watchWindow(win);
    // A new page (reload, the server list) asks for pending opens again once it is ready.
    win.webContents.on('did-start-navigation', (e, _url, isSameDocument, isMainFrame) => {
      const main = e && typeof e.isMainFrame === 'boolean' ? e.isMainFrame : isMainFrame;
      const same = e && typeof e.isSameDocument === 'boolean' ? e.isSameDocument : isSameDocument;
      if (main && !same) { projects.pageReset(id); reports.delete(id); }
    });
    win.webContents.on('did-navigate', () => {
      if (isServerUrl(entry, win.webContents.getURL())) forgetAppPages(win.webContents.navigationHistory, isServersPage);
    });
    // Each page of the server asks for its version again (a restarted or upgraded server).
    win.webContents.on('did-finish-load', () => {
      if (!win.isDestroyed() && isServerUrl(entry, win.webContents.getURL())) trackerOf(serverId).refresh();
    });
    win.webContents.on('did-fail-load', (_e, code, description, failed, isMainFrame) => {
      if (!isMainFrame || code === -3 /* ERR_ABORTED: a navigation replaced it */ || isServersPage(failed) || !isServerUrl(entry, failed)) return;
      trackerOf(serverId).unavailable();
      const key = /CERT/.test(description) ? 'errCertificate' : /SSL|TLS/.test(description) ? 'errTls' : /REFUSED/.test(description) ? 'errRefused' : 'errOther';
      showList(entry, { error: { message: t(key, { code: description || code }) } });
    });
    win.on('closed', () => {
      registry.remove(id); reports.delete(id); projects.windowClosed(id);
      if (serverId && server(serverId) && server(serverId).run) runner.release(serverId, id);
      if (browserPasskey.windowOf === win) browserPasskey.abandon();
      rebuildMenu();
    });
    if (serverId) connect(entry); else showList(entry, list || {});
    rebuildMenu();
    return entry;
  }

  /** Load the window's server: start or check it first; on failure the server list shows the error with Retry. */
  async function connect(e) {
    const s = server(e.serverId);
    if (!s) { showList(e, {}); return; }
    trackerOf(s.id);
    showList(e, { connecting: true });
    let url;
    e.connecting = true;
    try { url = await reach(s, e.id); } catch (err) {
      e.connecting = false;
      if (!e.win.isDestroyed()) showList(e, { error: err });
      return;
    }
    e.connecting = false;
    if (e.win.isDestroyed()) return;
    trackerOf(s.id).setOrigin(url);
    e.win.loadURL(url).catch(() => { /* reported by did-fail-load */ });
  }

  /** The server list in a window (state: { connecting, error, edit, focus }). */
  function showList(e, state = {}) {
    if (!e || e.win.isDestroyed()) return;
    listStates.set(e.win.webContents.id, { mode: 'window', ...state });
    e.win.loadFile(SERVERS_PAGE).catch(() => {});
  }
  const listStates = new Map(); // webContents id -> what the page shows

  /** Move a window to another server: a window on that server in the same place replaces it. */
  function moveWindow(e, serverId) {
    if (!e || e.win.isDestroyed()) return null;
    if (e.serverId === serverId) { connect(e); return e; }
    const w = e.win;
    const next = createWindow({ serverId, bounds: w.isMaximized() || w.isFullScreen() ? w.getNormalBounds() : w.getBounds(), maximized: w.isMaximized(), fullscreen: w.isFullScreen() });
    w.destroy();
    return next;
  }
  /** New Window, and opening the app: a window on the default server, or the server list without one. */
  const newWindow = ({ near = focusedWin(), front = false } = {}) => createWindow({ serverId: servers.defaultId, near, front });

  // ---- the server manager (Manage Servers…, Root…): one window, not a server window
  let manager = null;
  function openManager(state = {}) {
    if (manager && !manager.isDestroyed()) {
      listStates.set(manager.webContents.id, { mode: 'manage', ...state });
      manager.webContents.send('servers:show', state);
      if (manager.isMinimized()) manager.restore();
      manager.show(); manager.focus();
      return;
    }
    manager = new BrowserWindow({
      width: 760, height: 640, minWidth: 520, minHeight: 420, title: t('serversTitle'), show: false,
      backgroundColor: windowBackground(), ...(icon ? { icon } : {}), webPreferences: webPreferences(null),
    });
    listStates.set(manager.webContents.id, { mode: 'manage', ...state });
    manager.once('ready-to-show', () => manager.show());
    manager.on('closed', () => { manager = null; });
    manager.loadFile(SERVERS_PAGE).catch(() => {});
  }
  const showRoot = (id) => openManager({ edit: id, focus: 'root' });

  // ---- the appearance (View → Appearance, this computer's choice)
  const appearance = () => (APPEARANCES.includes(store.get('appearance')) ? store.get('appearance') : 'system');
  electron.nativeTheme.themeSource = appearance();
  const windowBackground = () => (electron.nativeTheme.shouldUseDarkColors ? WINDOW_BG.dark : WINDOW_BG.light);
  electron.nativeTheme.on('updated', () => {
    for (const e of registry.all()) {
      if (e.win.isDestroyed()) continue;
      e.win.setBackgroundColor(windowBackground());
      if (process.platform === 'win32' && typeof e.win.setTitleBarOverlay === 'function') { try { e.win.setTitleBarOverlay(titleBarOverlay()); } catch { /* frame */ } }
    }
  });
  function setAppearance(value) {
    if (!APPEARANCES.includes(value)) return;
    store.set('appearance', value);
    electron.nativeTheme.themeSource = value;
    rebuildMenu();
  }

  // Quitting stops the servers the app started; a shutdown or logout is never held (quitting.js).
  const quitting = setupQuitting({ app, stopServers: () => runner.stopAll() });
  // Voice messages (update46): a page of the app's own listens, for the one that asked alone.
  const microphones = createMicrophones({ BrowserWindow, session, systemPreferences: electron.systemPreferences });
  ipcMain.handle('desktop:microphone-open', guard((ev, id) => microphones.open(ev.sender, Number(id))));
  ipcMain.on('desktop:microphone-close', (ev, id) => { if (fromApp(ev)) microphones.close(ev.sender, Number(id)); });

  const background = setupBackground(electron, {
    quit: () => quitting.quit(),
    store, t, icon, aumid: AUMID,
    entries: liveEntries,
    lastEntry: () => focusedEntry(),
    showEntry,
    entryOf: (win) => entryOf(win),
    fromApp,
    appName: () => app.getName(),
    reopen: () => activate(),
    onChange: () => rebuildMenu(),
    onHide: (win) => microphones.interrupt(win.webContents), // (nothing records unseen)
  });

  const projects = setupProjects(electron, {
    store, t,
    entries: liveEntries,
    entryOf: (win) => entryOf(win),
    lastEntry: () => focusedEntry(),
    showEntry,
    newWindow: ({ serverId, near }) => createWindow({ serverId, near }),
    fromApp,
    isServerUrl,
    server,
    defaultId: () => servers.defaultId,
    kind: (id) => kindOf(server(id)),
    localRoot,
    serverRoot,
    display: (id) => serverLabel(server(id)),
    fetchFor: (id) => { const ses = sessionOf(id); return pageFetch((u, init) => ses.fetch(u, init)); },
    baseUrl: (id) => urlOf(server(id).address),
    ensure: async (id) => { const s = server(id); if (s && s.run) await reach(s, `resolve-${id}`).finally(() => runner.release(id, `resolve-${id}`)); },
    rebuildMenu: () => rebuildMenu(),
    showRoot,
  });

  /** A menu item for the page: sent to the focused window, which runs it like its key. */
  function pageAction(id) {
    const e = focusedEntry();
    if (!e || !PAGE_ACTION_IDS.has(id)) return;
    e.win.webContents.send('desktop:menu-action', id);
  }

  function rebuildMenu() {
    if (!app.isReady()) return;
    const open = (url) => () => shell.openExternal(url);
    const focused = focusedEntry();
    const current = focused ? focused.serverId : null;
    const template = buildMenuTemplate({
      platform: process.platform,
      appName: app.getName(),
      t,
      page: focused ? reports.get(focused.id) || null : null,
      keepInBackground: background.keepInBackground(),
      systemNotifications: background.systemNotifications(),
      openInNewWindow: !!store.get('openInNewWindow'),
      appearance: appearance(),
      language: languageChoice(),
      projects: projects.menuProjects(),
      servers: servers.list().map((s) => ({ id: s.id, label: serverLabel(s) })),
      currentServer: current,
      serverLog: !!(current && runner.started(current) && fs.existsSync(logFile(current))),
      actions: {
        ...projects.menuActions,
        page: pageAction,
        newWindow: () => newWindow(),
        newWindowOn: (id) => createWindow({ serverId: id, near: focusedWin() }),
        switchServer: (id) => { const e = focusedEntry(); if (e) moveWindow(e, id); else createWindow({ serverId: id }); },
        manageServers: () => openManager({ fromServer: current }),
        openLink: () => {
          const e = focusedEntry();
          // The page asks for the link (a text field); without one, the clipboard's link is offered.
          if (e && reports.has(e.id)) e.win.webContents.send('desktop:menu-action', 'openLink');
          else openLinkFromClipboard(e && e.win);
        },
        setKeepInBackground: (on) => background.setKeepInBackground(on),
        setSystemNotifications: (on) => background.setSystemNotifications(on),
        setOpenInNewWindow: (on) => { store.set('openInNewWindow', !!on); rebuildMenu(); },
        setAppearance,
        setLanguage,
        // Settings → UI, where the server fixes Language and Appearance.
        openDisplaySettings: () => { const e = focusedEntry(); if (e && reports.has(e.id)) e.win.webContents.send('desktop:menu-action', 'openDisplaySettings'); },
        about,
        root: () => { const e = focusedEntry(); if (e && e.serverId) showRoot(e.serverId); },
        showServerLog: () => { const e = focusedEntry(); if (e && e.serverId) shell.openPath(logFile(e.serverId)); },
        quit: () => quitting.quit(),
        closeWindow: () => { const w = BrowserWindow.getFocusedWindow() || focusedWin(); if (w && !w.isDestroyed()) w.close(); },
        toggleDevTools: () => { const w = BrowserWindow.getFocusedWindow() || focusedWin(); if (w && !w.isDestroyed()) w.webContents.toggleDevTools(); },
        help: open(`${REPO_URL}#readme`),
        reportIssue: open(`${REPO_URL}/issues/new`),
        github: open(REPO_URL),
      },
    });
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
    background.updateTray();
    updateIconMenus();
    if (manager && !manager.isDestroyed()) manager.setTitle(t('serversTitle'));
  }

  /** New Window in the app icon's menu: the Dock (macOS) and the taskbar jump list (Windows). */
  function updateIconMenus() {
    if (process.platform === 'darwin' && app.dock) {
      const list = liveEntries().map((e) => ({ id: e.id, title: e.win.getTitle() }));
      app.dock.setMenu(Menu.buildFromTemplate(dockMenuTemplate({ t, windows: list, actions: { newWindow: () => newWindow(), focus: (id) => showEntry(registry.get(id)) } })));
    }
    if (process.platform === 'win32') {
      try {
        app.setUserTasks([{ program: process.execPath, arguments: '--new-window', iconPath: process.execPath, iconIndex: 0, title: t('newWindow'), description: t('newWindow') }]);
      } catch { /* not supported */ }
    }
  }

  function external(url) {
    try {
      const u = new URL(url);
      if (['http:', 'https:', 'mailto:'].includes(u.protocol)) shell.openExternal(u.href);
      else if (u.protocol === 'webaitex:') openLink(u.href);
    } catch { /* not a URL */ }
  }

  // Every page and frame: no <webview>, no navigation away from the window's
  // server (other links open in the system browser), same-origin pop-ups only.
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (ev) => ev.preventDefault());
    // A page (or an HTML preview) that asks before unloading: ask the user,
    // as a browser does (Electron would otherwise silently keep the page).
    wc.on('will-prevent-unload', (ev) => {
      // The computer shuts down or the user logs out: never ask, never hold it.
      if (quitting.unattended(background.quitting)) { ev.preventDefault(); return; }
      const owner = BrowserWindow.fromWebContents(wc) || focusedWin();
      const choice = dialog.showMessageBoxSync(owner && !owner.isDestroyed() ? owner : undefined, {
        type: 'question', buttons: [t('leave'), t('stay')], defaultId: 1, cancelId: 1, title: t('leaveTitle'), message: t('leaveTitle'), detail: t('leaveDetail'),
      });
      if (choice === 0) ev.preventDefault(); else { quitting.stayed(); background.stayed(); }
    });
    wc.on('will-navigate', (ev, url) => {
      if (isServersPage(url) || isServerUrl(ownerOf(wc), url)) return;
      ev.preventDefault();
      external(url);
    });
    wc.setWindowOpenHandler(({ url }) => {
      const owner = ownerOf(wc);
      if (owner && isServerUrl(owner, url)) {
        return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, ...(icon ? { icon } : {}), webPreferences: webPreferences(owner.serverId) } };
      }
      external(url);
      return { action: 'deny' };
    });
    wc.on('did-create-window', (child) => {
      const owner = ownerOf(wc);
      if (owner) { popupOwner.set(child.webContents.id, owner.id); child.on('closed', () => popupOwner.delete(child.webContents.id)); }
    });
  });

  // ---- the page's bridge (preload.js)
  // The language: read once per page (synchronously, before the page renders), set from any entry point.
  ipcMain.on('desktop:get-language', (ev) => { ev.returnValue = { choice: languageChoice(), language: language() }; });
  ipcMain.handle('desktop:set-language', (ev, code) => {
    const url = ev.senderFrame && ev.senderFrame.url;
    if (!fromApp(ev) && !(url && isServersPage(url))) throw new Error('not allowed');
    setLanguage(typeof code === 'string' ? code : null);
    return { choice: languageChoice(), language: language() };
  });

  // The page's state for the menu bar (each window its own; the menu follows the focused one).
  ipcMain.on('desktop:report-state', (ev, raw) => {
    if (!fromApp(ev)) return;
    const e = ownerOf(ev.sender);
    const r = cleanReport(raw);
    if (!e || !r || !e.serverId) return;
    const prev = reports.get(e.id) || {};
    reports.set(e.id, r);
    const repo = r.repo && !r.repo.directoryOnly ? r.repo : null;
    registry.setRepo(e.id, repo ? repo.path : null);
    updateTitle(e);
    // The server root, cached with the server (shown read-only in its form).
    const s = server(e.serverId);
    if (r.serverRoot && s && s.serverRoot !== r.serverRoot) servers.update(s.id, { serverRoot: r.serverRoot, rootFetchedAt: Date.now() });
    // Signing out (or a revoked session) in one window sends the server's other windows to the
    // sign-in screen; signing in restores them all. Other servers keep their own sign-in.
    if (r.authenticated !== null && prev.authenticated !== null && prev.authenticated !== undefined && prev.authenticated !== r.authenticated) {
      for (const other of liveEntries()) {
        if (other.id === e.id || other.serverId !== e.serverId) continue;
        const o = reports.get(other.id);
        if (o && o.authenticated !== null && o.authenticated !== r.authenticated) { reports.delete(other.id); other.win.webContents.reload(); }
      }
    }
    rebuildMenu();
  });
  ipcMain.handle('desktop:menu-shortcuts', guard(() => nativeShortcuts({ platform: process.platform, t })));
  // File → Print… for a PDF: the system's PDF app opens a copy downloaded through the window's session.
  ipcMain.handle('desktop:open-pdf', guard((ev, req) => openPdf(req, {
    isAppUrl: (url) => isServerUrl(ownerOf(ev.sender), url),
    tmpDir: app.getPath('temp'),
    openPath: (f) => shell.openPath(f),
    fetchPdf: async (url) => {
      const res = await pageFetch((u, init) => ev.sender.session.fetch(u, init))(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
  })));
  ipcMain.handle('desktop:new-window', guard((ev) => { const e = ownerOf(ev.sender); createWindow({ serverId: e ? e.serverId : servers.defaultId, near: e && e.win }); return true; }));
  ipcMain.handle('desktop:open-link', guard((ev, url) => {
    if (typeof url !== 'string' || url.length > 4096) return { ok: false, reason: 'too-long' };
    return openLink(url, { from: BrowserWindow.fromWebContents(ev.sender) });
  }));
  ipcMain.handle('desktop:local-root', guard((ev) => { const e = ownerOf(ev.sender); return { localRoot: e ? localRoot(e.serverId) : null, serverRoot: e ? serverRoot(e.serverId) : null }; }));
  ipcMain.handle('desktop:show-about', guard(() => { about(); return true; }));

  // ---- the title bar the page draws (update28)
  const titleInfo = (e) => {
    const s = e && server(e.serverId);
    let fullScreen = false;
    try { fullScreen = !!(e && e.win && e.win.isFullScreen()); } catch { /* gone */ }
    const r = e && reports.get(e.id);
    const repo = r && r.repo && !r.repo.directoryOnly ? r.repo.name : null;
    return {
      platform: titleBarStyle(),
      fullScreen,
      repo, appName: APP_NAME,
      server: s ? { id: s.id, display: display(s.id), kind: s.kind, run: !!s.run, phase: s.run ? runner.phase(s.id) : null, attached: s.run ? runner.attached(s.id) : false } : null,
      servers: servers.list().map((x) => ({ id: x.id, display: display(x.id), kind: x.kind, current: !!(s && x.id === s.id) })),
    };
  };
  ipcMain.handle('desktop:title-info', guard((ev) => titleInfo(entryOf(BrowserWindow.fromWebContents(ev.sender)))));
  ipcMain.handle('desktop:server-update-shown', guard((ev) => { const e = entryOf(BrowserWindow.fromWebContents(ev.sender)); return !!(e && serverUpdateShown.has(e.serverId)); }));
  ipcMain.handle('desktop:switch-server', guard((ev, id) => {
    const e = entryOf(BrowserWindow.fromWebContents(ev.sender));
    if (!e || !server(String(id))) return false;
    if (e.serverId !== String(id)) moveWindow(e, String(id));
    return true;
  }));
  ipcMain.handle('desktop:manage-servers', guard((ev) => {
    const e = entryOf(BrowserWindow.fromWebContents(ev.sender));
    openManager({ fromServer: e ? e.serverId : null });
    return true;
  }));
  // Settings → About Server → Restart backend, in the app: a backend the app started restarts here.
  ipcMain.handle('desktop:restart-backend', guard(async (ev) => {
    const e = entryOf(BrowserWindow.fromWebContents(ev.sender));
    const s = e && server(e.serverId);
    if (!s || !s.run || !runner.started(s.id)) return { ok: false, notManaged: true };
    return restartManaged(s);
  }));

  /** Restart a backend the app started, then reconnect its windows. */
  async function restartManaged(s) {
    try { await runner.restart(s, urlOf(s.address)); } catch (err) {
      const message = err instanceof RunError ? t(err.key, err.vars) : String((err && err.message) || err);
      for (const e of liveEntries().filter((x) => x.serverId === s.id)) showList(e, { error: { message, log: true } });
      return { ok: false, message };
    }
    for (const e of liveEntries().filter((x) => x.serverId === s.id)) connect(e);
    return { ok: true };
  }
  /**
   * Restart backend from the server picker: what would be interrupted and
   * whether it comes back up (the app started it, or a service manager runs
   * it), a confirmation naming the server, then the restart and the windows
   * reconnecting (or Unreachable after a timeout).
   */
  async function restartBackend(s, win) {
    if (!s) return { ok: false };
    const address = display(s.id);
    const appManaged = !!(s.run && runner.started(s.id));
    const base = urlOf(s.address);
    const ses = sessionOf(s.id);
    let info = null;
    try {
      const res = await pageFetch((u, init) => ses.fetch(u, init))(new URL('api/server/restart', base).href, { cache: 'no-store', headers: { accept: 'application/json' } });
      if (res.status === 401 && !appManaged) {
        await dialog.showMessageBox(win, { type: 'info', message: t('restartTitle', { address }), detail: t('restartSignIn'), buttons: [t('ok')], noLink: true });
        return { ok: false };
      }
      if (res.ok) info = await res.json();
    } catch { /* unreachable */ }
    if (!appManaged && !(info && info.canRestart)) {
      const why = !info ? 'restartUnreachable' : info.managedBy === 'desktop' ? 'restartOtherApp' : 'restartUnmanaged';
      await dialog.showMessageBox(win, { type: 'info', message: t('restartUnavailable', { address }), detail: t(why), buttons: [t('ok')], noLink: true });
      return { ok: false };
    }
    const agentsBusy = info ? info.agents.length : 0;
    const builds = info ? info.builds.length : 0;
    const busy = agentsBusy || builds ? `\n\n${t('restartBusy', { agents: agentsBusy, builds })}` : '';
    const c = await dialog.showMessageBox(win, {
      type: 'warning', message: t('restartTitle', { address }), detail: `${t('restartDetail')}${busy}`,
      buttons: [t('restartBackend'), t('cancel')], defaultId: 1, cancelId: 1, noLink: true,
    });
    if (c.response !== 0) return { ok: false, cancelled: true };
    if (appManaged) return restartManaged(s);
    try { await pageFetch((u, init) => ses.fetch(u, init))(new URL('api/server/restart', base).href, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); } catch { /* it may drop the connection */ }
    restarting.add(s.id); broadcastServers();
    // Back up within a minute: the windows reconnect; otherwise Unreachable with Retry.
    await new Promise((r) => setTimeout(r, 1500));
    let back = false;
    for (let i = 0; i < 40 && !back; i += 1) {
      const r = await checkServer(base, { fetchImpl: (u, init) => ses.fetch(u, init), timeoutMs: 3000 });
      if (r.ok) back = true; else await new Promise((res) => setTimeout(res, 1500));
    }
    restarting.delete(s.id); broadcastServers();
    if (!back) return { ok: false, unreachable: true };
    for (const e of liveEntries().filter((x) => x.serverId === s.id)) { if (isServerUrl(e, e.win.webContents.getURL())) e.win.webContents.reload(); else connect(e); }
    return { ok: true };
  }
  const restarting = new Set();
  // Copying text when the page's own clipboard and copy command failed (an HTTP server): a write only, from a WebAiTeX window.
  ipcMain.handle('desktop:write-clipboard', guard((_ev, text) => { if (typeof text !== 'string') return false; clipboard.writeText(text.slice(0, 10_000_000)); return true; }));
  ipcMain.handle('desktop:show-root-dialog', guard((ev) => { const e = ownerOf(ev.sender); if (e && e.serverId) showRoot(e.serverId); return true; }));

  // ---- passkey sign-in through the system browser (a server that offers the hand-off over HTTPS)
  const browserPasskey = createBrowserPasskey({
    fetchFor: (win) => pageFetch((url, init) => win.webContents.session.fetch(url, init)),
    openExternal: (url) => shell.openExternal(url),
    origin: (win) => { const e = entryOf(win); const s = e && server(e.serverId); return s ? originOf(s.address) : null; },
    emit: (win, ev) => { if (!win.isDestroyed()) win.webContents.send('desktop:browser-passkey', ev); },
    setCookie: async (win, origin, header) => {
      const d = cookieDetails(origin, header);
      if (d) await win.webContents.session.cookies.set(d);
    },
    signedIn: (win) => {
      const e = entryOf(win);
      for (const x of liveEntries()) if (e && x.serverId === e.serverId && isServerUrl(x, x.win.webContents.getURL())) x.win.webContents.reload();
      if (!win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); app.focus({ steal: true }); }
    },
  });
  ipcMain.handle('desktop:browser-passkey-start', guard(async (ev) => {
    const win = BrowserWindow.fromWebContents(ev.sender);
    try { return { ok: true, ...(await browserPasskey.start(win)) }; } catch (e) { return { ok: false, message: String(e.message || e) }; }
  }));
  ipcMain.handle('desktop:browser-passkey-cancel', guard(() => { browserPasskey.cancel(); return true; }));
  // Add a passkey: the window's server's passkey settings in the system browser (passkeys are created there).
  ipcMain.handle('desktop:open-passkey-settings', guard((ev) => {
    const e = entryOf(BrowserWindow.fromWebContents(ev.sender));
    const s = e && server(e.serverId);
    if (!s) return false;
    shell.openExternal(new URL('/?settings=passkeys', urlOf(s.address)).href);
    return true;
  }));

  // ---- the server list page (pages/servers.html): in a window, or the manager
  const fromList = (ev) => !!(ev.senderFrame && isServersPage(ev.senderFrame.url));
  const listGuard = (fn) => (ev, ...a) => { if (!fromList(ev)) throw new Error('not allowed'); return fn(ev, ...a); };
  const listEntry = (ev) => entryOf(BrowserWindow.fromWebContents(ev.sender));
  const listWin = (ev) => BrowserWindow.fromWebContents(ev.sender);
  const describe = (s) => ({
    id: s.id, kind: s.kind, address: s.address, display: displayAddress(s.address), label: serverLabel(s),
    run: s.run, checkout: s.checkout, localRoot: s.localRoot, serverRoot: s.serverRoot, rootFetchedAt: s.rootFetchedAt,
    isDefault: servers.defaultId === s.id, windows: liveEntries().filter((e) => e.serverId === s.id).length,
    // Run with the app: the backend's phase (no probe needed); restarting: a service brought back up.
    phase: s.run ? runner.phase(s.id) : restarting.has(s.id) ? 'restarting' : null,
    canRestart: s.run ? runner.started(s.id) : true,
  });
  function listState(ev) {
    const st = listStates.get(ev.sender.id) || { mode: 'window' };
    const e = listEntry(ev);
    const lang = language();
    return {
      lang,
      strings: { ...STRINGS.en, ...STRINGS[lang] },
      icon: icon ? pathToFileURL(icon).href : null,
      platform: process.platform,
      mode: st.mode,
      // The server of the window the list belongs to (shown in it, or Manage Servers… opened from it): "This window".
      windowServer: e ? e.serverId : st.fromServer || null,
      connecting: !!st.connecting,
      error: st.error ? { message: st.error.message || String(st.error), command: st.error.command || null, guide: st.error.guide || null, detail: st.error.detail || null, log: !!st.error.log, mismatch: !!st.error.mismatch } : null,
      edit: st.edit || null,
      focus: st.focus || null,
      add: st.add || null,
      guide: st.guide || null,
      update: !!st.update,
      servers: servers.list().map(describe),
      defaultId: servers.defaultId,
      prompts: PROMPTS,
      updatePrompt: AGENT_PROMPT,
      starts: STARTS,
      defaultPorts: DEFAULT_PORTS,
      installAgentUrl: INSTALL_AGENT_URL,
      defaultCheckout: DEFAULT_CHECKOUT,
    };
  }
  function broadcastServers() {
    for (const wc of electron.webContents.getAllWebContents()) {
      try { if (isServersPage(wc.getURL())) wc.send('servers:changed'); } catch { /* gone */ }
    }
  }
  const message = (r) => ({ ok: false, field: r.field || null, message: t(r.error, r.vars) });
  ipcMain.handle('servers:state', listGuard((ev) => listState(ev)));
  ipcMain.handle('servers:preview', listGuard((_ev, input, exceptId) => {
    const r = servers.check(input, exceptId || null);
    if (!r.ok) return message(r);
    // Plain HTTP to an address that isn't this computer, by this computer's hosts file (update37): the app decides.
    return { ok: true, url: r.url, display: displayAddress(r.connection), insecure: r.connection.protocol === 'http' && !isLoopbackName(r.connection.host, readHosts) };
  }));
  const cleanInput = (o) => ({
    ...(o && o.address ? { address: o.address } : {}),
    ...(o && KINDS.includes(o.kind) ? { kind: o.kind } : {}),
    ...(o && typeof o.run === 'boolean' ? { run: o.run } : {}),
    ...(o && 'checkout' in o ? { checkout: typeof o.checkout === 'string' && o.checkout.trim() ? o.checkout.trim() : null } : {}),
    ...(o && 'localRoot' in o ? { localRoot: typeof o.localRoot === 'string' && o.localRoot ? o.localRoot : null } : {}),
  });
  /**
   * This computer's root (update46): the server's own setting. It is written
   * when another one was chosen (root: a folder, or '' for the home folder),
   * and the server looks into it at once, so that macOS asks for access now.
   * { ok, patch: what the list keeps of it } or { ok: false, message }.
   */
  async function saveRoot(c, input) {
    if (c.kind !== 'local') return { ok: true, patch: {} };
    const url = urlOf(c.address);
    const ses = sessionOf(c.id);
    const get = pageFetch((u, init) => ses.fetch(u, init));
    const chosen = input && typeof input.root === 'string' && input.root.length < 4096 ? input.root : null;
    const r = chosen === null ? { ok: true, ...(await readRoot(get, url)) } : await writeRoot(get, url, chosen);
    if (!r.ok) return r;
    if (c.run) startRun(c, `root-${c.id}`, url).then(() => visitRoot(get, url)).catch(() => {}).finally(() => runner.release(c.id, `root-${c.id}`));
    else visitRoot(get, url);
    return { ok: true, patch: r.root ? { serverRoot: r.root, rootFetchedAt: Date.now() } : {} };
  }
  const sameAddress = (a, b) => a.host === b.host && Number(a.port) === Number(b.port) && a.protocol === b.protocol;
  // Add: checked first (the backend run with the app started, the mode matching the kind), then saved.
  ipcMain.handle('servers:add', listGuard(async (_ev, input) => {
    const o = cleanInput(input);
    const kind = o.kind || 'remote';
    const r = servers.check(o.address, null);
    if (!r.ok) return message(r);
    const id = servers.newId();
    const run = kind === 'local' && o.run === true;
    const c = { id, kind, address: r.connection, run, checkout: run ? o.checkout || null : null };
    const v = await verifyServer(c);
    if (!v.ok) { await runner.forget(id); return v; }
    const root = await saveRoot(c, input);
    if (!root.ok) { await runner.forget(id); return root; }
    const added = servers.add({ ...o, ...root.patch, kind, id });
    if (!added.ok) { await runner.forget(id); return message(added); }
    return { ok: true, server: describe(added.server) };
  }));
  // Save changes: the same check with the new settings, then saved; the server's windows reconnect when the address or how it runs changed.
  ipcMain.handle('servers:update', listGuard(async (_ev, id, patch) => {
    const before = server(String(id));
    if (!before) return message({ error: 'serverMissing' });
    const o = cleanInput(patch);
    let address = before.address;
    if (o.address) {
      const r = servers.check(o.address, before.id);
      if (!r.ok) return message(r);
      address = r.connection;
    }
    const run = before.kind === 'local' && ('run' in o ? o.run : before.run);
    const checkout = run ? ('checkout' in o ? o.checkout : before.checkout) || null : null;
    const moved = !sameAddress(before.address, address);
    const restart = !!before.run && (!run || moved || (before.checkout || null) !== checkout);
    const c = { id: before.id, kind: before.kind, address, run, checkout };
    let v = await verifyServer(c, { restart });
    const root = v.ok ? await saveRoot(c, patch) : null;
    if (root && !root.ok) v = root;
    if (!v.ok) {
      // The app's backend stopped for the check: the server's windows go back to the saved settings.
      if (restart) for (const e of liveEntries().filter((x) => x.serverId === before.id)) connect(e);
      return v;
    }
    const r = servers.update(before.id, { ...o, ...root.patch });
    if (!r.ok) return message(r);
    // A changed address or way of running: the server's windows connect again (their pages belong to the old one).
    if (moved || restart || run !== before.run) {
      trackers.delete(before.id); notices.delete(before.id);
      for (const e of liveEntries().filter((x) => x.serverId === before.id)) connect(e);
    }
    return { ok: true, server: describe(r.server) };
  }));
  ipcMain.handle('servers:remove', listGuard(async (ev, id) => {
    const s = server(String(id));
    if (!s) return { ok: false };
    const c = await dialog.showMessageBox(listWin(ev), {
      type: 'warning', title: t('removeServerTitle', { address: displayAddress(s.address) }), message: t('removeServerTitle', { address: displayAddress(s.address) }),
      detail: t('removeServerDetail'), buttons: [t('remove'), t('cancel')], defaultId: 1, cancelId: 1, noLink: true,
    });
    if (c.response !== 0) return { ok: false, cancelled: true };
    await runner.forget(s.id);
    // Its windows show the server list; then its partition goes: cookies, storage and cache.
    for (const e of liveEntries().filter((x) => x.serverId === s.id)) moveWindow(e, null);
    servers.remove(s.id);
    trackers.delete(s.id); notices.delete(s.id);
    projects.serverRemoved(s.id);
    const ses = session.fromPartition(partitionOf(s.id));
    await ses.clearStorageData().catch(() => {});
    await ses.clearCache().catch(() => {});
    try { fs.rmSync(path.join(configDir, 'servers', s.id), { recursive: true, force: true }); } catch { /* none */ }
    return { ok: true };
  }));
  ipcMain.handle('servers:set-default', listGuard((_ev, id) => servers.setDefault(id ? String(id) : null)));
  ipcMain.handle('servers:reorder', listGuard((_ev, ids) => servers.reorder(Array.isArray(ids) ? ids.map(String) : [])));
  ipcMain.handle('servers:clear-cookies', listGuard(async (ev, id) => {
    const s = server(String(id));
    if (!s) return { ok: false };
    const c = await dialog.showMessageBox(listWin(ev), {
      type: 'warning', title: t('clearCookiesTitle', { address: displayAddress(s.address) }), message: t('clearCookiesTitle', { address: displayAddress(s.address) }),
      detail: t('clearCookiesDetail'), buttons: [t('clearCookies'), t('cancel')], defaultId: 1, cancelId: 1, noLink: true,
    });
    if (c.response !== 0) return { ok: false, cancelled: true };
    await sessionOf(s.id).clearStorageData({ storages: ['cookies'] });
    // Its windows reload to the sign-in page; other servers stay signed in.
    for (const e of liveEntries().filter((x) => x.serverId === s.id)) { reports.delete(e.id); if (isServerUrl(e, e.win.webContents.getURL())) e.win.webContents.reload(); }
    return { ok: true };
  }));
  // ---- the server picker's status (update28): one probe per server each time the list opens
  /** { ok, version, ms } (the time of the one /api/auth request) or { ok: false, message }. Never starts or signs in. */
  ipcMain.handle('servers:probe', listGuard(async (_ev, id) => {
    const s = server(String(id));
    if (!s) return { ok: false, message: '' };
    if (s.run && runner.phase(s.id) !== 'running') return { ok: false, phase: runner.phase(s.id) };
    const ses = sessionOf(s.id);
    const t0 = Date.now();
    const r = await checkServer(urlOf(s.address), { fetchImpl: (u, init) => ses.fetch(u, init), timeoutMs: 8000 });
    const ms = Date.now() - t0;
    const mismatch = kindMismatch(s.kind, r);
    if (mismatch) return { ok: false, message: mismatch, mismatch: true };
    if (!r.ok) return { ok: false, message: checkError(r) };
    // This computer shows its backend's state, Another server the connection and its latency (update29).
    return { ok: true, version: String(r.info.version || ''), ms: s.kind === 'local' ? null : ms };
  }));
  ipcMain.handle('servers:check-updates', listGuard(async (_ev, id) => {
    const s = server(String(id));
    if (!s) return false;
    await checkUpdatesNow(s.id);
    return true;
  }));
  ipcMain.handle('servers:restart', listGuard(async (ev, id) => restartBackend(server(String(id)), listWin(ev))));

  /** Connect: in a window, that window moves to the server; in the manager, a new window opens on it. */
  ipcMain.handle('servers:connect', listGuard((ev, id) => {
    if (!server(String(id))) return { ok: false };
    const e = listEntry(ev);
    if (e) moveWindow(e, String(id));
    else createWindow({ serverId: String(id), near: focusedWin() });
    return { ok: true };
  }));
  ipcMain.handle('servers:cancel', listGuard((ev) => {
    const e = listEntry(ev);
    if (e && e.serverId && server(e.serverId) && server(e.serverId).run) runner.release(e.serverId, e.id);
    if (e) showList(e, {});
    return true;
  }));
  // This computer's root as its server has it now (the record, while it doesn't run): { root, home }.
  ipcMain.handle('servers:root', listGuard(async (_ev, id) => {
    const s = server(String(id));
    if (!s || s.kind !== 'local') return null;
    const now = s.run && runner.phase(s.id) !== 'running' ? null : await readRoot(pageFetch((u, init) => sessionOf(s.id).fetch(u, init)), urlOf(s.address));
    if (now && now.root !== s.serverRoot) servers.update(s.id, { serverRoot: now.root, rootFetchedAt: Date.now() });
    return now || { root: s.serverRoot, home: null };
  }));
  ipcMain.handle('servers:choose-folder', listGuard(async (ev, purpose, current) => {
    const win = listWin(ev);
    const r = await dialog.showOpenDialog(win, {
      title: t(purpose === 'checkout' ? 'pickCheckout' : purpose === 'root' ? 'pickRoot' : 'pickLocalRoot'), buttonLabel: t('choose'),
      ...(typeof current === 'string' && path.isAbsolute(current) ? { defaultPath: current } : {}),
      properties: ['openDirectory', 'createDirectory', 'showHiddenFiles'],
    });
    if (r.canceled || !r.filePaths.length) return null;
    const p = r.filePaths[0];
    if (purpose === 'checkout' && process.platform === 'win32') {
      // A checkout is a path inside WSL (\\wsl.localhost\<distro>\home\… → /home/…).
      const m = /^\\\\(?:wsl\.localhost|wsl\$)\\[^\\]+(\\.*)?$/i.exec(p);
      return m ? (m[1] || '\\').replace(/\\/g, '/') : { error: t('checkoutNotWsl') };
    }
    return p;
  }));
  ipcMain.handle('servers:check-checkout', listGuard(async (_ev, dir) => {
    const host = hostFor(process.platform);
    const home = await host.home();
    const shown = typeof dir === 'string' && dir.trim() ? dir.trim() : DEFAULT_CHECKOUT;
    const abs = shown === '~' ? home : shown.startsWith('~/') ? path.posix.join(home, shown.slice(2)) : shown;
    const present = new Set();
    for (const p of ['bin/webaitex.js', 'node_modules/ws/package.json', 'dist/index.html']) { const f = path.posix.join(abs, p); if (await host.exists(f)) present.add(f); }
    const c = checkCheckout(abs, { exists: (f) => present.has(f) });
    return c.ok ? { ok: true } : { ok: false, missing: c.missing, message: t(`checkout_${c.missing}`, { dir: shown }), command: c.command.split(abs).join(shown) };
  }));
  // Change on the Server…: a window on that server opens Settings at the Root field (after signing in).
  ipcMain.handle('servers:change-root', listGuard((_ev, id) => {
    if (!server(String(id))) return { ok: false };
    projects.openRootSetting(String(id));
    return { ok: true };
  }));
  ipcMain.handle('servers:copy', listGuard((_ev, text) => { clipboard.writeText(String(text).slice(0, 10000)); return true; }));
  ipcMain.handle('servers:open-guide', listGuard((_ev, section) => { shell.openExternal(guideUrl(language(), String(section || 'this-computer'))); return true; }));
  ipcMain.handle('servers:open-log', listGuard((ev) => { const e = listEntry(ev); if (e && e.serverId) shell.openPath(logFile(e.serverId)); return true; }));
  ipcMain.handle('servers:manage', listGuard(() => { openManager({}); return true; }));
  ipcMain.handle('servers:set-language', listGuard((_ev, code) => { setLanguage(typeof code === 'string' ? code : null); return true; }));

  // ---- links (webaitex:// and https:// direct links)
  const earlyLinks = [];
  let linksReady = false;
  // macOS hands links over before the app is ready: keep them until it is.
  app.on('open-url', (e, url) => { e.preventDefault(); if (linksReady) openLink(url); else earlyLinks.push(url); });
  // The protocol handler also names the running app (Windows, Linux: argv of a second launch).
  const linksFromArgv = (argv) => (argv || []).filter((a) => typeof a === 'string' && /^webaitex:\/\//i.test(a)).slice(0, 4);
  const linkReason = (reason) => t({ 'not-a-link': 'linkNotWebaitex', 'share-link': 'linkShare' }[reason] || 'linkBad');

  /** Open a link (File → Open Link…, a drop, the protocol handler): { ok, reason? }. */
  async function openLink(text, { from = null } = {}) {
    // webaitex://about (a browser's About Server → View version in desktop app): this app's About.
    if (/^webaitex:\/\/about\/?$/i.test(String(text).trim())) { about(); return { ok: true }; }
    const alone = parseServerAddress(text); // https://server/: no repository, the server itself
    const p = alone ? { ok: true, server: alone, repo: '' } : parseLink(text);
    const parent = from && !from.isDestroyed() ? from : focusedWin();
    if (!p.ok) {
      dialog.showMessageBox(parent || undefined, { type: 'warning', title: t('linkInvalidTitle'), message: t('linkInvalidTitle'), detail: `${linkReason(p.reason)}\n\n${String(text).slice(0, 300)}`, buttons: [t('ok')] }).catch(() => {});
      return { ok: false, reason: p.reason };
    }
    const target = { server: p.server, repo: p.repo, file: p.file, place: p.place || null };
    const r = routeLink({ target, servers: servers.list(), windows: liveEntries().map((e) => ({ id: e.id, serverId: e.serverId, lastUsed: e.lastUsed })) });
    if (r.action === 'window') { const e = registry.get(r.id); if (alone) showEntry(e); else projects.openTarget(r.serverId, target, { entry: e }); return { ok: true }; }
    if (r.action === 'new') { const e = createWindow({ serverId: r.serverId, near: focusedWin() }); if (!alone) projects.openTarget(r.serverId, target, { entry: e }); return { ok: true }; }
    const buttons = [t('addServer'), t('openInBrowser'), t('cancel')];
    const choice = await dialog.showMessageBox(parent || undefined, {
      type: 'question', title: t('linkOtherServerTitle'), message: t('linkOtherServerTitle'),
      detail: t('linkOtherServer', { origin: r.origin }), buttons, defaultId: 0, cancelId: 2, noLink: true,
    });
    if (choice.response === 1) { shell.openExternal(alone ? `${serverOrigin(alone)}/` : writeDirectLink({ ...target, rel: p.repo }, null)); return { ok: true, browser: true }; }
    if (choice.response === 0) {
      openManager({ add: { address: { protocol: p.server.protocol, host: p.server.host.replace(/^\[(.*)\]$/, '$1'), port: Number(p.server.port) }, run: false } });
      return { ok: false, reason: 'add-server' };
    }
    return { ok: false, reason: 'cancelled' };
  }

  function openLinkFromClipboard(win) {
    const text = (clipboard.readText() || '').trim();
    if (/^(webaitex|https?):\/\//i.test(text) && (parseServerAddress(text) || parseLink(text).ok)) { openLink(text, { from: win }); return; }
    dialog.showMessageBox(win || undefined, { type: 'info', title: t('openLink'), message: t('openLink'), detail: t('openLinkNoPage'), buttons: [t('ok')] }).catch(() => {});
  }

  // ---- start, the app icon, a second launch, quitting
  /** The macOS Dock icon (and a notification or tray Show with no window): the last used window, else a new one. */
  function activate() {
    const c = chooseForActivate({ windows: liveEntries() });
    if (c.kind === 'last') showEntry(registry.get(c.id));
    else newWindow();
  }
  // macOS: clicking the Dock icon.
  app.on('activate', () => { if (app.isReady() && linksReady) activate(); });

  // A second launch: a project, a link, New Window, Copy WebAiTeX Link, or just the app (a new window, in front).
  app.on('second-instance', (_e, argv, workingDirectory) => {
    handleSecondLaunch(argv, workingDirectory, {
      newWindow: () => newWindow({ front: true }),
      copyLink: (a, cwd) => projects.copyLinkFromArgv(a, cwd),
      links: linksFromArgv,
      openLinks: (links) => { if (linksReady) links.forEach((l) => openLink(l)); else earlyLinks.push(...links); },
      openProjects: (a, cwd) => projects.secondInstance(a, cwd),
    });
  });

  app.whenReady().then(() => {
    quitting.watchPower(electron.powerMonitor);
    systemLanguage = pickLanguage(app.getPreferredSystemLanguages());
    if (process.platform === 'win32' && app.isPackaged) {
      try { ensureShortcut({ electronShell: shell, appData: app.getPath('appData'), exe: process.execPath }); } catch { /* best effort */ }
    }
    // Linux: the applications-menu launcher of this copy (no command installs the app).
    if (process.platform === 'linux' && app.isPackaged) {
      const exe = process.env.APPIMAGE || process.execPath;
      const runCmd = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { timeout: 15000 }, (err, stdout) => resolve({ code: err ? 1 : 0, stdout: String(stdout || '') })));
      ensureLauncher({ home: os.homedir(), exe, icon: launcherIcon(process.execPath, appIcon() || null), run: runCmd }).catch(() => {});
    }
    rebuildMenu();
    const copyOnly = process.argv.includes('--copy-webaitex-link');
    // Opening the app: one window on the default server, or the server list (Set Up a Server… when empty).
    if (!copyOnly) newWindow({ near: null });
    linksReady = true;
    for (const url of [...earlyLinks.splice(0), ...linksFromArgv(process.argv)]) openLink(url);
    projects.openStartupPaths();
  });

  // Closing the last window: on macOS the app stays, elsewhere it quits.
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') quitting.quit(); });

  app.on('before-quit', () => browserPasskey.abandon());

  return { store, servers, runner, registry, createWindow, moveWindow, openManager, openLink, setLanguage, language, t };
}

module.exports = { WINDOW_BG, createApp, REPO_URL, SERVERS_PAGE, PERMISSIONS, LIST_PARTITION, LANGUAGES };
