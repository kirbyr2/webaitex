// The desktop app's menu bar: the page reports what the menu shows (each action's current keys and whether it
// applies now), and runs the actions the menu sends back through the same
// code as the keys (keyactions.js). The menu shows the keys without
// registering them (registerAccelerator: false), so a key press reaches the
// page once; a menu action that arrives right after the page handled the
// same key is dropped, in case a platform delivers both.
import { getState, setState, subscribe } from './store.js';
import { keyBindings } from './prefs.js';
import { availableActions, runKeyAction } from './keyactions.js';
import { desktop } from './desktop.js';
import { flushPendingSaves } from './components/TextFilePane.jsx';
import { promptText } from './actions.js';
import { t, serverLanguage } from './i18n.js';
import { serverAppearance } from './colorscheme.js';

/** File → Save: the focused source editor saves as with its own key; otherwise pending edits are written. */
function saveFromMenu() {
  const el = document.activeElement && document.activeElement.closest && document.activeElement.closest('.cm-editor');
  const target = el && el.querySelector('.cm-content');
  if (target) {
    const mac = /Mac/.test(navigator.platform);
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', metaKey: mac, ctrlKey: !mac, bubbles: true, cancelable: true }));
    return;
  }
  flushPendingSaves();
}
const lastKey = new Map();
// Extra menu items the page answers (besides KEY_ACTIONS).
const extra = new Map();
extra.set('save', saveFromMenu);
// File → Open Link…: the link is asked for here, then opened by the app (one path for every link).
extra.set('openLink', async () => {
  const url = await promptText(t('Open Link'), '', { placeholder: 'https://…/#/…  or  webaitex://…' });
  if (url && url.trim() && desktop) desktop.openLink(url.trim());
});
// Root… and Change Server Address… → Open the server root setting: web Settings at that field.
// View → Language / Appearance → Open Settings… (the server fixes them): Settings → UI.
extra.set('openDisplaySettings', () => setState({ activity: 'settings', settingsPage: 'ui', settingsAnchor: { id: 'display-settings', at: Date.now() } }));
// About Desktop App → About Current Server (update24): this window's Settings → About Server.
extra.set('openAboutServer', () => setState({ activity: 'settings', settingsPage: 'about', settingsAnchor: null }));
extra.set('openRootSetting', () => setState({ activity: 'settings', settingsPage: 'ui', settingsAnchor: { id: 'root-setting', at: Date.now() } }));
/** The page handled this action's key now. */
export function noteKeyAction(id) { lastKey.set(id, Date.now()); }

/** registerMenuAction('save', fn): an item of the menu bar that the page runs. */
export function registerMenuAction(id, run) { extra.set(id, run); return () => extra.delete(id); }

function menuState(s = getState()) {
  const repo = s.repo && !s.repo.directoryOnly ? s.repo : null;
  return {
    // null until the page knows (the desktop app then leaves the other windows alone).
    authenticated: s.auth ? !!s.auth.authenticated : null,
    repo: repo ? { path: repo.path, name: repo.name } : s.repo ? { path: s.repo.path, name: s.repo.name, directoryOnly: true } : null,
    bindings: keyBindings(s),
    enabled: availableActions(s),
    // Only from authenticated responses (settings on load, and their push): the desktop app's cached server root.
    serverRoot: s.auth && s.auth.authenticated ? s.serverRoot || null : null,
    // The server's checkout, for the update dialog's commands (signed in only).
    checkout: s.auth && s.auth.authenticated && s.serverInfo ? s.serverInfo.checkout || null : null,
    // The server's fixed Language and Appearance (Settings → UI; null: Follow browser): View → Language / Appearance say so.
    display: { language: serverLanguage(s), appearance: serverAppearance(s) },
    // The server's configuration directory, for About (signed in only).
    configDir: s.auth && s.auth.authenticated && s.serverInfo ? s.serverInfo.configDir || null : null,
  };
}

export function startDesktopMenu() {
  if (!desktop) return;
  let last = '';
  let timer = null;
  const report = (force = false) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const st = menuState();
      const j = JSON.stringify(st);
      if (!force && j === last) return;
      last = j;
      try { desktop.reportState(st); } catch { /* the window is closing */ }
    }, 60);
  };
  subscribe(() => report());
  // Focus moves between windows: the menu follows the focused one.
  window.addEventListener('focus', () => report(true));
  report(true);
  // Back and Forward come and go with the history alone.
  if (window.navigation) window.navigation.addEventListener('currententrychange', () => report());
  // The mouse's Back and Forward buttons (a browser has them itself).
  window.addEventListener('mouseup', (e) => {
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    const id = e.button === 3 ? 'goBack' : 'goForward';
    noteKeyAction(id);
    runKeyAction(id);
  }, true);
  if (desktop) {
    desktop.onMenuAction((id) => {
      if (typeof id !== 'string') return;
      if (Date.now() - (lastKey.get(id) || 0) < 300) return;
      if (extra.has(id)) { extra.get(id)(); return; }
      runKeyAction(id);
    });
  }
  if (desktop) {
    Promise.resolve(desktop.menuShortcuts()).then((list) => { if (Array.isArray(list)) setState({ nativeShortcuts: list }); }).catch(() => {});
  }
}
