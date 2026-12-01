// HTTP and WebSocket server.
import { validActivityLayout } from '../shared/activity.js';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import zlib from 'node:zlib';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import * as auth from './auth.js';
import * as passkeys from './passkeys.js';
import { loadConfig, saveConfig, fileBrowserRoot, addRecentRepository, CONFIG_DIR, DEFAULTS } from './config.js';
import { isSingleEmoji } from '../shared/emoji.js';
import * as files from './files.js';
import { HttpError, assertRepo, repoPath, relPath, canWrite, LOCAL_DIR } from './files.js';
import { findRoot, listPapers, synctexForward, synctexReverse, paperSourceFiles, toRepoRelOrAbs, resetTexInstallRoot } from './papers.js';
import { texStatus, checkTexBinDir } from './texenv.js';
import { getRepoContext, allContexts } from './repos.js';
import * as git from './git.js';
import { searchRepo, searchFiles, applyReplacements, makeMatcher } from './search.js';
import { agents } from './agents/index.js';
import { sandboxStatus, removeSessionTempDirsSync, sweepOrphanTempDirs } from './sandbox.js';
import { attachTerminal, closeTerminals, terminalDirectory } from './terminal.js';
import { temDir, alignRows } from './review.js';
import { ENCODINGS, normalizeEncoding, newTexContent } from './encoding.js';
import { paperCompletions, mathPreview, resolveGraphic } from './texassist.js';
import { conversationMeta, setConversationMeta } from './conversations.js';
import * as notify from './notify.js';
import { watchAgents } from './notify-agents.js';
import { startMarkdownRound, endMarkdownRound, markdownChange, markdownSources } from './mdrounds.js';
import { refPreview, linePreview } from './texrefpreview.js';
import { lockOwner, releaseLock } from './codexlock.js';
import * as fsops from './fsops.js';
import * as shares from './shares.js';
import * as entries from './entries.js';
import { holdIndex, releaseIndex } from './fileindex.js';
import { codexServer } from './agents/codex.js';
import { localDir, openWorkspace, readWorkspace, writeWorkspace, afterSave, saveAttachment, copyRepoImage, attachmentPath, draftMessage, workspaceDir } from './draftstore.js';
import { publicIp } from '../shared/ip.js';
import { localDenial, isLoopbackHost } from './localmode.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

// 'auth' (browser sign-in, for remote use) or 'local' (no sign-in, this computer only); set by startServer.
let MODE = 'auth';
const LOCAL = () => MODE === 'local';
// Routes of the sign-in flow, which local mode does not have.
const SIGN_IN_ROUTES = new Set(['/api/login/request', '/api/login/status', '/api/login', '/api/session/verify/start', '/api/session/verify', '/api/logout',
  '/api/passkey/status', '/api/passkey/login/options', '/api/passkey/login']);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8', '.tex': 'text/plain; charset=utf-8', '.bib': 'text/plain; charset=utf-8',
  '.map': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.bcmap': 'application/octet-stream', '.ico': 'image/x-icon',
  '.wasm': 'application/wasm', '.djvu': 'image/vnd.djvu', '.djv': 'image/vnd.djvu',
};

// ---------------------------------------------------------------------------
// Helpers.

function trustsPeer(req) {
  // Only the configured reverse proxies (by default the same host) may
  // supply forwarding headers; anything else could be spoofed by a client.
  const cfg = loadConfig();
  const peer = req.socket.remoteAddress?.replace(/^::ffff:/, '');
  const trusted = Array.isArray(cfg.trustedProxies) ? cfg.trustedProxies : ['127.0.0.1', '::1'];
  return !!cfg.trustProxy && trusted.includes(peer);
}

function clientIp(req) {
  if (trustsPeer(req)) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',').at(-1).trim();
    if (net.isIP(forwarded)) return forwarded;
  }
  return req.socket.remoteAddress;
}

function isHttps(req) {
  return !!req.socket.encrypted || (trustsPeer(req) && req.headers['x-forwarded-proto'] === 'https');
}

function secureCookie(req) {
  const v = loadConfig().cookieSecure;
  return isHttps(req) || v === true || v === 'true';
}

/** The best encoding the client accepts among Brotli and gzip (null: none). */
function acceptedEncoding(req) {
  const a = String((req && req.headers['accept-encoding']) || '');
  if (/\bbr\b/.test(a)) return 'br';
  if (/\bgzip\b/.test(a)) return 'gzip';
  return null;
}

function send(res, status, body, headers = {}) {
  let data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  const extra = {};
  // Larger JSON and text answers are compressed (search results, trees, histories).
  const enc = data.length > 2048 ? acceptedEncoding(res.req) : null;
  if (enc) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    data = enc === 'br'
      ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } })
      : zlib.gzipSync(buf, { level: 5 });
    extra['Content-Encoding'] = enc;
    extra.Vary = 'Accept-Encoding';
  }
  res.writeHead(status, {
    'Content-Type': typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json',
    'Cache-Control': 'no-store',
    ...extra,
    ...headers,
  });
  res.end(data);
}

async function readBody(req, limit = 64 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new HttpError(413, 'Request too large');
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new HttpError(400, 'Invalid JSON'); }
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const o = new URL(origin);
    return o.host === req.headers.host && o.protocol === (isHttps(req) ? 'https:' : 'http:');
  } catch { return false; }
}

