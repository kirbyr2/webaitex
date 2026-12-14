// The saved servers (servers.json in the app's config directory). Each is
// known by its address and has a kind the user chose when adding it
// (update29), which must match the mode its backend reports:
//   - This computer ('local'): a backend in local mode that this app runs on
//     this computer (or in WSL on it). Projects are this computer's folders,
//     opened with the system's dialogs. It may be run with the app, from a
//     checkout. It has no local root.
//   - Another server ('remote'): a server in authenticated mode, anywhere
//     (a VPS, a service on this computer, a tunnel). Its projects are opened
//     in the repository browser. It may have a local root, a synced copy of
//     its root on this computer, used only for links. It is never run with
//     the app.
// The kind is fixed once saved: to change it, remove the server and add it
// again. The address never decides it (an SSH tunnel is 127.0.0.1 too). A
// server holds its own records (keyed by its id, so editing the address keeps
// them): the cached server root, Ignore This Version, the local root (Another
// server) and whether the app runs it, and from which checkout (This
// computer). One server may be the default: opening the app and New Window
// connect to it; the only server left is always the default. Pure, apart from
// the file it is given (no Electron here).
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { normalizeConnection, buildUrl, defaultPort, isLoopbackHost } = require('./connection');

const KINDS = ['local', 'remote'];
/** The kind icon: this computer or another one. */
const KIND_ICONS = { local: '🖥', remote: '🌐' };
/** The modes a server reports (GET /api/auth): local mode, or authenticated mode. */
const MODES = ['local', 'auth'];
/** The mode each kind's backend must report. */
const MODE_OF_KIND = { local: 'local', remote: 'auth' };
/** A saved server's kind ('local' or 'remote'): the one chosen when it was added (an unknown one: Another server). */
const kindOf = (server) => (server && KINDS.includes(server.kind) ? server.kind : 'remote');

/**
 * The mode a backend reported (a checkServer result: { ok, info } or
 * { ok: false, key }) against the kind chosen for it (update29): the message
 * key when they don't match, else null. A local-mode server that refused the
 * request (errLocalMode) is in local mode too; an unreachable one is no mismatch.
 */
function mismatchOf(kind, result) {
  const r = result || {};
  const mode = r.ok ? (r.info && r.info.mode) : r.key === 'errLocalMode' ? 'local' : null;
  if (!MODES.includes(mode) || mode === MODE_OF_KIND[kindOf({ kind })]) return null;
  return mode === 'auth' ? 'kindIsAuth' : 'kindIsLocal';
}

/** host:port as the app shows it everywhere: no protocol, no default port of the protocol, IPv6 in brackets. */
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

/**
 * A server as stored, checked; null when unusable. A kind that isn't one of
 * KINDS is Another server; Run with the app and its checkout belong to This
 * computer only, the local root to Another server only.
 */
function clean(s) {
  if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !/^[\w-]{4,64}$/.test(s.id)) return null;
  const r = normalizeConnection(s.address || {});
  if (!r.ok) return null;
  const str = (v) => (typeof v === 'string' && v.length < 4096 ? v : null);
  const kind = kindOf(s);
  const run = kind === 'local' && s.run === true;
  return {
    id: s.id,
    kind,
    address: r.connection,
    run,
    checkout: run ? str(s.checkout) : null,
    localRoot: kind === 'remote' ? str(s.localRoot) : null,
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

  /** The only server left is the default (update29): opening the app connects to it. */
  const onlyDefault = () => {
    if (data.servers.length !== 1 || data.defaultId === data.servers[0].id) return false;
    data.defaultId = data.servers[0].id;
    return true;
  };

  function write() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  function save() {
    onlyDefault();
    write();
    onChange();
  }
  // A list read with one server and no default: that one, saved.
  if (onlyDefault()) { try { write(); } catch { /* kept in memory */ } }
  const find = (id) => data.servers.find((s) => s.id === id) || null;
  const duplicate = (address, except = null) => data.servers.find((s) => s.id !== except && sameHostPort(s.address, address));

  /** Check an address from the form (an empty port: the protocol's default): { ok, connection, url } or { ok: false, field, error, vars }. */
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
    /** A new server's id, before it is added (a backend run with the app starts under it while it is checked). */
    newId: () => newId(),
    /**
     * Add a server: { id?, kind, address, run?, checkout?, localRoot? }, after
     * the app checked that its backend reports the kind's mode. The first
     * (and the only) one becomes the default.
     */
    add(input) {
      const r = check(input && input.address, null);
      if (!r.ok) return r;
      const id = input && typeof input.id === 'string' && /^[\w-]{4,64}$/.test(input.id) && !find(input.id) ? input.id : newId();
      const s = clean({ ...input, id, address: r.connection });
      data.servers.push(s);
      save();
      return { ok: true, server: { ...s } };
    },
    /** Edit a server (its records stay, since they follow its id). The kind is not changed here. */
    update(id, patch) {
      const s = find(id);
      if (!s) return { ok: false, error: 'serverMissing' };
      let address = s.address;
      if (patch && patch.address) {
        const r = check(patch.address, id);
        if (!r.ok) return r;
        address = r.connection;
      }
      const { kind: _k, id: _i, ...rest } = patch || {};
      Object.assign(s, clean({ ...s, ...rest, id, kind: s.kind, address }));
      save();
      return { ok: true, server: { ...s } };
    },
    /** Remove a server and its records; removing the default leaves none, unless one server is left: that one. */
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
 * The folder on this computer that stands for a server's root, for links
 * (Copy Link, dialogs' starting folder): This computer's is the server root
 * itself (on Windows, a server root under WSL's /mnt/<drive>/ as that drive's
 * path); Another server's is its local root, if set (no default).
 */
function linkRoot(server, { platform = process.platform } = {}) {
  if (!server) return null;
  if (kindOf(server) === 'remote') return server.localRoot || null;
  const root = server.serverRoot;
  if (!root) return null;
  if (platform !== 'win32') return root;
  const m = /^\/mnt\/([a-z])(\/.*)?$/.exec(root);
  return m ? `${m[1].toUpperCase()}:${(m[2] || '\\').replace(/\//g, '\\')}` : null;
}

/** The server's label in lists and menus: its kind icon and address. */
const serverLabel = (server) => `${KIND_ICONS[kindOf(server)]} ${displayAddress(server.address)}`;

module.exports = {
  KINDS, MODES, MODE_OF_KIND, KIND_ICONS, kindOf, mismatchOf, displayAddress, originOf, urlOf, sameHostPort, partitionOf, DEFAULT_CHECKOUT,
  createServerList, linkRoot, serverLabel, isLoopbackHost,
};
