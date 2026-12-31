// A phone's own page zoom of the Markdown and HTML documents (update44 §11):
// in its browser, per repository and document, apart from the computers' and
// tablets', which the workspace keeps (tab.pageZoom).
import { setState } from './store.js';

const MAX = 300;
const storeKey = (repo) => `webaitex.phoneZoom:${repo}`;
const read = new Map(); // repo → { document's key: zoom }, the one last changed at the end

function zoomsOf(repo) {
  if (!read.has(repo)) {
    let v = null;
    try { v = JSON.parse(localStorage.getItem(storeKey(repo))); } catch { /* none */ }
    read.set(repo, v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  }
  return read.get(repo);
}
function write(repo, zooms) {
  read.set(repo, zooms);
  try {
    if (Object.keys(zooms).length) localStorage.setItem(storeKey(repo), JSON.stringify(zooms)); else localStorage.removeItem(storeKey(repo));
  } catch { /* storage blocked: for this page only */ }
  setState((s) => ({ phoneZooms: (s.phoneZooms || 0) + 1 })); // (who shows one draws anew)
}

/** key: actions.js readingKey. */
export const phoneZoomOf = (repo, key) => (repo && key && zoomsOf(repo)[key]) || 1;
export function keepPhoneZoom(repo, key, k) {
  if (!repo || !key) return;
  const { [key]: was, ...rest } = zoomsOf(repo);
  write(repo, Object.fromEntries([...Object.entries(rest), ...(k === 1 ? [] : [[key, k]])].slice(-MAX)));
}
/** Files were renamed or moved: rename(key) → the new key. */
export function movePhoneZooms(repo, rename) {
  const zooms = zoomsOf(repo);
  if (Object.keys(zooms).length) write(repo, Object.fromEntries(Object.entries(zooms).map(([k, v]) => [rename(k), v])));
}
export const forgetPhoneZooms = (repo) => write(repo, {});
