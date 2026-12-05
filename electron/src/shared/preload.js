// Preload of every desktop window (sandboxed, context-isolated). It reports
// the page's language (<html lang>) so that the native menus follow
// WebAiTeX's language setting. WebAiTeX's pages get a small API
// (window.webaitexDesktop: notifications, opening projects and links, the
// menu bar's state and actions, windows, the local root); the main process
// answers it only for the server's own origin and the main frame.
// The connection page bundled with the app (file:) gets its own small API.
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const arg = (name) => { const a = (process.argv || []).find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const edition = arg('webaitex-edition');
const version = arg('webaitex-version');

let last = null;
function reportLanguage() {
  const lang = document.documentElement && document.documentElement.getAttribute('lang');
  if (lang && lang !== last) {
    last = lang;
    ipcRenderer.send('desktop:language', lang);
  }
}

// Only changes are reported: the page's static <html lang="en"> is not yet
// WebAiTeX's language, which the app sets once it has loaded its settings.
// The preload runs before <html> exists, so the document is observed.
new MutationObserver((records) => {
  if (records.some((r) => r.target === document.documentElement)) reportLanguage();
}).observe(document, { subtree: true, attributes: true, attributeFilter: ['lang'] });

// Windows and Linux: releasing Alt alone moves the keyboard focus to the menu
// bar. After an Alt+drag (a WebAiTeX Note gesture) that release is consumed,
// so the focus stays in the page; a plain Alt tap still opens the menu bar.
let altGesture = false;
window.addEventListener('keydown', (e) => { if (e.key === 'Alt') altGesture = false; }, true);
window.addEventListener('pointerdown', (e) => { if (e.altKey) altGesture = true; }, true);
window.addEventListener('keyup', (e) => {
  if (e.key === 'Alt' && altGesture) { altGesture = false; e.preventDefault(); }
}, true);

if (location.protocol === 'file:' && /\/pages\/connect\.html$/.test(location.pathname)) {
  contextBridge.exposeInMainWorld('webaitexDesktop', {
    state: () => ipcRenderer.invoke('connect:state'),
    preview: (connection) => ipcRenderer.invoke('connect:preview', connection),
    connect: (connection) => ipcRenderer.invoke('connect:connect', connection),
    cancel: () => ipcRenderer.invoke('connect:cancel'),
    refreshRoot: () => ipcRenderer.invoke('connect:refresh-root'),
    rootDialog: () => ipcRenderer.invoke('connect:root-dialog'),
    openServerRoot: () => ipcRenderer.invoke('connect:open-server-root'),
  });
}

// WebAiTeX's pages (the server's origin; the main process checks each call).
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
  // The browser passkey sign-in's progress (Remote).
  const passkeyHandlers = new Set();
  ipcRenderer.on('desktop:browser-passkey', (_e, ev) => { for (const fn of passkeyHandlers) fn(ev && typeof ev === 'object' ? { state: String(ev.state || ''), code: ev.code ? String(ev.code) : undefined, reason: ev.reason ? String(ev.reason) : undefined, message: ev.message ? String(ev.message) : undefined } : null); });
  const str = (v) => (typeof v === 'string' ? v.slice(0, 4096) : undefined);
  const bool = (v) => v === true;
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
    edition,
    version,
    platform: process.platform,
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
    /** Print… a PDF: open the original in the system's PDF app ({ url, path (Local), name }). */
    openPdf: (r) => ipcRenderer.invoke('desktop:open-pdf', { url: str(r && r.url), path: str(r && r.path) || null, name: str(r && r.name) }),
    /** Open a local folder or entry by its path. */
    openPath: (p) => ipcRenderer.invoke('desktop:open-native', [str(p)]),
    /** The File menu's dialogs, from the page: openFolder, openEntry, newRepo (Local). */
    run: (action) => ipcRenderer.invoke('desktop:run', String(action)),
    setRecent: (list) => ipcRenderer.invoke('desktop:set-recent', Array.isArray(list) ? list.map(String) : []),
    integration: () => ipcRenderer.invoke('desktop:integration'),
    setIntegration: (on) => ipcRenderer.invoke('desktop:set-integration', on === true),
    // The menu bar (0.2.7): this window's state, and the actions it sends.
    reportState: (r) => { const c = report(r); if (c) ipcRenderer.send('desktop:report-state', c); },
    onMenuAction: (fn) => { menuHandler = typeof fn === 'function' ? fn : null; if (menuHandler) for (const id of earlyActions.splice(0)) menuHandler(id); },
    menuShortcuts: () => ipcRenderer.invoke('desktop:menu-shortcuts'),
    // Links and windows (0.2.7).
    openLink: (url) => ipcRenderer.invoke('desktop:open-link', str(url)),
    newWindow: () => ipcRenderer.invoke('desktop:new-window'),
    // The local root (Remote) and the menu bar's dialogs.
    localRoot: () => ipcRenderer.invoke('desktop:local-root'),
    showRootDialog: () => ipcRenderer.invoke('desktop:show-root-dialog'),
    showServerDialog: () => ipcRenderer.invoke('desktop:show-server-dialog'),
    // Passkey sign-in through the system browser (Remote).
    ...(edition === 'remote' ? {
      browserPasskeyStart: () => ipcRenderer.invoke('desktop:browser-passkey-start'),
      browserPasskeyCancel: () => ipcRenderer.invoke('desktop:browser-passkey-cancel'),
      onBrowserPasskey: (fn) => { if (typeof fn !== 'function') return () => {}; passkeyHandlers.add(fn); return () => passkeyHandlers.delete(fn); },
    } : {}),
  });
}
