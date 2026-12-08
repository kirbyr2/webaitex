// The saved servers (servers.json in the app's config directory). Each is
// known by its address: no names, no symbols. A server holds its own records
// (keyed by its id, so editing the address keeps them): the local root, the
// cached server root, Ignore This Version, and for an address on this
// computer whether the app runs it (and from which checkout). One server may
// be the default: opening the app and New Window connect to it.
// Pure, apart from the file it is given (no Electron here).
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { normalizeConnection, buildUrl, defaultPort, isLoopbackHost } = require('./connection');

/** The kind icon of an address: this computer or another one. */
const KIND_ICONS = { local: '🖥', remote: '🌐' };
const kindOf = (address) => (address && isThisComputer(address.host) ? 'local' : 'remote');
/** The addresses Run this server with the app is offered for. */
function isThisComputer(host) {
  const h = String(host || '').replace(/^\[(.*)\]$/, '$1').toLowerCase();
  return h === 'localhost' || h === '::1' || h === '127.0.0.1';
}

/** host:port as the app shows it everywhere: no protocol, no default port, IPv6 in brackets. */
function displayAddress(address) {
  if (!address || !address.host) return '';
  const h = String(address.host).includes(':') ? `[${address.host}]` : address.host;
  return Number(address.port) === defaultPort(address.protocol) ? h : `${h}:${Number(address.port)}`;
}
const originOf = (address) => new URL(buildUrl(address)).origin;
const urlOf = (address) => buildUrl(address);
/** Two addresses that windows, menus and the notice could not tell apart: the same host (any case) and port. */
const sameHostPort = (a, b) => !!a && !!b && String(a.host).toLowerCase() === String(b.host).toLowerCase() && Number(a.port) === Number(b.port);
/** The session partition of a saved server: sign-in, cookies and storage stay apart. */
const partitionOf = (id) => `persist:server-${id}`;

/** The checkout the app looks for first (on Windows: inside the default WSL distribution). */
const DEFAULT_CHECKOUT = '~/.local/share/webaitex';
/** This computer's starting point: Add Server → This computer. */
const THIS_COMPUTER = { protocol: 'http', host: '127.0.0.1', port: 9328 };

/** A server as stored, checked; null when unusable. */
function clean(s) {
  if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !/^[\w-]{4,64}$/.test(s.id)) return null;
  const r = normalizeConnection(s.address || {});
  if (!r.ok) return null;
  const local = isThisComputer(r.connection.host);
  const str = (v) => (typeof v === 'string' && v.length < 4096 ? v : null);
  return {
    id: s.id,
    address: r.connection,
    run: local && s.run === true,
    checkout: local ? str(s.checkout) : null,
    localRoot: str(s.localRoot),
    serverRoot: str(s.serverRoot) && s.serverRoot.startsWith('/') ? s.serverRoot : null,
    rootFetchedAt: Number.isFinite(s.rootFetchedAt) ? s.rootFetchedAt : null,
    ignoredRequired: str(s.ignoredRequired),
  };
}

/**
 * The list in `file`. onChange() after every change. Returns the list's API;
 * every method that changes it returns { ok: true, server? } or { ok: false, field, error, vars }.
 */
function createServerList(file, { onChange = () => {}, newId = () => crypto.randomUUID() } = {}) {
  let data = { servers: [], defaultId: null };
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    const servers = (Array.isArray(j.servers) ? j.servers : []).map(clean).filter(Boolean);
    data = { servers, defaultId: servers.some((s) => s.id === j.defaultId) ? j.defaultId : null };
  } catch { /* none yet */ }

  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, file);
    onChange();
  }
  const find = (id) => data.servers.find((s) => s.id === id) || null;
  const duplicate = (address, except = null) => data.servers.find((s) => s.id !== except && sameHostPort(s.address, address));

  /** Check an address from the form: { ok, connection, url } or { ok: false, field, error, vars }. */
  function check(input, except = null) {
    const r = normalizeConnection(input || {});
    if (!r.ok) return r;
    if (duplicate(r.connection, except)) return { ok: false, field: 'host', error: 'serverDuplicate', vars: { address: displayAddress(r.connection) } };
    return r;
  }

  return {
    file,
    list: () => data.servers.map((s) => ({ ...s })),
    get: (id) => { const s = find(id); return s ? { ...s } : null; },
    get defaultId() { return data.defaultId; },
    check,
    /** A server with this host and port, if saved. */
    byAddress: (address) => { const s = data.servers.find((x) => sameHostPort(x.address, address)); return s ? { ...s } : null; },
    /** Add a server: { address, run?, checkout?, localRoot? }. The first one becomes the default. */
    add(input) {
      const r = check(input && input.address);
      if (!r.ok) return r;
      const s = clean({ ...input, id: newId(), address: r.connection });
      data.servers.push(s);
      if (data.servers.length === 1) data.defaultId = s.id;
      save();
      return { ok: true, server: { ...s } };
    },
    /** Edit a server (its records stay, since they follow its id). */
    update(id, patch) {
      const s = find(id);
      if (!s) return { ok: false, error: 'serverMissing' };
      let address = s.address;
      if (patch && patch.address) {
        const r = check(patch.address, id);
        if (!r.ok) return r;
        address = r.connection;
      }
      const next = clean({ ...s, ...patch, id, address });
      Object.assign(s, next);
      save();
      return { ok: true, server: { ...s } };
    },
    /** Remove a server and its records; removing the default leaves none. */
    remove(id) {
      const before = data.servers.length;
      data.servers = data.servers.filter((s) => s.id !== id);
      if (data.servers.length === before) return { ok: false, error: 'serverMissing' };
      if (data.defaultId === id) data.defaultId = null;
      save();
      return { ok: true };
    },
    /** Set as Default (null: No Default). */
    setDefault(id) {
      if (id !== null && !find(id)) return { ok: false, error: 'serverMissing' };
      data.defaultId = id;
      save();
      return { ok: true };
    },
    /** A new order (by drag): ids in their new order; unknown ids are ignored, missing ones keep their place at the end. */
    reorder(ids) {
      const order = (Array.isArray(ids) ? ids : []).filter((id) => find(id));
      const rest = data.servers.filter((s) => !order.includes(s.id));
      data.servers = [...order.map(find), ...rest];
      save();
      return { ok: true };
    },
  };
}

/**
 * The local root of a server: its own setting, else the server root when that
 * folder exists on this computer (a server here, or one synced to the same path).
 */
function effectiveLocalRoot(server, { exists = fs.existsSync, platform = process.platform } = {}) {
  if (!server) return null;
  if (server.localRoot) return server.localRoot;
  if (server.serverRoot && platform !== 'win32' && exists(server.serverRoot)) return server.serverRoot;
  return null;
}

/** The server's label in lists and menus: its kind icon and address. */
const serverLabel = (server) => `${KIND_ICONS[kindOf(server.address)]} ${displayAddress(server.address)}`;

module.exports = {
  KIND_ICONS, kindOf, isThisComputer, displayAddress, originOf, urlOf, sameHostPort, partitionOf, DEFAULT_CHECKOUT, THIS_COMPUTER,
  createServerList, effectiveLocalRoot, serverLabel, isLoopbackHost,
};
