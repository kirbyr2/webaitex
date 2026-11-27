// The return position of PDF and Markdown tabs: one per tab, the reading
// position before the last internal-link jump (page memory only). The Return
// button and the returnSwap shortcut swap it with the current position, so
// the reader can go back and forth. It survives view and tab switches and is
// cleared when the tab closes. Hover previews, external links, drags and
// unresolved destinations never set it.
import { useEffect, useState } from 'preact/hooks';

const positions = new Map(); // tabId → { pos, at }
const swappers = new Map(); // tabId → () => boolean (swap in the mounted reader; false when not ready)
const listeners = new Set();
const notify = (id) => listeners.forEach((f) => f(id));

export const getReturn = (tabId) => positions.get(tabId) || null;
export const hasReturn = (tabId) => positions.has(tabId);

/** Save the position to return to (a successful internal-link jump, or the other side of a swap). */
export function setReturn(tabId, pos, { show = true } = {}) {
  if (!tabId || pos == null) return;
  positions.set(tabId, { pos, at: show ? Date.now() : (positions.get(tabId) || {}).at || 0 });
  notify(tabId);
}

export function clearReturn(tabId) {
  if (positions.delete(tabId)) notify(tabId);
  swappers.delete(tabId);
}

/** The return position of a tab, re-rendering on change. */
export function useReturn(tabId) {
  const [, force] = useState(0);
  useEffect(() => {
    const on = (id) => { if (id === tabId) force((x) => x + 1); };
    listeners.add(on);
    return () => listeners.delete(on);
  }, [tabId]);
  return getReturn(tabId);
}

/** A mounted reader registers how it swaps (see swapReturn). */
export function useSwapper(tabId, fn) {
  useEffect(() => {
    swappers.set(tabId, () => fn.current());
    return () => { if (swappers.get(tabId)) swappers.delete(tabId); };
  }, [tabId]);
}

/**
 * Swap with the saved position in the tab's reader. `show` switches a
 * source-only view to the reader first (it may need a moment to load).
 * Returns false when nothing is saved.
 */
export function swapReturn(tabId, show = null) {
  if (!positions.has(tabId)) return false;
  const run = swappers.get(tabId);
  if (run && run()) return true;
  if (show) show();
  const t0 = Date.now();
  const retry = () => {
    const f = swappers.get(tabId);
    if (f && f()) return;
    if (Date.now() - t0 < 4000 && positions.has(tabId)) setTimeout(retry, 100);
  };
  setTimeout(retry, 60);
  return true;
}
