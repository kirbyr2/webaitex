// Opening projects from the desktop: native folder and file dialogs, the
// File menu's project actions, folders and project entries (.webaitex) that
// the operating system hands to the app (command line, a second launch,
// macOS open-file, drops on a window), links (their targets), Open Recent,
// Copy WebAiTeX Link from the file manager, and the file-manager integration.
//
// What a server can open follows its kind (servers.js). This computer: the
// app sends the native path and the server resolves it (POST
// /api/desktop/resolve). Another server: its projects are on the server and
// open in its repository browser (File → Open Repository or Folder… shows
// it); only project entries, which are links, resolve through its local root.
// Which window gets an open: the focused window, if its server resolves it;
// else the most recently used window whose server does; else a new window on
// the default server, if it resolves it there; else an error naming the
// folder and why each server refused it.
//
// Each window has its own queue: an open is delivered to that window's page
// once it is ready (loaded, signed in), so an open that launches the app or
// arrives during sign-in waits for it.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { isEntryName, pathsFromArgv, openRequest, linkTargetFor, recentLabels, MAX_ENTRY_BYTES } = require('./opening');
const { completeRepo, writeWebaitexLink, writeDirectLink } = require('./links');
const { chooseWindow } = require('./windows');
const { resolveOrder } = require('./linkroute');
const { integration } = require('./integration');

const MAX_QUEUE = 20;
const MAX_RECENT = 10;

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: 15000 }, (err, stdout) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout || '') }));
  });
}

/**
 * Ask a server to resolve a request: { ok: true, kind, path | repo+open } or
 * { ok: false, reason, message, root } (reason 'sign-in' when the session has
 * no sign-in, 'unreachable' when the server didn't answer).
 */
async function resolveWith(fetchImpl, base, req) {
  const body = JSON.stringify({ native: req.native || null, rel: req.rel || null, isEntry: !!req.isEntry, entry: req.entry == null ? null : req.entry, kind: req.kind === 'remote' ? 'remote' : 'local' });
  let res;
  try {
    res = await fetchImpl(new URL('api/desktop/resolve', base).href, { method: 'POST', credentials: 'include', cache: 'no-store', headers: { 'content-type': 'application/json', accept: 'application/json' }, body });
  } catch (e) {
    return { ok: false, reason: 'unreachable', message: String((e && e.message) || e) };
  }
  if (res.status === 401 || res.status === 403) return { ok: false, reason: 'sign-in' };
  let answer = null;
  try { answer = await res.json(); } catch { answer = null; }
  if (!res.ok || !answer) return { ok: false, reason: 'unreachable', message: `HTTP ${res.status}` };
  return answer;
}

/**
 * electron: the Electron module; shell: the app's view for projects:
 *   store, t, entries(), entryOf(win), lastEntry(), showEntry(e), newWindow({ serverId, near }),
 *   fromApp(ev), isServerUrl(entry, url), server(id), defaultId(), kind(id), localRoot(id) (the folder here
 *   for the server root, servers.js linkRoot), serverRoot(id),
 *   fetchFor(id) (a fetch in that server's session), baseUrl(id), ensure(id) → Promise (a server run
 *   with the app is started), display(id), rebuildMenu, showRoot(id)
 */
