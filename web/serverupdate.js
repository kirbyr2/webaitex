// An open page notices that the server was updated (scripts/install.sh
// restarts it): after every WebSocket reconnect it asks /api/auth for the
// version again. Another version than the one the page loaded with: a visible
// page shows "WebAiTeX was updated to X · Reload" (it can't be dismissed: an
// old page is the problem); a hidden page reloads by itself when nothing is
// unsaved, otherwise it shows the bar when next visible.
import { api } from './api.js';
import { getState, setState } from './store.js';
import { saveWorkspaceAwait } from './actions.js';
import { flushPendingSaves } from './components/TextFilePane.jsx';

let loaded = null; // the server version this page was loaded with

/** At boot: the version the page's code belongs to. */
export function rememberLoadedVersion(v) { if (!loaded && v) loaded = v; }

const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
const unsaved = () => Object.keys(getState().dirtyFiles || {}).length > 0;

/** Save what can be saved; true when nothing is left unsaved. */
async function flushAll() {
  await flushPendingSaves().catch(() => {});
  await saveWorkspaceAwait().catch(() => {});
  return !unsaved();
}

/** Reload (the bar's button): saves first. */
export async function reloadForUpdate() {
  await flushAll();
  location.reload();
}

/** Hidden, and no editor holds unsaved edits: save the workspace (drafts, tabs) and reload. */
async function reloadIfHiddenAndClean() {
  if (!getState().serverUpdate || !hidden() || unsaved()) return;
  await saveWorkspaceAwait().catch(() => {});
  if (hidden() && !unsaved()) location.reload();
}

/** After a (re)connect: compare the server's version with the page's. */
export async function checkServerVersion() {
  if (!loaded) return;
  let v;
  try { v = (await api.get('/api/auth')).version; } catch { return; }
  if (!v || v === loaded) return;
  setState({ serverUpdate: v });
  await reloadIfHiddenAndClean();
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { reloadIfHiddenAndClean().catch(() => {}); });
}
