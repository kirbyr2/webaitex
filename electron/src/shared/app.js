// What both desktop editions share: the app's settings folder, the main
// window and its security policy, the native menu and its language.
'use strict';

const electron = require('electron');
const { app, BrowserWindow, Menu, dialog, ipcMain, screen, session, shell } = electron;
const fs = require('node:fs');
const path = require('node:path');
const { buildMenuTemplate } = require('./menu');
const { normalizeLanguage, pickLanguage, translate } = require('./i18n');
const { createStore } = require('./store');
const { desktopConfigDir } = require('./paths');
const { setupBackground } = require('./background');
const { setupProjects } = require('./projects');
const { createVersionTracker, aboutLines, mismatchText } = require('./versions');

const REPO_URL = 'https://github.com/kirbyr2/webaitex';
const CONNECT_PAGE = path.join(__dirname, '..', 'pages', 'connect.html');
// Browser features WebAiTeX uses; every other permission request is refused.
const PERMISSIONS = new Set(['clipboard-read', 'clipboard-sanitized-write', 'notifications', 'fullscreen']);

function appIcon() {
  const candidates = [
    path.join(app.getAppPath(), 'assets', 'icon.png'), // a packaged app
    path.join(__dirname, '..', '..', '..', 'branding', 'webaitex-logo-small-512.png'), // run from the checkout
  ];
  return candidates.find((f) => fs.existsSync(f));
}

