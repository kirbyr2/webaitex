// Preload of every desktop window (sandboxed, context-isolated). It reports
// the page's language (<html lang>) so that the native menus follow
// WebAiTeX's language setting. WebAiTeX's pages get a small API
// (window.webaitexDesktop: notifications, opening projects); the main
// process answers it only for the server's own origin and the main frame.
// The connection page bundled with the app (file:) gets its own small API.
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const editionArg = (process.argv || []).find((a) => a.startsWith('--webaitex-edition='));
const edition = editionArg ? editionArg.slice('--webaitex-edition='.length) : null;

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
  });
}

// Native notifications and running in the background (src/shared/background.js).
if (location.protocol === 'http:' || location.protocol === 'https:') {
  let clickHandler = null;
  ipcRenderer.on('desktop:notification-click', (_e, id) => { if (clickHandler) clickHandler(String(id)); });
  // Opening projects (src/shared/projects.js): native folder dialogs, opens
  // handed over by the system or the File menu, Open Recent, paired folders.
  let projectHandler = null;
  ipcRenderer.on('desktop:projects', (_e, msg) => { if (projectHandler) projectHandler(msg); });
  const str = (v) => (typeof v === 'string' ? v.slice(0, 4096) : undefined);
  contextBridge.exposeInMainWorld('webaitexDesktop', {
    edition,
    platform: process.platform,
    state: () => ipcRenderer.invoke('desktop:state'),
    notify: (n) => ipcRenderer.invoke('desktop:notify', n && { id: n.id, title: n.title, body: n.body, silent: n.silent }),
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
    /** Open a local folder or entry by its path (after pairing folders, say). */
    openPath: (p) => ipcRenderer.invoke('desktop:open-native', [str(p)]),
    /** The File menu's dialogs, from the page: openFolder, openEntry, newRepo (Local). */
    run: (action) => ipcRenderer.invoke('desktop:run', String(action)),
    setRecent: (list) => ipcRenderer.invoke('desktop:set-recent', Array.isArray(list) ? list.map(String) : []),
    mapping: () => ipcRenderer.invoke('desktop:mapping'),
    setMapping: (m) => ipcRenderer.invoke('desktop:set-mapping', { remoteRoot: str(m && m.remoteRoot), localRoot: str(m && m.localRoot) }),
    removeMapping: () => ipcRenderer.invoke('desktop:remove-mapping'),
    dismissPairing: () => ipcRenderer.invoke('desktop:dismiss-pairing'),
    integration: () => ipcRenderer.invoke('desktop:integration'),
    setIntegration: (on) => ipcRenderer.invoke('desktop:set-integration', on === true),
  });
}
