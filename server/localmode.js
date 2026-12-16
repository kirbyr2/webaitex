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
//     localhost relay), so other accounts on a shared computer are refused,
//   - for workbench data (API calls, repository files, WebSockets): the
//     address the page was opened at, which the workbench and the desktop app
//     report in X-WebAiTeX-Page (WebSockets: the Origin the browser sends), is
//     this computer too (update37). A proxy or tunnel that rewrites the Host
//     to 127.0.0.1 and drops forwarding headers is stopped there, the first
//     time the page opens, with the reason. Loads the browser makes itself
//     (PDF, images, downloads) can't carry the address: a passed check gives
//     the browser a short-lived pass cookie for them. The address is reported
//     by the client and could be forged on purpose: this is no security
//     boundary (listening on loopback only is), it explains a misconfiguration.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { isLoopbackName, pageAddressOf } from '../shared/loopback.js';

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

/** The hosts file of this computer (read at each check that needs it, so edits apply at once). */
export const HOSTS_FILE = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts') : '/etc/hosts';
let readHosts = () => { try { return fs.readFileSync(HOSTS_FILE, 'utf8'); } catch { return ''; } };
/** Tests: read another hosts text. */
export function setHostsReader(fn) { readHosts = fn; }

/** A host name of this computer (shared/loopback.js, with this computer's hosts file). */
export function isLocalHostName(host) {
  return isLoopbackName(host, () => readHosts());
}

/** A Host header that addresses this computer by a loopback name (shared/loopback.js). */
export function isLocalHostHeader(header) {
  return isLoopbackName(hostName(header), () => readHosts());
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
    verdict = 'user';
  }
  peerChecked.set(socket, verdict);
  return verdict;
}

/** The English reason of each refusal code (the workbench and the desktop app show their own translation). */
export const REASONS = {
  peer: 'The connection comes from another computer ({peer}), not from this one.',
  forwarded: 'The request carries forwarding headers: it came through a reverse proxy or tunnel.',
  address: 'This page was opened at {address}, which is not this computer.',
  'no-address': 'The request did not report the address its page was opened at, as WebAiTeX\'s own pages do: it looks forwarded by a proxy or tunnel, even if the address bar shows this computer.',
  'cross-site': 'Cross-site request rejected.',
  user: 'Local mode accepts connections from the WebAiTeX service user only. Use authenticated mode on a shared computer.',
};
/** The danger notice of a refusal (the desktop app's form; the web page has a longer one). */
export const DANGER = 'Danger! Local mode has no sign-in protection. If you expose this service to other devices, anyone who can reach it could view or change your project files and even run terminal commands on the host machine without signing in. Use local mode only on this computer. Enter 127.0.0.1 or localhost. To connect to a different machine, enable authentication on that machine and choose + Add Server → Another server.';

const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (_m, k) => (vars && vars[k] != null ? String(vars[k]) : ''));

/**
 * A refusal: { code, kind, address, error, … } as the JSON body of a 403.
 * kind: 'address' (the page is not this computer), 'proxy' (it looks
 * forwarded), null (cross-site, another user: no refusal page).
 */
function refusal(code, kind, vars = {}) {
  return { error: fill(REASONS[code], vars), refused: 'local', code, kind, address: vars.address || null, peer: vars.peer || null, danger: kind ? DANGER : null };
}

// Pass cookies: a browser whose page reported this computer's address may
// load repository files without the header for a while.
const PASS_MS = 60 * 60 * 1000;
const passes = new Map(); // token -> expiry
/** The pass cookie's name: by port, since cookies are shared by every port of a host. */
export function passCookieName(req) {
  const m = /:(\d+)$/.exec(String(req.headers.host || ''));
  return `webaitex_local_${m ? m[1] : '80'}`;
}
function cookieOf(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}
function hasPass(req) {
  const token = cookieOf(req, passCookieName(req));
  const until = token && passes.get(token);
  if (!until) return false;
  if (until < Date.now()) { passes.delete(token); return false; }
  passes.set(token, Date.now() + PASS_MS);
  return true;
}
/** A Set-Cookie value giving this browser a pass (null when it has a valid one). */
function newPass(req) {
  if (hasPass(req)) return null;
  for (const [t, until] of passes) if (until < Date.now()) passes.delete(t);
  const token = crypto.randomBytes(24).toString('base64url');
  passes.set(token, Date.now() + PASS_MS);
  return `${passCookieName(req)}=${token}; Path=/; HttpOnly; SameSite=Strict`;
}

