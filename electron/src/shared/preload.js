// Preload of every desktop window (sandboxed, context-isolated). WebAiTeX's
// pages get a small API (window.webaitexDesktop: notifications, opening
// projects and links, the menu bar's state and actions, windows, the local
// root, the server's kind, this device's language); the main process answers
// it only for the window's own server and the main frame. The server list
// bundled with the app (file:) gets its own API.
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const arg = (name) => { const a = (process.argv || []).find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const version = arg('webaitex-version');
// How projects are opened on this window's server: 'same' (This computer: one folder,
// the system's dialogs) or 'server' (Another server: its repository browser).
const kindArg = arg('webaitex-kind');
const files = kindArg === 'local' ? 'same' : kindArg === 'remote' ? 'server' : null;

// This device's language (the app's choice, for every window and server): read
// once before the page renders; changes arrive as events.
let languageState = { choice: null, language: 'en' };
try { languageState = ipcRenderer.sendSync('desktop:get-language') || languageState; } catch { /* keep English */ }
const languageHandlers = new Set();
ipcRenderer.on('desktop:language-changed', (_e, st) => {
  if (!st || typeof st !== 'object') return;
  languageState = { choice: typeof st.choice === 'string' ? st.choice : null, language: String(st.language || 'en') };
  for (const fn of languageHandlers) fn({ ...languageState });
});
const languageApi = {
  /** { choice (null: System default), language (the one in effect) } */
  language: () => ({ ...languageState }),
  setLanguage: (code) => ipcRenderer.invoke('desktop:set-language', typeof code === 'string' ? code : null),
  onLanguage: (fn) => { if (typeof fn !== 'function') return () => {}; languageHandlers.add(fn); return () => languageHandlers.delete(fn); },
};

// Windows and Linux: releasing Alt alone moves the keyboard focus to the menu
// bar. After an Alt+drag (a WebAiTeX Note gesture) that release is consumed,
// so the focus stays in the page; a plain Alt tap still opens the menu bar.
let altGesture = false;
window.addEventListener('keydown', (e) => { if (e.key === 'Alt') altGesture = false; }, true);
window.addEventListener('pointerdown', (e) => { if (e.altKey) altGesture = true; }, true);
window.addEventListener('keyup', (e) => {
  if (e.key === 'Alt' && altGesture) { altGesture = false; e.preventDefault(); }
}, true);

if (location.protocol === 'file:' && /\/pages\/servers\.html$/.test(location.pathname)) {
  let changed = null;
  let shown = null;
  ipcRenderer.on('servers:changed', () => { if (changed) changed(); });
  ipcRenderer.on('servers:show', (_e, st) => { if (shown) shown(st && typeof st === 'object' ? JSON.parse(JSON.stringify(st)) : {}); });
  const plain = (v) => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);
  contextBridge.exposeInMainWorld('webaitexServers', {
    state: () => ipcRenderer.invoke('servers:state'),
    preview: (address, exceptId) => ipcRenderer.invoke('servers:preview', plain(address), exceptId || null),
    // The picker's status (update28): one probe per server when it opens; Check for updates; Restart backend.
    probe: (id) => ipcRenderer.invoke('servers:probe', String(id)),
    checkUpdates: (id) => ipcRenderer.invoke('servers:check-updates', String(id)),
    restart: (id) => ipcRenderer.invoke('servers:restart', String(id)),
    add: (input) => ipcRenderer.invoke('servers:add', plain(input)),
    update: (id, patch) => ipcRenderer.invoke('servers:update', String(id), plain(patch)),
    remove: (id) => ipcRenderer.invoke('servers:remove', String(id)),
    setDefault: (id) => ipcRenderer.invoke('servers:set-default', id ? String(id) : null),
    reorder: (ids) => ipcRenderer.invoke('servers:reorder', Array.isArray(ids) ? ids.map(String) : []),
    clearCookies: (id) => ipcRenderer.invoke('servers:clear-cookies', String(id)),
    connect: (id) => ipcRenderer.invoke('servers:connect', String(id)),
    cancel: () => ipcRenderer.invoke('servers:cancel'),
    changeRoot: (id) => ipcRenderer.invoke('servers:change-root', String(id)),
    root: (id) => ipcRenderer.invoke('servers:root', String(id)),
    chooseFolder: (purpose, current) => ipcRenderer.invoke('servers:choose-folder', ['checkout', 'root'].includes(purpose) ? purpose : 'localRoot', typeof current === 'string' ? current : null),
    checkCheckout: (dir) => ipcRenderer.invoke('servers:check-checkout', typeof dir === 'string' ? dir : null),
    copy: (text) => ipcRenderer.invoke('servers:copy', String(text)),
    openGuide: (section) => ipcRenderer.invoke('servers:open-guide', String(section || '')),
    openLog: () => ipcRenderer.invoke('servers:open-log'),
    manage: () => ipcRenderer.invoke('servers:manage'),
    onChanged: (fn) => { changed = typeof fn === 'function' ? fn : null; },
    onShow: (fn) => { shown = typeof fn === 'function' ? fn : null; },
    ...languageApi,
  });
}

