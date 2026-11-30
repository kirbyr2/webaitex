// Local mode: no interactive sign-in, reachable from this computer only.
//
// The server listens on a loopback address and admits a request only when
//   - its TCP peer is a loopback address,
//   - it carries no reverse-proxy forwarding headers (a proxy on this computer
//     would otherwise make the workbench reachable from elsewhere),
//   - its Host header names this computer (defeats DNS rebinding),
//   - for API calls and WebSockets: the browser does not report it as
//     cross-site (Origin and Sec-Fetch-Site), so other web pages cannot drive it,
//   - on Linux: the peer socket, when it belongs to this machine's network
//     namespace, is owned by the service user (or root, such as the WSL
//     localhost relay), so other accounts on a shared computer are refused.
import fs from 'node:fs';
import net from 'node:net';

/** A literal loopback IP address (127.0.0.0/8, ::1, IPv4-mapped 127.x). */
const LOOPBACK = new net.BlockList();
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4');
LOOPBACK.addAddress('::1', 'ipv6');
export function isLoopbackAddress(addr) {
  if (typeof addr !== 'string') return false;
  const a = addr.replace(/^::ffff:(?=\d+\.)/i, '');
  if (net.isIPv4(a)) return LOOPBACK.check(a, 'ipv4');
  return net.isIPv6(a) && LOOPBACK.check(a, 'ipv6');
}

/** A listening host that stays on this computer. */
export function isLoopbackHost(host) {
  const h = String(host || '').trim().replace(/^\[(.*)\]$/, '$1').toLowerCase();
  return h === 'localhost' || isLoopbackAddress(h);
}

/** The host name of a Host header ("localhost:9328", "[::1]:9328"). */
function hostName(header) {
  const s = String(header || '').trim().toLowerCase();
  if (s.startsWith('[')) return s.slice(1, s.indexOf(']') > 0 ? s.indexOf(']') : undefined);
  return s.replace(/:\d+$/, '');
}

/** A Host header that addresses this computer by a loopback name. */
export function isLocalHostHeader(header) {
  const h = hostName(header);
  return h === 'localhost' || h.endsWith('.localhost') || isLoopbackAddress(h);
}

const FORWARDING_HEADERS = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'x-client-ip'];

// ---------------------------------------------------------------------------
// Peer user on Linux: /proc/net/tcp{,6} lists the sockets of this network
// namespace with their owners. The peer's entry has our remote port as its
// local port and our local port as its remote port.

const hexPort = (n) => Number(n).toString(16).toUpperCase().padStart(4, '0');

/** Owners (uids) of the peer socket, [] when it is not in this namespace, null when unknown. */
export function peerUids(socket, readTable = (f) => fs.readFileSync(f, 'utf8')) {
  if (process.platform !== 'linux' || !socket.remotePort || !socket.localPort) return null;
  const peerLocal = `:${hexPort(socket.remotePort)}`;
  const peerRemote = `:${hexPort(socket.localPort)}`;
  const uids = new Set();
  let readAny = false;
  for (const table of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let text;
    try { text = readTable(table); readAny = true; } catch { continue; }
    for (const line of text.split('\n').slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f.length < 8) continue;
      if (f[1].endsWith(peerLocal) && f[2].endsWith(peerRemote)) uids.add(Number(f[7]));
    }
  }
  return readAny ? [...uids] : null;
}

const peerChecked = new WeakMap(); // socket -> true | string (reason)

function peerUserDenial(socket) {
  if (peerChecked.has(socket)) return peerChecked.get(socket);
  let verdict = true;
  const uids = peerUids(socket);
  const own = typeof process.getuid === 'function' ? process.getuid() : null;
  if (uids && own !== null && uids.some((u) => u !== own && u !== 0)) {
    verdict = 'Local mode accepts connections from the WebAiTeX service user only. Use authenticated mode on a shared computer.';
  }
  peerChecked.set(socket, verdict);
  return verdict;
}

/**
 * Why a request may not reach a local-mode server (null: admitted).
 * `strict` adds the cross-site checks for API calls and WebSocket upgrades.
 */
export function localDenial(req, { strict = false, checkPeerUser = true } = {}) {
  if (!isLoopbackAddress(req.socket.remoteAddress)) return 'Local mode accepts connections from this computer only.';
  if (FORWARDING_HEADERS.some((h) => h in req.headers)) return 'Local mode cannot be used behind a reverse proxy. Use authenticated mode for remote access.';
  if (!isLocalHostHeader(req.headers.host)) return 'Open WebAiTeX at http://127.0.0.1 or http://localhost on this computer.';
  if (strict) {
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none') return 'Cross-site request rejected.';
    const origin = req.headers.origin;
    if (origin) {
      let o;
      try { o = new URL(origin); } catch { return 'Cross-site request rejected.'; }
      if (o.host !== String(req.headers.host || '').toLowerCase()) return 'Cross-site request rejected.';
    }
  }
  if (checkPeerUser) {
    const v = peerUserDenial(req.socket);
    if (v !== true) return v;
  }
  return null;
}
