// GENERATED from shared/links.js by scripts/sync-shared.js (npm run sync-shared): do not edit.
'use strict';

// One open target, three ways to write it.
//
// A direct link (https://server/#/papers/algebra//main.tex), a webaitex://
// link (webaitex://host:port/open?repo=…&file=…) and a project entry
// (.webaitex) all name the same thing once their paths are completed: a
// server, a repository as an absolute path on that server, and optionally a
// file relative to the repository:
//
//   { server: { protocol: 'https' | 'http', host, port }, repo, file }
//
// Links store `repo` relative to the server root (web Settings → Root); an
// entry stores it relative to the folder that contains the entry. Only
// programs work with absolute paths: each completes a stored path for its own
// machine, and writes a relative one back. A target outside the root cannot
// be written as a link. (The page's own address names it by its absolute path.)
//
// No imports: the web app, the server and (as a generated CommonJS copy,
// electron/src/shared/links.js, compared by a test) the desktop apps use this
// same file. `npm run sync-shared` regenerates the copy.

const MAX_LINK = 4096;
const MAX_PATH = 2048;
const ENTRY_EXT = '.webaitex';
const MAX_ENTRY_BYTES = 64 * 1024;
const LOOPBACK_NAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

// ---------------------------------------------------------------------------
// Paths (POSIX: the server's paths and the stored relative paths).

/** Normalize a POSIX path: `.` and `..` resolved, repeated and trailing `/` removed ('' for an empty relative path). */
function normalizePosix(p) {
  const s = String(p);
  const abs = s.startsWith('/');
  const out = [];
  for (const part of s.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop();
      else if (!abs) out.push('..');
    } else out.push(part);
  }
  return (abs ? '/' : '') + out.join('/');
}

const isAbsoluteAnywhere = (p) => p.startsWith('/') || p.startsWith('\\') || /^[A-Za-z]:/.test(p);
const badChars = (p) => /[\0\r\n]/.test(p);

/** A repository or file path relative to `root`, or null when it is outside (lexically; the server also resolves symbolic links). */
function relativeTo(root, abs) {
  const r = normalizePosix(root || '/');
  const a = normalizePosix(abs);
  if (a === r) return '.';
  const prefix = r === '/' ? '/' : `${r}/`;
  return a.startsWith(prefix) ? a.slice(prefix.length) : null;
}

/** Complete a stored repository path: absolute as is (normalized), relative against `root`. */
function completeRepo(stored, root) {
  const s = String(stored);
  if (s.startsWith('/')) return normalizePosix(s) || '/';
  return normalizePosix(`${normalizePosix(root || '/')}/${s}`) || '/';
}

// ---------------------------------------------------------------------------
// Servers.

const DEFAULT_PORT = { https: 443, http: 80 };

