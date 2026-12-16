// GENERATED from shared/loopback.js by scripts/sync-shared.js (npm run sync-shared): do not edit.
'use strict';

// Which addresses count as this computer (update37): local mode's checks on
// the server, and the desktop app's warning about unencrypted HTTP, follow
// one rule.
//
// Loopback is 127.0.0.0/8, ::1 (and IPv4-mapped 127.x), localhost and
// *.localhost, and a name that meets both of these:
//   - it is listed in this computer's hosts file, pointing to loopback
//     addresses only (the system resolver, which mixes in DNS, doesn't count);
//   - it is an internal name that public DNS never resolves (.internal,
//     .local, .home.arpa, .test).
// Both guard against DNS rebinding: anyone can point a public domain at
// 127.0.0.1, but not an internal name, and only the computer's owner edits
// the hosts file. The caller reads the hosts file (hostsText) at each check,
// so edits apply at once; it is needed for internal names only.
//
// Plain functions, no imports: the desktop app gets a CommonJS copy
// (scripts/sync-shared.js).

/** The suffixes of internal names that public DNS never resolves. */
const INTERNAL_SUFFIXES = ['.internal', '.local', '.home.arpa', '.test'];

/** A host as written in a URL or Host header, without brackets, zone, trailing dot or case. */
function bareHost(host) {
  let h = String(host == null ? '' : host).trim().toLowerCase();
  if (h.startsWith('[') && h.includes(']')) h = h.slice(1, h.indexOf(']'));
  h = h.replace(/%.*$/, '');
  if (h.endsWith('.') && !h.endsWith('..')) h = h.slice(0, -1);
  return h;
}

const v4Parts = (s) => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  return p.every((n) => n <= 255) ? p : null;
};

/** The eight 16-bit groups of an IPv6 address (an IPv4 tail included), or null. */
function v6Groups(s) {
  if (!/^[0-9a-f:.]+$/.test(s) || !s.includes(':')) return null;
  let tail = [];
  let text = s;
  const v4 = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (v4) {
    const p = v4Parts(v4[1]);
    if (!p) return null;
    tail = [(p[0] << 8) | p[1], (p[2] << 8) | p[3]];
    text = s.slice(0, -v4[1].length);
    if (!text.endsWith('::')) text = text.slice(0, -1); // the ':' before the IPv4 part
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const part = (x) => (x === '' ? [] : x.split(':'));
  const head = part(halves[0]);
  const rest = halves.length === 2 ? part(halves[1]) : [];
  if ([...head, ...rest].some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  const fixed = head.length + rest.length + tail.length;
  if (halves.length === 1 && fixed !== 8) return null;
  if (halves.length === 2 && fixed > 7) return null;
  const zeros = new Array(8 - fixed).fill(0);
  return [...head.map((g) => parseInt(g, 16)), ...(halves.length === 2 ? zeros : []), ...rest.map((g) => parseInt(g, 16)), ...tail];
}

/** A literal loopback IP address: 127.0.0.0/8, ::1, or 127.x mapped into IPv6. */
function isLoopbackIp(address) {
  const s = bareHost(address).replace(/^::ffff:(?=\d+\.)/, '');
  const p = v4Parts(s);
  if (p) return p[0] === 127;
  const g = v6Groups(s);
  if (!g) return false;
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true;
  return g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff && g[6] >> 8 === 127;
}

/** A name that public DNS never resolves (oracle.local, box.internal, a.home.arpa, x.test). */
function isInternalName(host) {
  const h = bareHost(host);
  return INTERNAL_SUFFIXES.some((s) => h.endsWith(s) && h.length > s.length && h[h.length - s.length - 1] !== '.');
}

/** name → addresses of a hosts file's text (comments and blank lines skipped). */
function parseHosts(text) {
  const map = new Map();
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) continue;
    const [addr, ...names] = line.split(/\s+/);
    for (const n of names) {
      const k = bareHost(n);
      if (!k) continue;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(addr);
    }
  }
  return map;
}

/**
 * Whether a host (an IP, a name, [IPv6], with or without a trailing dot)
 * addresses this computer. hostsText: the hosts file's text, or a function
 * returning it (read only when an internal name needs it).
 */
function isLoopbackName(host, hostsText = '') {
  const h = bareHost(host);
  if (!h) return false;
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (isLoopbackIp(h)) return true;
  if (!isInternalName(h)) return false;
  const text = typeof hostsText === 'function' ? hostsText() : hostsText;
  const addrs = parseHosts(text).get(h);
  return !!addrs && addrs.length > 0 && addrs.every((a) => isLoopbackIp(a));
}

/**
 * The address a page was opened at, as scheme://host:port (no path or query),
 * from a URL or an origin; null when it isn't an http(s) URL.
 */
function pageAddressOf(value) {
  let u;
  try { u = new URL(String(value || '')); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  return { scheme: u.protocol.slice(0, -1), host: u.hostname, port, text: `${u.protocol}//${u.host}`, origin: u.origin };
}

/** The request header the workbench and the desktop app report the page's address in. */
const PAGE_HEADER = 'X-WebAiTeX-Page';

module.exports = { INTERNAL_SUFFIXES, bareHost, isLoopbackIp, isInternalName, parseHosts, isLoopbackName, pageAddressOf, PAGE_HEADER };