async function streamFile(req, res, abs, { contentType, download = false } = {}) {
  let st;
  try { st = await fsp.stat(abs); } catch { throw new HttpError(404, 'File not found'); }
  if (!st.isFile()) throw new HttpError(400, 'Not a file');
  const type = contentType || MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream';
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Last-Modified': st.mtime.toUTCString(), 'X-Content-Type-Options': 'nosniff' };
  if (download) {
    // The original file name, including non-ASCII names (RFC 6266 / 5987).
    const name = path.basename(abs);
    const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    headers['Content-Disposition'] = `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
  }
  const range = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
  if (range) {
    let start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
    if (!range[1]) end = st.size - 1;
    if (start >= st.size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); res.end(); return; }
    end = Math.min(end, st.size - 1);
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    fs.createReadStream(abs, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(abs).pipe(res);
}

function settingsView() {
  const c = loadConfig();
  const keys = Object.keys(DEFAULTS);
  const out = {};
  for (const k of keys) out[k] = c[k];
  return out;
}

const EDITABLE_SETTINGS = new Set(['activityIcons', 'swapPanels', 'swapSplit', 'language', 'fileBrowserRoot', 'autoBuild', 'reviewMode', 'texmfHome', 'bibInputs', 'texBinDir', 'sessionDays', 'theme', 'cookieSecure', 'host', 'port', 'trustProxy', 'agentDefaults',
  'predictNext', 'readerDefaults', 'editorDefaults', 'gitignoreTemplate', 'latexmkrcTemplate', 'newTexDefaults', 'mdEncoding', 'gestures', 'keyBindings',
  'reverseTrackpadTabs', 'reverseWheelTabs', 'userEmoji']);

const plainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** Validate (and merge into the saved values) the nested preference groups. */
function checkPreferences(patch) {
  const cur = loadConfig();
  if ('predictNext' in patch) {
    const v = patch.predictNext;
    if (!plainObject(v) || !Object.entries(v).every(([k, x]) => ['codex', 'claude'].includes(k) && typeof x === 'boolean')) throw new HttpError(400, 'Invalid prediction setting');
    patch.predictNext = { ...cur.predictNext, ...v };
  }
  if ('readerDefaults' in patch) {
    const v = patch.readerDefaults;
    const ok = plainObject(v) && Object.entries(v).every(([k, x]) => {
      if (k === 'pdfZoom') return ['fit-width', 'fit-page'].includes(x);
      if (k === 'mdZoom') return typeof x === 'number' && x >= 0.5 && x <= 3;
      return ['showLineNumbers', 'wordWrap', 'showStatusBar', 'syncScroll', 'showPdfNav'].includes(k) && typeof x === 'boolean';
    });
    if (!ok) throw new HttpError(400, 'Invalid reader defaults');
    patch.readerDefaults = { ...cur.readerDefaults, ...v };
  }
  if ('editorDefaults' in patch) {
    const v = patch.editorDefaults;
    const ok = plainObject(v) && Object.entries(v).every(([k, x]) => (k === 'fontSize' ? Number.isInteger(x) && x >= 8 && x <= 40
      : k === 'tabWidth' ? Number.isInteger(x) && x >= 1 && x <= 16 : k === 'indentWithTabs' && typeof x === 'boolean'));
    if (!ok) throw new HttpError(400, 'Invalid editor defaults');
    patch.editorDefaults = { ...cur.editorDefaults, ...v };
  }
  for (const k of ['gitignoreTemplate', 'latexmkrcTemplate']) {
    if (k in patch && (typeof patch[k] !== 'string' || patch[k].length > 200000)) throw new HttpError(400, 'Invalid template');
  }
  if ('newTexDefaults' in patch) {
    const v = patch.newTexDefaults;
    const ok = plainObject(v) && Object.entries(v).every(([k, x]) => (k === 'encoding' ? !!normalizeEncoding(x) : k === 'engine' && ['project', 'pdflatex', 'xelatex', 'lualatex'].includes(x)));
    if (!ok) throw new HttpError(400, 'Invalid new TeX file defaults');
    patch.newTexDefaults = { ...cur.newTexDefaults, ...v, ...(v.encoding ? { encoding: normalizeEncoding(v.encoding) } : {}) };
  }
  if ('mdEncoding' in patch) {
    if (!normalizeEncoding(patch.mdEncoding)) throw new HttpError(400, 'Unsupported encoding');
    patch.mdEncoding = normalizeEncoding(patch.mdEncoding);
  }
  if ('gestures' in patch) {
    const v = patch.gestures;
    const binding = (b) => b === null || (plainObject(b) && Object.entries(b).every(([k, x]) => (['mouse', 'key'].includes(k) && (x === null || (typeof x === 'string' && x.length < 40)))
      || (['shiftClick', 'dblClick'].includes(k) && typeof x === 'boolean')));
    if (!plainObject(v) || ('enabled' in v && typeof v.enabled !== 'boolean') || ('bindings' in v && !(plainObject(v.bindings) && Object.values(v.bindings).every(binding)))) throw new HttpError(400, 'Invalid gesture settings');
    patch.gestures = { ...cur.gestures, ...v };
  }
  if ('keyBindings' in patch) {
    const v = patch.keyBindings;
    if (!plainObject(v) || !Object.values(v).every((x) => x === null || (typeof x === 'string' && x.length < 40))) throw new HttpError(400, 'Invalid keyboard shortcuts');
  }
  for (const k of ['reverseTrackpadTabs', 'reverseWheelTabs']) if (k in patch && typeof patch[k] !== 'boolean') throw new HttpError(400, 'Invalid tab-switching direction');
  if ('userEmoji' in patch) {
    if (patch.userEmoji === null) patch.userEmoji = DEFAULTS.userEmoji;
    else if (!isSingleEmoji(patch.userEmoji)) throw new HttpError(400, 'Paste a single emoji');
  }
}

function validAgentDefaults(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const value = (x) => x === null || (typeof x === 'string' && x.length > 0 && x.length < 200);
  return Object.entries(v).every(([agent, d]) => ['codex', 'claude'].includes(agent) && d && typeof d === 'object'
    && Object.entries(d).every(([k, x]) => (k === 'at' ? x == null || Number.isFinite(x) : ['model', 'effort', 'speed'].includes(k) && value(x))));
}

// ---------------------------------------------------------------------------
// Routes.

const routes = [];
function route(method, pattern, handler, { public: isPublic = false, rawBody = false } = {}) {
  routes.push({ method, pattern, handler, isPublic, rawBody });
}

const q = (url, k) => url.searchParams.get(k);
const repoOf = (v) => assertRepo(v);

route('GET', '/api/auth', async ({ session, req }) => {
  if (LOCAL()) return { mode: 'local', authenticated: true, verify: false, sessionId: session.id, version: VERSION, language: loadConfig().language };
  const stale = !session && auth.lookupAny(auth.parseCookies(req.headers.cookie)[auth.COOKIE_NAME]);
  return { mode: 'auth', authenticated: !!session, verify: !!stale, sessionId: session ? session.id : null, version: VERSION, language: loadConfig().language };
}, { public: true });

/** A login event (sign-in or restoration) for the notification channels; never blocks the login. */
function loginEvent(s, req, method) {
  notify.deliver('loginLog', {
    at: Date.now(), method, device: auth.describeUserAgent(req.headers['user-agent']), firstIp: s.browserIp || null, currentIp: s.currentIp || null, sessionRecord: s.id,
  }).catch((e) => console.error('notify', e));
}
/** The browser-reported public outbound IP in a request body (null unless valid and public). */
const reportedIp = (body) => (body && Object.prototype.hasOwnProperty.call(body, 'browserIp') ? publicIp(body.browserIp) : undefined);

function setSessionCookie(req, res, token, s, extra = []) {
  res.setHeader('Set-Cookie', [auth.sessionCookie(token, { secure: secureCookie(req), maxAgeSec: Math.round((s.expiresAt - Date.now()) / 1000) }), ...extra]);
}

// Opening or refreshing the workbench (once per page load). A valid cookie
// whose last visit is at most 30 days old restores access and renews the
// session and the cookie together; an older one must verify first.
route('POST', '/api/session/visit', async ({ req, res, body, session }) => {
  if (LOCAL()) return { mode: 'local', version: VERSION, language: loadConfig().language, authenticated: true, sessionId: session.id };
  const token = auth.parseCookies(req.headers.cookie)[auth.COOKIE_NAME];
  const s = auth.lookupAny(token);
  const base = { mode: 'auth', version: VERSION, language: loadConfig().language };
  if (!s) return { ...base, authenticated: false };
  if (auth.needsVerification(s)) return { ...base, authenticated: false, verify: { channels: notify.codeChannels(), lastVisit: auth.lastVisitOf(s) } };
  const r = auth.restoreVisit(s, clientIp(req), reportedIp(body));
  setSessionCookie(req, res, token, s);
  if (r.event) loginEvent(s, req, 'Session restored');
  return { ...base, authenticated: true, sessionId: s.id, expiresAt: s.expiresAt };
}, { public: true });

function staleSession(req) {
  const s = auth.lookupAny(auth.parseCookies(req.headers.cookie)[auth.COOKIE_NAME]);
  if (!s || !auth.needsVerification(s)) throw new HttpError(400, 'No sign-in waits for verification in this browser.');
  return s;
}

route('POST', '/api/session/verify/start', async ({ req, body }) => {
  const ip = clientIp(req);
  if (auth.rateLimited(ip, 'start')) throw new HttpError(429, 'Too many requests. Try again in a minute.');
  const s = staleSession(req);
  const channels = notify.codeChannels();
  if (!channels.length) throw new HttpError(400, 'No code delivery channel is selected. Use the SSH approval below.');
  const v = auth.startVerification(s);
  const r = await notify.deliver('loginCode', {
    code: v.code, minutes: Math.round(auth.VERIFY_CODE_TTL_MS / 60000), ip: reportedIp(body), device: auth.describeUserAgent(req.headers['user-agent']),
  }, { channels });
  const results = r.results || {};
  const sent = channels.filter((c) => results[c] && results[c].ok);
  return { requestId: v.requestId, expiresAt: v.expiresAt, channels, sent, errors: Object.fromEntries(channels.filter((c) => !sent.includes(c)).map((c) => [c, (results[c] || {}).message || 'Not sent'])) };
}, { public: true });

route('POST', '/api/session/verify', async ({ req, res, body }) => {
  const ip = clientIp(req);
  if (auth.rateLimited(ip, 'redeem')) throw new HttpError(429, 'Too many attempts. Wait a minute and try again.');
  const s = staleSession(req);
  const r = auth.redeemVerification(s, body?.requestId, typeof body?.code === 'string' ? body.code : '');
  if (r !== 'ok') {
    const msg = r === 'invalid' ? 'Wrong code. Check it and try again.' : r === 'locked' ? 'Too many wrong codes. Request a new code or use SSH.' : 'This code expired or was already used. Request a new code or use SSH.';
    throw new HttpError(401, msg, { state: r });
  }
  const token = auth.parseCookies(req.headers.cookie)[auth.COOKIE_NAME];
  auth.restoreVisit(s, ip, reportedIp(body));
  s.activity[0] = { ...s.activity[0], what: 'Verified with a code' };
  s.freshSignIn = true; // the page load that follows reports nothing new
  setSessionCookie(req, res, token, s);
  loginEvent(s, req, 'Verification code');
  return { ok: true, sessionId: s.id };
}, { public: true });

route('POST', '/api/login/request', async ({ req, res, body }) => {
  const ip = clientIp(req);
  if (auth.rateLimited(ip, 'start')) throw new HttpError(429, 'Too many sign-in requests. Try again in a minute.');
  const previous = auth.parseCookies(req.headers.cookie)[auth.REQUEST_COOKIE];
  // The browser's own view of its outbound address (from Cloudflare's trace
  // endpoint). It is reported by the browser, so it is only shown, never trusted.
  const browserIp = reportedIp(body);
  const r = auth.startLogin({ ip, userAgent: req.headers['user-agent'], browserIp }, previous);
  res.setHeader('Set-Cookie', auth.sessionCookie(r.binding, {
    name: auth.REQUEST_COOKIE, secure: secureCookie(req), maxAgeSec: auth.REQUEST_TTL_MS / 1000,
  }));
  return { requestId: r.id, expiresAt: r.expiresAt };
}, { public: true });

route('GET', '/api/login/status', async ({ req, url }) => {
  const binding = auth.parseCookies(req.headers.cookie)[auth.REQUEST_COOKIE];
  return { state: auth.loginState(q(url, 'requestId'), binding) };
}, { public: true });

route('POST', '/api/login', async ({ req, res, body }) => {
  const ip = clientIp(req);
  if (auth.rateLimited(ip, 'redeem')) throw new HttpError(429, 'Too many attempts. Wait a minute and try again.');
  const binding = auth.parseCookies(req.headers.cookie)[auth.REQUEST_COOKIE];
  const r = auth.redeemLogin(body?.requestId, body?.code, binding);
  if (!r) throw new HttpError(401, 'Invalid or expired response code for this browser.');
  // SSH verification of a browser away for more than 30 days replaces its old session.
  const stale = auth.lookupAny(auth.parseCookies(req.headers.cookie)[auth.COOKIE_NAME]);
  if (stale && stale.id !== r.session.id) auth.revoke([stale.id], 'replaced');
  setSessionCookie(req, res, r.token, r.session, [auth.sessionCookie('', { name: auth.REQUEST_COOKIE, secure: secureCookie(req), maxAgeSec: 0 })]);
  loginEvent(r.session, req, 'SSH approval');
  return { ok: true, sessionId: r.session.id };
}, { public: true });

// ---------------------------------------------------------------------------
// Passkeys (WebAuthn). Sign-in issues an ordinary session (same cookie and
// lifecycle as the one-time code); adding a passkey needs a signed-in session
// that was authorized in the last few minutes (its sign-in, a terminal
// approval or an existing passkey). Local mode has no sign-in and no passkeys.

/** The page's origin as the browser reports it (WebAuthn also checks it inside the signed data). */
const pageOrigin = (req) => String(req.headers.origin || '');
const AUTHORIZE_COOKIE = 'webaitex_authorize_request';
function noLocalPasskeys() { if (LOCAL()) throw new HttpError(400, 'WebAiTeX runs in local mode, without sign-in.'); }

route('GET', '/api/passkey/status', async ({ url }) => ({ available: passkeys.originAllowed(q(url, 'origin')) }), { public: true });

route('POST', '/api/passkey/login/options', async ({ req }) => {
  if (auth.rateLimited(clientIp(req), 'start')) throw new HttpError(429, 'Too many sign-in requests. Try again in a minute.');
  return passkeys.authenticationOptions({ origin: pageOrigin(req) });
}, { public: true });

route('POST', '/api/passkey/login', async ({ req, res, body }) => {
  const ip = clientIp(req);
  if (auth.rateLimited(ip, 'redeem')) throw new HttpError(429, 'Too many attempts. Wait a minute and try again.');
  const cred = await passkeys.verifyAuthentication({ origin: pageOrigin(req), challengeId: body?.challengeId, response: body?.response });
  const r = auth.issueSession({ ip, userAgent: req.headers['user-agent'], browserIp: reportedIp(body) }, 'Passkey', { passkeyId: cred.id });
  r.session.activity[0] = { ...r.session.activity[0], what: `Signed in with passkey “${cred.name}”` };
  // A passkey sign-in in a browser away for more than 30 days replaces its old session.
  const stale = auth.lookupAny(auth.parseCookies(req.headers.cookie)[auth.COOKIE_NAME]);
  if (stale && stale.id !== r.session.id) auth.revoke([stale.id], 'replaced');
  setSessionCookie(req, res, r.token, r.session);
  loginEvent(r.session, req, 'Passkey');
  return { ok: true, sessionId: r.session.id };
}, { public: true });

function passkeyView(req, session) {
  const cfg = passkeys.rpConfig();
  const sessions = auth.listSessions();
  return {
    config: cfg || { rpId: '', origins: [] },
    configured: !!cfg,
    available: passkeys.originAllowed(pageOrigin(req) || null),
    authorizedUntil: auth.authorizedRecently(session) ? session.authorizedAt + auth.AUTHORIZE_TTL_MS : null,
    passkeys: passkeys.list().map((p) => ({ ...p, sessions: sessions.filter((x) => x.passkeyId === p.id).length })),
  };
}

// The management page sends its origin as a query parameter (a GET carries no Origin header).
route('GET', '/api/passkeys', async ({ req, session, url }) => {
  noLocalPasskeys();
  const v = passkeyView(req, session);
  v.available = passkeys.originAllowed(q(url, 'origin'));
  return v;
});

route('PUT', '/api/passkeys/config', async ({ req, body, session }) => {
  noLocalPasskeys();
  try { passkeys.saveRpConfig(body && (body.rpId || (body.origins && body.origins.length)) ? { rpId: body.rpId, origins: body.origins } : null); }
  catch (e) { throw new HttpError(400, e.message); }
  return passkeyView(req, session);
});

// Fresh authorization in the terminal: `webaitex login <code>` approves adding a passkey for this session.
route('POST', '/api/passkeys/authorize/request', async ({ req, res, body, session }) => {
  noLocalPasskeys();
  if (auth.rateLimited(clientIp(req), 'start')) throw new HttpError(429, 'Too many requests. Try again in a minute.');
  const previous = auth.parseCookies(req.headers.cookie)[AUTHORIZE_COOKIE];
  const r = auth.startLogin({ ip: clientIp(req), userAgent: req.headers['user-agent'], browserIp: reportedIp(body), purpose: 'passkey', sessionId: session.id }, previous);
  res.setHeader('Set-Cookie', auth.sessionCookie(r.binding, { name: AUTHORIZE_COOKIE, secure: secureCookie(req), maxAgeSec: auth.REQUEST_TTL_MS / 1000 }));
  return { requestId: r.id, expiresAt: r.expiresAt };
});
route('GET', '/api/passkeys/authorize/status', async ({ req, url }) => {
  noLocalPasskeys();
  return { state: auth.loginState(q(url, 'requestId'), auth.parseCookies(req.headers.cookie)[AUTHORIZE_COOKIE]) };
});
route('POST', '/api/passkeys/authorize', async ({ req, res, body, session }) => {
  noLocalPasskeys();
  if (auth.rateLimited(clientIp(req), 'redeem')) throw new HttpError(429, 'Too many attempts. Wait a minute and try again.');
  const ok = auth.redeemAuthorization(body?.requestId, body?.code, auth.parseCookies(req.headers.cookie)[AUTHORIZE_COOKIE], session);
  if (!ok) throw new HttpError(400, 'Invalid or expired response code for this browser.');
  res.setHeader('Set-Cookie', auth.sessionCookie('', { name: AUTHORIZE_COOKIE, secure: secureCookie(req), maxAgeSec: 0 }));
  auth.touch(session, clientIp(req), 'Authorized adding a passkey (SSH approval)');
  return passkeyView(req, session);
});
// Fresh authorization with a passkey already registered.
route('POST', '/api/passkeys/authorize/options', async ({ req, session }) => {
  noLocalPasskeys();
  if (auth.rateLimited(clientIp(req), 'start')) throw new HttpError(429, 'Too many requests. Try again in a minute.');
  return passkeys.authenticationOptions({ origin: pageOrigin(req), kind: 'authorize', sessionId: session.id });
});
route('POST', '/api/passkeys/authorize/passkey', async ({ req, body, session }) => {
  noLocalPasskeys();
  if (auth.rateLimited(clientIp(req), 'redeem')) throw new HttpError(429, 'Too many attempts. Wait a minute and try again.');
  const cred = await passkeys.verifyAuthentication({ origin: pageOrigin(req), challengeId: body?.challengeId, response: body?.response, kind: 'authorize', sessionId: session.id });
  auth.authorize(session);
  auth.touch(session, clientIp(req), `Authorized adding a passkey (passkey “${cred.name}”)`);
  return passkeyView(req, session);
});

function requireAuthorized(session) {
  if (!auth.authorizedRecently(session)) throw new HttpError(403, 'Adding a passkey needs a fresh authorization. Approve it in the terminal or with an existing passkey.', { authorize: true });
}
route('POST', '/api/passkeys/register/options', async ({ req, session }) => {
  noLocalPasskeys();
  requireAuthorized(session);
  return passkeys.registrationOptions({ origin: pageOrigin(req), sessionId: session.id });
});
route('POST', '/api/passkeys/register', async ({ req, body, session }) => {
  noLocalPasskeys();
  requireAuthorized(session);
  const p = await passkeys.verifyRegistration({
    origin: pageOrigin(req), sessionId: session.id, challengeId: body?.challengeId, response: body?.response, name: body?.name, userAgent: req.headers['user-agent'],
  });
  auth.consumeAuthorization(session);
  auth.touch(session, clientIp(req), `Added passkey “${p.name}”`);
  return { added: p, ...passkeyView(req, session) };
});
route('POST', '/api/passkeys/rename', async ({ req, body, session }) => {
  noLocalPasskeys();
  if (!passkeys.rename(String(body?.id || ''), body?.name)) throw new HttpError(404, 'Passkey not found');
  return passkeyView(req, session);
});
route('POST', '/api/passkeys/revoke', async ({ req, body, session }) => {
  noLocalPasskeys();
  const ids = Array.isArray(body?.ids) ? body.ids.map(String) : [];
  const removed = passkeys.remove(ids);
  // Sessions signed in with a removed passkey end too (possibly this one).
  const sessions = auth.revokeByPasskey(removed);
  return { removed, sessions, ...passkeyView(req, session) };
});

route('POST', '/api/logout', async ({ req, res, session }) => {
  auth.revoke([session.id], 'logout');
  res.setHeader('Set-Cookie', auth.sessionCookie('', { secure: secureCookie(req), maxAgeSec: 0 }));
  return { ok: true };
});

route('GET', '/api/settings', async () => ({ settings: settingsView(), texTools: texStatus(), configDir: CONFIG_DIR, sandbox: sandboxStatus(), version: VERSION, home: process.env.HOME, encodings: ENCODINGS, templateDefaults: { gitignore: DEFAULTS.gitignoreTemplate, latexmkrc: DEFAULTS.latexmkrcTemplate } }));
route('PUT', '/api/settings', async ({ body }) => {
  const patch = {};
  for (const [k, v] of Object.entries(body || {})) if (EDITABLE_SETTINGS.has(k)) patch[k] = v;
  if ('activityIcons' in patch && patch.activityIcons !== null && !validActivityLayout(patch.activityIcons)) throw new HttpError(400, 'Invalid activity icon layout');
  if ('swapPanels' in patch && typeof patch.swapPanels !== 'boolean') throw new HttpError(400, 'Invalid panel position');
  if ('swapSplit' in patch && typeof patch.swapSplit !== 'boolean') throw new HttpError(400, 'Invalid split order');
  if ('language' in patch && !['en', 'zh', 'ja', 'zh-Hant', 'fr', 'de'].includes(patch.language)) throw new HttpError(400, 'Unsupported language');
  if ('sessionDays' in patch && !(Number.isInteger(Number(patch.sessionDays)) && Number(patch.sessionDays) >= 1 && Number(patch.sessionDays) <= 3650)) throw new HttpError(400, 'Session lifetime must be 1–3650 days');
  if ('sessionDays' in patch) patch.sessionDays = Number(patch.sessionDays);
  checkPreferences(patch);
  if (patch.fileBrowserRoot && !fs.existsSync(patch.fileBrowserRoot)) throw new HttpError(400, 'Directory does not exist');
  if (patch.reviewMode && !['direct', 'review'].includes(patch.reviewMode)) throw new HttpError(400, 'Invalid review mode');
  if ('agentDefaults' in patch) {
    if (!validAgentDefaults(patch.agentDefaults)) throw new HttpError(400, 'Invalid agent defaults');
    const cur = loadConfig().agentDefaults || DEFAULTS.agentDefaults;
    // `at`: when the defaults were last chosen; a repository's own model
    // preferences apply only when they were chosen later.
    const stamp = (agent) => (patch.agentDefaults[agent] ? { at: Date.now() } : {});
    patch.agentDefaults = { codex: { ...DEFAULTS.agentDefaults.codex, ...cur.codex, ...patch.agentDefaults.codex, ...stamp('codex') }, claude: { ...DEFAULTS.agentDefaults.claude, ...cur.claude, ...patch.agentDefaults.claude, ...stamp('claude') } };
  }
  if ('host' in patch && (typeof patch.host !== 'string' || !patch.host.trim() || /[\s/]/.test(patch.host.trim()))) throw new HttpError(400, 'Invalid host');
  if ('host' in patch) patch.host = patch.host.trim();
  if ('host' in patch && LOCAL() && !isLoopbackHost(patch.host)) throw new HttpError(400, 'Local mode listens on this computer only (127.0.0.1, ::1 or localhost). Use authenticated mode for remote access.');
  if ('port' in patch && !(Number.isInteger(Number(patch.port)) && Number(patch.port) >= 1 && Number(patch.port) <= 65535)) throw new HttpError(400, 'Invalid port');
  if ('port' in patch) patch.port = Number(patch.port);
  if ('texBinDir' in patch) {
    try { patch.texBinDir = checkTexBinDir(patch.texBinDir); } catch (e) { throw new HttpError(400, e.message); }
  }
  const prev = { ...loadConfig() };
  saveConfig(patch);
  broadcastAll({ type: 'settings', settings: settingsView() });
  // A different TeX environment can change the output without any source
  // change: mark open papers stale and force latexmk to rerun.
  if ('texBinDir' in patch && patch.texBinDir !== prev.texBinDir) resetTexInstallRoot();
  if (['texmfHome', 'bibInputs', 'latexmkPath', 'texBinDir'].some((k) => k in patch && patch[k] !== prev[k])) {
    for (const ctx of allContexts()) for (const p of ctx.papers.values()) if (fs.existsSync(p.mainAbs)) { p.forceNext = true; p.sourceChanged(p.mainAbs); }
  }
  return { settings: settingsView(), texTools: texStatus() };
});

/**
 * Restore all default settings: the application preferences (UI, reader and
 * editor defaults, agent defaults and predictions, LaTeX templates and new-file
 * defaults, gestures, keyboard shortcuts, tab switching) return to this
 * version's defaults. Kept: server, sign-in and security settings, TeX paths,
 * the file-browser root, notification channels, recent repositories, and all
 * data (repositories, documents, conversations, drafts, shares).
 */
const PREFERENCE_KEYS = ['theme', 'language', 'activityIcons', 'swapPanels', 'swapSplit', 'autoBuild', 'reviewMode', 'agentDefaults', 'predictNext',
  'readerDefaults', 'editorDefaults', 'gitignoreTemplate', 'latexmkrcTemplate', 'newTexDefaults', 'mdEncoding', 'gestures', 'keyBindings', 'reverseTrackpadTabs', 'reverseWheelTabs', 'userEmoji'];
route('POST', '/api/settings/restore-defaults', async () => {
  const patch = {};
  for (const k of PREFERENCE_KEYS) if (k in DEFAULTS) patch[k] = structuredClone(DEFAULTS[k]);
  saveConfig(patch);
  broadcastAll({ type: 'settings', settings: settingsView() });
  return { settings: settingsView(), keys: Object.keys(patch) };
});

route('GET', '/api/sessions', async ({ session }) => ({ mode: MODE, current: session.id, sessions: auth.listSessions() }));

// Notifications (Settings → Notifications).
route('GET', '/api/notifications', async () => notify.publicView());
route('PUT', '/api/notifications/channel', async ({ body }) => {
  if (!notify.CHANNELS.includes(body.channel)) throw new HttpError(400, 'Unknown channel');
  const view = notify.saveChannel(body.channel, body.values || {});
  broadcastAll({ type: 'notifications', view });
  return view;
});
route('POST', '/api/notifications/test', async ({ body }) => {
  if (!notify.CHANNELS.includes(body.channel)) throw new HttpError(400, 'Unknown channel');
  return notify.testChannel(body.channel);
});
route('PUT', '/api/notifications/channel-enabled', async ({ body }) => {
  if (!notify.CHANNELS.includes(body.channel) || typeof body.enabled !== 'boolean') throw new HttpError(400, 'Unknown channel');
  const view = notify.setChannelEnabled(body.channel, body.enabled);
  broadcastAll({ type: 'notifications', view });
  return view;
});
route('POST', '/api/notifications/channel-clear', async ({ body }) => {
  if (!notify.CHANNELS.includes(body.channel)) throw new HttpError(400, 'Unknown channel');
  const view = notify.clearChannel(body.channel);
  broadcastAll({ type: 'notifications', view });
  return view;
});
route('PUT', '/api/notifications/events', async ({ body }) => {
  let view;
  try { view = notify.saveEvents(body.events || {}, { sound: body.sound, linkBase: body.linkBase }); } catch (e) { throw new HttpError(400, e.message); }
  broadcastAll({ type: 'notifications', view });
  return view;
});
route('POST', '/api/notifications/pause', async ({ body }) => {
  try { return { until: notify.pause(body.type, body.minutes), view: notify.publicView() }; } catch (e) { throw new HttpError(400, e.message); }
});
route('POST', '/api/notifications/resume', async ({ body }) => { notify.resume(body.type); return { view: notify.publicView() }; });
route('POST', '/api/sessions/revoke', async ({ body, session }) => {
  let removed;
  if (body.scope === 'all') removed = auth.revokeAll();
  else if (body.scope === 'others') removed = auth.revokeAll(session.id);
  else removed = auth.revoke(Array.isArray(body.ids) ? body.ids : []);
  return { removed };
});

// File browser.
route('GET', '/api/fs/list', async ({ url }) => {
  const p = q(url, 'path') || fileBrowserRoot();
  const listing = await files.listDirectory(p);
  // The Git repository that contains this directory (files there can be shared).
  let repoRoot = null;
  for (let d = listing.path; ; d = path.dirname(d)) { if (files.isGitRepo(d)) { repoRoot = d; break; } if (d === path.dirname(d)) break; }
  return { ...listing, repoRoot, root: fileBrowserRoot(), recent: loadConfig().recentRepositories.filter((r) => files.isGitRepo(r)) };
});
route('POST', '/api/fs/mkdir', async ({ body }) => ({ path: await files.makeDirectory(body.parent, body.name) }));
route('GET', '/api/fs/init-info', async ({ url }) => files.initInfo(q(url, 'path')));
route('POST', '/api/fs/git-init', async ({ body }) => {
  const p = await files.gitInit(body.path, {
    gitignore: typeof body.gitignore === 'string' ? body.gitignore : null,
    latexmkrc: typeof body.latexmkrc === 'string' ? body.latexmkrc : null,
    latexmkrcEdited: body.latexmkrcEdited === true,
  });
  // The project entry (an empty .webaitex at the root); an existing one is kept.
  const entry = body.entry === true ? await entries.createDefaultEntry(p) : false;
  return { path: p, entry };
});
// The repository browser's starting directory (the paired server root of Electron Remote).
route('GET', '/api/fs/root', async () => ({ root: fileBrowserRoot(), home: os.homedir(), wslDistro: process.env.WSL_DISTRO_NAME || null }));
/**
 * A directory chosen on this computer (Electron Local): whether it exists, is
 * accessible and is (or is inside) a Git repository. `distro`: the WSL
 * distribution the path belongs to (Windows), which must be this server's.
 */
route('GET', '/api/fs/dir-info', async ({ url }) => {
  const p = absPath(q(url, 'path'));
  const distro = q(url, 'distro');
  const own = process.env.WSL_DISTRO_NAME || null;
  if (distro && (!own || own.toLowerCase() !== distro.toLowerCase())) {
    throw new HttpError(400, own ? `This folder is in the WSL distribution ${distro}, but the WebAiTeX server runs in ${own}.` : `This folder is in the WSL distribution ${distro}, which the WebAiTeX server cannot reach.`, { reason: 'wsl-distro', path: p });
  }
  let st = null;
  try { st = await fsp.stat(p); } catch { /* missing */ }
  if (!st) throw new HttpError(404, `Folder not found: ${p}`, { reason: 'missing', path: p });
  if (!st.isDirectory()) throw new HttpError(400, `Not a folder: ${p}`, { reason: 'not-dir', path: p });
  try { await fsp.access(p, fs.constants.R_OK | fs.constants.X_OK); } catch { throw new HttpError(403, `The WebAiTeX server cannot read ${p}`, { reason: 'no-access', path: p }); }
  let writable = true;
  try { await fsp.access(p, fs.constants.W_OK); } catch { writable = false; }
  let repoRoot = null;
  for (let d = p; ; d = path.dirname(d)) { if (files.isGitRepo(d)) { repoRoot = d; break; } if (d === path.dirname(d)) break; }
  return { path: p, isRepo: repoRoot === p, repoRoot, writable };
});
// Recent repositories (the repository browser's Recent panel and Electron Local's Open Recent).
route('GET', '/api/fs/recent', async () => ({ recent: loadConfig().recentRepositories.filter((r) => files.isGitRepo(r)) }));
route('POST', '/api/fs/recent/clear', async () => { saveConfig({ recentRepositories: [] }); return { recent: [] }; });
route('POST', '/api/fs/recent/remove', async ({ body }) => {
  const list = loadConfig().recentRepositories.filter((r) => r !== body.path);
  saveConfig({ recentRepositories: list });
  return { recent: list.filter((r) => files.isGitRepo(r)) };
});

// Project entries (.webaitex files): open, preview and create.
route('GET', '/api/entry/resolve', async ({ url }) => {
  const entry = absPath(q(url, 'path'));
  const parsed = await entries.readEntry(entry);
  const target = entries.entryTarget(entry, parsed);
  entries.checkRepository(target.repo, entry);
  if (!target.file) return { entry, repo: target.repo, file: null };
  if (target.fileError) return { entry, repo: target.repo, file: target.file, fileStatus: 'outside' };
  return { entry, ...(await resolveRepoFile(target.repo, target.file)) };
});
route('POST', '/api/entry/preview', async ({ body }) => entries.planEntry({ repo: body.repo, file: body.file || null, dir: body.dir || null, name: body.name || null }));
route('POST', '/api/entry/create', async ({ body }) => {
  const r = await entries.createEntry({ repo: body.repo, file: body.file || null, dir: body.dir || null, name: body.name || null });
  return { path: r.path, name: r.name, dir: r.dir, content: r.content };
});

// Repository browser (before a repository is open): absolute paths.
const absPath = (p) => { if (typeof p !== 'string' || !path.isAbsolute(p)) throw new HttpError(400, 'Absolute path required'); return path.resolve(p); };
const pathList = (v) => (Array.isArray(v) ? v : []).map(absPath);
const safeSub = (sub) => {
  const parts = String(sub || '').split('/').filter(Boolean);
  if (parts.some((x) => !files.validName(x))) throw new HttpError(400, 'Invalid folder name');
  return parts.join('/');
};
route('PUT', '/api/fs/upload', async ({ url, req }) => {
  const dir = absPath(q(url, 'dir'));
  const sub = safeSub(q(url, 'sub'));
  if (sub) await fsp.mkdir(path.join(dir, sub), { recursive: true });
  const r = await files.saveUpload(dir, sub || '.', q(url, 'name'), q(url, 'conflict') || 'fail', req);
  return { ...r, abs: path.join(dir, r.path || r.name) };
}, { rawBody: true });
route('GET', '/api/fs/download', async ({ url, req, res }) => {
  await fsops.download(req, res, url.searchParams.getAll('path'), streamFile);
  return undefined;
});
route('POST', '/api/fs/move', async ({ body }) => {
  const sources = pathList(body.sources);
  const r = await fsops.moveInto(sources, body.dest, body.resolution || null);
  for (const m of r.moved) shares.revokeForPath(m.from);
  return r;
});
route('POST', '/api/fs/rename', async ({ body }) => {
  const r = await fsops.renameEntry(body.path, body.name);
  if (!r.unchanged) shares.revokeForPath(r.from);
  return r;
});
route('POST', '/api/fs/copy', async ({ body }) => fsops.copyInto(pathList(body.sources), body.dest, body.resolution || null));
route('POST', '/api/fs/undo-move', async ({ body }) => {
  const r = await fsops.undoMoves(body.moves);
  for (const m of r.restored) shares.revokeForPath(m.from);
  return r;
});
route('GET', '/api/fs/search', async ({ url }) => fsops.searchNames(absPath(q(url, 'path')), q(url, 'q')));
route('POST', '/api/fs/delete', async ({ body }) => {
  const r = await fsops.removeEntries(pathList(body.paths));
  for (const p of r.removed) shares.revokeForPath(p);
  return r;
});
route('POST', '/api/fs/extract/inspect', async ({ body }) => fsops.inspectArchive(absPath(body.archive), absPath(body.dest)));
route('POST', '/api/fs/extract', async ({ body }) => fsops.extract(absPath(body.archive), absPath(body.dest), {
  mode: ['auto', 'folder', 'here'].includes(body.mode) ? body.mode : 'auto', resolution: body.resolution || null, folder: body.folder || null, deleteArchive: body.deleteArchive === true,
}));
route('GET', '/api/fs/text', async ({ url }) => { const p = absPath(q(url, 'path')); return files.readText(p, { repo: path.dirname(p) }); });

/**
 * Direct links: ?repo= relative (to the file browser starting directory, or
 * to ?base=, an absolute directory such as Electron Remote's paired server
 * root, which the result may not leave) or absolute (leading /), and an
 * optional repository-relative ?file=.
 */
route('GET', '/api/fs/resolve', async ({ url }) => {
  const raw = q(url, 'repo') || '';
  if (!raw) throw new HttpError(400, 'Choose a repository');
  const base = q(url, 'base') ? absPath(q(url, 'base')) : null;
  const p = raw.startsWith('/') ? path.resolve(raw) : path.resolve(base || fileBrowserRoot(), raw);
  if (base && p !== base && !p.startsWith(base === '/' ? '/' : `${base}${path.sep}`)) throw new HttpError(400, `${p} is outside ${base}`, { reason: 'outside-base', path: p });
  entries.checkRepository(p);
  const file = q(url, 'file');
  if (!file) return { repo: p, file: null };
  return resolveRepoFile(p, file);
});

/** A document of a repository for a link or entry: { repo, file, fileStatus (ok, missing or outside), paperRoot }. */
async function resolveRepoFile(p, file) {
  let rel;
  try { rel = path.relative(p, repoPath(p, file)).split(path.sep).join('/'); } catch { return { repo: p, file, fileStatus: 'outside' }; }
  let fst = null;
  try { fst = fs.statSync(path.join(p, rel)); } catch { /* missing */ }
  let paperRoot = null;
  if (fst && fst.isFile() && /\.pdf$/i.test(rel)) {
    const ctx = getRepoContext(p);
    for (const root of await listPapers(p)) {
      try { if ((await ctx.getPaper(root)).pdfPath === path.join(p, rel)) { paperRoot = root; break; } } catch { /* skip */ }
    }
  }
  return { repo: p, file: rel, fileStatus: fst && fst.isFile() ? 'ok' : 'missing', paperRoot };
}

// Share links. Signed-in routes manage them; /api/share/* are public and
// authorize reads of the shared content only.
route('POST', '/api/shares', async ({ body }) => {
  const repo = repoOf(body.repo);
  const abs = repoPath(repo, body.path);
  try { fs.accessSync(abs, fs.constants.R_OK); if (!fs.statSync(abs).isFile()) throw new Error('x'); } catch { throw new HttpError(404, 'File not found or not readable'); }
  const rel = path.relative(repo, abs).split(path.sep).join('/');
  let root = null;
  if (/\.tex$/i.test(rel)) { try { root = await findRoot(repo, rel); } catch { root = rel; } }
  const s = shares.createShare({ repo, rel, lifetime: body.lifetime || '24h', root });
  return { id: s.id, expiresAt: s.expiresAt, kind: s.kind };
});
route('POST', '/api/shares/for-path', async ({ body }) => {
  // The repository picker: an absolute file inside a Git repository.
  const abs = absPath(body.path);
  let dir = path.dirname(abs);
  while (dir !== path.dirname(dir) && !files.isGitRepo(dir)) dir = path.dirname(dir);
  if (!files.isGitRepo(dir)) throw new HttpError(400, 'Only files inside a Git repository can be shared');
  try { fs.accessSync(abs, fs.constants.R_OK); } catch { throw new HttpError(404, 'File not found or not readable'); }
  const rel = path.relative(dir, abs).split(path.sep).join('/');
  let root = null;
  if (/\.tex$/i.test(rel)) { try { root = await findRoot(dir, rel); } catch { root = rel; } }
  const s = shares.createShare({ repo: dir, rel, lifetime: body.lifetime || '24h', root });
  return { id: s.id, expiresAt: s.expiresAt, kind: s.kind };
});
route('GET', '/api/shares', async () => ({ shares: shares.listShares().map((s) => ({ id: s.id, repo: s.repo, file: s.rel, kind: s.kind, createdAt: s.createdAt, expiresAt: s.expiresAt })) }));
route('POST', '/api/shares/revoke', async ({ body }) => ({ ok: shares.revokeShare(String(body.id || '')) }));

const SHARE_STATUS = { expired: 'This share link has expired', revoked: 'This share has been revoked', missing: 'The shared file no longer exists', invalid: 'This share link is invalid or no longer available' };
function liveShare(id) {
  const r = shares.resolveShare(id);
  if (!r.share) throw new HttpError(410, SHARE_STATUS[r.status] || SHARE_STATUS.invalid, { shareStatus: r.status });
  return r;
}
async function sharePdf(s) {
  const ctx = getRepoContext(s.repo);
  const p = await ctx.getPaper(s.root || s.rel);
  return p;
}
route('GET', '/api/share/info', async ({ url }) => {
  const { share: s, abs } = liveShare(q(url, 'id'));
  const st = fs.statSync(abs);
  let pdf = false;
  if (s.kind === 'tex') { try { pdf = fs.existsSync((await sharePdf(s)).pdfPath); } catch { pdf = false; } }
  return { name: path.basename(s.rel), kind: s.kind, mtime: st.mtimeMs, size: st.size, expiresAt: s.expiresAt, pdf };
}, { public: true });
route('GET', '/api/share/text', async ({ url }) => {
  const { share: s, abs } = liveShare(q(url, 'id'));
  if (!['tex', 'markdown', 'html'].includes(s.kind)) throw new HttpError(400, 'Not a text document');
  const r = await files.readText(abs, { repo: s.repo });
  return { text: r.text, mtime: r.mtime };
}, { public: true });
route('GET', '/api/share/file', async ({ url, req, res }) => {
  const { share: s, abs } = liveShare(q(url, 'id'));
  const part = q(url, 'part') || 'original';
  const download = q(url, 'download') === '1';
  if (part === 'pdf') {
    if (s.kind !== 'tex') throw new HttpError(400, 'No compiled PDF for this file');
    const p = await sharePdf(s);
    if (!fs.existsSync(p.pdfPath)) throw new HttpError(404, 'The compiled PDF is not available yet');
    await streamFile(req, res, p.pdfPath, { contentType: 'application/pdf', download });
    return undefined;
  }
  if (s.kind === 'html' && !download) throw new HttpError(400, 'Use the reader');
  await streamFile(req, res, abs, { download, contentType: download ? 'application/octet-stream' : undefined });
  return undefined;
}, { public: true });
route('GET', '/api/share/resources', async ({ url }) => {
  const { share: s } = liveShare(q(url, 'id'));
  if (!['markdown', 'html'].includes(s.kind)) throw new HttpError(400, 'No resources');
  return { base: `/r/${shareResourceToken(s.id)}/` };
}, { public: true });
// Writes with a share link are rejected: no share route accepts them.
route('POST', '/api/share/info', async () => { throw new HttpError(405, 'Share links are read-only'); }, { public: true });

// Repository.
route('POST', '/api/repo/open', async ({ body, session, req }) => {
  const repo = repoOf(body.repo);
  addRecentRepository(repo);
  const ctx = getRepoContext(repo);
  auth.touch(session, clientIp(req), `Opened ${path.basename(repo)}`);
  // In-flight drafts come back as tabs before unreferenced attachments are removed.
  const { workspace } = openWorkspace(localDir(repo, false));
  return { repo, name: path.basename(repo), workspace, settings: ctx.settings, papers: await listPapers(repo) };
});
route('PUT', '/api/repo/settings', async ({ body }) => ({
  settings: getRepoContext(repoOf(body.repo)).updateSettings(body),
}));
route('GET', '/api/repo/tree', async ({ url }) => ({ entries: await files.listRepoDir(repoOf(q(url, 'repo')), q(url, 'dir') || '.') }));
route('GET', '/api/repo/file', async ({ url }) => {
  const repo = repoOf(q(url, 'repo'));
  const abs = repoPath(repo, q(url, 'path'));
  const r = await files.readText(abs, { repo });
  let real = abs;
  try { real = fs.realpathSync(abs); } catch { /* keep */ }
  return { ...r, writable: canWrite(repo, abs), realPath: real !== abs ? real : null };
});
route('PUT', '/api/repo/file', async ({ body }) => {
  const repo = repoOf(body.repo);
  const abs = repoPath(repo, body.path);
  return files.writeText(repo, abs, body.text, { expectedMtime: body.expectedMtime, encoding: body.encoding || null });
});
route('POST', '/api/repo/create', async ({ body }) => {
  const repo = repoOf(body.repo);
  let content = body.content || '';
  let encoding = body.encoding || null;
  if (body.type !== 'dir' && /\.tex$/i.test(body.path || '') && (body.encoding || body.engine)) {
    // A blank TeX file: editable directives for an explicit encoding and engine.
    encoding = normalizeEncoding(body.encoding || 'UTF-8');
    if (!encoding) throw new HttpError(400, 'Unsupported encoding');
    if (body.engine && !['project', 'pdflatex', 'xelatex', 'lualatex'].includes(body.engine)) throw new HttpError(400, 'Unknown engine');
    content = newTexContent(encoding, body.engine || 'project');
  }
  return { path: await files.createEntry(repo, body.path, body.type, content, { encoding }) };
});
route('GET', '/api/repo/download', async ({ url, req, res }) => {
  const repo = repoOf(q(url, 'repo'));
  await streamFile(req, res, repoPath(repo, q(url, 'path')), { download: true, contentType: 'application/octet-stream' });
  return undefined;
});
route('POST', '/api/repo/rename', async ({ body }) => {
  const repo = repoOf(body.repo);
  const r = { path: await files.renameEntry(repo, body.from, body.to) };
  shares.revokeForPath(repoPath(repo, body.from));
  return r;
});
route('POST', '/api/repo/delete', async ({ body }) => {
  const repo = repoOf(body.repo);
  await files.deleteEntry(repo, body.path);
  shares.revokeForPath(repoPath(repo, body.path));
  return { ok: true };
});
route('PUT', '/api/repo/upload', async ({ url, req }) => files.saveUpload(repoOf(q(url, 'repo')), q(url, 'dir') || '.', q(url, 'name'), q(url, 'conflict') || 'fail', req), { rawBody: true });
route('GET', '/api/markdown/changes', async ({ url }) => markdownChange(repoOf(q(url, 'repo')), String(q(url, 'path') || '')));
// What a workspace reset clears: tabs, their reading positions and split
// layout, and unsent drafts (also in their pre-repository-draft form).
const RESET_KEYS = ['tabs', 'activeTabId', 'docSplit', 'draftStore', 'promptDrafts', 'drafts', 'stashes', 'sentDrafts', 'readingPositions'];
route('GET', '/api/repo/workspace', async ({ url }) => ({ workspace: getRepoContext(repoOf(q(url, 'repo'))).loadWorkspace() }));
route('PUT', '/api/repo/workspace', async ({ body }) => {
  const ws = body.workspace && typeof body.workspace === 'object' && !Array.isArray(body.workspace) ? body.workspace : {};
  const { dir, directoryOnly } = workspaceDir(body);
  const local = localDir(dir, directoryOnly);
  if (directoryOnly) writeWorkspace(local, { draftStore: ws.draftStore || null });
  else getRepoContext(dir).saveWorkspace(ws);
  afterSave(local, ws);
  return { ok: true };
});
// A page that is closing sends only its changed top-level keys (a keepalive
// request is limited to 64 KB); they replace those keys of the saved workspace.
route('POST', '/api/repo/workspace/patch', async ({ body }) => {
  const { dir, directoryOnly } = workspaceDir(body);
  const local = localDir(dir, directoryOnly);
  const patch = body.patch && typeof body.patch === 'object' && !Array.isArray(body.patch) ? body.patch : {};
  const keys = Object.keys(patch).filter((k) => /^[A-Za-z][A-Za-z0-9]{0,40}$/.test(k) && (!directoryOnly || k === 'draftStore'));
  if (!keys.length) return { ok: true };
  const cur = readWorkspace(local);
  const ws = cur && cur !== 'unreadable' ? cur : {};
  for (const k of keys) ws[k] = patch[k];
  if (directoryOnly) writeWorkspace(local, ws); else getRepoContext(dir).saveWorkspace(ws);
  afterSave(local, ws);
  return { ok: true };
});

// Draft image attachments: uploaded originals (pasted or dropped from this
// device), copies of repository images, and their files for thumbnails.
route('PUT', '/api/drafts/attachment', async ({ url, req }) => {
  const { dir, directoryOnly } = workspaceDir({ repo: q(url, 'repo'), directoryOnly: q(url, 'directoryOnly') });
  return saveAttachment(localDir(dir, directoryOnly), q(url, 'id'), q(url, 'mime'), req);
}, { rawBody: true });
route('POST', '/api/drafts/attachment/copy', async ({ body }) => {
  const repo = repoOf(body.repo);
  return copyRepoImage(localDir(repo, false), repo, String(body.path || ''), body.id);
});
route('GET', '/api/drafts/message', async ({ url }) => {
  const { dir, directoryOnly } = workspaceDir({ repo: q(url, 'repo'), directoryOnly: q(url, 'directoryOnly') });
  const m = await draftMessage(dir, directoryOnly, q(url, 'draftId'));
  m.release();
  return { text: m.text, imageCount: m.imageCount };
});
route('GET', '/api/drafts/attachment', async ({ url, req, res }) => {
  const { dir, directoryOnly } = workspaceDir({ repo: q(url, 'repo'), directoryOnly: q(url, 'directoryOnly') });
  await streamFile(req, res, attachmentPath(localDir(dir, directoryOnly), q(url, 'id')));
  return undefined;
});
// Reset a repository's workspace: forget its tabs (with their reading
// positions) and its unsent Prompt drafts. Everything else in
// .webaitex-local/workspace.json is kept. Works without opening the
// repository, also when its workspace file is unreadable.
route('POST', '/api/repo/workspace/reset', async ({ body }) => {
  const ctx = getRepoContext(repoOf(body.repo));
  const file = ctx.workspaceFile();
  let ws = {};
  let recovered = false;
  if (fs.existsSync(file)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      ws = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
      recovered = ws !== parsed;
    } catch {
      // Keep the unreadable file for inspection; start from an empty workspace.
      try { fs.renameSync(file, `${file}.unreadable-${Date.now()}`); } catch { /* best effort */ }
      recovered = true;
    }
  }
  for (const k of RESET_KEYS) delete ws[k];
  ctx.saveWorkspace(ws);
  broadcastAll({ type: 'workspace-reset', repo: ctx.repo });
  return { ok: true, recovered, cleared: RESET_KEYS };
});
route('GET', '/api/repo/search', async ({ url }) => searchRepo(repoOf(q(url, 'repo')), q(url, 'q'), { regex: q(url, 'regex') === '1', caseSensitive: q(url, 'case') === '1', wholeWord: q(url, 'word') === '1' }));
route('GET', '/api/repo/papers', async ({ url }) => ({ papers: await listPapers(repoOf(q(url, 'repo'))) }));

// Raw file access (any path readable by the service user).
route('GET', '/api/raw', async ({ url, req, res }) => {
  let abs = q(url, 'path');
  const repo = q(url, 'repo');
  if (repo && !path.isAbsolute(abs)) abs = repoPath(repoOf(repo), abs);
  if (!abs || !path.isAbsolute(abs)) throw new HttpError(400, 'Path required');
  await streamFile(req, res, abs, { download: q(url, 'download') === '1' });
  return undefined;
});

// Papers.
async function paperOf(body) {
  const repo = repoOf(body.repo);
  const ctx = getRepoContext(repo);
  const p = await ctx.getPaper(body.root);
  return { repo, ctx, p };
}

route('POST', '/api/paper/open', async ({ body }) => {
  const repo = repoOf(body.repo);
  const root = await findRoot(repo, body.file);
  const ctx = getRepoContext(repo);
  const p = await ctx.getPaper(root);
  if (ctx.settings.autoBuild && (p.pending || !p.pdfVersion()) && p.state !== 'building') p.scheduleBuild(50);
  return { root, status: p.status(), review: ctx.review.get(root) };
});
route('GET', '/api/paper/status', async ({ url }) => {
  const { p, ctx } = await paperOf({ repo: q(url, 'repo'), root: q(url, 'root') });
  return { status: p.status(), review: ctx.review.get(p.root), diagnostics: p.lastResult ? p.lastResult.diagnostics : [] };
});
route('POST', '/api/paper/build', async ({ body }) => {
  const { p } = await paperOf(body);
  if (body.force === true) p.forceNext = true; // latexmk -g: a full rebuild, bibliography included
  p.build();
  return { status: p.status() };
});
route('GET', '/api/paper/pdf', async ({ url, req, res }) => {
  const { p } = await paperOf({ repo: q(url, 'repo'), root: q(url, 'root') });
  await streamFile(req, res, p.pdfPath, { contentType: 'application/pdf', download: q(url, 'download') === '1' });
});
route('GET', '/api/paper/log', async ({ url }) => {
  const { p } = await paperOf({ repo: q(url, 'repo'), root: q(url, 'root') });
  const r = p.lastResult || {};
  return { log: r.log || '', output: r.output || '', diagnostics: r.diagnostics || [], status: p.status() };
});
route('POST', '/api/paper/forward', async ({ body }) => {
  const { repo, p } = await paperOf(body);
  let pdf = p.pdfPath;
  let dir = p.synctexDir();
  if (body.which === 'before' || body.which === 'after') {
    const round = getRepoContext(repo).review.rounds.get(p.root);
    if (!round || !round[body.which]) throw new HttpError(404, 'No comparison PDF');
    pdf = round[body.which].pdf;
    dir = null;
  }
  const fileAbs = path.isAbsolute(body.file) ? body.file : repoPath(repo, body.file);
  const results = await synctexForward(pdf, dir, fileAbs, body.line, body.column || 0);
  return { results, version: p.pdfVersion() };
});
route('POST', '/api/paper/reverse', async ({ body }) => {
  const { repo, p } = await paperOf(body);
  const r = await synctexReverse(p.pdfPath, p.synctexDir(), body.page, body.x, body.y);
  if (!r) return { found: false, reason: p.synctexFile() ? 'No source location at this point' : 'No SyncTeX data for this PDF' };
  const abs = path.resolve(p.mainDir, r.input);
  return { found: true, file: toRepoRelOrAbs(repo, abs), line: r.line, column: r.column, writable: canWrite(repo, abs), version: p.pdfVersion() };
});
route('POST', '/api/paper/sources', async ({ body }) => {
  const { repo, p } = await paperOf(body);
  const list = await paperSourceFiles(repo, p);
  return { files: list.map((f) => ({ file: toRepoRelOrAbs(repo, f), writable: canWrite(repo, f) })) };
});
route('POST', '/api/paper/completions', async ({ body }) => {
  const { repo, p } = await paperOf(body);
  return paperCompletions(repo, p);
});
route('POST', '/api/paper/ref-preview', async ({ body }) => {
  const { repo, p } = await paperOf(body);
  return refPreview(repo, p, { kind: body.kind === 'cite' ? 'cite' : 'ref', key: String(body.key || '') });
});
// A file link's hover excerpt for a TeX line: its paper, and the PDF region.
route('POST', '/api/paper/line-preview', async ({ body }) => {
  const repo = repoOf(body.repo);
  const abs = path.resolve(repo, String(body.file || ''));
  if (abs !== repo && !abs.startsWith(repo + path.sep)) throw new HttpError(400, 'Not a file of this repository');
  const root = await findRoot(repo, path.relative(repo, abs));
  const ctx = getRepoContext(repo);
  const p = await ctx.getPaper(root);
  return { root, ...(await linePreview(repo, p, abs, body.line)) };
});
route('POST', '/api/paper/math-preview', async ({ body }) => {
  const repo = repoOf(body.repo);
  const ctx = getRepoContext(repo);
  const p = body.root ? await ctx.getPaper(body.root) : null;
  return mathPreview(repo, p, String(body.tex || ''), { display: body.display === true });
});
route('POST', '/api/paper/graphic', async ({ body }) => {
  const repo = repoOf(body.repo);
  const ctx = getRepoContext(repo);
  const p = body.root ? await ctx.getPaper(body.root) : null;
  return resolveGraphic(repo, p, body.file, String(body.name || ''));
});
route('POST', '/api/paper/search', async ({ body }) => {
  const { repo, p } = await paperOf(body);
  const list = await paperSourceFiles(repo, p);
  return searchFiles(repo, list, body.q, body);
});
route('POST', '/api/paper/replace', async ({ body }) => {
  const { repo, p } = await paperOf(body);
  let edits = body.edits || [];
  if (body.all) {
    const list = (await paperSourceFiles(repo, p)).filter((f) => canWrite(repo, f));
    const res = await searchFiles(repo, list, body.q, { ...body, limit: 100000 });
    edits = res.results.flatMap((r) => r.matches.map((m) => ({ file: r.file, line: m.line, column: m.column, length: m.length, expected: m.text })));
  }
  if (body.regex) {
    const re = makeMatcher(body.q, body);
    edits = edits.map((e) => ({ ...e, replacement: e.expected.replace(new RegExp(re.source, re.flags.replace('g', '')), body.replacement) }));
  } else edits = edits.map((e) => ({ ...e, replacement: body.replacement }));
  return applyReplacements(repo, edits);
});
route('POST', '/api/paper/snippet', async ({ body }) => {
  const repo = repoOf(body.repo);
  const abs = path.isAbsolute(body.file) ? body.file : repoPath(repo, body.file);
  const { text, mtimeMs } = await files.readText(abs, { repo });
  const lines = text.split('\n');
  const ctxN = body.context ?? 3;
  const from = Math.max(1, body.from - ctxN);
  const to = Math.min(lines.length, (body.to || body.from) + ctxN);
  return { file: toRepoRelOrAbs(repo, abs), from, to, lines: lines.slice(from - 1, to), mtimeMs, writable: canWrite(repo, abs), matchFrom: body.from, matchTo: body.to || body.from };
});
route('POST', '/api/paper/snippet-save', async ({ body }) => {
  const repo = repoOf(body.repo);
  const abs = path.isAbsolute(body.file) ? body.file : repoPath(repo, body.file);
  files.assertWritable(repo, abs);
  const { text } = await files.readText(abs, { repo });
  const lines = text.split('\n');
  const cur = lines.slice(body.from - 1, body.from - 1 + body.original.length);
  if (cur.join('\n') !== body.original.join('\n')) throw new HttpError(409, 'The source changed on disk since the editor opened. Reopen it to see the current text.');
  lines.splice(body.from - 1, body.original.length, ...body.text.split('\n'));
  return files.writeText(repo, abs, lines.join('\n'));
});

// Review / Changes.
route('GET', '/api/review', async ({ url }) => {
  const ctx = getRepoContext(repoOf(q(url, 'repo')));
  return { round: ctx.review.get(q(url, 'root')) };
});
route('POST', '/api/review/decide', async ({ body }) => {
  const ctx = getRepoContext(repoOf(body.repo));
  return { round: await ctx.review.decide(body.root, body.ids, body.decision) };
});
/**
 * The source comparison tab: a file's complete sources before and after the
 * latest agent task that changed it (Markdown: the repository's record; TeX:
 * the paper's round), aligned line by line. Nothing is written.
 */
route('GET', '/api/review/source-compare', async ({ url }) => {
  const repo = repoOf(q(url, 'repo'));
  const rel = q(url, 'path');
  if (!rel) throw new HttpError(400, 'Missing path');
  repoPath(repo, rel);
  const r = q(url, 'kind') === 'markdown' ? markdownSources(repo, rel) : await getRepoContext(repo).review.sourceVersions(q(url, 'root'), rel);
  if (r.unavailable) return { unavailable: r.unavailable };
  return { ...r, rows: alignRows(r.before, r.after), commit: null };
});
route('POST', '/api/review/dismiss', async ({ body }) => { getRepoContext(repoOf(body.repo)).review.dismiss(body.root); return { ok: true }; });
route('POST', '/api/review/clear-cache', async ({ body }) => { getRepoContext(repoOf(body.repo)).review.clearCache(); return { ok: true }; });
route('GET', '/api/review/pdf', async ({ url, req, res }) => {
  const ctx = getRepoContext(repoOf(q(url, 'repo')));
  const round = ctx.review.rounds.get(q(url, 'root'));
  const which = q(url, 'which') === 'before' ? 'before' : 'after';
  if (!round || !round[which]) throw new HttpError(404, 'No comparison PDF');
  await streamFile(req, res, round[which].pdf, { contentType: 'application/pdf' });
});

// Git.
route('GET', '/api/git/status', async ({ url }) => git.status(repoOf(q(url, 'repo'))));
// The repository overview (both workbench areas hidden): file counts from the
// working tree as Git sees it; the total size only when asked (`size=1`).
route('GET', '/api/repo/overview', async ({ url }) => {
  const repo = repoOf(q(url, 'repo'));
  const list = await git.workingFiles(repo);
  const out = { files: list.length, tex: list.filter((f) => /\.tex$/i.test(f)).length };
  if (q(url, 'size') === '1') {
    let size = 0;
    for (const f of list) { try { const st = await fsp.lstat(path.join(repo, f)); if (st.isFile()) size += st.size; } catch { /* gone */ } }
    out.size = size;
  }
  return out;
});
route('GET', '/api/git/diff', async ({ url }) => ({ diff: await git.diff(repoOf(q(url, 'repo')), { path: q(url, 'path'), staged: q(url, 'staged') === '1', commit: q(url, 'commit') }) }));
route('POST', '/api/git/stage', async ({ body }) => { await git.stage(repoOf(body.repo), body.paths); return { ok: true }; });
route('POST', '/api/git/unstage', async ({ body }) => { await git.unstage(repoOf(body.repo), body.paths); return { ok: true }; });
route('POST', '/api/git/commit', async ({ body }) => ({ output: await git.commit(repoOf(body.repo), body.message, { all: !!body.all }) }));
route('GET', '/api/git/branches', async ({ url }) => ({ branches: await git.branches(repoOf(q(url, 'repo'))) }));
route('POST', '/api/git/checkout', async ({ body }) => ({ output: await git.checkout(repoOf(body.repo), body.name, { create: !!body.create }) }));
route('GET', '/api/git/log', async ({ url }) => ({ commits: await git.log(repoOf(q(url, 'repo')), { path: q(url, 'path') }) }));
route('GET', '/api/git/commit-files', async ({ url }) => ({ files: await git.commitFiles(repoOf(q(url, 'repo')), q(url, 'sha')) }));
route('POST', '/api/git/restore', async ({ body }) => { await git.restore(repoOf(body.repo), body.paths, { source: body.source || null, staged: !!body.staged }); return { ok: true }; });
route('POST', '/api/git/clean', async ({ body }) => { await git.discardUntracked(repoOf(body.repo), body.paths); return { ok: true }; });

// Agents.
route('POST', '/api/fs/agent-workspace', async ({ body }) => {
  const dir = files.agentDirectory(body.path, true);
  return { path: dir, workspace: openWorkspace(localDir(dir, true)).workspace };
});
route('GET', '/api/agents/capabilities', async () => ({ capabilities: agents.capabilities(), auth: await agents.authStatus(), sandbox: sandboxStatus() }));
route('POST', '/api/agents/refresh-models', async ({ body }) => ({ capabilities: await agents.refreshModels(body.agent) }));
route('GET', '/api/agents/sessions', async ({ url }) => {
  const agent = q(url, 'agent');
  const scope = q(url, 'scope') || 'repo';
  const repo = scope === 'repo' ? files.agentDirectory(q(url, 'repo'), q(url, 'directoryOnly') === 'true') : null;
  const r = await agents.listSessions(agent, repo);
  // Pins, titles and hidden flags are WebAiTeX's own (by agent and native id).
  const meta = conversationMeta();
  const sessions = (r.sessions || []).map((x) => {
    const m = meta[`${agent}:${x.id}`] || {};
    return { ...x, nativeTitle: x.title, title: m.title || x.title, pinned: !!m.pinned, hidden: !!m.hidden };
  });
  return { ...r, sessions };
});
route('PUT', '/api/agents/conversation-meta', async ({ body }) => {
  if (!['codex', 'claude'].includes(body.agent) || typeof body.id !== 'string' || !/^[\w.-]{1,128}$/.test(body.id)) throw new HttpError(400, 'Unknown conversation');
  return { meta: setConversationMeta(body.agent, body.id, body.patch || {}) };
});
route('GET', '/api/agents/session', async ({ url }) => agents.readSession(q(url, 'agent'), q(url, 'id')));
// Images an agent produced or referenced during a turn (temporary files too).
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp']);
route('GET', '/api/agents/image', async ({ url, req, res }) => {
  let p = q(url, 'path') || '';
  if (p.startsWith('file://')) p = decodeURIComponent(p.slice(7));
  if (!IMAGE_EXT.has(path.extname(p).toLowerCase())) throw new HttpError(400, 'Not an image file');
  const cwd = q(url, 'cwd');
  if (!path.isAbsolute(p)) {
    if (!cwd || !path.isAbsolute(cwd)) throw new HttpError(400, 'Relative image path without a working directory');
    p = path.resolve(cwd, p);
  }
  const abs = agents.hostPath(q(url, 'agent'), q(url, 'sessionId'), path.normalize(p));
  let st;
  try { st = await fsp.stat(abs); } catch { throw new HttpError(404, 'The image file is no longer available'); }
  if (!st.isFile() || st.size > 50 * 1024 * 1024) throw new HttpError(404, 'The image file is not readable');
  await streamFile(req, res, abs, { download: q(url, 'download') === '1' });
  return undefined;
});
route('POST', '/api/terminal/check', async ({ body }) => ({ cwd: terminalDirectory(body.cwd) }));
route('GET', '/api/agents/running', async ({ url }) => ({ running: agents.running(q(url, 'repo')) }));
// Send a saved draft: the server resolves that draft of the workspace, builds
// its message and reads its images from the attachment originals.
route('POST', '/api/agents/send', async ({ body, session, req }) => {
  const { dir: repo, directoryOnly } = workspaceDir(body);
  if (directoryOnly && body.paper) throw new HttpError(400, 'Paper review requires an open repository');
  if (!['claude', 'codex'].includes(body.agent)) throw new HttpError(400, 'Unknown agent');
  const msg = await draftMessage(repo, directoryOnly, body.draftId);
  const ctx = body.paper ? getRepoContext(repo) : null;
  auth.touch(session, clientIp(req), `Sent a message to ${body.agent === 'claude' ? 'Claude Code' : 'Codex'}`);
  try {
    const r = await agents.send({
      agent: body.agent, repo, sessionId: body.sessionId || null, pendingKey: typeof body.pendingKey === 'string' ? body.pendingKey : null, paper: body.paper || null, parts: msg.parts, settings: body.settings || {}, clientTaskId: body.clientTaskId,
      onStart: taskRounds({ repo, directoryOnly, paper: body.paper, agent: body.agent, sessionId: body.sessionId, ctx }),
    });
    return { sessionId: r.sessionId, tempKey: r.tempKey, task: r.task, details: { ...r.details, images: msg.imageCount } };
  } finally { msg.release(); }
});

/**
 * Change review for a task (from its start to its end): Markdown per
 * repository, TeX for the targeted paper. Returns the paper round id.
 */
function taskRounds({ repo, directoryOnly, paper, agent, sessionId, ctx }) {
  return async (task) => {
    if (!directoryOnly) await startMarkdownRound(repo, task, agent).catch((e) => console.error('markdown round', e));
    return paper ? (ctx || getRepoContext(repo)).review.startRound({ paper, agent, sessionId }) : null;
  };
}

// Goals: the agents' native operations (see AgentService.goalAction).
route('GET', '/api/agents/goal', async ({ url }) => {
  try { return { goal: await agents.goalState(q(url, 'agent'), q(url, 'sessionId')) }; } catch (e) { throw new HttpError(502, e.message); }
});
route('POST', '/api/agents/goal', async ({ body, session, req }) => {
  if (!['claude', 'codex'].includes(body.agent)) throw new HttpError(400, 'Unknown agent');
  const action = String(body.action || '');
  if (!['set', 'edit', 'pause', 'resume', 'clear', 'get'].includes(action)) throw new HttpError(400, 'Unknown goal operation');
  const objective = typeof body.objective === 'string' ? body.objective.trim() : '';
  if ((action === 'set' || action === 'edit') && !objective) throw new HttpError(400, 'The goal condition is empty');
  if (objective.length > 4000) throw new HttpError(400, 'The goal condition is limited to 4000 characters');
  const { dir: repo, directoryOnly } = workspaceDir(body);
  auth.touch(session, clientIp(req), `Goal ${action} (${body.agent === 'claude' ? 'Claude Code' : 'Codex'})`);
  const paper = !directoryOnly && typeof body.paper === 'string' ? body.paper : null;
  try {
    // Claude Code sets (or replaces) a goal with its /goal message, which starts working at once.
    if (body.agent === 'claude' && action === 'set') {
      const r = await agents.send({
        agent: 'claude', repo, sessionId: body.sessionId || null, paper, parts: [{ type: 'text', text: `/goal ${objective}` }], settings: body.settings || {}, clientTaskId: body.clientTaskId,
        onStart: taskRounds({ repo, directoryOnly, paper, agent: 'claude', sessionId: body.sessionId }),
      });
      return { sessionId: r.sessionId, tempKey: r.tempKey, task: r.task, goal: null };
    }
    if (body.agent === 'codex') agents.nextAutoTask = { agent: 'codex', sessionId: body.sessionId || null, paper, directoryOnly };
    return await agents.goalAction({ agent: body.agent, repo, sessionId: body.sessionId || null, action, objective, settings: body.settings || {} });
  } catch (e) { throw new HttpError(409, e.message); }
});
route('POST', '/api/agents/steer', async ({ body, session, req }) => {
  if (!['claude', 'codex'].includes(body.agent)) throw new HttpError(400, 'Unknown agent');
  if (typeof body.sessionId !== 'string' || !body.sessionId) throw new HttpError(400, 'Steering needs a started conversation');
  const clientId = typeof body.clientId === 'string' && /^[\w-]{1,64}$/.test(body.clientId) ? body.clientId : null;
  if (!clientId) throw new HttpError(400, 'Missing message id');
  const { dir, directoryOnly } = workspaceDir(body);
  const msg = await draftMessage(dir, directoryOnly, body.draftId);
  auth.touch(session, clientIp(req), `Steered ${body.agent === 'claude' ? 'Claude Code' : 'Codex'}`);
  try {
    return await agents.steer({ agent: body.agent, sessionId: body.sessionId, parts: msg.parts, clientId });
  } catch (e) { throw new HttpError(409, e.message); } finally { msg.release(); }
});
// Pencil edit and Retry: rewind the original conversation natively before a
// user message, then submit the revision (a saved draft) or, for Retry, the
// original input of that turn read from native history.
route('POST', '/api/agents/rewind-send', async ({ body, session, req }) => {
  const { dir: repo, directoryOnly } = workspaceDir(body);
  if (!['claude', 'codex'].includes(body.agent)) throw new HttpError(400, 'Unknown agent');
  if (typeof body.sessionId !== 'string' || !body.sessionId) throw new HttpError(400, 'Missing conversation');
  const target = body.target && typeof body.target === 'object' ? body.target : null;
  if (!target) throw new HttpError(400, 'Missing target message');
  let msg;
  if (body.draftId) msg = await draftMessage(repo, directoryOnly, body.draftId);
  else {
    const hist = await agents.readSession(body.agent, body.sessionId);
    const m = (hist.messages || []).find((x) => x.role === 'user' && (body.agent === 'codex' ? x.turnId === target.turnId : x.id === target.messageUuid));
    if (!m) throw new HttpError(409, 'The message is no longer part of this conversation', { stage: 'rewind' });
    const parts = (m.parts || []).filter((p) => p.type === 'text' || (p.type === 'image' && p.data));
    if (!parts.length) throw new HttpError(409, 'The original input of this turn is not available', { stage: 'rewind' });
    msg = { parts, imageCount: parts.filter((p) => p.type === 'image').length, release: () => {} };
  }
  auth.touch(session, clientIp(req), `Rewrote a conversation of ${body.agent === 'claude' ? 'Claude Code' : 'Codex'}`);
  try {
    const r = await agents.rewindSend({ agent: body.agent, repo, sessionId: body.sessionId, target, parts: msg.parts, settings: body.settings || {}, clientTaskId: body.clientTaskId });
    return { sessionId: r.sessionId, task: r.task, rewound: true, details: { ...r.details, images: msg.imageCount } };
  } catch (e) {
    throw new HttpError(e.stage === 'send' ? 502 : 409, e.message, { stage: e.stage || 'rewind' });
  } finally { msg.release(); }
});
route('POST', '/api/agents/branch', async ({ body }) => {
  const { dir: repo } = workspaceDir(body);
  if (!['claude', 'codex'].includes(body.agent)) throw new HttpError(400, 'Unknown agent');
  try { return await agents.branch({ agent: body.agent, repo, sessionId: body.sessionId, at: body.at || null }); } catch (e) { throw new HttpError(409, e.message); }
});
route('POST', '/api/agents/btw', async ({ body }) => {
  if (typeof body.question !== 'string' || !body.question.trim()) throw new HttpError(400, 'The question is empty');
  try { return { answer: await agents.sideQuestion({ agent: body.agent, sessionId: body.sessionId, question: body.question }) }; } catch (e) { throw new HttpError(409, e.message); }
});
// Release session…: the external Codex CLI that holds a conversation's writer lock.
const ownCodexPids = () => [process.pid, codexServer.proc && codexServer.proc.pid].filter(Boolean);
route('GET', '/api/agents/codex-lock', async ({ url }) => lockOwner(q(url, 'sessionId'), ownCodexPids()));
route('POST', '/api/agents/codex-lock/release', async ({ body, session, req }) => {
  auth.touch(session, clientIp(req), 'Released a Codex session lock');
  return releaseLock(String(body.sessionId || ''), body.pid, String(body.token || ''), ownCodexPids());
});
// Stop the whole ongoing execution (goal turns included); answers once it is confirmed.
route('POST', '/api/agents/stop', async ({ body }) => {
  try { return { ok: true, ...(await agents.stop(body.agent, body.sessionId, 'user')) }; } catch (e) { throw new HttpError(409, e.message); }
});
// The running task's own notification settings and stop conditions.
route('GET', '/api/agents/tasks', async ({ url }) => ({ tasks: taskMonitor.list(q(url, 'repo') ? files.agentDirectory(q(url, 'repo'), q(url, 'directoryOnly') === 'true') : null) }));
route('PUT', '/api/agents/task', async ({ body }) => {
  try { return { task: taskMonitor.update(body.agent, body.sessionId || null, body.taskId || null, body.patch || {}) }; } catch (e) { throw new HttpError(409, e.message); }
});
route('POST', '/api/agents/task/dismiss-notice', async ({ body }) => ({ task: taskMonitor.dismissNotice(body.agent, body.sessionId || null, body.taskId || null) }));
route('POST', '/api/agents/approval', async ({ body }) => ({ ok: agents.respondApproval(body.agent, body.sessionId, body.requestId, body.decision, body.answers) }));

// ---------------------------------------------------------------------------
// WebSocket fan-out.

const sockets = new Set(); // { ws, sessionId, repo }

function broadcastAll(msg) {
  const data = JSON.stringify(msg);
  for (const s of sockets) if (s.ws.readyState === 1) s.ws.send(data);
}

function broadcastRepo(repo, msg) {
  const data = JSON.stringify(msg);
  for (const s of sockets) if (s.repo === repo && s.ws.readyState === 1) s.ws.send(data);
}

const wiredContexts = new WeakSet();
function wireContext(ctx) {
  if (wiredContexts.has(ctx)) return;
  wiredContexts.add(ctx);
  ctx.on('broadcast', (msg) => broadcastRepo(ctx.repo, msg));
}

agents.on('event', (ev) => {
  const { repo, ...rest } = ev;
  broadcastRepo(repo, { type: 'agent', event: rest });
});
agents.on('models', (caps) => broadcastAll({ type: 'models', capabilities: caps }));
// A task the agent started by itself (a goal it continues): shown as running;
// its change review starts now (the paper of the request that resumed it).
agents.on('taskStart', ({ repo, agent, sessionId, task }) => {
  broadcastRepo(repo, { type: 'task-start', agent, sessionId, task });
  if (!task.auto) return;
  const hint = agents.nextAutoTask && agents.nextAutoTask.agent === agent && (!agents.nextAutoTask.sessionId || agents.nextAutoTask.sessionId === sessionId) ? agents.nextAutoTask : null;
  agents.nextAutoTask = null;
  const directoryOnly = hint ? hint.directoryOnly : !fs.existsSync(path.join(repo, '.git'));
  taskRounds({ repo, directoryOnly, paper: hint && hint.paper, agent, sessionId })(task).then((id) => { task.roundId = id; }).catch((e) => console.error('review', e));
});
agents.on('taskEnd', async ({ repo, agent, sessionId, task, status, stopReason }) => {
  broadcastRepo(repo, { type: 'task-end', agent, sessionId, task, status, stopReason: stopReason || null });
  // One net comparison per task, recorded when it finished or was stopped (not when it failed).
  const record = status !== 'failed';
  endMarkdownRound(repo, task, { record }).then((changed) => { if (changed && changed.length) broadcastRepo(repo, { type: 'markdown-round', id: task.id, changed }); }).catch((e) => console.error('markdown round', e));
  if (task && task.roundId) {
    try { await getRepoContext(repo).review.endRound(task.roundId, { record }); } catch (e) { console.error('review', e); }
  }
});

notify.events.on('popup', ({ scope, event }) => {
  const msg = { type: 'notification', event };
  if (scope === 'all') broadcastAll(msg); else broadcastRepo(scope, msg);
});
notify.events.on('changed', (view) => broadcastAll({ type: 'notifications', view }));
const taskMonitor = watchAgents(agents);
taskMonitor.onChange((task, extra) => { if (task.repo) broadcastRepo(task.repo, { type: 'task-state', task, ...extra }); });

auth.onRevoke((ids) => {
  closeTerminals(ids);
  for (const s of [...sockets]) {
    if (ids.includes(s.sessionId)) {
      try { s.ws.send(JSON.stringify({ type: 'revoked' })); s.ws.close(4401, 'Session revoked'); } catch { /* closed */ }
      sockets.delete(s);
    }
  }
});

// ---------------------------------------------------------------------------

async function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/' || !path.extname(p)) p = '/index.html';
  const abs = path.join(DIST, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  if (!abs.startsWith(DIST)) return send(res, 404, 'Not found');
  try {
    const st = await fsp.stat(abs);
    const type = MIME[path.extname(abs)] || 'application/octet-stream';
    const immutable = /\/assets\//.test(abs);
    // Revalidation (no-cache files: index.html, favicons): unchanged answers 304.
    const etag = `"${st.size.toString(36)}-${Math.round(st.mtimeMs).toString(36)}"`;
    const base = {
      'Content-Type': type,
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      ETag: etag, Vary: 'Accept-Encoding',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'SAMEORIGIN',
    };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, base); res.end(); return; }
    // A precompressed copy (npm run build) when the client accepts it.
    const enc = acceptedEncoding(req);
    const pre = enc ? `${abs}.${enc === 'br' ? 'br' : 'gz'}` : null;
    const pst = pre ? await fsp.stat(pre).catch(() => null) : null;
    if (pst && pst.mtimeMs >= st.mtimeMs - 5000) {
      res.writeHead(200, { ...base, 'Content-Encoding': enc, 'Content-Length': pst.size });
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(pre).pipe(res);
      return;
    }
    res.writeHead(200, { ...base, 'Content-Length': st.size });
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(abs).pipe(res);
  } catch {
    send(res, 404, 'Not found. Run `npm run build` first.');
  }
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (LOCAL()) {
    // Pages and assets may be opened from links; API calls only by the workbench itself.
    const denied = localDenial(req, { strict: url.pathname.startsWith('/api/') });
    if (denied) return send(res, 403, url.pathname.startsWith('/api/') ? { error: denied } : `${denied}\n`);
  }
  if (url.pathname.startsWith('/r/')) return serveRepoResource(req, res, url);
  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url);
  const r = routes.find((x) => x.method === req.method && x.pattern === url.pathname);
  if (!r) return send(res, 404, { error: 'Not found' });
  if (LOCAL() && SIGN_IN_ROUTES.has(url.pathname)) return send(res, 400, { error: 'WebAiTeX runs in local mode, without sign-in.' });
  const cookies = auth.parseCookies(req.headers.cookie);
  const session = LOCAL() ? auth.localModeSession() : auth.lookup(cookies[auth.COOKIE_NAME]);
  if (!r.isPublic && !session) {
    // A browser away for more than 30 days verifies before any request is served (nothing is renewed).
    const stale = cookies[auth.COOKIE_NAME] && auth.lookupAny(cookies[auth.COOKIE_NAME]);
    return send(res, 401, stale ? { error: 'Verification required', verify: true } : { error: 'Sign-in required' });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) return send(res, 403, { error: 'Cross-origin request rejected' });
  if (session) auth.touch(session, clientIp(req));
  try {
    const body = r.handler.length && ['POST', 'PUT', 'DELETE'].includes(req.method) && !r.rawBody ? await readBody(req, r.isPublic ? 4096 : 32 * 1024 * 1024) : {};
    const out = await r.handler({ req, res, url, body, session });
    if (out !== undefined && !res.headersSent) send(res, 200, out);
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error(e);
    if (!res.headersSent) send(res, status, { error: e.message, ...(e.extra || {}) });
    else res.end();
  }
}

// ---------------------------------------------------------------------------
// Signed repository resource links: /r/<token>/<repository-relative path>.
// HTML documents (the HTML reader's preview resources and "Open HTML in
// browser") load their relative images, styles and pages through them. A
// token is bound to one browser session and one repository and expires; the
// session must still be valid. Responses are sandboxed (an opaque origin
// without the workbench's cookies), so a document's scripts cannot reach the
// workbench.

const RESOURCE_TTL_MS = 12 * 3600_000;
let resourceKey = null;
function resourceSecret() {
  if (resourceKey) return resourceKey;
  const f = path.join(CONFIG_DIR, 'resource.key');
  try { resourceKey = fs.readFileSync(f); } catch { /* new */ }
  if (!resourceKey || resourceKey.length < 32) {
    resourceKey = crypto.randomBytes(32);
    try { fs.writeFileSync(f, resourceKey, { mode: 0o600 }); } catch { /* in memory only */ }
  }
  return resourceKey;
}
function resourceToken(sessionId, repo) {
  const payload = Buffer.from(JSON.stringify({ s: sessionId, r: repo, e: Date.now() + RESOURCE_TTL_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', resourceSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}
/** A resource token for a share: no session, checked against the share on every request. */
// A share's token names only the share: guests never see server paths.
function shareResourceToken(shareId) {
  const payload = Buffer.from(JSON.stringify({ share: shareId, e: Date.now() + RESOURCE_TTL_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', resourceSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}
function checkResourceToken(token) {
  const [payload, sig] = String(token || '').split('.');
  if (!payload || !sig) return null;
  const want = crypto.createHmac('sha256', resourceSecret()).update(payload).digest('base64url');
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  let v;
  try { v = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { return null; }
  if (!v || Date.now() > v.e) return null;
  if (v.share) {
    const r = shares.resolveShare(v.share);
    if (!r.share) return null;
    return { ...v, r: r.share.repo, shared: r.share };
  }
  if (typeof v.r !== 'string') return null;
  if (!auth.activeSessionById(v.s)) return null;
  return v;
}

const SANDBOX_CSP = 'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads';
async function serveRepoResource(req, res, url) {
  const m = /^\/r\/([^/]+)\/(.*)$/.exec(url.pathname);
  const v = m && checkResourceToken(m[1]);
  if (!v) { res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('This link expired or its session ended. Open the file again from WebAiTeX.'); return; }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
  let rel;
  try { rel = decodeURIComponent(m[2]); } catch { res.writeHead(400); res.end(); return; }
  // A share's resource paths are relative to the shared document's directory
  // and stay inside it (also after resolving symbolic links): images, styles
  // and fonts only — guests' previews run no scripts.
  if (v.shared) {
    const dir = path.posix.dirname(v.shared.rel);
    const joined = path.posix.normalize(path.posix.join(dir, rel));
    const inside = !rel.split('/').includes('..') && (dir === '.' ? !joined.startsWith('../') : joined.startsWith(`${dir}/`));
    if (!inside || !/\.(png|jpe?g|gif|svg|webp|avif|bmp|ico|css|woff2?|ttf|otf)$/i.test(rel)) { res.writeHead(404); res.end(); return; }
    try {
      const realDir = await fsp.realpath(path.join(v.r, dir));
      const real = await fsp.realpath(path.join(v.r, joined));
      if (real !== realDir && !real.startsWith(realDir + path.sep)) { res.writeHead(404); res.end(); return; }
    } catch { res.writeHead(404); res.end(); return; }
    rel = joined;
  }
  let abs;
  try { abs = repoPath(v.r, rel); } catch { res.writeHead(400); res.end(); return; }
  // Internal state stays private.
  if (rel.split('/').some((seg) => seg === '.git' || seg === LOCAL_DIR)) { res.writeHead(404); res.end(); return; }
  res.setHeader('Content-Security-Policy', SANDBOX_CSP);
  res.setHeader('Referrer-Policy', 'no-referrer');
  try { await streamFile(req, res, abs, { contentType: /\.html?$/i.test(abs) ? 'text/html; charset=utf-8' : undefined }); }
  catch (e) { if (!res.headersSent) { res.writeHead(e.status || 404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(e.message); } }
}

route('POST', '/api/html/token', async ({ body, session }) => {
  // The repository picker's preview: any absolute directory the service account can read.
  if (body.dir) return { base: `/r/${resourceToken(session.id, absPath(body.dir))}/`, ttlMs: RESOURCE_TTL_MS };
  const repo = repoOf(body.repo);
  return { base: `/r/${resourceToken(session.id, repo)}/`, ttlMs: RESOURCE_TTL_MS };
});

// ---------------------------------------------------------------------------
// Local control socket for `webaitex revoke` while the server is running.

let listening = null; // { host, port, proto, overrides, startedAt }

function statusReport() {
  return { running: true, pid: process.pid, version: VERSION, mode: MODE, ...listening };
}

function startControlSocket() {
  const sock = path.join(CONFIG_DIR, 'control.sock');
  try { fs.unlinkSync(sock); } catch { /* none */ }
  const srv = net.createServer((c) => {
    let buf = '';
    c.on('data', (d) => {
      buf += d;
      const i = buf.indexOf('\n');
      if (i < 0) return;
      let cmd;
      try { cmd = JSON.parse(buf.slice(0, i)); } catch { c.end('{"error":"bad request"}\n'); return; }
      let result;
      if (cmd.op === 'list') result = { sessions: auth.listSessions() };
      else if (cmd.op === 'status') result = statusReport();
      else if (cmd.op === 'revoke') result = { removed: cmd.all ? auth.revokeAll() : auth.revoke(cmd.ids || []) };
      else if (cmd.op === 'passkeys') result = { passkeys: passkeys.list(), config: passkeys.rpConfig() };
      else if (cmd.op === 'passkeys-revoke') {
        const removed = passkeys.remove(cmd.all ? passkeys.list().map((p) => p.id) : cmd.ids || []);
        result = { removed, sessions: auth.revokeByPasskey(removed) };
      }
      else result = { error: 'unknown op' };
      c.end(`${JSON.stringify(result)}\n`);
    });
  });
  srv.listen(sock, () => { try { fs.chmodSync(sock, 0o600); } catch { /* ignore */ } });
  // Without it, `webaitex status`, `sessions` and `revoke` cannot reach this process (e.g. a configuration path longer than a socket path may be).
  srv.on('error', (e) => console.error(`Control socket ${sock} unavailable: ${e.message}`));
  return srv;
}

export async function startServer({ host, port, local = false } = {}) {
  const cfg = loadConfig();
  let h = host || process.env.WEBAITEX_HOST || cfg.host;
  if (local) {
    // Local mode never listens beyond this computer. An explicit non-loopback
    // address is an error; one saved for authenticated mode is replaced.
    if (!isLoopbackHost(h)) {
      if (host || process.env.WEBAITEX_HOST) throw new Error(`Local mode listens on this computer only; ${h} is not a loopback address. Use --host 127.0.0.1, or authenticated mode for remote access.`);
      console.log(`Local mode: ignoring the saved host ${h}; listening on 127.0.0.1.`);
      h = '127.0.0.1';
    }
    MODE = 'local';
    auth.enableLocalMode();
  }
  const p = Number(port || process.env.WEBAITEX_PORT || cfg.port);
  // Where the listening address came from, so `webaitex status` can say what a restart applies.
  const overrides = {
    host: host ? { from: 'command line (--host)', value: host } : process.env.WEBAITEX_HOST ? { from: 'environment (WEBAITEX_HOST)', value: process.env.WEBAITEX_HOST } : null,
    port: port ? { from: 'command line (--port)', value: Number(port) } : process.env.WEBAITEX_PORT ? { from: 'environment (WEBAITEX_PORT)', value: Number(process.env.WEBAITEX_PORT) } : null,
  };
  let server;
  if (cfg.tlsCert && cfg.tlsKey) {
    server = https.createServer({ cert: fs.readFileSync(cfg.tlsCert), key: fs.readFileSync(cfg.tlsKey) }, handle);
  } else server = http.createServer(handle);
  server.requestTimeout = 0;

  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (!['/ws', '/ws/terminal'].includes(url.pathname) || !sameOrigin(req)) { socket.destroy(); return; }
    if (LOCAL() && localDenial(req, { strict: true })) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
    const session = LOCAL() ? auth.localModeSession() : auth.lookup(auth.parseCookies(req.headers.cookie)[auth.COOKIE_NAME]);
    if (!session) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
    if (url.pathname === '/ws/terminal') {
      let cwd;
      try { cwd = terminalDirectory(url.searchParams.get('cwd')); } catch (e) { socket.write(`HTTP/1.1 ${e.status || 400} Bad Request\r\n\r\n`); socket.destroy(); return; }
      wss.handleUpgrade(req, socket, head, (ws) => {
        auth.touch(session, clientIp(req), 'Opened a terminal');
        attachTerminal(ws, { cwd, rows: Number(url.searchParams.get('rows')), cols: Number(url.searchParams.get('cols')), sessionId: session.id });
      });
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const entry = { ws, sessionId: session.id, repo: null, held: null };
      sockets.add(entry);
      // The repository file index lives while a workbench has the repository open.
      const hold = (repo) => { if (entry.held === repo) return; if (entry.held) releaseIndex(entry.held); entry.held = repo; if (repo) holdIndex(repo); };
      ws.on('message', (data) => {
        let m; try { m = JSON.parse(String(data)); } catch { return; }
        if (m.type === 'unsubscribe') { entry.repo = null; hold(null); }
        if (m.type === 'subscribe' && m.repo) {
          try {
            const repo = files.agentDirectory(m.repo, m.directoryOnly === true);
            entry.repo = repo;
            if (m.directoryOnly !== true) { wireContext(getRepoContext(repo)); hold(repo); } else hold(null);
            ws.send(JSON.stringify({ type: 'subscribed', repo, running: agents.running(repo), tasks: taskMonitor.list(repo) }));
          } catch (e) { ws.send(JSON.stringify({ type: 'error', message: e.message })); }
        }
        if (m.type === 'ping') ws.send('{"type":"pong"}');
      });
      ws.on('close', () => { sockets.delete(entry); hold(null); });
    });
  });

  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(p, h, resolve); });
  const proto = cfg.tlsCert ? 'https' : 'http';
  const addr = server.address();
  listening = { host: addr && typeof addr === 'object' ? addr.address : h, port: addr && typeof addr === 'object' ? addr.port : p, proto, overrides, startedAt: Date.now() };
  startControlSocket();
  sweepOrphanTempDirs();
  console.log(`WebAiTeX ${VERSION} listening on ${proto}://${h.includes(':') ? `[${h}]` : h}:${listening.port} (${MODE === 'local' ? 'local mode: no sign-in, this computer only' : 'authenticated mode'})`);
  // Fetch model lists for all configured native agents at startup.
  agents.refreshModels().catch((e) => console.error('model list:', e.message));
  const shutdown = () => { agents.shutdown(); for (const c of allContexts()) c.dispose(); removeSessionTempDirsSync(); process.exit(0); };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return server;
}

export { relPath };