/** The address a request's page reports: X-WebAiTeX-Page, else the browser's Origin; undefined when none, null when unreadable. */
export function reportedAddress(req) {
  const v = req.headers['x-webaitex-page'] || req.headers.origin;
  if (!v || v === 'null') return undefined;
  return pageAddressOf(v);
}

/**
 * Whether a request may reach a local-mode server: null (admitted), or the
 * refusal. `strict` adds the cross-site checks (API calls, WebSocket
 * upgrades); `data` asks for the page's address (workbench data: API calls,
 * repository files, WebSockets). On an admitted request with a reported
 * address, `setCookie` (if given) receives a pass cookie to set.
 */
export function localCheck(req, { strict = false, data = false, checkPeerUser = true, setCookie = null } = {}) {
  const reported = data ? reportedAddress(req) : undefined;
  if (reported === null) return refusal('address', 'address', { address: String(req.headers['x-webaitex-page'] || req.headers.origin).slice(0, 200) });
  if (reported && !isLoopbackName(reported.host, () => readHosts())) return refusal('address', 'address', { address: reported.text });
  if (!isLoopbackAddress(req.socket.remoteAddress)) return refusal('peer', 'proxy', { peer: req.socket.remoteAddress, address: reported && reported.text });
  if (FORWARDING_HEADERS.some((h) => h in req.headers)) return refusal('forwarded', 'proxy', { address: reported && reported.text });
  if (!isLocalHostHeader(req.headers.host)) return refusal('address', 'address', { address: `${reported ? reported.scheme : 'http'}://${String(req.headers.host || '').slice(0, 200)}` });
  if (strict) {
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none') return refusal('cross-site', null);
    const origin = req.headers.origin;
    if (origin) {
      let o;
      try { o = new URL(origin); } catch { return refusal('cross-site', null); }
      if (o.host !== String(req.headers.host || '').toLowerCase()) return refusal('cross-site', null);
    }
  }
  if (data && !reported && !hasPass(req)) return refusal('no-address', 'proxy');
  if (checkPeerUser) {
    const v = peerUserDenial(req.socket);
    if (v !== true) return refusal('user', null);
  }
  if (data && reported && setCookie) { const c = newPass(req); if (c) setCookie(c); }
  return null;
}

/** Why a request may not reach a local-mode server (null: admitted): localCheck's reason. */
export function localDenial(req, opts = {}) {
  const r = localCheck(req, opts);
  return r ? r.error : null;
}

// ---------------------------------------------------------------------------
// The start warning (update37): local mode started where it looks like a VPS.

const isWsl = (env, readFile) => !!env.WSL_DISTRO_NAME || /microsoft/i.test((() => { try { return readFile('/proc/version'); } catch { return ''; } })());

/** A Linux computer with a desktop: a display in the environment, or an X11 or Wayland socket of a session. */
function desktopSession(env, readdir) {
  if (env.DISPLAY || env.WAYLAND_DISPLAY) return true;
  const list = (d) => { try { return readdir(d); } catch { return []; } };
  if (list('/tmp/.X11-unix').some((n) => /^X\d+$/.test(n))) return true;
  const runtime = env.XDG_RUNTIME_DIR || (typeof process.getuid === 'function' ? `/run/user/${process.getuid()}` : null);
  return !!runtime && list(runtime).some((n) => /^wayland-\d+$/.test(n));
}

/**
 * The signals that local mode runs on a server: an SSH session, Linux
 * without a desktop (not WSL), a TLS certificate in the configuration. []
 * on a Mac, Windows (WSL 2) or desktop Linux.
 */
export function serverSignals({ env = process.env, platform = process.platform, cfg = {}, readFile = (f) => fs.readFileSync(f, 'utf8'), readdir = (d) => fs.readdirSync(d) } = {}) {
  const out = [];
  if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) out.push('an SSH session');
  if (platform === 'linux' && !isWsl(env, readFile) && !desktopSession(env, readdir)) out.push('Linux without a desktop');
  if (cfg.tlsCert) out.push('a TLS certificate in the configuration');
  return out;
}

/** The terminal warning for those signals (null: none). */
export function localModeWarning(signals) {
  if (!signals.length) return null;
  const bar = '!'.repeat(72);
  return [
    bar,
    `!! WARNING: local mode has no sign-in, and this looks like a server (${signals.join(', ')}).`,
    '!! Anyone who reaches this port through a proxy, tunnel or port forward could view or',
    '!! change your project files and run terminal commands without signing in.',
    '!! To use WebAiTeX from other devices, turn sign-in on: stop local mode, unset',
    '!! WEBAITEX_MODE=local and run `webaitex serve` without --local; then reach it',
    '!! through an SSH tunnel or an HTTPS reverse proxy.',
    bar,
  ].join('\n');
}
