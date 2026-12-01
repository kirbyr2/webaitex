// Opening projects from the desktop: native folder and file dialogs, the
// File menu's project actions, folders and project entries (.webaitex) that
// the operating system hands to the app (command line, a second launch,
// macOS open-file, drops on a window), links (their targets), Open Recent
// (Local), the Remote edition's local root, Copy WebAiTeX Link from the file
// manager, and the file-manager integration.
//
// Each window has its own queue: an open is delivered to that window's page
// once it is ready (loaded, signed in), so an open that launches the app or
// arrives during sign-in waits for it. Which window: the one that already
// shows the repository, else the last used one (or a new one with "Open
// projects in a new window"); see windows.js.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { isEntryName, parseEntry, toBackendPath, pathsFromArgv, localTarget, linkTargetFor, recentLabels, MAX_ENTRY_BYTES } = require('./opening');
const { completeRepo, writeWebaitexLink, writeDirectLink } = require('./links');
const { chooseWindow } = require('./windows');
const { integration } = require('./integration');

const MAX_QUEUE = 20;
const MAX_RECENT = 10;

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: 15000 }, (err, stdout) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout || '') }));
  });
}

/**
 * electron: the Electron module; shell: the app shell's view for projects
 * (store, t, edition, entries(), entryOf(win), lastEntry(), showEntry(e),
 * newWindow(opts), origin, serverRoot(), localRoot(), isAppUrl, rebuildMenu,
 * showRootDialog(win), ownServer()).
 */
