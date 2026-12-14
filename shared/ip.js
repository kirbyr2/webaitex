// Public IP addresses as reported by the browser (Cloudflare's trace). The
// server and the browser use the same rule: a literal IPv4 or IPv6 address
// that is routable on the public internet. Loopback, private, link-local,
// shared (CGNAT), documentation, multicast and unspecified addresses are
// rejected, so "Unavailable" is shown instead.

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

function publicV4(v) {
  const [a, b, c] = v.split('.').map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // shared address space
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

/** Expand an IPv6 literal to eight 16-bit groups (null when invalid). */
function groups6(v) {
  let s = v.toLowerCase();
  let tail = [];
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (v4) {
    if (!IPV4.test(v4[1])) return null;
    const n = v4[1].split('.').map(Number);
    tail = [(n[0] << 8) | n[1], (n[2] << 8) | n[3]];
    s = s.slice(0, -v4[1].length);
    if (s.endsWith(':') && !s.endsWith('::')) s = s.slice(0, -1);
  }
  const parts = s.split('::');
  if (parts.length > 2) return null;
  const hex = (x) => (x ? x.split(':') : []);
  const head = hex(parts[0]);
  const rest = parts.length === 2 ? hex(parts[1]) : [];
  if ([...head, ...rest].some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  const known = head.length + rest.length + tail.length;
  if (parts.length === 1 && known !== 8) return null;
  if (parts.length === 2 && known > 7) return null;
  const fill = parts.length === 2 ? Array(8 - known).fill(0) : [];
  return [...head.map((g) => parseInt(g, 16)), ...fill, ...rest.map((g) => parseInt(g, 16)), ...tail];
}

function publicV6(v) {
  const g = groups6(v);
  if (!g) return false;
  if (g.every((x) => x === 0)) return false; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return false; // ::1
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) { // IPv4-mapped
    return publicV4(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
  }
  if ((g[0] & 0xfe00) === 0xfc00) return false; // unique local
  if ((g[0] & 0xffc0) === 0xfe80) return false; // link-local
  if ((g[0] & 0xff00) === 0xff00) return false; // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false; // documentation
  return (g[0] & 0xe000) === 0x2000; // global unicast
}

/** The address when it is a valid public IP, else null. */
export function publicIp(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s || s.length > 45) return null;
  if (IPV4.test(s)) return publicV4(s) ? s : null;
  if (s.includes(':') && /^[0-9a-fA-F:.]+$/.test(s)) return publicV6(s) ? s : null;
  return null;
}

// ---------------------------------------------------------------------------
// The two addresses of a visit, shown together on one line (update28): the
// browser-reported outbound IP (Cloudflare) and the request source IP, the
// direct peer the WebAiTeX backend observed (req.socket.remoteAddress, never
// a forwarding header). Both labels, one colon, both addresses in the same
// order separated by " / ", "Unavailable" for a missing one.

/** The labels before the colon. */
export const IP_PAIR_LABEL = 'Browser outbound IP (Cloudflare)/Request source IP';

/** A socket's peer address as shown: IPv4-mapped IPv6 as IPv4, native IPv6 in full, else null. */
export function peerAddress(v) {
  if (typeof v !== 'string' || !v) return null;
  const s = v.trim();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(s);
  if (mapped && IPV4.test(mapped[1])) return mapped[1];
  if (IPV4.test(s)) return s;
  const bare = s.replace(/%[\w.-]+$/, '');
  if (bare.includes(':') && groups6(bare)) return s.slice(0, 64);
  return null;
}

/** "A / B": the outbound and the source address, each or `unavailable`. */
export const ipPairValue = (outbound, source, unavailable = 'Unavailable') => `${outbound || unavailable} / ${source || unavailable}`;

/** The whole line: "Browser outbound IP (Cloudflare)/Request source IP : A / B" (a prefix such as "First visit, " before it). */
export const ipPairLine = (outbound, source, { prefix = '', label = IP_PAIR_LABEL, unavailable = 'Unavailable' } = {}) => `${prefix}${label} : ${ipPairValue(outbound, source, unavailable)}`;
