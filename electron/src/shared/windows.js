// Several windows in one app (pure: no Electron here, so it can be tested
// anywhere). The registry knows each window's repository and which window
// was used last; the routing functions decide where an open goes, and the
// restore functions place restored and new windows on a visible display.
'use strict';

/**
 * The windows of the app: { id, win, repo, lastUsed }. `win` is opaque here
 * (an Electron BrowserWindow in the app, anything in tests).
 */
function createRegistry() {
  const entries = new Map();
  let seq = 0;
  let clock = 0;
  return {
    add(win, { repo = null } = {}) {
      const id = ++seq;
      entries.set(id, { id, win, repo, lastUsed: ++clock });
      return id;
    },
    remove(id) { entries.delete(id); },
    get(id) { return entries.get(id) || null; },
    byWin(win) { for (const e of entries.values()) if (e.win === win) return e; return null; },
    /** The window was focused (or used): it becomes the last used one. */
    touch(id) { const e = entries.get(id); if (e) e.lastUsed = ++clock; },
    setRepo(id, repo) { const e = entries.get(id); if (e) e.repo = repo || null; },
    all() { return [...entries.values()]; },
    count() { return entries.size; },
    /** The last used window, or null. */
    lastUsed() { return lastUsed(this.all()); },
  };
}

const lastUsed = (list) => list.reduce((best, e) => (!best || e.lastUsed > best.lastUsed ? e : best), null);
const sameRepo = (a, b) => !!a && !!b && String(a).replace(/\/+$/, '') === String(b).replace(/\/+$/, '');

/**
 * Where an opened project goes (Finder, Explorer, the integration, Open
 * Recent, a second launch, a link):
 *   { kind: 'existing', id }  the window that already shows the repository
 *   { kind: 'last', id }      the last used window
 *   { kind: 'new' }           a new window (no window, or "Open projects in a new window")
 * `repo`: the repository on the server when known (a folder or link), else null.
 */
function chooseWindow({ windows, repo = null, newWindow = false }) {
  if (repo) {
    const showing = lastUsed(windows.filter((w) => sameRepo(w.repo, repo)));
    if (showing) return { kind: 'existing', id: showing.id };
  }
  if (newWindow || !windows.length) return { kind: 'new' };
  return { kind: 'last', id: lastUsed(windows).id };
}

/** Clicking the app icon or launching it again without a project: the last used window, or a new one only when none exists. */
function chooseForActivate({ windows }) {
  const w = lastUsed(windows);
  return w ? { kind: 'last', id: w.id } : { kind: 'new' };
}

// ---------------------------------------------------------------------------
// Placement.

const DEFAULT_SIZE = { width: 1440, height: 920 };
const OFFSET = 28;

/** Whether enough of the bounds lies on one of the displays' work areas to grab its title bar. */
function visibleOn(b, areas) {
  return areas.some((a) => b.x < a.x + a.width - 100 && b.x + b.width > a.x + 100 && b.y >= a.y - 10 && b.y < a.y + a.height - 100);
}

/** Clamp a size to a work area. */
function fit(size, area) {
  return { width: Math.min(size.width, area.width), height: Math.min(size.height, area.height) };
}

/**
 * Bounds for a window: saved bounds when they are on a visible display,
 * otherwise moved back onto the primary display (keeping the size where it
 * fits). `areas`: work areas of the displays, the primary one first.
 */
function placeSaved(saved, areas) {
  const primary = areas[0];
  if (!saved || !(saved.width > 400 && saved.height > 300)) return { ...fit(DEFAULT_SIZE, primary) };
  const size = fit(saved, primary);
  if (Number.isInteger(saved.x) && Number.isInteger(saved.y) && visibleOn(saved, areas)) return { x: saved.x, y: saved.y, width: saved.width, height: saved.height };
  return { x: primary.x + Math.round((primary.width - size.width) / 2), y: primary.y + Math.round((primary.height - size.height) / 2), ...size };
}

/**
 * Bounds for a new window next to `prev` (the last used window): offset down
 * and to the right so that it does not cover it exactly; back to the area's
 * top left when that would leave the area.
 */
function offsetFrom(prev, area) {
  if (!prev) return { ...fit(DEFAULT_SIZE, area) };
  const size = fit(prev, area);
  let x = prev.x + OFFSET;
  let y = prev.y + OFFSET;
  if (x + size.width > area.x + area.width || y + size.height > area.y + area.height) { x = area.x + OFFSET; y = area.y + OFFSET; }
  if (x + size.width > area.x + area.width) x = area.x;
  if (y + size.height > area.y + area.height) y = area.y;
  return { x, y, ...size };
}

/**
 * The windows to restore at start: [{ repo, bounds, maximized }] from the
 * saved list, each placed on a visible display; two windows with the same
 * position are offset from each other. An empty list gives one window.
 */
function restorePlan(saved, areas) {
  const list = Array.isArray(saved) ? saved.filter((w) => w && typeof w === 'object').slice(0, 12) : [];
  if (!list.length) return [{ repo: null, bounds: placeSaved(null, areas), maximized: false }];
  const out = [];
  for (const w of list) {
    let bounds = placeSaved(w.bounds, areas);
    if (out.some((o) => o.bounds.x === bounds.x && o.bounds.y === bounds.y)) bounds = offsetFrom(out[out.length - 1].bounds, areas[0]);
    out.push({ repo: typeof w.repo === 'string' && w.repo.startsWith('/') ? w.repo : null, bounds, maximized: !!w.maximized });
  }
  return out;
}

module.exports = { createRegistry, chooseWindow, chooseForActivate, placeSaved, offsetFrom, restorePlan, visibleOn, DEFAULT_SIZE, OFFSET };
