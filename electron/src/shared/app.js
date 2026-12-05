// What both desktop editions share: the app's settings folder, its windows
// and their security policy, the native menu and its language, links,
// compatibility with the server, and running in the background.
//
// One app, several windows: a registry (windows.js) knows each window's
// repository and which one was used last. Menu actions, About and dialogs go
// to the focused window; a window's own errors and navigation stay with it;
// a notification's click goes to the window that shows its repository, else
// to the window that showed it. All windows share one browser session, so
// one server and one sign-in.
'use strict';

const electron = require('electron');
const { app, BrowserWindow, Menu, dialog, ipcMain, screen, session, shell, clipboard } = electron;
const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { buildMenuTemplate, dockMenuTemplate, nativeShortcuts, cleanReport, PAGE_ACTIONS, APPEARANCES } = require('./menu');
const { normalizeLanguage, pickLanguage, translate } = require('./i18n');
const { createStore } = require('./store');
const { desktopConfigDir } = require('./paths');
const { setupBackground } = require('./background');
const { setupProjects } = require('./projects');
const { createVersionTracker, aboutLines, compareVersions } = require('./versions');
const { compatDialog, compatAboutLine, GUIDE_URL } = require('./compat');
const { createRegistry, chooseForActivate, offsetFrom, restorePlan } = require('./windows');
const { parseLink, serverOrigin, writeDirectLink, writeWebaitexLink } = require('./links');
const { routeLink } = require('./linkroute');
const { openPdf } = require('./printpdf');
const { otherEdition: peerEdition } = require('./peer');

/** Window backgrounds before the page paints: the default theme's --bg in each scheme (web/styles.css). */
const WINDOW_BG = { light: '#ffffff', dark: '#1d1f24' };

const REPO_URL = 'https://github.com/kirbyr2/webaitex';
const CONNECT_PAGE = path.join(__dirname, '..', 'pages', 'connect.html');
// Browser features WebAiTeX uses; every other permission request is refused.
const PERMISSIONS = new Set(['clipboard-read', 'clipboard-sanitized-write', 'notifications', 'fullscreen']);
const PAGE_ACTION_IDS = new Set(Object.keys(PAGE_ACTIONS));

function appIcon() {
  const candidates = [
    path.join(app.getAppPath(), 'assets', 'icon.png'), // a packaged app
    path.join(__dirname, '..', '..', '..', 'branding', 'webaitex-logo-small-512.png'), // run from the checkout
  ];
  return candidates.find((f) => fs.existsSync(f));
}

/** shared/compat.json: copied into the packaged app, read from the checkout otherwise. */
function readCompat() {
  for (const f of [path.join(__dirname, 'compat.json'), path.join(__dirname, '..', '..', '..', 'shared', 'compat.json')]) {
    try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { /* next */ }
  }
  return { desktopMin: null, desktopFeatures: [] };
}

/**
 * Set up the app; returns the shell, or null when another instance of this
 * edition is running (it gets this launch's arguments). Call before app is ready.
 */
