// WebAiTeX Remote: a desktop client for an existing WebAiTeX server. It runs
// no backend: it remembers the server's address, opens its pages, and leaves
// signing in to the server (the session cookie is kept like a browser's).
// The server and the sign-in belong to the app: all windows show the same
// server, and Change Server Address… reloads every window.
'use strict';

const { app, BrowserWindow, dialog, ipcMain, net, session, shell: electronShell } = require('electron');
const { pathToFileURL } = require('node:url');
const { createShell } = require('../shared/app');
const { STRINGS } = require('../shared/i18n');
const { normalizeConnection, isLoopbackHost } = require('../shared/connection');
const { createBrowserPasskey, cookieDetails } = require('../shared/browserpasskey');
const { serverFromUrl } = require('../shared/links');
const { checkServer } = require('./check');

const shell = createShell({ edition: 'remote' });

if (shell) {
  const { store, t } = shell;
  let serverUrl = null; // the server the windows show, once connected
  let pending = null; // AbortController of the current check
  const pageStates = new Map(); // webContents id -> { error, autoConnect, connection }
  let restore = null; // windows still to restore after the first connection: [{ repo, bounds, maximized }]
  let firstRepo = null; // the first window's repository to restore

  const saved = () => {
    const r = normalizeConnection(store.get('connection') || {});
    return r.ok ? r.connection : null;
  };
  const message = (r) => t(r.key, r.vars);
  const originOf = (url) => { try { return new URL(url).origin; } catch { return null; } };
  const savedOrigin = () => { const c = saved(); const r = c && normalizeConnection(c); return r && r.ok ? originOf(r.url) : null; };

  // ---- migration: paired folders (0.2.6 and earlier) become the local root
  (function migratePairings() {
    const old = store.get('mappings');
    if (!old || typeof old !== 'object') return;
    for (const [origin, m] of Object.entries(old)) {
      if (!m || typeof m.localRoot !== 'string') continue;
      const rec = shell.serverRecord(origin);
      if (rec.localRoot) continue;
      shell.setServerRecord(origin, { localRoot: m.localRoot, ...(typeof m.remoteRoot === 'string' ? { pairedWith: m.remoteRoot } : {}) });
    }
    store.set('mappingsMigrated', old);
    store.set('mappings', null);
  }());

  /** A server root is known: a migrated pairing made for another server folder is confirmed once. */
  async function onServerRoot(origin, root) {
    const rec = shell.serverRecord(origin);
    if (!rec.pairedWith) return;
    shell.setServerRecord(origin, { pairedWith: null });
    if (rec.pairedWith === root || !rec.localRoot) return;
    const win = shell.window;
    const r = await dialog.showMessageBox(win || undefined, {
      type: 'question', title: t('rootTitle'), message: t('migrateTitle'),
      detail: t('migrateDetail', { local: rec.localRoot, paired: rec.pairedWith, root }),
      buttons: [t('migrateKeep'), t('rootChoose')], defaultId: 0, cancelId: 0, noLink: true,
    }).catch(() => ({ response: 0 }));
    if (r.response === 1) chooseLocalRoot(win, origin);
  }

  // ---- windows
  /** Each window: a page that fails to load goes back to the connection page, with Retry. */
  function windowCreated(win) {
    win.webContents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === -3 /* ERR_ABORTED: a navigation replaced it */ || shell.isConnectPage(url)) return;
      const key = /CERT/.test(description) ? 'errCertificate' : /SSL|TLS/.test(description) ? 'errTls' : 'errOther';
      showConnect({ error: t(key, { code: description || code }), win });
    });
    win.on('closed', () => { if (browserPasskey.windowOf === win) browserPasskey.abandon(); });
  }

  function showConnect({ error = null, autoConnect = false, connection = saved(), win = shell.window } = {}) {
    const w = win && !win.isDestroyed() ? win : shell.createWindow({ url: null }).win;
    pageStates.set(w.webContents.id, { error, autoConnect, connection });
    return shell.showConnectPage({}, w);
  }
  const connectState = (ev) => pageStates.get(ev.sender.id) || { error: null, autoConnect: false, connection: saved() };

  const fromConnect = (ev) => !!(ev.senderFrame && shell.isConnectPage(ev.senderFrame.url));
  const guard = (fn) => (ev, ...a) => { if (!fromConnect(ev)) throw new Error('not allowed'); return fn(ev, ...a); };

  ipcMain.handle('connect:state', guard((ev) => {
    const lang = shell.language || 'en';
    const st = connectState(ev);
    const origin = st.connection ? (() => { const r = normalizeConnection(st.connection); return r.ok ? originOf(r.url) : null; })() : null;
    const rec = shell.serverRecord(origin);
    // "The server root changed from A to B": said once.
    if (rec.rootChange) shell.setServerRecord(origin, { rootChange: null });
    return {
      lang,
      strings: { ...STRINGS.en, ...STRINGS[lang] },
      icon: shell.icon ? pathToFileURL(shell.icon).href : null,
      connection: st.connection,
      error: st.error,
      autoConnect: st.autoConnect,
      canCancel: serverUrl !== null,
      roots: origin ? { origin, serverRoot: rec.serverRoot || null, fetchedAt: rec.rootFetchedAt || null, localRoot: rec.localRoot || null, rootChange: rec.rootChange || null, current: origin === shell.origin } : null,
    };
  }));

  ipcMain.handle('connect:preview', guard((_ev, input) => {
    const r = normalizeConnection(input);
    if (!r.ok) return { ok: false, field: r.field, message: t(r.error) };
    return { ok: true, url: r.url, insecure: r.connection.protocol === 'http' && !isLoopbackHost(r.connection.host) };
  }));

  /** Check a server and connect every window to it; { ok, message?, cancelled? }. */
  async function connectTo(connection, { from = null, confirm = true } = {}) {
    const r = normalizeConnection(connection);
    if (!r.ok) return { ok: false, message: t(r.error) };
    const origin = originOf(r.url);
    // Another server, with several windows open: they all reload.
    const others = shell.windows().filter((e) => !from || e.win !== from);
    if (confirm && serverUrl && origin !== originOf(serverUrl) && others.length) {
      const n = shell.windows().length;
      const c = await dialog.showMessageBox(from || shell.window || undefined, {
        type: 'warning', title: t('changeServer'), message: t('connectConfirmTitle', { origin }), detail: t('changeServerConfirm', { origin, n }),
        buttons: [t('connect'), t('cancel')], defaultId: 0, cancelId: 1, noLink: true,
      });
      if (c.response !== 0) return { ok: false, cancelled: true };
    }
    if (pending) pending.abort();
    const controller = new AbortController();
    pending = controller;
    const result = await checkServer(r.url, { fetchImpl: net.fetch, signal: controller.signal });
    if (pending === controller) pending = null;
    if (result.cancelled) return { ok: false, cancelled: true };
    if (!result.ok) return { ok: false, message: message(result) };
    store.set('connection', r.connection);
    open(r.url, from);
    return { ok: true };
  }

  ipcMain.handle('connect:connect', guard((ev, input) => connectTo(input, { from: BrowserWindow.fromWebContents(ev.sender) })));

  ipcMain.handle('connect:cancel', guard((ev) => {
    if (pending) { pending.abort(); pending = null; }
    if (serverUrl) BrowserWindow.fromWebContents(ev.sender).loadURL(serverUrl).catch(() => {});
  }));

  // The cached server root, on demand (an authenticated request: the session's cookie).
  ipcMain.handle('connect:refresh-root', guard(async (ev) => {
    const st = connectState(ev);
    const r = st.connection && normalizeConnection(st.connection);
    const origin = r && r.ok ? originOf(r.url) : null;
    if (!origin) return { ok: false, message: t('rootRefreshNoServer') };
    try {
      const res = await session.defaultSession.fetch(`${origin}/api/settings`, { credentials: 'include', cache: 'no-store', headers: { accept: 'application/json' } });
      if (res.status === 401 || res.status === 403) return { ok: false, message: t('rootRefreshSignIn') };
      if (!res.ok) return { ok: false, message: t('errOther', { code: `HTTP ${res.status}` }) };
      const body = await res.json();
      if (typeof body.root !== 'string' || !body.root.startsWith('/')) return { ok: false, message: t('rootRefreshNoRoot') };
      const prev = shell.serverRecord(origin).serverRoot;
      shell.setServerRecord(origin, { serverRoot: body.root, rootFetchedAt: Date.now() });
      return { ok: true, serverRoot: body.root, fetchedAt: Date.now(), changed: prev && prev !== body.root ? { from: prev, to: body.root } : null };
    } catch (e) {
      return { ok: false, message: t('errOther', { code: e.message || e }) };
    }
  }));
  ipcMain.handle('connect:root-dialog', guard((ev) => rootDialog(BrowserWindow.fromWebContents(ev.sender))));
  ipcMain.handle('connect:open-server-root', guard((ev) => {
    const win = BrowserWindow.fromWebContents(ev.sender);
    if (!serverUrl) return false;
    shell.openServerRootSetting(win);
    return true;
  }));

  /** All windows show the server (the one that connected first, the others reload). */
  function open(url, from = null) {
    const changed = originOf(url) !== originOf(serverUrl);
    serverUrl = url;
    shell.setOrigin(url);
    shell.setHome(url);
    const list = shell.windows();
    if (!list.length) { shell.createWindow({ url }); return; }
    for (const e of list) {
      if (e.win === from || changed || shell.isConnectPage(e.win.webContents.getURL())) e.win.loadURL(url).catch(() => { /* reported by did-fail-load */ });
    }
    afterFirstConnect();
  }

  /** After the first connection: the other restored windows, their repositories, and start-up links. */
  function afterFirstConnect() {
    const plan = restore;
    restore = null;
    if (plan) {
      const first = shell.windows()[0];
      if (first && firstRepo) shell.projects.openRepoIn(first, firstRepo);
      for (const w of plan) {
        const e = shell.createWindow({ bounds: w.bounds, maximized: w.maximized });
        if (w.repo) shell.projects.openRepoIn(e, w.repo);
      }
      shell.linksReady();
      shell.projects.openStartupPaths();
    }
  }

  // ---- Root… (the local root, this computer's folder for this server)
  async function chooseLocalRoot(win, origin = shell.origin || savedOrigin()) {
    if (!origin) return null;
    const rec = shell.serverRecord(origin);
    const r = await dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, {
      title: t('rootPick', { root: rec.serverRoot || origin }), buttonLabel: t('choose'),
      ...(rec.localRoot ? { defaultPath: rec.localRoot } : {}),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (r.canceled || !r.filePaths.length) return null;
    shell.setServerRecord(origin, { localRoot: r.filePaths[0] });
    shell.rebuildMenu();
    return r.filePaths[0];
  }

  async function rootDialog(win = shell.window) {
    const origin = shell.origin || savedOrigin();
    if (!origin) { showConnect({ win }); return; }
    for (;;) {
      const rec = shell.serverRecord(origin);
      const buttons = [t('rootChoose'), t('openServerRootSetting'), t('serverAddress'), ...(rec.localRoot ? [t('rootClear')] : []), t('close')];
      const detail = [
        t('rootHelp'), '',
        t('rootLocalLine', { path: rec.localRoot || t('rootNotSet') }),
        '',
        t('rootServerLine', { path: rec.serverRoot || t('rootUnknown') }),
        t('rootServerWhere'),
        '',
        t('rootServerAddressLine', { origin }),
      ].join('\n');
      const r = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
        type: 'info', title: t('rootTitle'), message: t('rootTitle'), detail, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true,
        ...(shell.icon ? { icon: shell.icon } : {}),
      }).catch(() => ({ response: buttons.length - 1 }));
      const pick = buttons[r.response];
      if (pick === t('rootChoose')) { await chooseLocalRoot(win, origin); continue; }
      if (pick === t('openServerRootSetting')) { shell.openServerRootSetting(win); return; }
      if (pick === t('serverAddress')) { showConnect({ win }); return; }
      if (pick === t('rootClear')) { shell.setServerRecord(origin, { localRoot: null }); shell.rebuildMenu(); continue; }
      return;
    }
  }

  // ---- passkey sign-in through the system browser
  const browserPasskey = createBrowserPasskey({
    fetchFor: (win) => (url, init) => win.webContents.session.fetch(url, init),
    openExternal: (url) => electronShell.openExternal(url),
    origin: () => shell.origin,
    emit: (win, ev) => { if (!win.isDestroyed()) win.webContents.send('desktop:browser-passkey', ev); },
    setCookie: async (win, origin, header) => {
      const d = cookieDetails(origin, header);
      if (d) await win.webContents.session.cookies.set(d);
    },
    signedIn: (win) => {
      // Every window: the sign-in belongs to the app.
      for (const e of shell.windows()) if (shell.isAppUrl(e.win.webContents.getURL())) e.win.webContents.reload();
      if (!win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); app.focus({ steal: true }); }
    },
  });
  shell.setBrowserPasskey(browserPasskey);
  const fromApp = (ev) => !!(ev.senderFrame && ev.senderFrame === ev.sender.mainFrame && shell.isAppUrl(ev.senderFrame.url));
  ipcMain.handle('desktop:browser-passkey-start', async (ev) => {
    if (!fromApp(ev)) throw new Error('not allowed');
    const win = BrowserWindow.fromWebContents(ev.sender);
    try { return { ok: true, ...(await browserPasskey.start(win)) }; } catch (e) { return { ok: false, message: String(e.message || e) }; }
  });
  ipcMain.handle('desktop:browser-passkey-cancel', (ev) => {
    if (!fromApp(ev)) throw new Error('not allowed');
    browserPasskey.cancel();
    return true;
  });
  app.on('before-quit', () => browserPasskey.abandon());

  shell.setMenuActions({
    changeServer: (win) => showConnect({ win }),
    root: (win) => rootDialog(win),
    reopen: () => { if (serverUrl) shell.createWindow({ url: serverUrl }); else showConnect(); },
    connectTo: async (origin) => {
      const s = serverFromUrl(origin);
      if (!s) return false;
      const r = await connectTo({ protocol: s.protocol, host: s.host, port: s.port }, { confirm: false });
      return r.ok;
    },
    ownServer: () => (serverUrl ? serverFromUrl(serverUrl) : (() => { const c = saved(); return c ? { protocol: c.protocol, host: c.host, port: Number(c.port) } : null; })()),
    onServerRoot,
    windowCreated,
  });

  app.whenReady().then(() => {
    const connection = saved();
    const plan = shell.restorePlan();
    const [first, ...rest] = plan;
    restore = rest;
    firstRepo = first.repo || null;
    const e = shell.createWindow({ bounds: first.bounds, maximized: first.maximized, url: null });
    showConnect({ connection, autoConnect: Boolean(connection), win: e.win });
  });

  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
