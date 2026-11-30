// WebAiTeX Remote: a desktop client for an existing WebAiTeX server. It runs
// no backend: it remembers the server's address, opens its pages, and leaves
// signing in to the server (the session cookie is kept like a browser's).
'use strict';

const { app, ipcMain, net } = require('electron');
const { pathToFileURL } = require('node:url');
const { createShell } = require('../shared/app');
const { STRINGS } = require('../shared/i18n');
const { normalizeConnection, isLoopbackHost } = require('../shared/connection');
const { checkServer } = require('./check');

const shell = createShell({ edition: 'remote' });

if (shell) {
  const { store, t } = shell;
  let serverUrl = null; // the server the window shows, once connected
  let pending = null; // AbortController of the current check
  let pageState = { error: null, autoConnect: false, connection: null };

  const saved = () => {
    const r = normalizeConnection(store.get('connection') || {});
    return r.ok ? r.connection : null;
  };
  const message = (r) => t(r.key, r.vars);

  /** The main window, with its handling of pages that fail to load. */
  function ensureWindow() {
    if (shell.window) return shell.window;
    const win = shell.createWindow();
    // The server's page could not be loaded: back to the connection page, with Retry.
    win.webContents.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === -3 /* ERR_ABORTED: a navigation replaced it */ || shell.isConnectPage(url)) return;
      const key = /CERT/.test(description) ? 'errCertificate' : /SSL|TLS/.test(description) ? 'errTls' : 'errOther';
      showConnect({ error: t(key, { code: description || code }) });
    });
    return win;
  }

  function showConnect({ error = null, autoConnect = false, connection = saved() } = {}) {
    ensureWindow();
    pageState = { error, autoConnect, connection };
    shell.setOrigin(serverUrl);
    return shell.showConnectPage();
  }

  ipcMain.handle('connect:state', (ev) => {
    if (!shell.isConnectPage(ev.senderFrame.url)) throw new Error('not allowed');
    const lang = shell.language || 'en';
    return {
      lang,
      strings: { ...STRINGS.en, ...STRINGS[lang] },
      icon: shell.icon ? pathToFileURL(shell.icon).href : null,
      connection: pageState.connection,
      error: pageState.error,
      autoConnect: pageState.autoConnect,
      canCancel: serverUrl !== null,
    };
  });

  ipcMain.handle('connect:preview', (ev, input) => {
    if (!shell.isConnectPage(ev.senderFrame.url)) throw new Error('not allowed');
    const r = normalizeConnection(input);
    if (!r.ok) return { ok: false, field: r.field, message: t(r.error) };
    return { ok: true, url: r.url, insecure: r.connection.protocol === 'http' && !isLoopbackHost(r.connection.host) };
  });

  ipcMain.handle('connect:connect', async (ev, input) => {
    if (!shell.isConnectPage(ev.senderFrame.url)) throw new Error('not allowed');
    const r = normalizeConnection(input);
    if (!r.ok) return { ok: false, message: t(r.error) };
    if (pending) pending.abort();
    const controller = new AbortController();
    pending = controller;
    const result = await checkServer(r.url, { fetchImpl: net.fetch, signal: controller.signal });
    if (pending === controller) pending = null;
    if (result.cancelled) return { ok: false, cancelled: true };
    if (!result.ok) return { ok: false, message: message(result) };
    store.set('connection', r.connection);
    open(r.url);
    return { ok: true };
  });

  ipcMain.handle('connect:cancel', (ev) => {
    if (!shell.isConnectPage(ev.senderFrame.url)) throw new Error('not allowed');
    if (pending) { pending.abort(); pending = null; }
    if (serverUrl) open(serverUrl);
  });

  function open(url) {
    serverUrl = url;
    shell.setOrigin(url);
    ensureWindow().loadURL(url).catch(() => { /* reported by did-fail-load */ });
  }

  shell.setMenuActions({
    changeServer: () => showConnect(),
    reopen: () => { if (serverUrl) open(serverUrl); else showConnect(); },
  });

  app.whenReady().then(() => {
    const connection = saved();
    showConnect({ connection, autoConnect: Boolean(connection) });
  });

  app.on('activate', () => {
    // macOS: clicking the Dock icon with no window open.
    if (!shell.window) {
      if (serverUrl) open(serverUrl); else showConnect();
    }
  });

  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
