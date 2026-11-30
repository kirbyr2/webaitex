// The address of a WebAiTeX server: protocol, host and port, and the URL made
// from them (IPv6 addresses in brackets, default ports omitted).
'use strict';

const net = require('node:net');

const DEFAULT_PORTS = { http: 80, https: 443 };

const defaultPort = (protocol) => DEFAULT_PORTS[protocol] || 443;

/** A DNS name: labels of letters, digits and hyphens (Unicode letters allowed; the URL parser converts them). */
function isHostName(s) {
  if (s.length > 253) return false;
  return s.replace(/\.$/, '').split('.').every((label) => /^[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?$/u.test(label));
}

/**
 * Check and normalize { protocol, host, port }. Returns { ok: true, connection, url }
 * or { ok: false, field, error } with error a string key (see i18n.js).
 */
function normalizeConnection(input) {
  const protocol = String((input && input.protocol) || '').toLowerCase();
  if (!(protocol in DEFAULT_PORTS)) return { ok: false, field: 'protocol', error: 'errHostInvalid' };
  let host = String((input && input.host) || '').trim();
  if (!host) return { ok: false, field: 'host', error: 'errHostRequired' };
  // An IPv6 address may be typed with or without brackets.
  const bracketed = /^\[(.*)\]$/.exec(host);
  if (bracketed) host = bracketed[1];
  let kind;
  if (net.isIPv6(host)) kind = 'ipv6';
  else if (bracketed) return { ok: false, field: 'host', error: 'errHostInvalid' };
  else if (net.isIPv4(host)) kind = 'ipv4';
  else if (!/^\d+(\.\d+)*$/.test(host) && isHostName(host)) kind = 'name';
  else return { ok: false, field: 'host', error: 'errHostInvalid' };
  const rawPort = input && input.port;
  const portText = rawPort === undefined || rawPort === null || String(rawPort).trim() === '' ? String(defaultPort(protocol)) : String(rawPort).trim();
  if (!/^\d{1,5}$/.test(portText) || Number(portText) < 1 || Number(portText) > 65535) return { ok: false, field: 'port', error: 'errPortInvalid' };
  const port = Number(portText);
  const connection = { protocol, host: kind === 'ipv6' ? host.toLowerCase() : host, port };
  return { ok: true, connection, url: buildUrl(connection) };
}

/** The server's base URL, e.g. https://example.org/ or http://[2001:db8::1]:9328/. */
function buildUrl({ protocol, host, port }) {
  const h = net.isIPv6(host) ? `[${host}]` : host;
  const p = Number(port) === defaultPort(protocol) ? '' : `:${Number(port)}`;
  // The URL parser normalizes the host (lower case, punycode, compressed IPv6).
  return new URL(`${protocol}://${h}${p}/`).href;
}

/** Whether the host is this computer (no encryption warning needed for HTTP). */
function isLoopbackHost(host) {
  const h = String(host || '').replace(/^\[(.*)\]$/, '$1').toLowerCase();
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || (net.isIPv4(h) && h.startsWith('127.'));
}

module.exports = { DEFAULT_PORTS, defaultPort, normalizeConnection, buildUrl, isLoopbackHost };
