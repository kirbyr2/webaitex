// The saved servers (servers.json in the app's config directory). Each is
// known by its address and has a kind, chosen when it's added:
//   - This computer ('local'): the server runs here (or in WSL here). One
//     folder: projects are this computer's folders, opened with the system's
//     dialogs; the app may run it (from a checkout).
//   - Another server ('remote'): the server runs elsewhere; its projects are
//     opened in the repository browser. It may have a local root, a synced
//     copy of its root on this computer, used only for links.
// The address never decides the kind (an SSH tunnel is 127.0.0.1 too). A
// server holds its own records (keyed by its id, so editing the address keeps
// them): the cached server root, Ignore This Version, the local root (Another
// server) and whether the app runs it, and from which checkout (This
// computer). One server may be the default: opening the app and New Window
// connect to it. Pure, apart from the file it is given (no Electron here).
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { normalizeConnection, buildUrl, defaultPort, isLoopbackHost } = require('./connection');

const KINDS = ['local', 'remote'];
/** The kind icon: this computer or another one. */
const KIND_ICONS = { local: '🖥', remote: '🌐' };
/** A saved server's kind ('local' or 'remote'). */
const kindOf = (server) => (server && server.kind === 'local' ? 'local' : 'remote');

/** host:port as the app shows it everywhere: no protocol, no default port (of the kind), IPv6 in brackets. */
function displayAddress(address, kind = 'remote') {
  if (!address || !address.host) return '';
  const h = String(address.host).includes(':') ? `[${address.host}]` : address.host;
  return Number(address.port) === defaultPort(address.protocol, kind) ? h : `${h}:${Number(address.port)}`;
}
const originOf = (address) => new URL(buildUrl(address)).origin;
const urlOf = (address) => buildUrl(address);
/** Two addresses that windows, menus and the notice could not tell apart: the same host (any case) and port. */
const sameHostPort = (a, b) => !!a && !!b && String(a.host).toLowerCase() === String(b.host).toLowerCase() && Number(a.port) === Number(b.port);
/** The session partition of a saved server: sign-in, cookies and storage stay apart. */
const partitionOf = (id) => `persist:server-${id}`;

/** The checkout the app looks for first (on Windows: inside the default WSL distribution). */
const DEFAULT_CHECKOUT = '~/.local/share/webaitex';

/** A server as stored, checked; null when unusable. */
function clean(s) {
  if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !/^[\w-]{4,64}$/.test(s.id)) return null;
  const kind = KINDS.includes(s.kind) ? s.kind : null;
  if (!kind) return null;
  const r = normalizeConnection(s.address || {}, kind);
  if (!r.ok) return null;
  const local = kind === 'local';
  const str = (v) => (typeof v === 'string' && v.length < 4096 ? v : null);
  return {
    id: s.id,
    kind,
    address: r.connection,
    run: local && s.run === true,
    checkout: local ? str(s.checkout) : null,
    localRoot: local ? null : str(s.localRoot),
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

  /** Check an address from the form (an empty port: the kind's default): { ok, connection, url } or { ok: false, field, error, vars }. */
  function check(input, except = null, kind = 'remote') {
    const r = normalizeConnection(input || {}, kind);
    if (!r.ok) return r;
    if (duplicate(r.connection, except)) return { ok: false, field: 'host', error: 'serverDuplicate', vars: { address: displayAddress(r.connection, kind) } };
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
    /** Add a server: { kind, address, run?, checkout?, localRoot? }. The first one becomes the default. */
    add(input) {
      const kind = input && KINDS.includes(input.kind) ? input.kind : null;
      if (!kind) return { ok: false, field: 'kind', error: 'serverKindMissing' };
      const r = check(input.address, null, kind);
      if (!r.ok) return r;
      const s = clean({ ...input, id: newId(), kind, address: r.connection });
      data.servers.push(s);
      if (data.servers.length === 1) data.defaultId = s.id;
      save();
      return { ok: true, server: { ...s } };
    },
    /**
     * Edit a server (its records stay, since they follow its id). A new kind:
     * Another server turns off Run with the app; This computer drops the local root.
     */
    update(id, patch) {
      const s = find(id);
      if (!s) return { ok: false, error: 'serverMissing' };
      const kind = patch && KINDS.includes(patch.kind) ? patch.kind : s.kind;
      let address = s.address;
      if (patch && patch.address) {
        const r = check(patch.address, id, kind);
        if (!r.ok) return r;
        address = r.connection;
      }
      const next = clean({ ...s, ...patch, id, kind, address });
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
const serverLabel = (server) => `${KIND_ICONS[kindOf(server)]} ${displayAddress(server.address, kindOf(server))}`;

module.exports = {
  KINDS, KIND_ICONS, kindOf, displayAddress, originOf, urlOf, sameHostPort, partitionOf, DEFAULT_CHECKOUT,
  createServerList, linkRoot, serverLabel, isLoopbackHost,
};
