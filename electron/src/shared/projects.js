// Opening projects from the desktop: native folder and file dialogs, the
// File menu's project actions, folders and project entries (.webaitex) that
// the operating system hands to the app (command line, a second launch,
// macOS open-file, drops on the window), Open Recent (Local), the paired
// folders of the Remote edition, and the file-manager integration.
//
// Every open goes through one queue: it is delivered to WebAiTeX's page once
// the page is ready (loaded, signed in), so an open that launches the app or
// arrives during sign-in waits for it. The page then opens the project with
// the same actions as its own repository browser.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { isEntryName, parseEntry, toBackendPath, pathsFromArgv, mappedTarget, recentLabels, MAX_ENTRY_BYTES } = require('./opening');
const { integration } = require('./integration');

const MAX_QUEUE = 20;
const MAX_RECENT = 10;

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, timeout: 15000 }, (err, stdout) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout || '') }));
  });
}

/**
 * electron: the Electron module; shell: the app shell (store, t, edition,
 * window, origin, isAppUrl, showWindow, rebuildMenu, icon).
 */
function setupProjects(electron, shell) {
  const { app, ipcMain, dialog } = electron;
  const { store, t, edition } = shell;
  const platform = process.platform;
  const local = edition === 'local';
  let ready = null; // the page's webContents once it asked for opens
  const pending = []; // { native } | { menu }
  let integrationState = { available: false, installed: false };

  const fromApp = (ev) => !!(ev.senderFrame && ev.senderFrame === ev.sender.mainFrame && shell.isAppUrl(ev.senderFrame.url));
  const guard = (fn) => (ev, ...args) => { if (!fromApp(ev)) throw new Error('not allowed'); return fn(ev, ...args); };
  const parent = () => { const w = shell.window; return w && !w.isDestroyed() ? w : undefined; };

  // ---- paired folders (Remote), per server origin
  const mappings = () => store.get('mappings') || {};
  const mappingFor = (origin) => (origin && mappings()[origin]) || null;

  /** What the page should do for a local folder or entry (computed when delivered: Remote needs the server origin). */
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
    const mapping = mappingFor(shell.origin);
    const r = mappedTarget({ target: native, entry, mapping, platform });
    const base = { native, isEntry, localRoot: mapping && mapping.localRoot, remoteRoot: mapping && mapping.remoteRoot };
    return r.ok ? { kind: 'mapped', ...base, rel: r.rel, open: r.open, localRepo: r.localRepo } : { kind: 'mapped-error', ...base, reason: r.reason, localRepo: r.localRepo || null };
  }

  function deliver(item) {
    if (item.native) ready.send('desktop:projects', { type: 'open', request: describe(item.native) });
    else ready.send('desktop:projects', { type: 'menu', ...item.menu });
  }
  function flush() {
    if (!ready || ready.isDestroyed()) { ready = null; return; }
    while (pending.length) deliver(pending.shift());
  }
  function enqueue(item) {
    pending.push(item);
    while (pending.length > MAX_QUEUE) pending.shift();
    if (shell.background) shell.background.showWindow();
    flush();
  }

  /** Folders or entries from the system (only the first one opens: one window shows one project). */
  function openNative(paths) {
    const list = (paths || []).filter((p) => typeof p === 'string' && p && path.isAbsolute(p));
    if (list.length) enqueue({ native: list[0] });
  }
  const menu = (action, extra = {}) => enqueue({ menu: { action, ...extra } });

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

  const titles = { open: 'pickFolder', 'new-repo': 'pickNewRepo', save: 'pickSave', repo: 'pickFolder', pair: 'pickPair' };
  ipcMain.handle('desktop:projects-ready', guard((ev) => {
    ready = ev.sender;
    setImmediate(flush);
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

  // ---- paired folders (Remote)
  ipcMain.handle('desktop:mapping', guard(() => ({ mapping: mappingFor(shell.origin), dismissed: !!(store.get('pairingDismissed') || {})[shell.origin] })));
  ipcMain.handle('desktop:set-mapping', guard((_ev, m) => {
    const remoteRoot = m && typeof m.remoteRoot === 'string' && m.remoteRoot.startsWith('/') ? m.remoteRoot : null;
    const localRoot = m && typeof m.localRoot === 'string' && path.isAbsolute(m.localRoot) ? path.resolve(m.localRoot) : null;
    if (!remoteRoot || !localRoot || !shell.origin) throw new Error('invalid folders');
    let st = null;
    try { st = fs.statSync(localRoot); } catch { /* missing */ }
    if (!st || !st.isDirectory()) throw new Error(`not a folder: ${localRoot}`);
    store.set('mappings', { ...mappings(), [shell.origin]: { remoteRoot, localRoot, updatedAt: Date.now() } });
    return mappingFor(shell.origin);
  }));
  ipcMain.handle('desktop:remove-mapping', guard(() => {
    const all = { ...mappings() };
    delete all[shell.origin];
    store.set('mappings', all);
    return true;
  }));
  ipcMain.handle('desktop:dismiss-pairing', guard(() => {
    store.set('pairingDismissed', { ...(store.get('pairingDismissed') || {}), [shell.origin]: true });
    return true;
  }));

  // ---- file-manager integration
  function integrationFor() {
    const exe = process.env.APPIMAGE || process.execPath;
    const sideIcon = path.join(path.dirname(process.execPath), 'icon.png');
    return integration({
      platform, edition, exe, run, home: os.homedir(),
      appBundle: path.resolve(process.execPath, '..', '..', '..'),
      icon: fs.existsSync(sideIcon) ? sideIcon : null,
      label: t('openIn', { app: app.getName() }),
      entryLabel: t('entryType'),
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

  // ---- the system hands over folders and entries
  // macOS: Finder, the Dock icon, `open -a`; registered before the app is ready.
  app.on('open-file', (e, p) => { e.preventDefault(); openNative([p]); });
  app.whenReady().then(() => {
    openNative(pathsFromArgv(process.argv, { isPackaged: app.isPackaged, cwd: process.cwd(), platform }));
    refreshIntegration();
  });

  const menuActions = {
    openFolder: async () => openNative([await pick({ title: t(local ? 'pickFolder' : 'pickSyncedFolder'), defaultPath: !local && (mappingFor(shell.origin) || {}).localRoot })]),
    openEntry: async () => openNative([await pick({ title: t(local ? 'pickEntry' : 'pickSyncedEntry'), files: true, defaultPath: !local && (mappingFor(shell.origin) || {}).localRoot })]),
    ...(local ? {
      newRepo: async () => { const r = forPage(await pick({ title: t('pickNewRepo') })); if (r) menu('new-repo', r); },
      createEntry: () => menu('create-entry'),
      openRecent: (p) => menu('open-recent', { path: p }),
      clearRecent: () => { store.set('recent', []); shell.rebuildMenu(); menu('clear-recent'); },
    } : {
      pairing: () => menu('pairing'),
    }),
    setIntegration,
  };

  return {
    menuActions,
    openNative,
    /** A second launch (the system or a file manager started the app again). */
    secondInstance(argv, cwd) { openNative(pathsFromArgv(argv, { isPackaged: app.isPackaged, cwd, platform })); },
    /** The page navigated away: opens wait until it is ready again. */
    pageReset() { ready = null; },
    menuProjects() {
      const recent = (store.get('recent') || []).slice(0, MAX_RECENT);
      const labels = recentLabels(recent);
      return { recent: recent.map((p, i) => ({ path: p, label: labels[i] })), integration: integrationState };
    },
  };
}

module.exports = { setupProjects };
