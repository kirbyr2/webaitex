// Which program opens a link (pure). The operating system gives a
// webaitex:// link to one registered program; that app decides:
//   - Remote opens links for the server it is connected to,
//   - Local opens links for its own local server,
//   - otherwise it hands the link to the other edition when that one fits,
//   - else it offers Open in browser (the https:// form) and, in Remote,
//     Connect to this server (after a confirmation that shows the origin).
// An expired session needs nothing here: the page signs in first and then
// opens the target (the open waits in the window's queue).
'use strict';

const { isLoopbackHost, serverOrigin } = require('./links');

/** The same server, with the loopback names (127.0.0.1, localhost, [::1]) counted as one. */
function sameServerHere(a, b) {
  if (!a || !b || a.protocol !== b.protocol || Number(a.port) !== Number(b.port)) return false;
  if (a.host === b.host) return true;
  return isLoopbackHost(a.host) && isLoopbackHost(b.host);
}

/**
 * target: { server, repo, file }; edition: 'local' | 'remote';
 * own: the server this app opens ({ protocol, host, port }, or null: Remote not connected yet);
 * other: { installed, server } of the other edition, or null.
 * Returns { action: 'open' } | { action: 'handoff' } | { action: 'choose', browser, connect, origin }.
 */
function routeLink({ target, edition, own, other = null }) {
  if (own && sameServerHere(target.server, own)) return { action: 'open' };
  if (other && other.installed && other.server && sameServerHere(target.server, other.server)) return { action: 'handoff' };
  return { action: 'choose', browser: true, connect: edition === 'remote', origin: serverOrigin(target.server) };
}

module.exports = { routeLink, sameServerHere };
