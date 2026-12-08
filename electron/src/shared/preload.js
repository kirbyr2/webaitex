// Preload of every desktop window (sandboxed, context-isolated). WebAiTeX's
// pages get a small API (window.webaitexDesktop: notifications, opening
// projects and links, the menu bar's state and actions, windows, the local
// root, this device's language); the main process answers it only for the
// window's own server and the main frame. The server list bundled with the
// app (file:) gets its own API. Each server window also gets a small badge
// with the server's kind and address, which stays visible in full screen.
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const arg = (name) => { const a = (process.argv || []).find((x) => x.startsWith(`--${name}=`)); return a ? a.slice(name.length + 3) : null; };
const version = arg('webaitex-version');
const serverArg = arg('webaitex-server'); // "<kind>|<address>"
const server = serverArg ? { kind: serverArg.split('|')[0] === 'local' ? 'local' : 'remote', address: serverArg.slice(serverArg.indexOf('|') + 1) } : null;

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

// The window's badge: the server's kind icon and address, bottom left, above
// the page (a closed shadow root keeps the page's styles out). Drawn in the
// app's icon style; it never takes clicks.
const ICONS = {
  local: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="2.5" width="13" height="8.5" rx="1.2"/><path d="M5.5 14h5M8 11v3"/></svg>',
  remote: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.2"/><path d="M1.8 8h12.4M8 1.8c1.8 1.7 2.7 3.8 2.7 6.2S9.8 12.5 8 14.2M8 1.8C6.2 3.5 5.3 5.6 5.3 8s.9 4.5 2.7 6.2"/></svg>',
};
function addBadge() {
  if (!server || !(location.protocol === 'http:' || location.protocol === 'https:') || window.top !== window) return;
  const host = document.createElement('webaitex-server-badge');
  host.setAttribute('data-webaitex-server', server.address);
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    :host { all: initial; position: fixed; left: 6px; bottom: 6px; z-index: 2147483647; pointer-events: none; }
    span { display: inline-flex; align-items: center; gap: 4px; padding: 1px 6px 1px 5px; border-radius: 6px;
      font: 500 10.5px/16px -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
      color: rgba(60, 64, 72, 0.9); background: rgba(246, 247, 249, 0.82); box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.08); }
    @media (prefers-color-scheme: dark) { span { color: rgba(220, 223, 228, 0.9); background: rgba(40, 43, 50, 0.82); box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.1); } }
    svg { flex: none; }
  </style><span title="">${ICONS[server.kind]}<b style="font-weight:500"></b></span>`;
  root.querySelector('b').textContent = server.address;
  const place = () => { if (document.documentElement && !host.isConnected) document.documentElement.appendChild(host); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', place, { once: true }); else place();
  // Full screen of an element (the PDF, a preview) shows only that element: the badge follows it.
  document.addEventListener('fullscreenchange', () => {
    const fs = document.fullscreenElement;
    if (fs && fs !== document.documentElement) fs.appendChild(host); else place();
  });
}
addBadge();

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
    add: (input) => ipcRenderer.invoke('servers:add', plain(input)),
    update: (id, patch) => ipcRenderer.invoke('servers:update', String(id), plain(patch)),
    remove: (id) => ipcRenderer.invoke('servers:remove', String(id)),
    setDefault: (id) => ipcRenderer.invoke('servers:set-default', id ? String(id) : null),
    reorder: (ids) => ipcRenderer.invoke('servers:reorder', Array.isArray(ids) ? ids.map(String) : []),
    clearCookies: (id) => ipcRenderer.invoke('servers:clear-cookies', String(id)),
    connect: (id) => ipcRenderer.invoke('servers:connect', String(id)),
    cancel: () => ipcRenderer.invoke('servers:cancel'),
    chooseFolder: (purpose, current) => ipcRenderer.invoke('servers:choose-folder', purpose === 'checkout' ? 'checkout' : 'localRoot', typeof current === 'string' ? current : null),
    checkCheckout: (dir) => ipcRenderer.invoke('servers:check-checkout', typeof dir === 'string' ? dir : null),
    refreshRoot: (id) => ipcRenderer.invoke('servers:refresh-root', String(id)),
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
    version,
    platform: process.platform,
    server,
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
    /** Open a local folder or entry by its path. */
    openPath: (p) => ipcRenderer.invoke('desktop:open-native', [str(p)]),
    /** The File menu's dialogs, from the page: openFolder, openEntry, newRepo. */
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
    // The server's local root and the server form at its root (Root…).
    localRoot: () => ipcRenderer.invoke('desktop:local-root'),
    showRootDialog: () => ipcRenderer.invoke('desktop:show-root-dialog'),
    // Passkey sign-in through the system browser (offered when the server offers the hand-off).
    browserPasskeyStart: () => ipcRenderer.invoke('desktop:browser-passkey-start'),
    browserPasskeyCancel: () => ipcRenderer.invoke('desktop:browser-passkey-cancel'),
    onBrowserPasskey: (fn) => { if (typeof fn !== 'function') return () => {}; passkeyHandlers.add(fn); return () => passkeyHandlers.delete(fn); },
  });
}
