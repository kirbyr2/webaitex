// Whether the address a browser uses (its Origin, or the page's location)
// matches the Host header the server received. Behind a reverse proxy on a
// port other than 443 (or 80), a proxy that forwards the host name without
// the port (nginx's $host) makes every write request fail the same-origin
// check; this names that case so that the sign-in screen can explain it.
// Used by the server (server/server.js) and the sign-in screen.

const DEFAULT_PORT = { 'http:': '80', 'https:': '443' };

/** { name, port } of a Host header value ("example.org:4443", "[::1]:9328"); port '' when absent. */
export function splitHost(host) {
  const s = String(host || '').trim().toLowerCase();
  const v6 = /^(\[[^\]]*\])(?::(\d*))?$/.exec(s);
  if (v6) return { name: v6[1], port: v6[2] || '' };
  const i = s.lastIndexOf(':');
  if (i > 0 && /^\d*$/.test(s.slice(i + 1))) return { name: s.slice(0, i), port: s.slice(i + 1) };
  return { name: s, port: '' };
}

/**
 * Compare the address the browser uses (`origin`: "https://tex.example.org:4443")
 * with the Host header received. Returns null when they match, else
 * { reason: 'host-port-mismatch' | 'origin-mismatch', origin, host, expected }:
 * host-port-mismatch when only the port is missing from Host.
 * `protocol`: the protocol the server sees ('https:' behind a TLS proxy), or
 * null to compare the hosts only (the sign-in screen does not know it).
 */
export function compareHost({ origin, host, protocol = null }) {
  let o;
  try { o = new URL(origin); } catch { return { reason: 'origin-mismatch', origin: String(origin || ''), host: String(host || ''), expected: '' }; }
  const want = { name: o.hostname.toLowerCase(), port: o.port || DEFAULT_PORT[o.protocol] || '' };
  const got = splitHost(host);
  const gotPort = got.port || DEFAULT_PORT[o.protocol] || '';
  const expected = o.host;
  const out = (reason) => ({ reason, origin: o.origin, host: String(host || ''), expected });
  if (protocol && o.protocol !== protocol) return out('origin-mismatch');
  if (got.name === want.name && gotPort === want.port) return null;
  if (got.name === want.name && !got.port && o.port) return out('host-port-mismatch');
  return out('origin-mismatch');
}