function createShell({ edition }) {
  const configDir = desktopConfigDir(edition);
  app.setName(edition === 'remote' ? 'WebAiTeX Remote' : 'WebAiTeX');
  // Windows attributes notifications to this ID (the Start menu shortcut should carry the same one).
  const aumid = edition === 'remote' ? 'io.github.kirbyr2.webaitex.remote' : 'io.github.kirbyr2.webaitex';
  if (process.platform === 'win32') app.setAppUserModelId(aumid);
  app.setPath('userData', path.join(configDir, 'electron'));
  if (!app.requestSingleInstanceLock()) {
    app.exit(0);
    return null;
  }
  const store = createStore(path.join(configDir, 'state.json'));
  const icon = appIcon();
  const compat = readCompat();
  let language = normalizeLanguage(store.get('language'));
  let appOrigin = null; // the WebAiTeX server's origin
  let homeUrl = null; // what a new window loads (the server's start page), set by the edition
  let checkout = null; // Local: the checkout in desktop.json
  const registry = createRegistry();
  const reports = new Map(); // window id -> the page's last report
  const editionHooks = {};
  const t = (key, vars) => translate(language || 'en', key, vars);

  // View → Appearance (this computer's choice, like Chrome's Mode): System,
  // Light or Dark for every window; pages follow it through prefers-color-scheme.
  const appearance = () => (APPEARANCES.includes(store.get('appearance')) ? store.get('appearance') : 'system');
  electron.nativeTheme.themeSource = appearance();
  /** The window background before a page paints (no white flash in dark mode). */
  const windowBackground = () => (electron.nativeTheme.shouldUseDarkColors ? WINDOW_BG.dark : WINDOW_BG.light);
  electron.nativeTheme.on('updated', () => {
    for (const e of registry.all()) if (!e.win.isDestroyed()) e.win.setBackgroundColor(windowBackground());
  });
  function setAppearance(value) {
    if (!APPEARANCES.includes(value)) return;
    store.set('appearance', value);
    electron.nativeTheme.themeSource = value;
    rebuildMenu();
  }

  // macOS hands links over before the app is ready: keep them until it is.
  const earlyLinks = [];
  let linksReady = false;
  app.on('open-url', (e, url) => { e.preventDefault(); if (linksReady) openLink(url); else earlyLinks.push(url); });
  // The protocol handler also names the running app (Windows, Linux: argv of a second launch).
  const linksFromArgv = (argv) => (argv || []).filter((a) => typeof a === 'string' && /^webaitex:\/\//i.test(a)).slice(0, 4);

  // This app's launcher, for the other edition to hand links over.
  const launcher = () => ({
    exe: process.env.APPIMAGE || process.execPath,
    bundle: process.platform === 'darwin' ? path.resolve(process.execPath, '..', '..', '..') : null,
    packaged: app.isPackaged,
  });

  const shellApi = {
    edition,
    configDir,
    store,
    icon,
    t,
    compat,
    registry,
    get language() { return language; },
    /** The focused window, else the last used one (menu actions, About, dialogs). */
    get window() { return focusedWin(); },
    get origin() { return appOrigin; },
    /** The server origin the windows show (null: none, e.g. on the connection page). */
    setOrigin(origin) {
      const next = origin ? new URL(origin).origin : null;
      if (next !== appOrigin && browserPasskey) browserPasskey.abandon();
      appOrigin = next;
      versions.setOrigin(appOrigin); // another server: its version is asked for again
    },
    setHome(url) { homeUrl = url; },
    setCheckout(dir) { checkout = dir || null; },
    /** Edition hooks: changeServer(win), root(win), showServerLog, reopen, connectTo(origin), ownServer(), windowCreated(win). */
    setMenuActions(actions) { Object.assign(editionHooks, actions); rebuildMenu(); },
    setLanguage,
    rebuildMenu,
    createWindow,
    windows: () => registry.all().filter((e) => !e.win.isDestroyed()),
    showConnectPage,
    isConnectPage,
    isAppUrl: (url) => isAppUrl(url),
    focus: (entry) => showEntry(entry),
    openLink: (text, opts) => openLink(text, opts),
    serverRoot: (origin = appOrigin) => serverRecord(origin).serverRoot || null,
    serverRecord: (origin = appOrigin) => serverRecord(origin),
    setServerRecord: (origin, patch) => setServerRecord(origin, patch),
    errorBox(title, message, win = focusedWin()) {
      return dialog.showMessageBox(win || undefined, { type: 'error', title, message: title, detail: message, buttons: [t('ok')], ...(icon ? { icon } : {}) });
    },
  };

  function setLanguage(tag) {
    const lang = normalizeLanguage(tag);
    if (!lang || lang === language) return;
    language = lang;
    store.set('language', lang);
    rebuildMenu();
  }

  // ---- per-server records (keyed by origin): cached server root, local root (Remote)
  function serverRecord(origin) { return (origin && (store.get('servers') || {})[origin]) || {}; }
  function setServerRecord(origin, patch) {
    if (!origin) return;
    const all = { ...(store.get('servers') || {}) };
    all[origin] = { ...(all[origin] || {}), ...patch };
    store.set('servers', all);
  }
  /** The page reported the server root (from authenticated responses only). */
  function noteServerRoot(origin, root) {
    if (!origin || !root) return;
    const rec = serverRecord(origin);
    if (rec.serverRoot === root) return;
    // Said once, in Change Server Address…: the server root changed (relative links keep working).
    setServerRecord(origin, { serverRoot: root, rootFetchedAt: Date.now(), ...(rec.serverRoot ? { rootChange: { from: rec.serverRoot, to: root } } : {}) });
    rebuildMenu();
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
    if (e.win.isMinimized()) e.win.restore();
    if (!e.win.isVisible()) e.win.show();
    e.win.focus();
    if (process.platform === 'darwin' && app.dock) app.dock.show();
  }

  const background = setupBackground(electron, {
    store, t, icon, edition, aumid,
    entries: liveEntries,
    lastEntry: () => focusedEntry(),
    showEntry,
    entryOf,
    isAppUrl: (url) => isAppUrl(url),
    appName: () => app.getName(),
    reopen: () => activate(),
    onChange: () => rebuildMenu(),
  });
  shellApi.background = background;

  const projects = setupProjects(electron, {
    store, t, edition, background,
    entries: liveEntries,
    entryOf,
    lastEntry: () => focusedEntry(),
    showEntry,
    newWindow: (opts) => createWindow(opts),
    get origin() { return appOrigin; },
    serverRoot: () => shellApi.serverRoot(),
    localRoot: () => serverRecord(appOrigin).localRoot || null,
    isAppUrl: (url) => isAppUrl(url),
    rebuildMenu: () => rebuildMenu(),
    showRootDialog: (win) => editionHooks.root && editionHooks.root(win),
    ownServer: () => (editionHooks.ownServer ? editionHooks.ownServer() : null),
  });
  shellApi.projects = projects;

  // The connected server's version beside the desktop app's (About), and the
  // update dialog when the server is older than the app or the app is below
  // the server's minimum (compat.js).
  const versions = createVersionTracker({
    appVersion: app.getVersion(),
    fetchImpl: (...a) => electron.net.fetch(...a),
    onChange: () => rebuildMenu(),
    onIncompatible: (pair) => warnIncompatible(pair),
  });
  shellApi.versions = versions;
  /** Description and copyright (the lines of aboutDetail after its version line). */
  const aboutTail = () => t('aboutDetail', { version: app.getVersion() }).split('\n').slice(1);

  async function warnIncompatible(pair) {
    // Later: not again until one of the versions changes.
    const later = (store.get('compatLater') || {})[pair.origin];
    if (later === `${pair.desktop} ${pair.server}`) return;
    const win = focusedWin();
    // Hidden in the background: say it when a window is shown again.
    if (win && !win.isVisible()) { win.once('show', () => warnIncompatible(pair)); return; }
    const page = (focusedEntry() && reports.get(focusedEntry().id)) || {};
    const d = compatDialog(t, { edition, platform: process.platform, ...pair, checkout: edition === 'local' ? checkout : page.checkout || null });
    if (!d) return;
    let r;
    try {
      r = await dialog.showMessageBox(win || undefined, {
        type: 'warning', title: d.title, message: d.message, detail: d.detail,
        buttons: [t('copyCommands'), t('openGuide'), t('later')], defaultId: 0, cancelId: 2, noLink: true, ...(icon ? { icon } : {}),
      });
    } catch { return; /* the window closed */ }
    if (r.response === 0) clipboard.writeText(d.commands);
    else if (r.response === 1) shell.openExternal(GUIDE_URL);
    else store.set('compatLater', { ...(store.get('compatLater') || {}), [pair.origin]: `${pair.desktop} ${pair.server}` });
  }

  /** Features of the server's web app that need a newer desktop app (one line, or null). */
  function missingLine(s) {
    const list = (s.features || []).filter((f) => f && f.since && compareVersions(app.getVersion(), f.since) === -1);
    if (!list.length) return null;
    const since = list.map((f) => f.since).sort((a, b) => compareVersions(a, b)).pop();
    return t('aboutMissing', { features: list.map((f) => f.label).join(', '), version: since });
  }
  function aboutAll(s) {
    const lines = aboutLines(t, s);
    const c = s.status === 'known' ? compatAboutLine(t, s) : null;
    if (c) lines.push(c);
    const m = s.status === 'known' ? missingLine(s) : null;
    if (m) lines.push(m);
    return lines;
  }

  async function about() {
    // A version not known yet (or unavailable): ask the server, briefly, before showing it.
    if (versions.snapshot().status === 'unavailable') versions.refresh();
    const state = await versions.settled(3000);
    const detail = [...aboutAll(state), '', ...aboutTail()].join('\n');
    dialog.showMessageBox(focusedWin() || undefined, {
      type: 'info', title: t('about', { app: app.getName() }), message: app.getName(), detail, buttons: [t('ok')], ...(icon ? { icon } : {}),
    });
  }

  /** A menu item for the page: sent to the focused window, which runs it like its key. */
  function pageAction(id) {
    const e = focusedEntry();
    if (!e || !PAGE_ACTION_IDS.has(id)) return;
    e.win.webContents.send('desktop:menu-action', id);
  }
  /** Web Settings at the Root field, in a window (loading the server's page first when it shows another). */
  shellApi.openServerRootSetting = (win = focusedWin()) => {
    if (!win || win.isDestroyed()) return;
    showEntry(entryOf(win));
    if (isAppUrl(win.webContents.getURL())) { win.webContents.send('desktop:menu-action', 'openRootSetting'); return; }
    if (!homeUrl) return;
    win.webContents.once('did-finish-load', () => { if (!win.isDestroyed()) win.webContents.send('desktop:menu-action', 'openRootSetting'); });
    win.loadURL(homeUrl).catch(() => {});
  };

  function rebuildMenu() {
    if (!app.isReady()) return;
    const open = (url) => () => shell.openExternal(url);
    const focused = focusedEntry();
    const template = buildMenuTemplate({
      platform: process.platform,
      edition,
      appName: app.getName(),
      t,
      page: focused ? reports.get(focused.id) || null : null,
      keepInBackground: background.keepInBackground(),
      systemNotifications: background.systemNotifications(),
      openInNewWindow: !!store.get('openInNewWindow'),
      appearance: appearance(),
      projects: projects.menuProjects(),
      actions: {
        ...projects.menuActions,
        page: pageAction,
        newWindow: () => createWindow({ near: focusedWin() }),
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
        about,
        root: editionHooks.root ? () => editionHooks.root(focusedWin()) : null,
        changeServer: () => editionHooks.changeServer && editionHooks.changeServer(focusedWin()),
        showServerLog: () => editionHooks.showServerLog && editionHooks.showServerLog(),
        closeWindow: () => { const w = focusedWin(); if (w && !w.isDestroyed()) w.close(); },
        toggleDevTools: () => { const w = BrowserWindow.getFocusedWindow() || focusedWin(); if (w && !w.isDestroyed()) w.webContents.toggleDevTools(); },
        help: open(`${REPO_URL}#readme`),
        reportIssue: open(`${REPO_URL}/issues/new`),
        github: open(REPO_URL),
      },
    });
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
    background.updateTray();
    updateIconMenus();
    if (process.platform === 'darwin') {
      app.setAboutPanelOptions({
        applicationName: app.getName(),
        applicationVersion: app.getVersion(),
        version: '',
        credits: aboutAll(versions.snapshot()).join('\n'),
        copyright: aboutTail().join('\n'),
        ...(icon ? { iconPath: icon } : {}),
      });
    }
  }

  /** New Window in the app icon's menu: the Dock (macOS) and the taskbar jump list (Windows). */
  function updateIconMenus() {
    if (process.platform === 'darwin' && app.dock) {
      const list = liveEntries().map((e) => ({ id: e.id, title: e.win.getTitle() }));
      app.dock.setMenu(Menu.buildFromTemplate(dockMenuTemplate({ t, windows: list, actions: { newWindow: () => createWindow({ near: focusedWin() }), focus: (id) => showEntry(registry.get(id)) } })));
    }
    if (process.platform === 'win32') {
      try {
        app.setUserTasks([{ program: process.execPath, arguments: '--new-window', iconPath: process.execPath, iconIndex: 0, title: t('newWindow'), description: t('newWindow') }]);
      } catch { /* not supported */ }
    }
  }

  function isConnectPage(url) {
    try {
      const u = new URL(url);
      return u.protocol === 'file:' && path.resolve(decodeURIComponent(u.pathname.replace(/^\/([A-Za-z]:)/, '$1'))) === path.resolve(CONNECT_PAGE);
    } catch { return false; }
  }
  function isAppUrl(url) {
    try { return appOrigin !== null && new URL(url).origin === appOrigin; } catch { return false; }
  }
  function external(url) {
    try {
      const u = new URL(url);
      if (['http:', 'https:', 'mailto:'].includes(u.protocol)) shell.openExternal(u.href);
      else if (u.protocol === 'webaitex:') openLink(u.href);
    } catch { /* not a URL */ }
  }

  const webPreferences = () => ({
    preload: path.join(__dirname, 'preload.js'),
    // The preload tells WebAiTeX's page which edition and version show it.
    additionalArguments: [`--webaitex-edition=${edition}`, `--webaitex-version=${app.getVersion()}`],
    // Hidden or minimized, the page keeps its connection and timers so that notifications arrive.
    backgroundThrottling: false,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    webSecurity: true,
    navigateOnDragDrop: false,
  });

  // Every page and frame: no <webview>, no navigation away from the server
  // (other links open in the system browser), same-origin pop-ups only.
  app.on('web-contents-created', (_e, wc) => {
    wc.on('will-attach-webview', (ev) => ev.preventDefault());
    // A page (or an HTML preview) that asks before unloading: ask the user,
    // as a browser does (Electron would otherwise silently keep the page).
    wc.on('will-prevent-unload', (ev) => {
      const owner = BrowserWindow.fromWebContents(wc) || focusedWin();
      const choice = dialog.showMessageBoxSync(owner && !owner.isDestroyed() ? owner : undefined, {
        type: 'question', buttons: [t('leave'), t('stay')], defaultId: 1, cancelId: 1, title: t('leaveTitle'), message: t('leaveTitle'), detail: t('leaveDetail'),
      });
      if (choice === 0) ev.preventDefault();
    });
    wc.on('will-navigate', (ev, url) => {
      if (isAppUrl(url) || isConnectPage(url)) return;
      ev.preventDefault();
      external(url);
    });
    wc.setWindowOpenHandler(({ url }) => {
      if (isAppUrl(url)) {
        return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, ...(icon ? { icon } : {}), webPreferences: webPreferences() } };
      }
      external(url);
      return { action: 'deny' };
    });
  });

  // Only WebAiTeX's own pages (the server origin, main frame) may use the bridge.
  const fromApp = (ev) => !!(ev.senderFrame && ev.senderFrame === ev.sender.mainFrame && isAppUrl(ev.senderFrame.url));
  const guard = (fn) => (ev, ...args) => { if (!fromApp(ev)) throw new Error('not allowed'); return fn(ev, ...args); };

  ipcMain.on('desktop:language', (ev, lang) => {
    const url = ev.senderFrame && ev.senderFrame.url;
    if (url && (isAppUrl(url) || isConnectPage(url))) setLanguage(lang);
  });

  // The page's state for the menu bar (each window its own; the menu follows the focused one).
  ipcMain.on('desktop:report-state', (ev, raw) => {
    if (!fromApp(ev)) return;
    const e = entryOf(BrowserWindow.fromWebContents(ev.sender));
    const r = cleanReport(raw);
    if (!e || !r) return;
    const prev = reports.get(e.id) || {};
    reports.set(e.id, r);
    const repo = r.repo && !r.repo.directoryOnly ? r.repo : null;
    registry.setRepo(e.id, repo ? repo.path : null);
    e.win.setTitle(repo ? repo.name : app.getName());
    if (r.serverRoot) noteServerRoot(appOrigin, r.serverRoot);
    // Remote: the sign-in belongs to the app. Signing out (or a revoked session) in one
    // window sends the others to the sign-in screen; signing in restores them all.
    if (edition === 'remote' && r.authenticated !== null && prev.authenticated !== null && prev.authenticated !== undefined && prev.authenticated !== r.authenticated) {
      for (const other of liveEntries()) {
        if (other.id === e.id) continue;
        const o = reports.get(other.id);
        if (o && o.authenticated !== null && o.authenticated !== r.authenticated) { reports.delete(other.id); other.win.webContents.reload(); }
      }
    }
    saveSession();
    rebuildMenu();
  });
  ipcMain.handle('desktop:menu-shortcuts', guard(() => nativeShortcuts({ platform: process.platform, t })));
  // File → Print… for a PDF: the system's PDF app (Local: the file; Remote: a downloaded copy).
  ipcMain.handle('desktop:open-pdf', guard((ev, req) => openPdf(req, {
    edition,
    isAppUrl,
    tmpDir: app.getPath('temp'),
    openPath: (f) => shell.openPath(f),
    fetchPdf: async (url) => {
      const res = await ev.sender.session.fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
  })));
  ipcMain.handle('desktop:new-window', guard(() => { createWindow({ near: focusedWin() }); return true; }));
  ipcMain.handle('desktop:open-link', guard((ev, url) => {
    if (typeof url !== 'string' || url.length > 4096) return { ok: false, reason: 'too-long' };
    return openLink(url, { from: BrowserWindow.fromWebContents(ev.sender) });
  }));
  ipcMain.handle('desktop:local-root', guard(() => ({ localRoot: serverRecord(appOrigin).localRoot || null, serverRoot: serverRecord(appOrigin).serverRoot || null })));
  ipcMain.handle('desktop:show-root-dialog', guard((ev) => { if (editionHooks.root) editionHooks.root(BrowserWindow.fromWebContents(ev.sender)); return true; }));
  ipcMain.handle('desktop:show-server-dialog', guard((ev) => { if (editionHooks.changeServer) editionHooks.changeServer(BrowserWindow.fromWebContents(ev.sender)); return true; }));

  // ---- links (webaitex:// and https:// direct links): one target, one path

  /** The other edition, for handing a link over: { installed, server, launcher } or null. */
  function otherEdition() {
    try { return peerEdition(edition); } catch { return null; }
  }
  function handOver(other, url) {
    const l = other.launcher || {};
    if (process.platform === 'darwin' && l.bundle) execFile('open', ['-a', l.bundle, url], () => {});
    else if (l.exe) spawn(l.exe, [url], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  }
  const linkReason = (reason) => t({ 'not-a-link': 'linkNotWebaitex', 'share-link': 'linkShare' }[reason] || 'linkBad');

  /** Open a link (File → Open Link…, a drop, the protocol handler): { ok, reason? }. */
  async function openLink(text, { from = null } = {}) {
    const p = parseLink(text);
    const parent = from && !from.isDestroyed() ? from : focusedWin();
    if (!p.ok) {
      dialog.showMessageBox(parent || undefined, { type: 'warning', title: t('linkInvalidTitle'), message: t('linkInvalidTitle'), detail: `${linkReason(p.reason)}\n\n${String(text).slice(0, 300)}`, buttons: [t('ok')] }).catch(() => {});
      return { ok: false, reason: p.reason };
    }
    const target = { server: p.server, repo: p.repo, file: p.file };
    const own = editionHooks.ownServer ? editionHooks.ownServer() : null;
    const other = otherEdition();
    const r = routeLink({ target, edition, own, other });
    if (r.action === 'open') { projects.openTarget(target); return { ok: true }; }
    if (r.action === 'handoff') {
      handOver(other, writeWebaitexLink({ ...target, rel: p.repo }, null));
      return { ok: true, handedOver: true };
    }
    const buttons = [t('openInBrowser'), ...(r.connect ? [t('connectToServer')] : []), t('cancel')];
    const choice = await dialog.showMessageBox(parent || undefined, {
      type: 'question', title: t('linkOtherServerTitle'), message: t('linkOtherServerTitle'),
      detail: t('linkOtherServer', { origin: r.origin }), buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true,
    });
    if (choice.response === 0) { shell.openExternal(writeDirectLink({ ...target, rel: p.repo }, null)); return { ok: true, browser: true }; }
    if (r.connect && choice.response === 1 && editionHooks.connectTo) {
      // Never silently: the full origin, and the windows that will reload.
      const n = liveEntries().length;
      const ok = await dialog.showMessageBox(parent || undefined, {
        type: 'warning', title: t('connectConfirmTitle', { origin: r.origin }), message: t('connectConfirmTitle', { origin: r.origin }),
        detail: t('connectConfirm', { origin: r.origin, n }), buttons: [t('connect'), t('cancel')], defaultId: 1, cancelId: 1, noLink: true,
      });
      if (ok.response !== 0) return { ok: false, reason: 'cancelled' };
      await editionHooks.connectTo(serverOrigin(p.server));
      projects.openTarget(target);
      return { ok: true };
    }
    return { ok: false, reason: 'cancelled' };
  }

  function openLinkFromClipboard(win) {
    const text = (clipboard.readText() || '').trim();
    if (/^(webaitex|https?):\/\//i.test(text) && parseLink(text).ok) { openLink(text, { from: win }); return; }
    dialog.showMessageBox(win || undefined, { type: 'info', title: t('openLink'), message: t('openLink'), detail: t('openLinkNoPage'), buttons: [t('ok')] }).catch(() => {});
  }

  // ---- the browser passkey sign-in (Remote): the edition sets it up
  let browserPasskey = null;
  shellApi.setBrowserPasskey = (bp) => { browserPasskey = bp; };

  app.whenReady().then(() => {
    if (!language) language = pickLanguage(app.getPreferredSystemLanguages());
    const allowed = (url) => isAppUrl(url);
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb, details) => cb(PERMISSIONS.has(permission) && allowed(details.requestingUrl)));
    session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) => PERMISSIONS.has(permission) && allowed(origin));
    store.set('launcher', launcher());
    rebuildMenu();
  });

  /** Start-up links (macOS open-url before ready, a link in argv): once the edition has a server. */
  shellApi.linksReady = () => {
    if (linksReady) return;
    linksReady = true;
    for (const url of [...earlyLinks.splice(0), ...linksFromArgv(process.argv)]) openLink(url);
  };

  // A second launch: a project, a link, New Window, Copy WebAiTeX Link, or just the app icon.
  app.on('second-instance', (_e, argv, workingDirectory) => {
    if (argv.includes('--new-window')) { createWindow({ near: focusedWin() }); return; }
    if (projects.copyLinkFromArgv(argv, workingDirectory)) return;
    const links = linksFromArgv(argv);
    if (links.length) { if (linksReady) links.forEach((l) => openLink(l)); else earlyLinks.push(...links); return; }
    if (!projects.secondInstance(argv, workingDirectory)) activate();
  });

  /** The app icon, or a launch without a project: the last used window (never an additional one). */
  function activate() {
    const c = chooseForActivate({ windows: liveEntries() });
    if (c.kind === 'last') showEntry(registry.get(c.id));
    else if (editionHooks.reopen) editionHooks.reopen();
    else createWindow();
  }
  shellApi.activate = activate;
  // macOS: clicking the Dock icon.
  app.on('activate', () => { if (app.isReady() && (linksReady || liveEntries().length)) activate(); });

  // ---- window session: restored at the next start (repository, size, position)
  let sessionTimer = null;
  let quitting = false;
  app.on('before-quit', () => { quitting = true; saveSessionNow(); });
  function saveSessionNow() {
    const list = liveEntries().sort((a, b) => a.lastUsed - b.lastUsed).map((e) => {
      const w = e.win;
      const bounds = w.isMaximized() || w.isMinimized() || w.isFullScreen() ? (e.normalBounds || w.getNormalBounds()) : w.getBounds();
      return { repo: e.repo || null, bounds, maximized: w.isMaximized() };
    });
    if (list.length) store.set('windows', list);
  }
  function saveSession() { clearTimeout(sessionTimer); sessionTimer = setTimeout(saveSessionNow, 500); }
  /** The windows to open at start: [{ repo, bounds, maximized }]. */
  shellApi.restorePlan = () => {
    const areas = screen.getAllDisplays()
      .sort((a, b) => (a.id === screen.getPrimaryDisplay().id ? -1 : b.id === screen.getPrimaryDisplay().id ? 1 : 0))
      .map((d) => d.workArea);
    return restorePlan(store.get('windows'), areas);
  };

  /**
   * A window. near: the window to offset from (New Window); bounds/maximized:
   * restored; url: what to load (default: the server's start page, or nothing yet).
   */
  function createWindow({ bounds = null, maximized = false, near = null, url = undefined, repo = null } = {}) {
    let b = bounds;
    if (!b) {
      const prev = near && !near.isDestroyed() ? near.getBounds() : null;
      const area = prev ? screen.getDisplayMatching(prev).workArea : screen.getPrimaryDisplay().workArea;
      b = offsetFrom(prev, area);
    }
    const win = new BrowserWindow({
      ...b,
      minWidth: 640,
      minHeight: 420,
      title: app.getName(),
      show: false,
      backgroundColor: windowBackground(),
      ...(icon ? { icon } : {}),
      webPreferences: webPreferences(),
    });
    const id = registry.add(win, { repo });
    const entry = registry.get(id);
    if (maximized) win.maximize();
    win.once('ready-to-show', () => win.show());
    // The window list (macOS Window and Dock menus) shows the repository, not the page title.
    win.on('page-title-updated', (ev) => ev.preventDefault());
    win.on('focus', () => { registry.touch(id); rebuildMenu(); });
    for (const evName of ['resize', 'move', 'maximize', 'unmaximize']) {
      win.on(evName, () => { if (!win.isMaximized() && !win.isMinimized() && !win.isFullScreen()) entry.normalBounds = win.getBounds(); saveSession(); });
    }
    win.on('close', () => { if (!quitting && liveEntries().length === 1) saveSessionNow(); });
    background.attach(win);
    // A new page (reload, another server) asks for pending opens again once it is ready.
    win.webContents.on('did-start-navigation', (e, _url, isSameDocument, isMainFrame) => {
      const main = e && typeof e.isMainFrame === 'boolean' ? e.isMainFrame : isMainFrame;
      const same = e && typeof e.isSameDocument === 'boolean' ? e.isSameDocument : isSameDocument;
      if (main && !same) { projects.pageReset(id); reports.delete(id); }
    });
    // Each page of the server asks for its version again (a restarted or upgraded server).
    win.webContents.on('did-finish-load', () => {
      if (!win.isDestroyed() && isAppUrl(win.webContents.getURL())) versions.refresh();
    });
    win.webContents.on('did-fail-load', (_e, code, _description, failed, isMainFrame) => {
      if (isMainFrame && code !== -3 && isAppUrl(failed)) versions.unavailable();
    });
    win.on('closed', () => { registry.remove(id); reports.delete(id); projects.windowClosed(id); rebuildMenu(); });
    if (editionHooks.windowCreated) editionHooks.windowCreated(win);
    const target = url === undefined ? homeUrl : url;
    if (target) win.loadURL(target).catch(() => { /* reported by did-fail-load */ });
    rebuildMenu();
    return entry;
  }

  /** Show the bundled connection page in a window (query: mode=connect|starting). */
  function showConnectPage(query = {}, win = focusedWin()) {
    const w = win && !win.isDestroyed() ? win : createWindow({ url: null }).win;
    return w.loadFile(CONNECT_PAGE, { query });
  }

  return shellApi;
}

module.exports = { WINDOW_BG, createShell, desktopConfigDir, REPO_URL, CONNECT_PAGE, PERMISSIONS, readCompat };
