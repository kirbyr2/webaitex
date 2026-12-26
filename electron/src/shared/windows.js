// Several windows in one app (pure: no Electron here, so it can be tested
// anywhere). The registry knows each window's server, its repository and
// which window was used last; the routing functions decide where an open
// goes, and offsetFrom places a new window next to the last one. Windows
// are not restored from the last session.
'use strict';

/**
 * The windows of the app: { id, win, serverId, repo, lastUsed }. `win` is
 * opaque here (an Electron BrowserWindow in the app, anything in tests);
 * serverId is the saved server the window shows (null: the server list).
 */
function createRegistry() {
  const entries = new Map();
  let seq = 0;
  let clock = 0;
  return {
    add(win, { repo = null, serverId = null } = {}) {
      const id = ++seq;
      entries.set(id, { id, win, serverId, repo, lastUsed: ++clock });
      return id;
    },
    remove(id) { entries.delete(id); },
    get(id) { return entries.get(id) || null; },
    byWin(win) { for (const e of entries.values()) if (e.win === win) return e; return null; },
    /** The window was focused (or used): it becomes the last used one. */
    touch(id) { const e = entries.get(id); if (e) e.lastUsed = ++clock; },
    setRepo(id, repo) { const e = entries.get(id); if (e) e.repo = repo || null; },
    setServer(id, serverId) { const e = entries.get(id); if (e) { e.serverId = serverId || null; e.repo = null; } },
    /** The windows on a server. */
    onServer(serverId) { return [...entries.values()].filter((e) => e.serverId === serverId); },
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
 * `windows` are those of one server (the caller filters them).
 */
function chooseWindow({ windows, repo = null, newWindow = false }) {
  if (repo) {
    const showing = lastUsed(windows.filter((w) => sameRepo(w.repo, repo)));
    if (showing) return { kind: 'existing', id: showing.id };
  }
  if (newWindow || !windows.length) return { kind: 'new' };
  return { kind: 'last', id: lastUsed(windows).id };
}

/** The macOS Dock icon: the last used window, or a new one only when none exists (a second launch opens a new window: launch.js). */
function chooseForActivate({ windows }) {
  const w = lastUsed(windows);
  return w ? { kind: 'last', id: w.id } : { kind: 'new' };
}

// ---------------------------------------------------------------------------
// Placement.

const DEFAULT_SIZE = { width: 1440, height: 920 };
const OFFSET = 28;

/** Clamp a size to a work area. */
function fit(size, area) {
  return { width: Math.min(size.width, area.width), height: Math.min(size.height, area.height) };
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

/** Back stops at the first place shown: once a page of the server is there, the server list and the connecting page before it are no places. */
function forgetAppPages(history, isAppPage) {
  if (history.getAllEntries().some((e) => isAppPage(e.url))) history.clear();
}

module.exports = { createRegistry, chooseWindow, chooseForActivate, offsetFrom, DEFAULT_SIZE, OFFSET, forgetAppPages };