function setupProjects(electron, shell) {
  const { app, ipcMain, dialog, clipboard, Notification, BrowserWindow } = electron;
  const { store, t, edition } = shell;
  const platform = process.platform;
  const local = edition === 'local';
  const queues = new Map(); // window id -> { ready: webContents | null, pending: [] }
  let integrationState = { available: false, installed: false };

  const fromApp = (ev) => !!(ev.senderFrame && ev.senderFrame === ev.sender.mainFrame && shell.isAppUrl(ev.senderFrame.url));
  const guard = (fn) => (ev, ...args) => { if (!fromApp(ev)) throw new Error('not allowed'); return fn(ev, ...args); };
  const parent = () => { const e = shell.lastEntry(); return e && !e.win.isDestroyed() ? e.win : undefined; };
  const queueOf = (id) => { if (!queues.has(id)) queues.set(id, { ready: null, pending: [] }); return queues.get(id); };

  /** What the page should do for a local folder or entry (computed when delivered: Remote needs the server's origin). */
  function describe(native) {
    let st = null;
    try { st = fs.statSync(native); } catch { /* missing */ }
    if (!st) return { kind: 'error', reason: 'missing', native };
    const isEntry = st.isFile() && isEntryName(path.basename(native));
    if (!st.isDirectory() && !isEntry) return { kind: 'error', reason: 'unsupported', native };
    if (local) {
      const b = toBackendPath(native, platform);
      if (!b) return { kind: 'error', reason: 'unreachable', native };
      return { kind: isEntry ? 'entry' : 'folder', path: b.path, distro: b.distro, native };
    }
    let entry = null;
    if (isEntry) {
      if (st.size > MAX_ENTRY_BYTES) entry = { ok: false, reason: 'too-large' };
      else {
        try { entry = parseEntry(fs.readFileSync(native, 'utf8')); } catch { entry = { ok: false, reason: 'unreadable' }; }
      }
    }
    const localRoot = shell.localRoot();
    const r = localTarget({ target: native, entry, localRoot, platform });
    const base = { native, isEntry, localRoot };
    return r.ok ? { kind: 'relative', ...base, rel: r.rel, open: r.open, localRepo: r.localRepo } : { kind: 'relative-error', ...base, reason: r.reason, localRepo: r.localRepo || null };
  }

  /** The repository on the server an open names, when the app can tell (to find the window showing it). */
  function repoOf(item) {
    if (item.target) {
      if (item.target.repo.startsWith('/')) return completeRepo(item.target.repo, '/');
      return shell.serverRoot() ? completeRepo(item.target.repo, shell.serverRoot()) : null;
    }
    if (item.native) {
      if (local) { const b = toBackendPath(item.native, platform); return b ? b.path : null; }
      const d = describe(item.native);
      return d.kind === 'relative' && shell.serverRoot() ? completeRepo(d.rel, shell.serverRoot()) : null;
    }
    return null;
  }

  function deliver(q, item) {
    if (item.native) q.ready.send('desktop:projects', { type: 'open', request: describe(item.native) });
    else if (item.target) q.ready.send('desktop:projects', { type: 'open', request: { kind: 'target', repo: item.target.repo, file: item.target.file || null } });
    else q.ready.send('desktop:projects', { type: 'menu', ...item.menu });
  }
  function flush(id) {
    const q = queues.get(id);
    if (!q) return;
    if (!q.ready || q.ready.isDestroyed()) { q.ready = null; return; }
    if (!shell.isAppUrl(q.ready.getURL())) return; // a page of another server (it is being replaced)
    while (q.pending.length) deliver(q, q.pending.shift());
  }
  /** Queue an open for a window (by default the one the routing rule picks). */
  function enqueue(item, { entry = null } = {}) {
    let e = entry;
    if (!e) {
      const c = chooseWindow({ windows: shell.entries().map((x) => ({ id: x.id, repo: x.repo, lastUsed: x.lastUsed })), repo: item.menu ? null : repoOf(item), newWindow: !item.menu && !!store.get('openInNewWindow') });
      e = c.kind === 'new' ? shell.newWindow({ near: parent() }) : shell.entries().find((x) => x.id === c.id);
    }
    if (!e) return;
    const q = queueOf(e.id);
    q.pending.push(item);
    while (q.pending.length > MAX_QUEUE) q.pending.shift();
    shell.showEntry(e);
    flush(e.id);
  }

  /** Folders or entries from the system (only the first one opens: one window shows one project). Returns whether one was queued. */
  function openNative(paths) {
    const list = (paths || []).filter((p) => typeof p === 'string' && p && path.isAbsolute(p));
    if (list.length) enqueue({ native: list[0] });
    return list.length > 0;
  }
  /** Menu actions go to the focused window. */
  const menu = (action, extra = {}) => enqueue({ menu: { action, ...extra } }, { entry: shell.lastEntry() });

  // ---- native dialogs
  const filters = () => [{ name: t('entryFilter'), extensions: ['webaitex'] }, { name: t('allFiles'), extensions: ['*'] }];
  async function pick({ title, files = false, defaultPath }) {
    const r = await dialog.showOpenDialog(parent(), {
      title, buttonLabel: files ? t('open') : t('choose'),
      ...(defaultPath && typeof defaultPath === 'string' && path.isAbsolute(defaultPath) ? { defaultPath } : {}),
      properties: files ? ['openFile', 'showHiddenFiles'] : ['openDirectory', 'createDirectory'],
      ...(files ? { filters: filters() } : {}),
    });
    return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
  }
  /** A chosen folder for the page: Local adds the server's path for it. */
  function forPage(native) {
    if (!native) return null;
    if (!local) return { native };
    const b = toBackendPath(native, platform);
    return b ? { native, path: b.path, distro: b.distro } : { native, error: 'unreachable' };
  }

  const titles = { open: 'pickFolder', 'new-repo': 'pickNewRepo', save: 'pickSave', repo: 'pickFolder' };
  ipcMain.handle('desktop:projects-ready', guard((ev) => {
    const e = shell.entryOf(BrowserWindow.fromWebContents(ev.sender));
    if (e) { queueOf(e.id).ready = ev.sender; setImmediate(() => flush(e.id)); }
    return { edition, platform, packaged: app.isPackaged };
  }));
  ipcMain.handle('desktop:pick-directory', guard(async (_ev, o) => {
    const purpose = o && titles[o.purpose] ? o.purpose : 'open';
    const root = o && typeof o.root === 'string' ? o.root.slice(0, 500) : '';
    return forPage(await pick({ title: t(titles[purpose], { root }), defaultPath: o && o.defaultPath }));
  }));
  ipcMain.handle('desktop:open-native', guard((_ev, paths) => { openNative(Array.isArray(paths) ? paths.slice(0, 1).map(String) : []); return true; }));

  ipcMain.handle('desktop:run', guard((_ev, action) => {
    const allowed = local ? ['openFolder', 'openEntry', 'newRepo'] : ['openFolder', 'openEntry'];
    if (!allowed.includes(action)) throw new Error('not allowed');
    return menuActions[action]();
  }));

  // ---- recent repositories (Local): the page reports the server's list
  ipcMain.handle('desktop:set-recent', guard((_ev, list) => {
    const clean = (Array.isArray(list) ? list : []).filter((p) => typeof p === 'string' && p.startsWith('/') && p.length < 4096).slice(0, MAX_RECENT);
    store.set('recent', clean);
    shell.rebuildMenu();
    return true;
  }));

  // ---- file-manager integration (Open in, Copy WebAiTeX Link, the webaitex:// handler)
  function integrationFor() {
    const exe = process.env.APPIMAGE || process.execPath;
    const sideIcon = path.join(path.dirname(process.execPath), 'icon.png');
    return integration({
      platform, edition, exe, run, home: os.homedir(),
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
  /** The root on this computer that links are relative to: Remote the local root, Local the server root (a path here). */
  function linkRoot() {
    if (!local) return shell.localRoot();
    const r = shell.serverRoot();
    if (!r) return null;
    if (platform !== 'win32') return r;
    return null; // a server root inside WSL: links are copied from the web file tree instead
  }
  function copyLink(native) {
    const server = shell.ownServer();
    let st = null;
    try { st = fs.statSync(native); } catch { /* missing */ }
    const root = linkRoot();
    const tg = st && server && root ? linkTargetFor({ native, isDir: st.isDirectory(), root, isRepo: (d) => fs.existsSync(path.join(d, '.git')), platform }) : null;
    if (!tg) {
      const buttons = local ? [t('ok')] : [t('root'), t('ok')];
      dialog.showMessageBox(parent(), {
        type: 'info', title: t('copyLinkOutsideTitle'), message: t('copyLinkOutsideTitle'),
        detail: !server ? t('copyLinkNoServer') : !root ? t(local ? 'copyLinkNoServerRoot' : 'copyLinkNoRoot') : t('copyLinkOutside', { root }),
        buttons, defaultId: 0, noLink: true,
      }).then((r) => { if (!local && r.response === 0) shell.showRootDialog(parent()); }).catch(() => {});
      return;
    }
    const target = { server, repo: tg.repo, file: tg.file, rel: tg.repo };
    clipboard.writeText(writeWebaitexLink(target, null));
    if (Notification.isSupported()) new Notification({ title: t('copyLinkCopied'), body: writeDirectLink(target, null), silent: true }).show();
  }
  /** argv of a second launch with --copy-webaitex-link: copy the first path's link; true when handled. */
  function copyLinkFromArgv(argv, cwd) {
    const i = (argv || []).indexOf('--copy-webaitex-link');
    if (i < 0) return false;
    const p = (argv || []).slice(i + 1).find((a) => typeof a === 'string' && a && !a.startsWith('-'));
    if (p) copyLink(path.resolve(cwd || '.', p));
    return true;
  }

  // ---- the system hands over folders and entries
  // macOS: Finder, the Dock icon, `open -a`; registered before the app is ready.
  app.on('open-file', (e, p) => { e.preventDefault(); openNative([p]); });
  let startupPaths = [];
  app.whenReady().then(() => {
    if (!copyLinkFromArgv(process.argv, process.cwd())) startupPaths = pathsFromArgv(process.argv, { isPackaged: app.isPackaged, cwd: process.cwd(), platform });
    refreshIntegration();
  });

  const menuActions = {
    openFolder: async () => openNative([await pick({ title: t(local ? 'pickFolder' : 'pickSyncedFolder'), defaultPath: !local && shell.localRoot() })]),
    openEntry: async () => openNative([await pick({ title: t(local ? 'pickEntry' : 'pickSyncedEntry'), files: true, defaultPath: !local && shell.localRoot() })]),
    ...(local ? {
      newRepo: async () => { const r = forPage(await pick({ title: t('pickNewRepo') })); if (r) menu('new-repo', r); },
      createEntry: () => menu('create-entry'),
      openRecent: (p) => enqueue({ menu: { action: 'open-recent', path: p } }, { entry: pickFor(p) }),
      clearRecent: () => { store.set('recent', []); shell.rebuildMenu(); menu('clear-recent'); },
    } : {}),
    setIntegration,
  };
  /** Open Recent: the window showing that repository, else the routing rule. */
  function pickFor(repo) {
    const c = chooseWindow({ windows: shell.entries().map((x) => ({ id: x.id, repo: x.repo, lastUsed: x.lastUsed })), repo, newWindow: !!store.get('openInNewWindow') });
    return c.kind === 'new' ? shell.newWindow({ near: parent() }) : shell.entries().find((x) => x.id === c.id);
  }

  return {
    menuActions,
    openNative,
    copyLinkFromArgv,
    /** A link's target ({ repo relative to the server root or absolute, file }). */
    openTarget(target) { enqueue({ target }); },
    /** Restore a window's repository at start (absolute on the server). */
    openRepoIn(entry, repo) { enqueue({ target: { repo, file: null } }, { entry }); },
    /** The folders or entries this launch was started with (after the first window exists). */
    openStartupPaths() { const p = startupPaths; startupPaths = []; return openNative(p); },
    /** A second launch (the system or a file manager started the app again); true when it named a project. */
    secondInstance(argv, cwd) { return openNative(pathsFromArgv(argv, { isPackaged: app.isPackaged, cwd, platform })); },
    /** A window's page navigated away: its opens wait until it is ready again. */
    pageReset(id) { const q = queues.get(id); if (q) q.ready = null; },
    windowClosed(id) { queues.delete(id); },
    menuProjects() {
      const recent = (store.get('recent') || []).slice(0, MAX_RECENT);
      const labels = recentLabels(recent);
      return { recent: recent.map((p, i) => ({ path: p, label: labels[i] })), integration: integrationState };
    },
  };
}

module.exports = { setupProjects };