/** A host name, an IPv4 address or a bracketed IPv6 address; null when invalid. Lower case, IDN as punycode. */
function checkHost(host) {
  const h = String(host || '').trim();
  if (!h || h.length > 255 || /[\s/?#@\\]/.test(h)) return null;
  const v6 = /^\[([0-9a-fA-F:.]+)\]$/.exec(h);
  if (v6) {
    try { const u = new URL(`http://${h}/`); return u.hostname.toLowerCase(); } catch { return null; }
  }
  if (h.includes(':') || h.includes('[') || h.includes(']')) return null;
  let u;
  try { u = new URL(`http://${h}/`); } catch { return null; }
  const name = u.hostname.toLowerCase();
  if (/^\d+(\.\d+)*$/.test(h) && !/^\d+\.\d+\.\d+\.\d+$/.test(name)) return null; // "12" or "1.2" are not addresses here
  if (!/^[a-z0-9.-]+$/.test(name) || name.startsWith('.') || name.includes('..')) return null;
  return name;
}

const isLoopbackHost = (host) => LOOPBACK_NAMES.has(String(host).toLowerCase()) || /^127\.\d+\.\d+\.\d+$/.test(String(host));

/** { protocol, host, port } with a checked host and port; null when invalid. */
function makeServer(protocol, host, port) {
  const p = String(protocol).replace(/:$/, '');
  if (p !== 'https' && p !== 'http') return null;
  const h = checkHost(host);
  if (!h) return null;
  const n = port === undefined || port === null || port === '' ? DEFAULT_PORT[p] : Number(port);
  if (!Number.isInteger(n) || n < 1 || n > 65535) return null;
  return { protocol: p, host: h, port: n };
}

/** The server's origin, as a browser writes it (default ports omitted). */
function serverOrigin(server) {
  const port = server.port === DEFAULT_PORT[server.protocol] ? '' : `:${server.port}`;
  return `${server.protocol}://${server.host}${port}`;
}

/** The same server? (protocol, host and port) */
const sameServer = (a, b) => !!a && !!b && a.protocol === b.protocol && a.host === b.host && Number(a.port) === Number(b.port);

/** A server from an origin or URL ("https://tex.example.org:4443/…"); null when invalid. */
function serverFromUrl(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  return makeServer(u.protocol, u.hostname, u.port || undefined);
}

// ---------------------------------------------------------------------------
// Encoding. Spaces, parentheses, non-ASCII characters and the other
// characters that end a URL in Markdown editors (Obsidian included) are
// percent-encoded; `/` stays readable.

function encodePath(p) {
  return encodeURIComponent(p).replace(/%2F/gi, '/').replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function query(target, extra = '') {
  const parts = [`repo=${encodePath(target.repoRel)}`];
  if (target.file) parts.push(`file=${encodePath(target.file)}`);
  if (extra) parts.push(extra);
  return parts.join('&');
}

// ---------------------------------------------------------------------------
// Parsing links. Every parser returns { ok: true, server, repo, file } with
// `repo` as written (relative, or absolute for a repository outside the root) and `file`
// relative to the repository ('' when absent), or { ok: false, reason }:
//   not-a-link        not a WebAiTeX link (another site, or a page that is not a direct link)
//   share-link        a share link (/s/…): a capability to read one file, not a location
//   too-long          over MAX_LINK characters, or a path over MAX_PATH
//   bad-host          an invalid host
//   bad-port          an invalid port
//   unknown-action    a webaitex:// link whose action is not "open"
//   unknown-parameter a parameter other than repo, file (and tls)
//   no-repo           no repository named (webaitex:// links)
//   bad-repo          an invalid repository path
//   bad-file          an absolute or invalid file path, or one leaving the repository

const fail = (reason, extra = {}) => ({ ok: false, reason, ...extra });

function checkPaths(params, allowed) {
  for (const k of params.keys()) if (!allowed.includes(k)) return fail('unknown-parameter', { parameter: k });
  for (const k of allowed) if (params.getAll(k).length > 1) return fail('unknown-parameter', { parameter: k });
  const repoRaw = params.get('repo');
  const fileRaw = params.get('file') || '';
  if (repoRaw === null || !repoRaw.trim()) return fail('no-repo', fileRaw ? { file: fileRaw } : {});
  if (repoRaw.length > MAX_PATH || fileRaw.length > MAX_PATH) return fail('too-long');
  const r = repoRaw.trim().replace(/\\/g, '/');
  if (badChars(r) || /^[A-Za-z]:/.test(r)) return fail('bad-repo');
  const repo = r.startsWith('/') ? (normalizePosix(r) || '/') : (normalizePosix(r) || '.');
  let file = '';
  if (fileRaw) {
    const f = fileRaw.replace(/\\/g, '/');
    // (a:L12 is a name here, C:/x a path of Windows)
    if (f.startsWith('/') || /^[A-Za-z]:(\/|$)/.test(f) || badChars(f)) return fail('bad-file');
    file = normalizePosix(f);
    if (!file || file === '.' || file === '..' || file.startsWith('../')) return fail('bad-file');
  }
  return { ok: true, repo, file };
}

// ---------------------------------------------------------------------------
// Addresses: what follows # in the page's address and in a direct link.
//
//   #/papers/algebra                        a repository, relative to the root
//   #/papers/algebra//sections/intro.tex    a file or folder in it
//   …//main.tex:L128   :L214-218   :L128:24   a line, lines, a line's column (from 1)
//   …//main.pdf:P12                         a page
//   #//srv/papers/algebra//main.tex         a repository outside the root
//   #/.//main.tex                           the root itself
//
// `//` is unambiguous: repositories nest to any depth, but no path has an
// empty part. Names are percent-encoded (encodePath, which leaves only `/`),
// and the separators and the :L / :P ending are read before decoding, so a
// file called a:L12 stays one (a%3AL12). Only the form is read here: whether
// the paths exist, and whether they may be opened, is the server's to say.

const PLACE = /:(?:L(\d{1,9})(?:-(\d{1,9})|:(\d{1,9}))?|P(\d{1,9}))$/;

/** A line, lines, a column or a page, as an address ends with it: { line, endLine, column } or { page }. */
function writePlace(place) {
  if (!place) return '';
  if (place.page) return `:P${place.page}`;
  if (!place.line) return '';
  if (place.endLine && place.endLine !== place.line) return `:L${place.line}-${place.endLine}`;
  return `:L${place.line}${place.column ? `:${place.column}` : ''}`;
}

/** The address of `repo` (as links store it: relative to the root, or absolute outside it), a file in it and a place in that. */
function writeAddress({ repo, file = '', place = null }) {
  return `#/${encodePath(repo)}${file ? `//${encodePath(file)}${writePlace(place)}` : ''}`;
}

/**
 * Read an address: { ok: true, repo, file, place }, with repo '' for the
 * repository list (`#/`), or { ok: false, reason }. null: not an address (a
 * fragment that doesn't start with #/, or none).
 */
function parseAddress(hash) {
  const s = String(hash || '');
  if (!s.startsWith('#/')) return null;
  if (s.length > MAX_LINK) return fail('too-long');
  let rest = s.slice(2);
  if (!rest) return { ok: true, repo: '', file: '', place: null };
  const outside = rest.startsWith('/'); // (its absolute path)
  if (outside) rest = rest.slice(1);
  const at = rest.indexOf('//');
  let repo;
  try { repo = decodeURIComponent(at < 0 ? rest : rest.slice(0, at)); } catch { return fail('bad-repo'); }
  if (badChars(repo)) return fail('bad-repo');
  if (repo.length > MAX_PATH) return fail('too-long');
  repo = outside ? normalizePosix(`/${repo}`) || '/' : normalizePosix(repo.replace(/^\/+/, '')) || '.';
  let raw = at < 0 ? '' : rest.slice(at + 2);
  let place = null;
  const m = PLACE.exec(raw);
  if (m) {
    raw = raw.slice(0, m.index);
    const n = m.slice(1).map((x) => (x === undefined ? 0 : Math.max(1, Number(x))));
    place = n[3] ? { page: n[3] } : n[1] && n[1] !== n[0] ? { line: Math.min(n[0], n[1]), endLine: Math.max(n[0], n[1]) } : { line: n[0], ...(n[2] ? { column: n[2] } : {}) };
  }
  if (!raw) return { ok: true, repo, file: '', place: null };
  let file;
  try { file = decodeURIComponent(raw); } catch { return fail('bad-file'); }
  if (badChars(file) || file.startsWith('/')) return fail('bad-file');
  if (file.length > MAX_PATH) return fail('too-long');
  file = normalizePosix(file);
  if (!file || file === '..' || file.startsWith('../')) return fail('bad-file');
  return { ok: true, repo, file, place };
}

/** A direct link: https://server/ and an address. */
function parseDirectLink(text) {
  const s = String(text || '').trim();
  if (s.length > MAX_LINK) return fail('too-long');
  let u;
  try { u = new URL(s); } catch { return fail('not-a-link'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return fail('not-a-link');
  if (/^\/s\/[0-9a-fA-F-]{36}\/?$/.test(u.pathname)) return fail('share-link');
  if (u.pathname !== '/' || u.search || u.username || u.password) return fail('not-a-link');
  const a = parseAddress(u.hash);
  if (!a || a.repo === '') return fail('not-a-link');
  const server = makeServer(u.protocol, u.hostname, u.port || undefined);
  if (!server) return fail('bad-host');
  return { ...a, server };
}

/** The server of an address that names nothing else (https://server/, its repository list); null for any other text. */
function parseServerAddress(text) {
  let u;
  try { u = new URL(String(text || '').trim()); } catch { return null; }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.pathname !== '/' || u.search || u.username || u.password || (u.hash && u.hash !== '#/')) return null;
  return makeServer(u.protocol, u.hostname, u.port || undefined);
}

/** A webaitex:// link: webaitex://host:port/open?repo=…&file=…[&tls=1] */
function parseWebaitexLink(text) {
  const s = String(text || '').trim();
  if (s.length > MAX_LINK) return fail('too-long');
  const m = /^webaitex:\/\/(\[[^\]]*\]|[^/:?#]*)(?::([^/?#]*))?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i.exec(s);
  if (!m) return fail(/^webaitex:/i.test(s) ? 'bad-host' : 'not-a-link');
  const [, rawHost, rawPort, rawPath = '', rawQuery = ''] = m;
  let hostText;
  try { hostText = decodeURIComponent(rawHost); } catch { return fail('bad-host'); }
  if (!checkHost(hostText)) return fail('bad-host');
  if (rawPort !== undefined && !/^\d{1,5}$/.test(rawPort)) return fail('bad-port');
  const port = rawPort === undefined ? 443 : Number(rawPort);
  if (port < 1 || port > 65535) return fail('bad-port');
  if (rawPath.replace(/\/+$/, '') !== '/open') return fail('unknown-action', { action: rawPath.replace(/^\/+|\/+$/g, '') });
  // A literal + stays a + (writers encode it as %2B).
  const params = new URLSearchParams(rawQuery.replace(/^\?/, '').replace(/\+/g, '%2B'));
  const tls = params.get('tls');
  if (tls !== null && tls !== '1') return fail('unknown-parameter', { parameter: 'tls' });
  const host = checkHost(hostText);
  const loop = isLoopbackHost(host);
  const server = makeServer(loop && tls !== '1' ? 'http' : 'https', host, port);
  if (!server) return fail('bad-host');
  params.delete('tls');
  const p = checkPaths(params, ['repo', 'file']);
  return p.ok ? { ok: true, server, repo: p.repo, file: p.file } : { ...p, server };
}

/** Either form (what File → Open Link… and a dropped link accept). */
function parseLink(text) {
  const s = String(text || '').trim();
  if (/^webaitex:/i.test(s)) return parseWebaitexLink(s);
  return parseDirectLink(s);
}

// ---------------------------------------------------------------------------
// Writing links. `target`: { server, repo (absolute on the server), file },
// for a direct link also a `place` in the file; `root`: the server root.
// Returns null when the repository is outside the root (`rel` may be given
// instead, from the server's check that resolves symbolic links).

function withRel(target, root) {
  const repoRel = target.rel !== undefined && target.rel !== null ? target.rel : relativeTo(root, target.repo);
  return repoRel === null ? null : { ...target, repoRel };
}

function writeDirectLink(target, root) {
  const t = withRel(target, root);
  return t && `${serverOrigin(t.server)}/${writeAddress({ repo: t.repoRel, file: t.file, place: t.place })}`;
}

function writeWebaitexLink(target, root) {
  const t = withRel(target, root);
  if (!t) return null;
  const loop = isLoopbackHost(t.server.host);
  const tls = loop && t.server.protocol === 'https' ? 'tls=1' : '';
  return `webaitex://${t.server.host}:${t.server.port}/open?${query(t, tls)}`;
}

/** The other form of a link (no root needed), without a line or page, which only direct links have. */
function convertLink(text) {
  const p = parseLink(text);
  if (!p.ok) return p;
  const target = { server: p.server, repo: p.repo, file: p.file, rel: p.repo.startsWith('/') ? null : p.repo };
  if (target.rel === null) {
    // A repository outside the root (absolute): written back as it is (both forms accept an absolute repo).
    const loop = isLoopbackHost(p.server.host);
    return /^webaitex:/i.test(String(text).trim())
      ? { ok: true, link: `${serverOrigin(p.server)}/${writeAddress({ repo: p.repo, file: p.file })}` }
      : { ok: true, link: `webaitex://${p.server.host}:${p.server.port}/open?${query({ repoRel: p.repo, file: p.file }, loop && p.server.protocol === 'https' ? 'tls=1' : '')}` };
  }
  return { ok: true, link: /^webaitex:/i.test(String(text).trim()) ? writeDirectLink(target, '/') : writeWebaitexLink(target, '/') };
}

/** A Markdown link with a percent-encoded URL: [main.tex](webaitex://…). */
function markdownLink(label, url) {
  const text = String(label).replace(/([\\[\]])/g, '\\$1');
  return `[${text}](${url})`;
}

// ---------------------------------------------------------------------------
// Project entries (.webaitex): an empty file opens the folder that contains
// it; otherwise JSON {"repository": "..", "open": "Algebra/main.tex"} with
// `repository` relative to that folder and `open` relative to the repository.

const isEntryName = (name) => typeof name === 'string' && name.toLowerCase().endsWith(ENTRY_EXT);

/** A relative path from an entry, with / separators; null when it is not a usable relative path. */
function entryRelative(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/\\/g, '/');
  if (!s) return '.';
  if (isAbsoluteAnywhere(s) || s.includes('\0')) return null;
  return normalizePosix(s) || '.';
}

const ENTRY_MESSAGES = {
  'invalid-json': 'The entry is neither empty nor valid JSON.',
  'not-object': 'The entry must be empty or a JSON object.',
  'open-without-repository': 'The entry names a document ("open") but no "repository".',
  'invalid-repository': '"repository" must be a relative path.',
  'invalid-open': '"open" must be a relative path to a file.',
};

/** { ok: true, empty, repository, open } or { ok: false, reason, message }. */
function parseEntry(text) {
  const s = String(text == null ? '' : text).replace(/^﻿/, '');
  const bad = (reason) => ({ ok: false, reason, message: ENTRY_MESSAGES[reason] });
  if (!s.trim()) return { ok: true, empty: true, repository: null, open: null };
  let j;
  try { j = JSON.parse(s); } catch { return bad('invalid-json'); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return bad('not-object');
  const hasRepo = j.repository !== undefined && j.repository !== null;
  const hasOpen = j.open !== undefined && j.open !== null && j.open !== '';
  if (hasOpen && !hasRepo) return bad('open-without-repository');
  const repository = hasRepo ? entryRelative(j.repository) : '.';
  if (repository === null) return bad('invalid-repository');
  let open = null;
  if (hasOpen) {
    open = entryRelative(j.open);
    if (open === null || open === '.') return bad('invalid-open');
  }
  return { ok: true, empty: false, repository, open };
}

/** Whether a repository-relative path stays inside the repository (lexically). */
const insideRepo = (rel) => rel !== '..' && !rel.startsWith('../');

/**
 * The repository and file an entry names, completed against the folder that
 * contains it. `join(dir, rel)` makes a path of this computer (path.resolve
 * of its platform). { repo, file, fileError: 'outside' | null }.
 */
function entryTarget(entryDir, parsed, join) {
  const repo = join(entryDir, parsed.empty ? '.' : parsed.repository);
  if (!parsed.open) return { repo, file: null, fileError: null };
  return { repo, file: parsed.open, fileError: insideRepo(parsed.open) ? null : 'outside' };
}

/**
 * The contents of an entry saved in `dir` for repository `repo` and an
 * optional repository-relative file (POSIX paths): empty for the repository
 * itself saved at its root, else JSON with `repository` relative to `dir`.
 */
function entryContent(dir, repo, file = null) {
  const d = normalizePosix(dir);
  const r = normalizePosix(repo);
  const ds = d.split('/').filter(Boolean);
  const rs = r.split('/').filter(Boolean);
  let i = 0;
  while (i < ds.length && i < rs.length && ds[i] === rs[i]) i++;
  const repository = [...ds.slice(i).map(() => '..'), ...rs.slice(i)].join('/') || '.';
  if (!file && repository === '.') return { content: '', repository: null, open: null };
  const obj = file ? { repository, open: file } : { repository };
  return { content: `${JSON.stringify(obj)}\n`, repository, open: file || null };
}

module.exports = { MAX_LINK, MAX_PATH, ENTRY_EXT, MAX_ENTRY_BYTES, normalizePosix, relativeTo, completeRepo, checkHost, isLoopbackHost, makeServer, serverOrigin, sameServer, serverFromUrl, encodePath, writePlace, writeAddress, parseAddress, parseDirectLink, parseServerAddress, parseWebaitexLink, parseLink, writeDirectLink, writeWebaitexLink, convertLink, markdownLink, isEntryName, entryRelative, parseEntry, insideRepo, entryTarget, entryContent };
