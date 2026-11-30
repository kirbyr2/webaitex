// Preload of every desktop window (sandboxed, context-isolated). It reports
// the page's language (<html lang>) so that the native menus follow
// WebAiTeX's language setting. WebAiTeX's pages get a small notification API
// (window.webaitexDesktop); the main process answers it only for the
// server's own origin and the main frame. The connection page bundled with
// the app (file:) gets its own small API.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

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
  contextBridge.exposeInMainWorld('webaitexDesktop', {
    state: () => ipcRenderer.invoke('desktop:state'),
    notify: (n) => ipcRenderer.invoke('desktop:notify', n && { id: n.id, title: n.title, body: n.body, silent: n.silent }),
    setKeepInBackground: (on) => ipcRenderer.invoke('desktop:set-keep-in-background', on === true),
    onNotificationClick: (fn) => { clickHandler = typeof fn === 'function' ? fn : null; },
  });
}