/**
 * Set up the app; returns the shell, or null when another instance of this
 * edition is running (it is focused instead). Call before app is ready.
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
  let language = normalizeLanguage(store.get('language'));
  let mainWindow = null;
  let appOrigin = null; // the WebAiTeX server's origin
  const menuActions = {};

  const t = (key, vars) => translate(language || 'en', key, vars);

  const shellApi = {
    edition,
    configDir,
    store,
    icon,
    t,
    get language() { return language; },
    get window() { return mainWindow; },
    get origin() { return appOrigin; },
    /** The server origin the window may show (null: none, e.g. on the connection page). */
    setOrigin(origin) {
      appOrigin = origin ? new URL(origin).origin : null;
      versions.setOrigin(appOrigin); // another server: its version is asked for again
    },
    /** Menu click handlers specific to an edition (changeServer, showServerLog, reopen: open the window again). */
    setMenuActions(actions) { Object.assign(menuActions, actions); rebuildMenu(); },
    setLanguage,
    rebuildMenu,
    createWindow,
    showConnectPage,
    isConnectPage,
    errorBox(title, message) {
      return dialog.showMessageBox(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, { type: 'error', title, message: title, detail: message, buttons: [t('ok')], ...(icon ? { icon } : {}) });
    },
  };

  function setLanguage(tag) {
    const lang = normalizeLanguage(tag);
    if (!lang || lang === language) return;
    language = lang;
    store.set('language', lang);
    rebuildMenu();
  }

  const background = setupBackground(electron, {
    store, t, icon, edition, aumid,
    get window() { return mainWindow; },
    isAppUrl: (url) => isAppUrl(url),
    appName: () => app.getName(),
    reopen: () => menuActions.reopen && menuActions.reopen(),
    onChange: () => rebuildMenu(),
  });
  shellApi.background = background;

  const projects = setupProjects(electron, {
    store, t, edition, background,
    get window() { return mainWindow; },
    get origin() { return appOrigin; },
    isAppUrl: (url) => isAppUrl(url),
    rebuildMenu: () => rebuildMenu(),
  });
  shellApi.projects = projects;

  // The connected server's version, beside the desktop app's (About), and a
  // warning when they differ: once per server and version pair in this session.
  const versions = createVersionTracker({
    appVersion: app.getVersion(),
    fetchImpl: (...a) => electron.net.fetch(...a),
    onChange: () => rebuildMenu(),
    onMismatch: (pair) => warnMismatch(pair),
  });
  shellApi.versions = versions;
  /** Description and copyright (the lines of aboutDetail after its version line). */
  const aboutTail = () => t('aboutDetail', { version: app.getVersion() }).split('\n').slice(1);

  function warnMismatch(pair) {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    // Hidden in the background: say it when the window is shown again.
    if (win && !win.isVisible()) { win.once('show', () => warnMismatch(pair)); return; }
    const text = mismatchText(t, pair);
    dialog.showMessageBox(win || undefined, {
      type: 'warning', title: text.title, message: text.message, detail: text.detail,
      buttons: [t('continue')], defaultId: 0, cancelId: 0, noLink: true, ...(icon ? { icon } : {}),
    }).catch(() => { /* the window closed */ });
  }

  async function about() {
    // A version not known yet (or unavailable): ask the server, briefly, before showing it.
    if (versions.snapshot().status === 'unavailable') versions.refresh();
    const state = await versions.settled(3000);
    const detail = [...aboutLines(t, state), '', ...aboutTail()].join('\n');
    dialog.showMessageBox(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
      type: 'info', title: t('about', { app: app.getName() }), message: app.getName(), detail, buttons: [t('ok')], ...(icon ? { icon } : {}),
    });
  }

  function rebuildMenu() {
    if (!app.isReady()) return;
    const focused = () => BrowserWindow.getFocusedWindow() || mainWindow;
    const open = (url) => () => shell.openExternal(url);
    const template = buildMenuTemplate({
      platform: process.platform,
      edition,
      appName: app.getName(),
      t,
      keepInBackground: background.keepInBackground(),
      projects: projects.menuProjects(),
      actions: {
        ...projects.menuActions,
        setKeepInBackground: (on) => background.setKeepInBackground(on),
        about,
        changeServer: () => menuActions.changeServer && menuActions.changeServer(),
        showServerLog: () => menuActions.showServerLog && menuActions.showServerLog(),
        closeWindow: () => { const w = focused(); if (w && !w.isDestroyed()) w.close(); },
        toggleDevTools: () => { const w = focused(); if (w && !w.isDestroyed()) w.webContents.toggleDevTools(); },
        help: open(`${REPO_URL}#readme`),
        reportIssue: open(`${REPO_URL}/issues/new`),
        github: open(REPO_URL),
      },
    });
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
    background.updateTray();
    if (process.platform === 'darwin') {
      app.setAboutPanelOptions({
        applicationName: app.getName(),
        applicationVersion: app.getVersion(),
        version: '',
        // The standard panel (role: about): both versions, labeled, as credits.
        credits: aboutLines(t, versions.snapshot()).join('\n'),
        copyright: aboutTail().join('\n'),
        ...(icon ? { iconPath: icon } : {}),
      });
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
    } catch { /* not a URL */ }
  }

  const webPreferences = () => ({
    preload: path.join(__dirname, 'preload.js'),
    // The preload tells WebAiTeX's page which edition shows it.
    additionalArguments: [`--webaitex-edition=${edition}`],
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
      const owner = BrowserWindow.fromWebContents(wc) || mainWindow;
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

  ipcMain.on('desktop:language', (ev, lang) => {
    const url = ev.senderFrame && ev.senderFrame.url;
    if (url && (isAppUrl(url) || isConnectPage(url))) setLanguage(lang);
  });

  app.whenReady().then(() => {
    if (!language) language = pickLanguage(app.getPreferredSystemLanguages());
    const allowed = (url) => isAppUrl(url);
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb, details) => cb(PERMISSIONS.has(permission) && allowed(details.requestingUrl)));
    session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) => PERMISSIONS.has(permission) && allowed(origin));
    rebuildMenu();
  });

  // A second launch: show this window, and open the folder or entry it names (a file manager, say).
  app.on('second-instance', (_e, argv, workingDirectory) => {
    background.showWindow();
    projects.secondInstance(argv, workingDirectory);
  });

  // macOS: clicking the Dock icon while the window is hidden in the background.
  app.on('activate', () => { if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) background.showWindow(); });

  function savedBounds() {
    const b = store.get('window');
    const size = { width: 1440, height: 920 };
    if (!b || !(b.width > 400 && b.height > 300)) return size;
    const out = { width: b.width, height: b.height };
    const area = screen.getDisplayMatching({ x: b.x | 0, y: b.y | 0, width: b.width, height: b.height }).workArea;
    const visible = Number.isInteger(b.x) && Number.isInteger(b.y)
      && b.x < area.x + area.width - 100 && b.x + b.width > area.x + 100 && b.y >= area.y - 10 && b.y < area.y + area.height - 100;
    if (visible) Object.assign(out, { x: b.x, y: b.y });
    return out;
  }

  function createWindow() {
    const bounds = savedBounds();
    mainWindow = new BrowserWindow({
      ...bounds,
      minWidth: 640,
      minHeight: 420,
      title: 'WebAiTeX',
      show: false,
      backgroundColor: '#ffffff',
      ...(icon ? { icon } : {}),
      webPreferences: webPreferences(),
    });
    if ((store.get('window') || {}).maximized) mainWindow.maximize();
    mainWindow.once('ready-to-show', () => mainWindow.show());
    const remember = () => {
      if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized() || mainWindow.isFullScreen()) return;
      store.set('window', { ...(mainWindow.isMaximized() ? store.get('window') || {} : mainWindow.getNormalBounds()), maximized: mainWindow.isMaximized() });
    };
    let timer = null;
    const later = () => { clearTimeout(timer); timer = setTimeout(remember, 500); };
    for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) mainWindow.on(ev, later);
    mainWindow.on('close', remember);
    background.attach(mainWindow);
    // A new page (reload, another server) asks for pending opens again once it is ready.
    mainWindow.webContents.on('did-start-navigation', (e, _url, isSameDocument, isMainFrame) => {
      const main = e && typeof e.isMainFrame === 'boolean' ? e.isMainFrame : isMainFrame;
      const same = e && typeof e.isSameDocument === 'boolean' ? e.isSameDocument : isSameDocument;
      if (main && !same) projects.pageReset();
    });
    // Each page of the server asks for its version again (a restarted or upgraded server);
    // a page that does not load leaves the version unknown until the server answers.
    mainWindow.webContents.on('did-finish-load', () => {
      const w = mainWindow;
      if (w && !w.isDestroyed() && isAppUrl(w.webContents.getURL())) versions.refresh();
    });
    mainWindow.webContents.on('did-fail-load', (_e, code, _description, url, isMainFrame) => {
      if (isMainFrame && code !== -3 && isAppUrl(url)) versions.unavailable();
    });
    mainWindow.on('closed', () => { mainWindow = null; });
    return mainWindow;
  }

  /** Show the bundled connection page (query: mode=connect|starting). */
  function showConnectPage(query = {}) {
    if (!mainWindow || mainWindow.isDestroyed()) createWindow();
    return mainWindow.loadFile(CONNECT_PAGE, { query });
  }

  return shellApi;
}

module.exports = { createShell, desktopConfigDir, REPO_URL, CONNECT_PAGE, PERMISSIONS };
