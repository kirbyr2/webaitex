// Where a link opens (pure). A link (webaitex:// or a direct https:// link)
// names a server, a repository and a file:
//   - a server that a window shows: the most recently used window on it;
//   - a saved server with no window: a new window on it;
//   - an unknown server: Add Server (prefilled with its address) or the browser.
// The loopback names (127.0.0.1, localhost, [::1]) count as one host. An
// expired session needs nothing here: the page signs in first and then opens
// the target (the open waits in the window's queue).
'use strict';

const { isLoopbackHost, serverOrigin } = require('./links');

const bare = (h) => String(h || '').replace(/^\[(.*)\]$/, '$1').toLowerCase();
/** The same server: host (any case; the loopback names as one) and port. */
function sameServerHere(a, b) {
  if (!a || !b || Number(a.port) !== Number(b.port)) return false;
  if (bare(a.host) === bare(b.host)) return true;
  return isLoopbackHost(a.host) && isLoopbackHost(b.host);
}

/**
 * target: { server, repo, file }; servers: the saved list [{ id, address }];
 * windows: [{ id, serverId, lastUsed }].
 * Returns { action: 'window', id, serverId } | { action: 'new', serverId } | { action: 'unknown', origin }.
 */
function routeLink({ target, servers, windows }) {
  const saved = servers.find((s) => sameServerHere(target.server, s.address));
  if (!saved) return { action: 'unknown', origin: serverOrigin(target.server) };
  const showing = windows.filter((w) => w.serverId === saved.id).sort((a, b) => b.lastUsed - a.lastUsed)[0];
  return showing ? { action: 'window', id: showing.id, serverId: saved.id } : { action: 'new', serverId: saved.id };
}

/**
 * Which servers to ask, in order, about a folder or entry opened from outside
 * (they resolve it, opening.js): the focused window's, then the other windows'
 * by last use, then the default server (null: none). Returns
 * [{ windowId | null, serverId }] without repeating a server.
 */
function resolveOrder({ windows, focusedId = null, defaultId = null }) {
  const out = [];
  const seen = new Set();
  const add = (windowId, serverId) => { if (serverId && !seen.has(serverId)) { seen.add(serverId); out.push({ windowId, serverId }); } };
  const focused = windows.find((w) => w.id === focusedId);
  if (focused) add(focused.id, focused.serverId);
  for (const w of [...windows].sort((a, b) => b.lastUsed - a.lastUsed)) add(w.id, w.serverId);
  if (defaultId) add(null, defaultId);
  return out;
}

module.exports = { routeLink, sameServerHere, resolveOrder };