function setupProjects(electron, shell) {
  const { app, ipcMain, dialog, clipboard, Notification, BrowserWindow } = electron;
  const { store, t } = shell;
  const platform = process.platform;
  const queues = new Map(); // window id -> { ready: webContents | null, pending: [] }
  const recentByServer = new Map(); // server id -> the page's { filters, repositories } opened last
  let integrationState = { available: false, installed: false };

  const fromApp = (ev) => shell.fromApp(ev);
  const guard = (fn) => (ev, ...args) => { if (!fromApp(ev)) throw new Error('not allowed'); return fn(ev, ...args); };
  const parent = () => { const e = shell.lastEntry(); return e && !e.win.isDestroyed() ? e.win : undefined; };
  const queueOf = (id) => { if (!queues.has(id)) queues.set(id, { ready: null, pending: [] }); return queues.get(id); };
  const serverWindows = (serverId) => shell.entries().filter((e) => e.serverId === serverId);

  function deliver(q, item) {
    if (item.request) q.ready.send('desktop:projects', { type: 'open', request: item.request });
    else if (item.target) q.ready.send('desktop:projects', { type: 'open', request: { kind: 'target', repo: item.target.repo, file: item.target.file || null, place: item.target.place || null } });
    else q.ready.send('desktop:projects', { type: 'menu', ...item.menu });
  }
  function flush(id) {
    const q = queues.get(id);
    if (!q) return;
    if (!q.ready || q.ready.isDestroyed()) { q.ready = null; return; }
    const e = shell.entries().find((x) => x.id === id);
    if (!e || !shell.isServerUrl(e, q.ready.getURL())) return; // the server list, or a page being replaced
    while (q.pending.length) deliver(q, q.pending.shift());
  }
  /** Queue an item for a window and show it. */
  function enqueueIn(e, item) {
    if (!e) return;
    const q = queueOf(e.id);
    q.pending.push(item);
    while (q.pending.length > MAX_QUEUE) q.pending.shift();
    shell.showEntry(e);
    flush(e.id);
  }
  /** A window on a server for an item: the one showing the repository, else the routing rule (a new one when none is open). */
  function windowOn(serverId, repo, { preferId = null } = {}) {
    const list = serverWindows(serverId).map((x) => ({ id: x.id, repo: x.repo, lastUsed: x.lastUsed }));
    const c = chooseWindow({ windows: list, repo, newWindow: !!store.get('openInNewWindow') });
    if (c.kind === 'existing') return shell.entries().find((x) => x.id === c.id);
    if (c.kind === 'new') return shell.newWindow({ serverId, near: parent() });
    const pick = preferId && list.some((w) => w.id === preferId) ? preferId : c.id;
    return shell.entries().find((x) => x.id === pick);
  }

  // ---- a folder or entry of this computer

  /** Read what the app sends for a path: { request } or { error }. */
  function readNative(native) {
    let st = null;
    try { st = fs.statSync(native); } catch { /* missing */ }
    if (!st) return { error: 'missing' };
    const isEntry = st.isFile() && isEntryName(path.basename(native));
    if (!st.isDirectory() && !isEntry) return { error: 'unsupported' };
    let entryText = null;
    if (isEntry && st.size <= MAX_ENTRY_BYTES) { try { entryText = fs.readFileSync(native, 'utf8'); } catch { entryText = null; } }
    return { isEntry, entryText };
  }

  /** Resolve a path with one server: the server's answer (see resolveWith). */
  async function resolveOn(serverId, native, info) {
    const req = openRequest({ native, isEntry: info.isEntry, entryText: info.entryText, kind: shell.kind(serverId), localRoot: shell.localRoot(serverId), platform });
    try { await shell.ensure(serverId); } catch (e) { return { ok: false, reason: 'unreachable', message: String((e && e.message) || e), req }; }
    const r = await resolveWith(shell.fetchFor(serverId), shell.baseUrl(serverId), req);
    return { ...r, req };
  }

  /** The page's request for a resolved answer. */
  const requestOf = (r) => (r.kind === 'folder' || r.kind === 'filter' ? { kind: r.kind, path: r.path } : { kind: 'target', repo: r.repo, file: r.open || null });

  /** Open a folder or entry from the system (only the first path: one window shows one project). */
  async function openNative(paths, { preferWindow = null } = {}) {
    const list = (paths || []).filter((p) => typeof p === 'string' && p && path.isAbsolute(p));
    if (!list.length) return false;
    const native = list[0];
    const info = readNative(native);
    if (info.error) { problem(native, t(info.error === 'missing' ? 'openMissing' : 'openUnsupported'), []); return true; }
    const focused = preferWindow || shell.lastEntry();
    const order = resolveOrder({
      windows: shell.entries().filter((e) => e.serverId).map((e) => ({ id: e.id, serverId: e.serverId, lastUsed: e.lastUsed })),
      focusedId: focused ? focused.id : null,
      defaultId: shell.defaultId(),
    });
    const misses = [];
    for (const { windowId, serverId } of order) {
      const r = await resolveOn(serverId, native, info);
      if (r.ok) {
        const repo = r.repo || null; // (none yet for a folder; none for a filter of the Projects view)
        enqueueIn(windowOn(serverId, repo, { preferId: windowId }), { request: requestOf(r) });
        return true;
      }
      if (r.reason === 'sign-in' && !windowId) {
        // The default server without a window and without a sign-in: its new window resolves it after signing in.
        enqueueIn(shell.newWindow({ serverId, near: parent() }), { request: { ...r.req, kind: 'resolve' } });
        return true;
      }
      misses.push({ serverId, root: r.root || null, reason: r.reason, message: r.message || null });
    }
    problem(native, order.length ? t('openNowhere') : t('openNoServer'), misses);
    return true;
  }

  /** The error: the folder, and each server asked with its root and this computer's root for it. */
  function problem(native, message, misses) {
    const lines = [t('openFolderLine', { path: native })];
    for (const m of misses) {
      lines.push('', shell.display(m.serverId));
      lines.push(t('openServerRoot', { path: m.root || shell.serverRoot(m.serverId) || t('rootUnknown') }));
      if (shell.kind(m.serverId) === 'remote') lines.push(t('openLocalRoot', { path: shell.localRoot(m.serverId) || t('rootNotSet') }));
      if (m.reason === 'sign-in') lines.push(t('openSignIn'));
      else if (m.reason === 'unreachable') lines.push(t('openUnreachable', { message: m.message || '' }));
      else if (m.reason === 'repository-browser') lines.push(t('openRepositoryBrowser'));
      else if (m.reason === 'no-local-root') lines.push(t('openNoLocalRoot'));
    }
    dialog.showMessageBox(parent(), { type: 'warning', title: t('openFailedTitle'), message: t('openFailedTitle'), detail: `${message}\n\n${lines.join('\n')}`, buttons: [t('ok')], noLink: true }).catch(() => {});
  }

  /** Menu actions go to the focused window. */
  const menu = (action, extra = {}) => { const e = shell.lastEntry(); if (e && e.serverId) enqueueIn(e, { menu: { action, ...extra } }); };

  // ---- native dialogs
  const filters = () => [{ name: t('entryFilter'), extensions: ['webaitex'] }, { name: t('allFiles'), extensions: ['*'] }];
  async function pick({ title, files = false, defaultPath, win = parent() }) {
    const r = await dialog.showOpenDialog(win, {
      // Folders only: projects open as a whole folder, never as one of its documents.
      title, buttonLabel: files ? t('open') : t('selectFolder'),
      ...(defaultPath && typeof defaultPath === 'string' && path.isAbsolute(defaultPath) ? { defaultPath } : {}),
      properties: files ? ['openFile', 'showHiddenFiles'] : ['openDirectory', 'createDirectory'],
      ...(files ? { filters: filters() } : {}),
    });
    return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
  }
  /** A folder chosen for the page, as its server sees it: { native, path } or { native, error }. */
  async function forPage(serverId, native) {
    if (!native) return null;
    const r = await resolveOn(serverId, native, { isEntry: false, entryText: null });
    return r.ok && r.kind === 'folder' ? { native, path: r.path } : { native, error: r.message || t('openNowhere') };
  }
  const focusedServer = () => { const e = shell.lastEntry(); return e && e.serverId ? e.serverId : null; };

  const titles = { open: 'pickFolder', 'new-repo': 'pickNewRepo', save: 'pickSave', repo: 'pickFolder' };
  ipcMain.handle('desktop:projects-ready', guard((ev) => {
    const e = shell.entryOf(BrowserWindow.fromWebContents(ev.sender));
    if (e) { queueOf(e.id).ready = ev.sender; setImmediate(() => flush(e.id)); }
    return { platform, packaged: app.isPackaged };
  }));
  ipcMain.handle('desktop:pick-directory', guard(async (ev, o) => {
    const e = shell.entryOf(BrowserWindow.fromWebContents(ev.sender));
    if (!e || !e.serverId) return null;
    const purpose = o && titles[o.purpose] ? o.purpose : 'open';
    const root = o && typeof o.root === 'string' ? o.root.slice(0, 500) : '';
    const native = await pick({ title: t(titles[purpose], { root }), defaultPath: (o && o.defaultPath) || shell.localRoot(e.serverId), win: e.win });
    return forPage(e.serverId, native);
  }));
  ipcMain.handle('desktop:open-native', guard((ev, paths) => {
    const e = shell.entryOf(BrowserWindow.fromWebContents(ev.sender));
    openNative(Array.isArray(paths) ? paths.slice(0, 1).map(String) : [], { preferWindow: e });
    return true;
  }));

  // ---- what was opened last: each window's page reports its server's lists. The filter files take none of the repositories' places (update46).
  ipcMain.handle('desktop:set-recent', guard((ev, list, filters) => {
    const e = shell.entryOf(BrowserWindow.fromWebContents(ev.sender));
    if (!e || !e.serverId) return false;
    const clean = (v) => (Array.isArray(v) ? v : []).filter((p) => typeof p === 'string' && p.startsWith('/') && p.length < 4096).slice(0, MAX_RECENT);
    recentByServer.set(e.serverId, { filters: clean(filters), repositories: clean(list) });
    shell.rebuildMenu();
    return true;
  }));

  // ---- file-manager integration (Open in, Copy WebAiTeX Link, the webaitex:// handler)
  function integrationFor() {
    const exe = process.env.APPIMAGE || process.execPath;
    const sideIcon = path.join(path.dirname(process.execPath), 'icon.png');
    return integration({
      platform, exe, run, home: os.homedir(),
      appBundle: path.resolve(process.execPath, '..', '..', '..'),
      icon: fs.existsSync(sideIcon) ? sideIcon : null,
      label: t('openIn', { app: app.getName() }),
      copyLabel: t('copyWebaitexLink'),
      entryLabel: t('entryType'),
      protocol: {
        isDefault: () => app.isDefaultProtocolClient('webaitex'),
        hasOther: () => { try { const n = app.getApplicationNameForProtocol('webaitex://'); return !!n && !app.isDefaultProtocolClient('webaitex'); } catch { return false; } },
        set: () => app.setAsDefaultProtocolClient('webaitex'),
        remove: () => app.removeAsDefaultProtocolClient('webaitex'),
      },
    });
  }
  async function refreshIntegration() {
    if (!app.isPackaged) { integrationState = { available: false, installed: false }; return integrationState; }
    let installed = false;
    try { installed = await integrationFor().installed(); } catch { /* unknown */ }
    integrationState = { available: true, installed };
    shell.rebuildMenu();
    return integrationState;
  }
  async function setIntegration(on) {
    try {
      if (!app.isPackaged) throw new Error(t('integrationDev'));
      const ig = integrationFor();
      if (on) await ig.install(); else await ig.remove();
    } catch (e) {
      dialog.showMessageBox(parent(), { type: 'error', title: t('integrationFailed'), message: t('integrationFailed'), detail: String(e.message || e), buttons: [t('ok')] });
    }
    return refreshIntegration();
  }
  ipcMain.handle('desktop:integration', guard(() => refreshIntegration()));
  ipcMain.handle('desktop:set-integration', guard((_ev, on) => setIntegration(on === true)));

  // ---- Copy WebAiTeX Link (the file manager starts the app with --copy-webaitex-link <paths>)
  /** The server for a link: the focused (or last used) window's, else the default. */
  function copyLink(native) {
    const serverId = focusedServer() || shell.defaultId();
    const server = serverId ? shell.server(serverId) : null;
    let st = null;
    try { st = fs.statSync(native); } catch { /* missing */ }
    const root = serverId ? shell.localRoot(serverId) : null;
    const tg = st && server && root ? linkTargetFor({ native, isDir: st.isDirectory(), root, isRepo: (d) => fs.existsSync(path.join(d, '.git')), platform }) : null;
    if (!tg) {
      const buttons = server ? [t('root'), t('ok')] : [t('ok')];
      dialog.showMessageBox(parent(), {
        type: 'info', title: t('copyLinkOutsideTitle'), message: t('copyLinkOutsideTitle'),
        detail: !server ? t('copyLinkNoServer') : !root ? t('copyLinkNoRoot') : t('copyLinkOutside', { root }),
        buttons, defaultId: 0, noLink: true,
      }).then((r) => { if (server && r.response === 0) shell.showRoot(serverId); }).catch(() => {});
      return;
    }
    const target = { server: { protocol: server.address.protocol, host: server.address.host, port: Number(server.address.port) }, repo: tg.repo, file: tg.file, rel: tg.repo };
    clipboard.writeText(writeWebaitexLink(target, null));
    if (Notification.isSupported()) new Notification({ title: t('copyLinkCopied'), body: writeDirectLink(target, null), silent: true }).show();
  }
  /** argv of a launch with --copy-webaitex-link: copy the first path's link; true when handled. */
  function copyLinkFromArgv(argv, cwd) {
    const i = (argv || []).indexOf('--copy-webaitex-link');
    if (i < 0) return false;
    const p = (argv || []).slice(i + 1).find((a) => typeof a === 'string' && a && !a.startsWith('-'));
    if (p) copyLink(path.resolve(cwd || '.', p));
    return true;
  }

  // ---- the system hands over folders and entries
  // macOS: Finder, the Dock icon, `open -a`; registered before the app is ready.
  const earlyFiles = [];
  let ready = false;
  app.on('open-file', (e, p) => { e.preventDefault(); if (ready) openNative([p]); else earlyFiles.push(p); });
  let startupPaths = [];
  app.whenReady().then(() => {
    if (!copyLinkFromArgv(process.argv, process.cwd())) startupPaths = pathsFromArgv(process.argv, { isPackaged: app.isPackaged, cwd: process.cwd(), platform });
    refreshIntegration();
  });

  /** The focused window's server is Another server: its projects are on the server. */
  const focusedRemote = () => { const id = focusedServer(); return !!id && shell.kind(id) === 'remote'; };
  const menuActions = {
    // Another server: its repository browser (the window's home), since its projects are on the server.
    openFolder: async () => {
      if (focusedRemote()) { menu('browse'); return; }
      openNative([await pick({ title: t('pickFolder'), defaultPath: focusedServer() && shell.localRoot(focusedServer()) })]);
    },
    // An entry is a link: Another server resolves it through its local root.
    openEntry: async () => openNative([await pick({ title: t('pickEntry'), files: true, defaultPath: focusedServer() && shell.localRoot(focusedServer()) })]),
    newRepo: async () => {
      const serverId = focusedServer();
      if (!serverId) return;
      if (focusedRemote()) { menu('browse'); return; }
      const r = await forPage(serverId, await pick({ title: t('pickNewRepo'), defaultPath: shell.localRoot(serverId) }));
      if (r) menu('new-repo', r);
    },
    createEntry: () => menu('create-entry'),
    openRecent: (p) => { const s = focusedServer(); if (s) enqueueIn(windowOn(s, p, { preferId: shell.lastEntry().id }), { menu: { action: 'open-recent', path: p } }); },
    clearRecent: () => { const s = focusedServer(); if (s) recentByServer.delete(s); shell.rebuildMenu(); menu('clear-recent'); },
    setIntegration,
  };

  /** Change on the Server…: a window on the server (the last used, else a new one) opens Settings at the Root field once signed in. */
  function openRootSetting(serverId) {
    const list = serverWindows(serverId).sort((a, b) => b.lastUsed - a.lastUsed);
    enqueueIn(list[0] || shell.newWindow({ serverId, near: parent() }), { menu: { action: 'root-setting' } });
  }

  return {
    menuActions,
    openNative,
    openRootSetting,
    copyLinkFromArgv,
    /** A link's target ({ repo relative to the server root or absolute, file, place in it }) in a window of its server. */
    openTarget(serverId, target, { entry = null } = {}) {
      const root = shell.serverRoot(serverId);
      const repo = target.repo.startsWith('/') ? completeRepo(target.repo, '/') : root ? completeRepo(target.repo, root) : null;
      enqueueIn(entry || windowOn(serverId, repo), { target });
    },
    /** The folders or entries this launch was started with, and those macOS handed over before (after the first window exists). */
    openStartupPaths() {
      ready = true;
      const p = [...startupPaths, ...earlyFiles.splice(0)];
      startupPaths = [];
      return openNative(p);
    },
    /** A second launch (the system or a file manager started the app again); true when it named a project. */
    secondInstance(argv, cwd) { return openNative(pathsFromArgv(argv, { isPackaged: app.isPackaged, cwd, platform })); },
    /** A window's page navigated away: its opens wait until it is ready again. */
    pageReset(id) { const q = queues.get(id); if (q) q.ready = null; },
    windowClosed(id) { queues.delete(id); },
    /** A removed server: forget its recent list. */
    serverRemoved(serverId) { recentByServer.delete(serverId); },
    menuProjects() {
      const s = focusedServer();
      const { filters = [], repositories = [] } = (s && recentByServer.get(s)) || {};
      const rows = (paths) => { const labels = recentLabels(paths); return paths.map((p, i) => ({ path: p, label: labels[i] })); };
      return { filters: rows(filters), recent: rows(repositories), integration: integrationState };
    },
  };
}

module.exports = { setupProjects, resolveWith };
