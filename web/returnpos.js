// The return position of document tabs: one per tab, the reading position
// before the last internal-link jump (page memory only). The Return button
// and the returnSwap shortcut swap it with the current position, so the
// reader can go back and forth. It survives view and tab switches, with its
// button and the button's time (update43), and is cleared when the tab
// closes. Hover previews, external links, drags and unresolved destinations
// never set it.
import { useEffect, useState } from 'preact/hooks';

const positions = new Map(); // tabId → { pos, button: ReturnControl's { key, swapped, spent } or null, offer }
const swappers = new Map(); // tabId → [() => boolean] (swap in a mounted reader; false when it isn't shown or ready)
const listeners = new Set();
const notify = (id) => listeners.forEach((f) => f(id));

export const getReturn = (tabId) => positions.get(tabId) || null;
export const hasReturn = (tabId) => positions.has(tabId);

/** True while what the rail saved last is the position to return to: no swap and no other jump since. */
export const stillOffered = (tabId) => !!(positions.get(tabId) || {}).offer;

let shown = 0;
const button = (swapped) => ({ key: ++shown, swapped, spent: 0 });

/** Save the position to return to and show the Return button: after an internal-link jump, or the other side of a swap. */
export function setReturn(tabId, pos, { swapped = false } = {}) {
  if (!tabId || pos == null) return;
  positions.set(tabId, { pos, button: button(swapped) });
  notify(tabId);
}

/** The same from outside the reader (the document's navigation rail). null: the position already saved, again. */
export function offerReturn(tabId, pos) {
  const p = pos || (positions.get(tabId) || {}).pos;
  if (!p) return;
  positions.set(tabId, { pos: p, button: button(false), offer: true });
  notify(tabId);
}

/** Its time is over: the position stays, for the shortcut. */
export function hideReturn(tabId) {
  const p = positions.get(tabId);
  if (p && p.button) { p.button = null; notify(tabId); }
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
    const run = () => fn.current();
    swappers.set(tabId, [...(swappers.get(tabId) || []), run]);
    return () => { swappers.set(tabId, (swappers.get(tabId) || []).filter((x) => x !== run)); };
  }, [tabId]);
}

/**
 * Swap with the saved position in the tab's reader. `show` switches a
 * source-only view to the reader first (it may need a moment to load).
 * Returns false when nothing is saved.
 */
export function swapReturn(tabId, show = null) {
  if (!positions.has(tabId)) return false;
  const run = () => (swappers.get(tabId) || []).some((f) => f());
  if (run()) return true;
  if (show) show();
  const t0 = Date.now();
  const retry = () => {
    if (run()) return;
    if (Date.now() - t0 < 4000 && positions.has(tabId)) setTimeout(retry, 100);
  };
  setTimeout(retry, 60);
  return true;
}