// WebAiTeX's pages (the window's server; the main process checks each call).
if (location.protocol === 'http:' || location.protocol === 'https:') {
  let clickHandler = null;
  ipcRenderer.on('desktop:notification-click', (_e, id, event) => { if (clickHandler) clickHandler(String(id), event && typeof event === 'object' ? event : null); });
  // Opening projects (src/shared/projects.js): native folder dialogs, opens
  // handed over by the system or the File menu, Open Recent, the local root.
  let projectHandler = null;
  ipcRenderer.on('desktop:projects', (_e, msg) => { if (projectHandler) projectHandler(msg); });
  // Menu bar items that the page runs (known action ids only).
  // Actions sent before the page registered its handler (a page still loading) wait for it.
  let menuHandler = null;
  const earlyActions = [];
  ipcRenderer.on('desktop:menu-action', (_e, id) => {
    if (typeof id !== 'string' || !/^[a-zA-Z]{1,40}$/.test(id)) return;
    if (menuHandler) menuHandler(id); else if (earlyActions.length < 5) earlyActions.push(id);
  });
  // The browser passkey sign-in's progress.
  const passkeyHandlers = new Set();
  ipcRenderer.on('desktop:browser-passkey', (_e, ev) => { for (const fn of passkeyHandlers) fn(ev && typeof ev === 'object' ? { state: String(ev.state || ''), code: ev.code ? String(ev.code) : undefined, reason: ev.reason ? String(ev.reason) : undefined, message: ev.message ? String(ev.message) : undefined } : null); });
  // The microphone (update46): what the app's own page hears, for the recordings started here.
  const microphones = new Map(); // id -> the page's callback
  let lastMicrophone = 0;
  ipcRenderer.on('desktop:microphone', (_e, id, msg) => {
    const fn = microphones.get(id);
    if (!fn || !msg) return;
    if (msg.ended) { microphones.delete(id); fn({ ended: true }); } else fn({ samples: msg.samples, rate: msg.rate });
  });
  const str = (v) => (typeof v === 'string' ? v.slice(0, 4096) : undefined);
  const bool = (v) => v === true;
  // The title bar the page draws (update28): its information changes with the repository, the server list and the backend.
  const titleHandlers = new Set();
  ipcRenderer.on('desktop:title-changed', () => { for (const fn of titleHandlers) fn(); });
  const titleBarArg = arg('webaitex-titlebar');
  /** The menu report, as plain data (the main process checks it again). */
  const report = (r) => {
    if (!r || typeof r !== 'object') return null;
    const flags = {};
    const keys = {};
    for (const [k, v] of Object.entries(r.enabled || {}).slice(0, 40)) if (typeof v === 'boolean') flags[String(k)] = v;
    for (const [k, v] of Object.entries(r.bindings || {}).slice(0, 40)) keys[String(k)] = typeof v === 'string' ? v.slice(0, 40) : null;
    const repo = r.repo && typeof r.repo === 'object' ? { path: str(r.repo.path), name: str(r.repo.name), directoryOnly: bool(r.repo.directoryOnly) } : null;
    return { enabled: flags, bindings: keys, repo, authenticated: typeof r.authenticated === 'boolean' ? r.authenticated : null, serverRoot: str(r.serverRoot) || null, checkout: str(r.checkout) || null };
  };
  contextBridge.exposeInMainWorld('webaitexDesktop', {
    version,
    platform: process.platform,
    files,
    // 'darwin' | 'win32' when the page draws the title bar, else null.
    titleBar: titleBarArg === 'darwin' || titleBarArg === 'win32' ? titleBarArg : null,
    titleInfo: () => ipcRenderer.invoke('desktop:title-info'),
    serverUpdateShown: () => ipcRenderer.invoke('desktop:server-update-shown'),
    onTitleChanged: (fn) => { if (typeof fn !== 'function') return () => {}; titleHandlers.add(fn); return () => titleHandlers.delete(fn); },
    switchServer: (id) => ipcRenderer.invoke('desktop:switch-server', String(id)),
    manageServers: () => ipcRenderer.invoke('desktop:manage-servers'),
    restartBackend: () => ipcRenderer.invoke('desktop:restart-backend'),
    ...languageApi,
    state: () => ipcRenderer.invoke('desktop:state'),
    notify: (n) => ipcRenderer.invoke('desktop:notify', n && { id: n.id, title: n.title, body: n.body, silent: n.silent, repo: str(n.repo) || null, event: n.event && typeof n.event === 'object' ? JSON.parse(JSON.stringify(n.event)) : null }),
    setKeepInBackground: (on) => ipcRenderer.invoke('desktop:set-keep-in-background', on === true),
    onNotificationClick: (fn) => { clickHandler = typeof fn === 'function' ? fn : null; },
    /** Receive opens and File menu actions; pending ones are delivered after this call. */
    onProjects: (fn) => { projectHandler = typeof fn === 'function' ? fn : null; return ipcRenderer.invoke('desktop:projects-ready'); },
    pickDirectory: (o) => ipcRenderer.invoke('desktop:pick-directory', { purpose: str(o && o.purpose), defaultPath: str(o && o.defaultPath), root: str(o && o.root) }),
    /** Dropped files or folders: their paths on this computer (only the first one opens). */
    openDropped: (files) => {
      const paths = [...(files || [])].slice(0, 1).map((f) => { try { return webUtils.getPathForFile(f); } catch { return ''; } }).filter(Boolean);
      return paths.length ? ipcRenderer.invoke('desktop:open-native', paths) : Promise.resolve(false);
    },
    /** Print… a PDF: a copy downloaded through the window's session opens in the system's PDF app ({ url, name }). */
    openPdf: (r) => ipcRenderer.invoke('desktop:open-pdf', { url: str(r && r.url), name: str(r && r.name) }),
    /**
     * Listen: resolves to { id }, or { error: 'denied' | 'none' | 'busy' }. fn gets { samples
     * (Float32Array), rate } again and again, and { ended: true } when it ended by itself.
     */
    openMicrophone: async (fn) => {
      const id = ++lastMicrophone;
      microphones.set(id, fn);
      let r;
      try { r = await ipcRenderer.invoke('desktop:microphone-open', id); } catch { r = { error: 'busy' }; }
      if (!r || !r.error) return { id };
      microphones.delete(id);
      return { error: r.error };
    },
    closeMicrophone: (id) => { microphones.delete(id); ipcRenderer.send('desktop:microphone-close', Number(id)); },
    /** Open a local folder or entry by its path. */
    openPath: (p) => ipcRenderer.invoke('desktop:open-native', [str(p)]),
    /**
     * Copy text with the app's clipboard, when the page's own ways failed
     * (update28): only a write the user just started (a click), only text;
     * nothing reads the clipboard through it.
     */
    writeClipboard: (text) => {
      const ua = typeof navigator !== 'undefined' ? navigator.userActivation : null;
      if (ua && !ua.isActive) return Promise.resolve(false);
      return ipcRenderer.invoke('desktop:write-clipboard', typeof text === 'string' ? text : String(text ?? ''));
    },
    /** What was opened last, for File → Open Recent: the repositories, and the filter files that stand before them. */
    setRecent: (list, filters) => ipcRenderer.invoke('desktop:set-recent', Array.isArray(list) ? list.map(String) : [], Array.isArray(filters) ? filters.map(String) : []),
    integration: () => ipcRenderer.invoke('desktop:integration'),
    setIntegration: (on) => ipcRenderer.invoke('desktop:set-integration', on === true),
    // The menu bar (0.2.7): this window's state, and the actions it sends.
    reportState: (r) => { const c = report(r); if (c) ipcRenderer.send('desktop:report-state', c); },
    onMenuAction: (fn) => { menuHandler = typeof fn === 'function' ? fn : null; if (menuHandler) for (const id of earlyActions.splice(0)) menuHandler(id); },
    menuShortcuts: () => ipcRenderer.invoke('desktop:menu-shortcuts'),
    // Links and windows (0.2.7).
    openLink: (url) => ipcRenderer.invoke('desktop:open-link', str(url)),
    newWindow: () => ipcRenderer.invoke('desktop:new-window'),
    // The server's local root and the server form at its root (Root…).
    localRoot: () => ipcRenderer.invoke('desktop:local-root'),
    showRootDialog: () => ipcRenderer.invoke('desktop:show-root-dialog'),
    // Settings → About in the app: the menu bar's About (the one About of the desktop app).
    showAbout: () => ipcRenderer.invoke('desktop:show-about'),
    // Passkey sign-in through the system browser (offered when the server offers the hand-off).
    browserPasskeyStart: () => ipcRenderer.invoke('desktop:browser-passkey-start'),
    browserPasskeyCancel: () => ipcRenderer.invoke('desktop:browser-passkey-cancel'),
    // Add a passkey (0.4.4): this server's passkey settings in the system browser.
    openPasskeySettings: () => ipcRenderer.invoke('desktop:open-passkey-settings'),
    onBrowserPasskey: (fn) => { if (typeof fn !== 'function') return () => {}; passkeyHandlers.add(fn); return () => passkeyHandlers.delete(fn); },
  });
}
