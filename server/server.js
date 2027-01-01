// HTTP and WebSocket server.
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
import * as handoff from './handoff.js';
import { resolveDesktopOpen } from './desktopresolve.js';
import { saveIcon, iconPath, pruneIcons } from './icons.js';
import { latestFor, startLatestChecks, checkLatest } from './latest.js';
import * as updates from './updates.js';
import { ownUpdateCommand, terminalInfo, webaitexCommand } from './cliinstall.js';
import { startUpdate, updateJob } from './cliupdate.js';
import { terminalPlaces } from './shells.js';
import * as convpage from './convpage.js';
import * as idempotency from './idempotency.js';
import { findSessionFile as claudeSessionFile } from './agents/claude.js';
import { loadConfig, saveConfig, fileBrowserRoot, addRecentRepository, addRecentFilter, recentRepositories, removeRecentRepository, CONFIG_DIR, DEFAULTS } from './config.js';
import { compareHost } from '../shared/hostcheck.js';
import { relativeTo, completeRepo, writeAddress } from '../shared/links.js';
import { isExplainPage } from '../shared/explain.js';
import { pageFile, servePage } from './pages.js';
import { holdFolder, releaseFolder } from './folderwatch.js';
import { parseReplyRef, replyRef } from '../shared/replyref.js';
import { checkSettings, applySettings } from './settings.js';
import * as files from './files.js';
import { configFilesIn } from './configfiles.js';
import { HttpError, assertRepo, repoPath, relPath, canWrite, LOCAL_DIR } from './files.js';
import { findRoot, paperOfPdf, listPapers, synctexForward, synctexReverse, paperSourceFiles, toRepoRelOrAbs, resetTexInstallRoot } from './papers.js';
import { texStatus } from './texenv.js';
import { fileKind } from './filekind.js';
import { ownWrite } from './ownwrites.js';
import { textHash } from './undo.js';
import { getRepoContext, openRepoContext, allContexts, dropRepoContext } from './repos.js';
import { normalizeStore, draftIsEmpty } from '../shared/draftmodel.js';
import * as git from './git.js';
import { nameOfImage } from './imagenames.js';
import { hasAudio, watchRecordings } from './voicesend.js';
import { currentType, peekType, setType, settleType, promiseType } from './repotype.js';
import { lastProjects, listProjects, projectsChanged, makeProjects, folderKind, projectOpened, readFilter, createFilter, saveFilter } from './projects.js';
import { isProject, peekNotes, setTags } from './projectnotes.js';
import { REPO_TYPES } from '../shared/repotypes.js';
import { searchRepo, searchFiles, applyReplacements, makeMatcher } from './search.js';
import { agents, AGENTS } from './agents/index.js';
import { NATIVE_NAMES } from '../shared/agentnames.js';
import { whileRunning } from '../shared/chattimes.js';
import { historyStamp as antigravityStamp } from './agents/antigravity.js';
import { copyFile as agyImageCopy } from './agents/agysent.js';
import { sandboxStatus, removeSessionTempDirsSync, sweepOrphanTempDirs } from './sandbox.js';
import { attachTerminal, closeTerminals, terminalDirectory } from './terminal.js';
import { temDir, alignRows } from './review.js';
import { ENCODINGS, normalizeEncoding, newTexContent } from './encoding.js';
import { paperCompletions, mathPreview, resolveGraphic } from './texassist.js';
import { conversationMeta, nativeTitle, setConversationMeta } from './conversations.js';
import * as notify from './notify.js';
import { watchAgents } from './notify-agents.js';
import { startMarkdownRound, endMarkdownRound, markdownChange, markdownSources, markdownCounts, markMarkdownSeen } from './mdrounds.js';
import { refPreview, linePreview } from './texrefpreview.js';
import { markPlaces, MAX_LINKS } from './markplaces.js';
import { pageLayout } from './pagelayout.js';
import { paperOutline } from './outline.js';
import { displayTable, noteTables } from './texdisplay.js';
import { texIndexActivity } from './texindex.js';
import { lockHolder } from './codexlock.js';
import * as fsops from './fsops.js';
import * as shares from './shares.js';
import * as trash from './trash.js';
import * as entries from './entries.js';
import { holdIndex, releaseIndex } from './fileindex.js';
import { readMargins, writeMargins, validMargins } from './pdfmargins.js';
import { codexServer, lastFinishedTurn } from './agents/codex.js';
import { localDir, openWorkspace, positionsFromPhone, readWorkspace, writeWorkspace, afterSave, saveAttachment, copyRepoImage, writeAttachment, attachmentPath, draftMessage, keepDraft, draftGone, workspaceDir, withoutDrafts, releaseSavedDraft, imageArrived, missingImages, withArrived, mergeDrafts, currentDrafts, draftsChanged, draftsRev } from './draftstore.js';
import { createQueues } from './agentqueue.js';
import { isNewConversation } from '../shared/convid.js';
import { conversationSettings } from '../web/agentsettings.js';
import { isUuid } from '../shared/draftmodel.js';
import { AUDIO_MIME } from '../shared/recording.js';
import { publicIp, peerAddress } from '../shared/ip.js';
import { localCheck, isLoopbackHost, serverSignals, localModeWarning, reportedAddress, isLocalHostName } from './localmode.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
// WEBAITEX_TEST_VERSION: tests only (a page noticing a server update, test/e2e.test.js).
const VERSION = process.env.WEBAITEX_TEST_VERSION || JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
// The one desktop version this release works with: electron/package.json's
// in this checkout (a release check keeps it at most the server version, and
// equal to it when electron/ changed). Reported before sign-in in both modes.
const DESKTOP_VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'electron', 'package.json'), 'utf8')).version;

// 'auth' (browser sign-in, for remote use) or 'local' (no sign-in, this computer only); set by startServer.
let MODE = 'auth';
const LOCAL = () => MODE === 'local';
// Routes of the sign-in flow, which local mode does not have.
const SIGN_IN_ROUTES = new Set(['/api/login/request', '/api/login/status', '/api/login', '/api/session/verify/start', '/api/session/verify', '/api/logout',
  '/api/passkey/status', '/api/passkey/login/options', '/api/passkey/login',
  '/api/passkey/handoff', '/api/passkey/handoff/view', '/api/passkey/handoff/options', '/api/passkey/handoff/approve', '/api/passkey/handoff/poll', '/api/passkey/handoff/cancel']);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8', '.tex': 'text/plain; charset=utf-8', '.bib': 'text/plain; charset=utf-8',
  '.map': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.bcmap': 'application/octet-stream', '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.djvu': 'image/vnd.djvu', '.djv': 'image/vnd.djvu', '.bmp': 'image/bmp', '.avif': 'image/avif',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac',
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

/** The request source IP: the direct peer (never a forwarding header), IPv4-mapped shown as IPv4. */
const peerIp = (req) => peerAddress(req.socket.remoteAddress);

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

/**
 * Why a request's Origin does not match the address it arrived at (the Host
 * header and the protocol): null when it matches or has no Origin, else
 * { reason: 'host-port-mismatch' | 'origin-mismatch', origin, host }.
 */
function originMismatch(req) {
  const origin = req.headers.origin;
  if (!origin) return null;
  return compareHost({ origin, host: req.headers.host, protocol: isHttps(req) ? 'https:' : 'http:' });
}
const sameOrigin = (req) => !originMismatch(req);

// Each distinct Origin and Host pair is logged once (a misconfigured proxy fails every request).
const loggedMismatches = new Set();
function logMismatch(m) {
  const key = `${m.origin} ${m.host}`;
  if (loggedMismatches.has(key) || loggedMismatches.size > 200) return;
  loggedMismatches.add(key);
  console.error(m.reason === 'host-port-mismatch'
    ? `Cross-origin request rejected: the browser uses ${m.expected}, but the Host header is ${m.host || '(none)'}. The reverse proxy drops the port; in nginx use "proxy_set_header Host $http_host;".`
    : `Cross-origin request rejected: Origin ${m.origin}, Host ${m.host || '(none)'}. The reverse proxy must forward the public host name and port unchanged.`);
}

const KEPT = 'private, max-age=31536000, immutable';
/** keep: 'always', for an address whose content never changes (the browser keeps it); 'check', to ask each time whether it still is the same. */
async function streamFile(req, res, abs, { contentType, download = false, keep = null } = {}) {
  let st;
  try { st = await fsp.stat(abs); } catch { throw new HttpError(404, 'File not found'); }
  if (!st.isFile()) throw new HttpError(400, 'Not a file');
  const type = contentType || MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream';
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': keep === 'always' ? KEPT : keep ? 'private, no-cache' : 'no-store', 'Last-Modified': st.mtime.toUTCString(), 'X-Content-Type-Options': 'nosniff' };
  if (keep === 'check') {
    headers.ETag = `"${st.size}-${Math.round(st.mtimeMs * 1000)}"`;
    if (req.headers['if-none-match'] === headers.ETag) { res.writeHead(304, headers); res.end(); return; }
  }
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

/** The server root in effect (Settings → Root, or the home directory), as a real path. */
function effectiveRoot() {
  const r = fileBrowserRoot();
  try { return fs.realpathSync(r); } catch { return r; }
}

function settingsView() {
  const c = loadConfig();
  const keys = Object.keys(DEFAULTS);
  const out = {};
  for (const k of keys) out[k] = c[k];
  return out;
}

// ---------------------------------------------------------------------------
// Routes.

const routes = [];
function route(method, pattern, handler, { public: isPublic = false, rawBody = false } = {}) {
  routes.push({ method, pattern, handler, isPublic, rawBody });
}

const q = (url, k) => url.searchParams.get(k);
const repoOf = (v) => assertRepo(v);

// Before sign-in too: the version and the desktop app minimum (for the desktop
// apps), and the Host header as received, so that the sign-in screen can warn
// when a reverse proxy drops the port before any sign-in is attempted.
route('GET', '/api/auth', async ({ session, req }) => {
  // The server's Language and Appearance (Settings → UI): the sign-in screen follows them too.
  const cfg = loadConfig();
  // About (0.4.0 §3): the latest Release on GitHub, when a check has succeeded.
  const lt = latestFor(VERSION);
  const common = { version: VERSION, desktopVersion: DESKTOP_VERSION, host: req.headers.host || '', passkeyHandoff: true, uiLanguage: cfg.uiLanguage, uiAppearance: cfg.uiAppearance, ...(lt ? { latest: lt } : {}) };
  if (LOCAL()) return { mode: 'local', authenticated: true, verify: false, sessionId: session.id, ...common };
  const stale = !session && auth.lookupAny(auth.parseCookies(req.headers.cookie)[auth.COOKIE_NAME]);
  const insecure = insecureAddress(req, cfg);
  return { mode: 'auth', authenticated: !!session, verify: !!stale, sessionId: session ? session.id : null, ...(insecure ? { httpWarning: { address: insecure } } : {}), ...common };
}, { public: true });

/**
 * Sign-in mode (update37): the address of a page opened over HTTP at an
 * address that isn't this computer, when its banner shows (not turned off in
 * Settings, nor at this exact address); else null.
 */
function insecureAddress(req, cfg = loadConfig()) {
  const a = reportedAddress(req);
  if (!a || a.scheme !== 'http' || isLocalHostName(a.host) || cfg.httpWarning === false) return null;
  return (cfg.httpWarningDismissed || []).includes(a.text) ? null : a.text;
}
// Don't show again (signed in only: the sign-in page has Close only): remembered for this exact address.
route('POST', '/api/settings/http-warning/dismiss', async ({ body }) => {
  const a = typeof body.address === 'string' ? body.address : '';
  if (!/^http:\/\/[^/?#\s]{1,300}$/.test(a)) throw new HttpError(400, 'Invalid address');
  const cur = loadConfig().httpWarningDismissed || [];
  if (!cur.includes(a)) saveConfig({ httpWarningDismissed: [...cur, a].slice(-50) });
  broadcastAll({ type: 'settings', settings: settingsView(), root: effectiveRoot() });
  return { ok: true };
});

// ---- Restart backend (update28): who brings this process back, and what a restart would interrupt.
/** The exit code of a requested restart: not 0, so systemd (Restart=on-failure) and launchd (SuccessfulExit=false) start it again. */
const RESTART_EXIT_CODE = 75;
let exitForRestart = null;
/** What manages this process: 'desktop' (the app restarts it), 'systemd', 'launchd' or null (started by hand: no restart). */
export function managedBy(env = process.env) {
  if (env.WEBAITEX_MANAGED_BY === 'desktop') return 'desktop';
  // Set in the service definition by scripts/service.sh.
  if (env.WEBAITEX_SERVICE === 'systemd' || env.WEBAITEX_SERVICE === 'launchd') return env.WEBAITEX_SERVICE;
  return null;
}
/** Running agent turns and builds in every repository (a restart interrupts them). */
function busyWork() {
  const agentsBusy = agents.running().map((e) => ({ repo: e.repo || null, agent: e.agent }));
  const builds = [];
  for (const ctx of allContexts()) for (const p of ctx.papers.values()) if (p.state === 'building') builds.push(p.mainAbs || ctx.repo);
  return { agents: agentsBusy, builds };
}
// ---- update checks and notices (update28)
/** The notices due at this sign-in (local mode: this start of the backend), once; rechecked here first. */
route('GET', '/api/updates/notices', async ({ session }) => {
  const owed = LOCAL() ? updates.takeLocalNotices() : auth.takeUpdateNotices(session);
  if (!owed) return { notices: [] };
  return { notices: await updates.pendingNotices({ version: VERSION, latest: latestFor(VERSION) }) };
});
/** A CLI's versions: the installed one (read now), the running one and the latest known, with how to update it. */
route('GET', '/api/updates/cli', async ({ url }) => {
  const agent = q(url, 'agent');
  if (!updates.CLIS[agent]) throw new HttpError(400, 'Unknown agent');
  return { status: await updates.cliStatus(agent) };
});
/** Check for updates now: WebAiTeX (GitHub) or one CLI (its registry), bypassing the 6-hour schedule. */
route('POST', '/api/updates/check', async ({ body }) => {
  const target = String((body && body.target) || '');
  if (target === 'webaitex') {
    const r = await checkLatest();
    if (!r) return { ok: false, error: 'GitHub could not be reached.' };
    return { ok: true, version: VERSION, latest: latestFor(VERSION) };
  }
  if (!updates.CLIS[target]) throw new HttpError(400, 'Unknown update target');
  await terminalPlaces({ fresh: true }); // (the user may have changed what the names lead to)
  const r = await updates.checkCli(target);
  const status = await updates.cliStatus(target);
  if (!status.installed) return { ok: false, error: 'not-installed', status };
  return r.ok ? { ok: true, status } : { ok: false, error: r.error, status };
});
/**
 * Update a CLI with one tap (phones): the server's own command runs here, in the
 * background; the body only names the CLI. Then the processes reload, busy ones
 * once idle. An update that already runs goes on.
 */
route('POST', '/api/updates/run', async ({ body }) => {
  const agent = String((body && body.agent) || '');
  if (!Object.hasOwn(updates.CLIS, agent)) throw new HttpError(400, 'Unknown agent');
  if (!startingUpdate.has(agent)) startingUpdate.set(agent, beginUpdate(agent).finally(() => startingUpdate.delete(agent)));
  await startingUpdate.get(agent);
  return { status: await updates.cliStatus(agent) };
});
const startingUpdate = new Map(); // agent → the request that is starting its update
async function beginUpdate(agent) {
  if ((updateJob(agent) || {}).state === 'running') return;
  const st = await updates.cliStatus(agent);
  // (An update that failed may have left no CLI: Retry runs its command again.)
  const cli = updates.CLIS[agent];
  const how = await ownUpdateCommand(agent, cli, { executable: cli.path() });
  if (!st.update && !(st.job && st.job.state === 'failed')) throw new HttpError(409, 'There is no update to install.');
  if (st.installed && (!how.method || how.sudo)) throw new HttpError(409, 'WebAiTeX cannot update this CLI by itself.');
  startUpdate(agent, {
    command: st.installed ? how.command : st.job.command, from: st.installed || st.job.from, to: st.latest || st.job.to,
    installed: () => updates.installedVersion(agent),
    applied: async () => { await agents.reloadCli(agent).catch((e) => console.error('reload:', e.message)); await updates.markLoaded(agent); },
    changed: () => broadcastAll({ type: 'cli-update', agent }),
  });
}
/** Reload: restart the CLI's processes WebAiTeX launched (busy ones once idle), then its model list. */
route('POST', '/api/agents/reload', async ({ body }) => {
  const agent = String((body && body.agent) || '');
  if (!updates.CLIS[agent]) throw new HttpError(400, 'Unknown agent');
  const capabilities = await agents.reloadCli(agent);
  await updates.markLoaded(agent);
  return { capabilities, status: await updates.cliStatus(agent) };
});

route('GET', '/api/server/restart', async () => {
  const by = managedBy();
  return { managedBy: by, canRestart: by === 'systemd' || by === 'launchd', ...busyWork() };
});
route('POST', '/api/server/restart', async () => {
  const by = managedBy();
  if (by === 'desktop') throw new HttpError(409, 'The desktop app runs this backend: restart it from the app.', { managedBy: by });
  if (by !== 'systemd' && by !== 'launchd') throw new HttpError(409, 'This backend was started by hand, so nothing would start it again. Restart it where it runs.', { managedBy: by });
  // Answer first, then exit: the service manager starts it again.
  setTimeout(() => { if (exitForRestart) exitForRestart(); else process.exit(RESTART_EXIT_CODE); }, 300);
  return { ok: true, managedBy: by };
});

/** A login event (sign-in or restoration) for the notification channels; never blocks the login. */
function loginEvent(s, req, method) {
  notify.deliver('loginLog', {
    at: Date.now(), method, device: auth.describeUserAgent(req.headers['user-agent']), firstIp: s.browserIp || null, currentIp: s.currentIp || null, firstPeerIp: s.peerIp || null, currentPeerIp: s.currentPeerIp || null, sessionRecord: s.id,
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
  if (LOCAL()) return { mode: 'local', version: VERSION, authenticated: true, sessionId: session.id };
  const token = auth.parseCookies(req.headers.cookie)[auth.COOKIE_NAME];
  const s = auth.lookupAny(token);
  const base = { mode: 'auth', version: VERSION };
  if (!s) return { ...base, authenticated: false };
  if (auth.needsVerification(s)) return { ...base, authenticated: false, verify: { channels: notify.codeChannels(), lastVisit: auth.lastVisitOf(s) } };
  const r = auth.restoreVisit(s, clientIp(req), reportedIp(body), peerIp(req));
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
    code: v.code, minutes: Math.round(auth.VERIFY_CODE_TTL_MS / 60000), ip: reportedIp(body), peerIp: peerIp(req), device: auth.describeUserAgent(req.headers['user-agent']),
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
  auth.restoreVisit(s, ip, reportedIp(body), peerIp(req));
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
  const r = auth.startLogin({ ip, userAgent: req.headers['user-agent'], browserIp, peerIp: peerIp(req) }, previous);
  res.setHeader('Set-Cookie', auth.sessionCookie(r.binding, {
    name: auth.REQUEST_COOKIE, secure: secureCookie(req), maxAgeSec: auth.REQUEST_TTL_MS / 1000,
  }));
  return { requestId: r.id, expiresAt: r.expiresAt, command: `${await webaitexCommand()} login ${r.id}`, account: terminalInfo().account };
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
  const r = auth.issueSession({ ip, userAgent: req.headers['user-agent'], browserIp: reportedIp(body), peerIp: peerIp(req) }, 'Passkey', { passkeyId: cred.id });
  r.session.activity[0] = { ...r.session.activity[0], what: `Signed in with passkey “${cred.name}”` };
  // A passkey sign-in in a browser away for more than 30 days replaces its old session.
  const stale = auth.lookupAny(auth.parseCookies(req.headers.cookie)[auth.COOKIE_NAME]);
  if (stale && stale.id !== r.session.id) auth.revoke([stale.id], 'replaced');
  setSessionCookie(req, res, r.token, r.session);
  loginEvent(r.session, req, 'Passkey');
  return { ok: true, sessionId: r.session.id };
}, { public: true });

// ---------------------------------------------------------------------------
// The desktop app: passkey sign-in through the system browser (handoff.js).
// The app starts and polls a transaction; the browser page (/?passkey-handoff=<id>)
// approves it with a fresh passkey without touching the browser's own session.

const handoffOrigin = (o) => (typeof o === 'string' && passkeys.originAllowed(o) && o.startsWith('https://') ? o : null);

route('POST', '/api/passkey/handoff', async ({ req, body }) => {
  noLocalPasskeys();
  if (auth.rateLimited(clientIp(req), 'start')) throw new HttpError(429, 'Too many sign-in requests. Try again in a minute.');
  const origin = handoffOrigin(body?.origin);
  if (!origin) throw new HttpError(400, 'Passkeys are not set up for this address.', { reason: 'origin' });
  try { return handoff.start({ challenge: body?.challenge, origin }); } catch (e) { throw handoffHttp(e); }
}, { public: true });

route('GET', '/api/passkey/handoff/view', async ({ url }) => {
  noLocalPasskeys();
  const v = handoff.view(q(url, 'id'));
  if (!v) throw new HttpError(404, 'This sign-in request is no longer valid. Start again in the app.', { reason: 'unknown' });
  return v;
}, { public: true });

route('POST', '/api/passkey/handoff/options', async ({ req, body }) => {
  noLocalPasskeys();
  if (auth.rateLimited(clientIp(req), 'start')) throw new HttpError(429, 'Too many sign-in requests. Try again in a minute.');
  const v = handoff.view(body?.id);
  if (!v || v.state !== 'pending') throw new HttpError(410, 'This sign-in request is no longer valid. Start again in the app.', { reason: 'gone' });
  if (pageOrigin(req) !== v.origin) throw new HttpError(403, 'This sign-in request belongs to another address.', { reason: 'origin' });
  // A fresh approval, bound to this transaction (whatever session the browser has).
  return passkeys.authenticationOptions({ origin: pageOrigin(req), kind: 'handoff', sessionId: body.id });
}, { public: true });

route('POST', '/api/passkey/handoff/approve', async ({ req, body }) => {
  noLocalPasskeys();
  if (auth.rateLimited(clientIp(req), 'redeem')) throw new HttpError(429, 'Too many attempts. Wait a minute and try again.');
  const cred = await passkeys.verifyAuthentication({ origin: pageOrigin(req), challengeId: body?.challengeId, response: body?.response, kind: 'handoff', sessionId: body?.id });
  try { handoff.approve(body?.id, { origin: pageOrigin(req), passkeyId: cred.id, passkeyName: cred.name }); } catch (e) { throw handoffHttp(e); }
  return { ok: true };
}, { public: true });

route('POST', '/api/passkey/handoff/poll', async ({ req, res, body }) => {
  noLocalPasskeys();
  let r;
  try { r = handoff.poll(body?.id, { verifier: body?.verifier, origin: body?.origin }); } catch (e) { throw handoffHttp(e); }
  if (r.state !== 'approved') return { state: r.state };
  // A separate session for the app, linked to the passkey (revoking the passkey ends it).
  const s = auth.issueSession({ ip: clientIp(req), userAgent: req.headers['user-agent'], peerIp: peerIp(req) }, 'Passkey', { passkeyId: r.passkeyId });
  s.session.activity[0] = { ...s.session.activity[0], what: `Signed in with passkey “${r.passkeyName}” through the browser (desktop app)` };
  setSessionCookie(req, res, s.token, s.session);
  loginEvent(s.session, req, 'Passkey (desktop app, through the browser)');
  return { state: 'signed-in', sessionId: s.session.id };
}, { public: true });

route('POST', '/api/passkey/handoff/cancel', async ({ body }) => ({ ok: handoff.cancel(body?.id, { verifier: body?.verifier }) }), { public: true });

function handoffHttp(e) {
  return e instanceof handoff.HandoffError ? new HttpError(e.status, e.message, { reason: e.reason }) : e;
}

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

// The reminder after a sign-in: shown once per sign-in, while no passkey is registered and the user hasn't opted out.
route('GET', '/api/passkeys/reminder', async ({ session }) => {
  if (LOCAL()) return { show: false };
  const wanted = loadConfig().passkeyReminder !== false && passkeys.list().length === 0;
  // Asking consumes this sign-in's reminder: a reload or another repository does not ask again.
  const owed = auth.takePasskeyReminder(session);
  return { show: wanted && owed };
});
// Don't ask again: on this server, for every browser and the desktop app.
route('POST', '/api/passkeys/reminder', async ({ body }) => {
  noLocalPasskeys();
  if (body && body.never === true) saveConfig({ passkeyReminder: false });
  return { ok: true };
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
  const r = auth.startLogin({ ip: clientIp(req), userAgent: req.headers['user-agent'], browserIp: reportedIp(body), peerIp: peerIp(req), purpose: 'passkey', sessionId: session.id }, previous);
  res.setHeader('Set-Cookie', auth.sessionCookie(r.binding, { name: AUTHORIZE_COOKIE, secure: secureCookie(req), maxAgeSec: auth.REQUEST_TTL_MS / 1000 }));
  return { requestId: r.id, expiresAt: r.expiresAt, command: `${await webaitexCommand()} login ${r.id}`, account: terminalInfo().account };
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

route('GET', '/api/settings', async () => ({ settings: settingsView(), root: effectiveRoot(), texTools: texStatus(), configDir: CONFIG_DIR, sandbox: sandboxStatus(), version: VERSION, checkout: ROOT, listen: listening && { host: listening.host, port: listening.port, overrides: listening.overrides }, home: process.env.HOME, platform: process.platform, terminal: terminalInfo(), encodings: ENCODINGS, templateDefaults: { gitignore: DEFAULTS.gitignoreTemplate, latexmkrc: DEFAULTS.latexmkrcTemplate } }));
route('PUT', '/api/settings', async ({ body }) => {
  const patch = await checkSettings(body, { local: LOCAL() });
  const prev = { ...loadConfig() };
  const before = new Map(allContexts().map((ctx) => [ctx, ctx.settings]));
  saveConfig(patch);
  // Repositories that follow a changed global setting change with it at once.
  for (const [ctx, b] of before) ctx.settingsChanged(b);
  if ('userAvatar' in patch || 'agentAppearance' in patch) pruneIcons(loadConfig()).catch(() => {});
  broadcastAll({ type: 'settings', settings: settingsView(), root: effectiveRoot() });
  // A different TeX environment can change the output without any source
  // change: mark open papers stale and force latexmk to rerun.
  if ('texBinDir' in patch && patch.texBinDir !== prev.texBinDir) resetTexInstallRoot();
  if (['latexmkPath', 'texBinDir'].some((k) => k in patch && patch[k] !== prev[k])) {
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
const PREFERENCE_KEYS = ['theme', 'activityIcons', 'swapPanels', 'swapSplit', 'autoBuild', 'reviewMode', 'trimDefault', 'uiLanguage', 'uiAppearance', 'agentDefaults', 'predictNext', 'contextReminder',
  'readerDefaults', 'editorDefaults', 'gitignoreTemplate', 'latexmkrcTemplate', 'newTexDefaults', 'mdEncoding', 'gestures', 'keyBindings', 'reverseTrackpadTabs', 'reverseWheelTabs', 'userAvatar', 'autoFocusPrompt'];
route('POST', '/api/settings/restore-defaults', async () => {
  const patch = {};
  for (const k of PREFERENCE_KEYS) if (k in DEFAULTS) patch[k] = structuredClone(DEFAULTS[k]);
  // The uploaded model icons go (the native ones show); the model names and their switches stay.
  const cur = loadConfig().agentAppearance;
  patch.agentAppearance = Object.fromEntries(Object.entries(cur).map(([a, v]) => [a, { ...v, icon: '' }]));
  const before = new Map(allContexts().map((ctx) => [ctx, ctx.settings]));
  saveConfig(patch);
  for (const [ctx, b] of before) ctx.settingsChanged(b);
  pruneIcons(loadConfig()).catch(() => {});
  broadcastAll({ type: 'settings', settings: settingsView(), root: effectiveRoot() });
  return { settings: settingsView(), keys: Object.keys(patch) };
});

// Uploaded model icons and avatars (icons.js): a PNG of at most 256 × 256 and 512 KB in, its name out.
route('PUT', '/api/icons', async ({ req }) => ({ name: await saveIcon(req) }), { rawBody: true });
route('GET', '/api/icons', async ({ url, req, res }) => {
  await streamFile(req, res, iconPath(q(url, 'name')), { contentType: 'image/png' });
  return undefined;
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
  const { recent, opened, filters } = recentRepositories(files.isGitRepo);
  return { ...listing, repoRoot, root: fileBrowserRoot(), recent, recentOpened: opened, recentFilters: filters };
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
  // Its type: the one chosen in the form, from now on.
  setType(p, body.type);
  return { path: p, entry };
});
// The server root (web Settings → Root): where the repository browser starts,
// and what links and entries are relative to.
route('GET', '/api/fs/root', async () => ({ root: fileBrowserRoot(), home: os.homedir(), wslDistro: process.env.WSL_DISTRO_NAME || null }));

/** A path's real location: symbolic links resolved; for a missing path, its nearest existing parent's, plus the rest. */
function realLocation(p) {
  const abs = path.resolve(p);
  const rest = [];
  for (let d = abs; ; d = path.dirname(d)) {
    try { return path.join(fs.realpathSync(d), ...rest.reverse()); } catch { /* go up */ }
    if (d === path.dirname(d)) return abs;
    rest.push(path.basename(d));
  }
}

/**
 * Whether a path is inside the server root, decided after resolving `.`,
 * `..` and symbolic links (a link that leads out of the root counts as
 * outside): { inRoot, rel } with `rel` relative to the root (null outside).
 * The root is a convention for links and entries, not a security boundary.
 */
function rootRelation(p) {
  const rel = relativeTo(realLocation(fileBrowserRoot()), realLocation(p));
  return { inRoot: rel !== null, rel };
}
route('POST', '/api/fs/root-check', async ({ body }) => {
  const list = (Array.isArray(body.paths) ? body.paths : []).slice(0, 200).map(absPath);
  return { root: fileBrowserRoot(), results: Object.fromEntries(list.map((p) => [p, rootRelation(p)])) };
});
/**
 * A directory of this server (one the desktop app resolved, a folder chosen in
 * a dialog, a project in the table): whether it exists, is accessible and is
 * (or is inside) a Git repository, as Git says.
 */
route('GET', '/api/fs/dir-info', async ({ url }) => {
  const k = await folderKind(absPath(q(url, 'path')));
  if (k.kind === 'inside') return { path: path.join(k.repo, k.dir), isRepo: false, repoRoot: k.repo, writable: true };
  return { path: k.path, isRepo: k.kind === 'repo', repoRoot: k.kind === 'repo' ? k.path : null, writable: k.writable !== false };
});
// Recent repositories and filter files (the repository browser's Recent panel and the desktop app's Open Recent).
route('GET', '/api/fs/recent', async () => recentRepositories(files.isGitRepo));
route('POST', '/api/fs/recent/clear', async () => { saveConfig({ recentRepositories: [], recentOpened: {}, recentFilters: [] }); return { recent: [], opened: {}, filters: [] }; });
route('POST', '/api/fs/recent/remove', async ({ body }) => {
  removeRecentRepository(body.path);
  return recentRepositories(files.isGitRepo);
});

// ---- The Projects view (update46, projects.js).
/** Tags, a type or a last opening changed: the lists here and every page follow. */
function projectNews(dirs) {
  const changed = projectsChanged(dirs);
  broadcastAll({ type: 'projects', changed });
  return changed;
}
// The projects below a folder; `last`: the list of the last look, at once (or none).
route('GET', '/api/projects', async ({ url, req }) => {
  const dir = absPath(q(url, 'path'));
  return q(url, 'last') === '1' ? lastProjects(dir) || { projects: null } : listProjects(dir, req);
});
route('POST', '/api/projects/tags', async ({ body }) => {
  const dirs = projectList(body.paths);
  const change = { add: textList(body.add), remove: textList(body.remove) };
  for (const d of dirs) try { setTags(d, change); } catch (e) { throw new HttpError(403, `Cannot write in ${d}: ${e.code || e.message}`); }
  return { changed: projectNews(dirs) };
});
route('POST', '/api/projects/make', async ({ body }) => ({ made: makeProjects(pathList(body.paths)) }));
// Opening a folder (a project in the table, the desktop app's File → Open Repository or Folder…): what it is, and its own time when it lies in a larger repository.
route('POST', '/api/projects/open', async ({ body }) => {
  const dir = absPath(body.path);
  const k = await folderKind(dir);
  if (k.kind === 'inside' && projectOpened(dir)) projectNews([dir]);
  return k;
});
// Filter files: opening one (and saving one) puts it under Recently opened.
const openedFilter = (f) => { addRecentFilter(f.path); return { ...f, dir: path.dirname(f.path), recent: recentRepositories(files.isGitRepo) }; };
route('POST', '/api/filter/open', async ({ body }) => {
  const f = await readFilter(absPath(body.path));
  if (!f) throw new HttpError(400, 'This file is not a filter', { reason: 'invalid-entry' });
  return openedFilter(f);
});
route('POST', '/api/filter', async ({ body }) => openedFilter(await createFilter(absPath(body.dir), body.name, body.filter || {})));
route('PUT', '/api/filter', async ({ body }) => openedFilter(await saveFilter(absPath(body.path), body.filter || {})));

// Project entries (.webaitex files): open, preview and create.
route('GET', '/api/entry/resolve', async ({ url }) => {
  const entry = absPath(q(url, 'path'));
  if (files.isFilterFile(entry)) return { entry, filter: true };
  const parsed = await entries.readEntry(entry);
  const target = entries.entryTarget(entry, parsed);
  entries.checkRepository(target.repo, entry);
  const where = rootRelation(target.repo);
  if (!target.file) return { entry, repo: target.repo, file: null, ...where };
  if (target.fileError) return { entry, repo: target.repo, file: target.file, fileStatus: 'outside', ...where };
  return { entry, ...(await resolveRepoFile(target.repo, target.file)), ...where };
});
route('POST', '/api/entry/preview', async ({ body }) => entries.planEntry({ repo: body.repo, file: body.file || null, dir: body.dir || null, name: body.name || null }));
route('POST', '/api/entry/create', async ({ body }) => {
  const r = await entries.createEntry({ repo: body.repo, file: body.file || null, dir: body.dir || null, name: body.name || null });
  return { path: r.path, name: r.name, dir: r.dir, content: r.content };
});

// Repository browser (before a repository is open): absolute paths.
const absPath = (p) => { if (typeof p !== 'string' || !path.isAbsolute(p)) throw new HttpError(400, 'Absolute path required'); return path.resolve(p); };
const pathList = (v) => (Array.isArray(v) ? v : []).map(absPath);
const textList = (v) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string').slice(0, 200);
/** A repository, or another folder that is a project. */
const projectOf = (v) => { const p = absPath(v); if (!files.isGitRepo(p) && !isProject(p)) throw new HttpError(404, `Not a project: ${p}`); return p; };
const projectList = (v) => (Array.isArray(v) ? v : []).map(projectOf);
const safeSub = (sub) => {
  const parts = String(sub || '').split('/').filter(Boolean);
  if (parts.some((x) => !files.validName(x))) throw new HttpError(400, 'Invalid folder name');
  return parts.join('/');
};
/** The folders of an uploaded folder, inside its destination. */
async function uploadFolders(dir, sub) {
  if (!sub) return;
  try { await fsp.mkdir(path.join(dir, sub), { recursive: true }); } catch (e) {
    if (e.code === 'EEXIST' || e.code === 'ENOTDIR') throw new HttpError(409, `The folder ${sub.split('/')[0]} cannot be uploaded: a file has the name of one of its folders`);
    throw e;
  }
}
route('PUT', '/api/fs/upload', async ({ url, req }) => {
  const dir = absPath(q(url, 'dir'));
  const sub = safeSub(q(url, 'sub'));
  await uploadFolders(dir, sub);
  const r = await files.saveUpload(dir, sub || '.', q(url, 'name'), q(url, 'conflict') || 'fail', req);
  return { ...r, abs: path.join(dir, r.path || r.name) };
}, { rawBody: true });
route('GET', '/api/fs/download', async ({ url, req, res }) => {
  await fsops.download(req, res, url.searchParams.getAll('path'), streamFile);
  return undefined;
});
/** A file or folder moved within an open repository: its undo history goes with it. */
function movedFile(from, to) {
  for (const c of allContexts()) {
    const inside = (p) => typeof p === 'string' && p.startsWith(c.repo + path.sep);
    if (inside(from) && inside(to)) c.undo.renamed(relPath(c.repo, from), relPath(c.repo, to));
  }
}
route('POST', '/api/fs/move', async ({ body }) => {
  const sources = pathList(body.sources);
  const r = await fsops.moveInto(sources, body.dest, body.resolution || null);
  for (const m of r.moved) { shares.revokeForPath(m.from); movedFile(m.from, m.to); }
  return r;
});
route('POST', '/api/fs/rename', async ({ body }) => {
  const r = await fsops.renameEntry(body.path, body.name);
  if (!r.unchanged) { shares.revokeForPath(r.from); movedFile(r.from, r.to); }
  return r;
});
route('POST', '/api/fs/copy', async ({ body }) => fsops.copyInto(pathList(body.sources), body.dest, body.resolution || null));
route('POST', '/api/fs/undo-move', async ({ body }) => {
  const r = await fsops.undoMoves(body.moves);
  for (const m of r.restored) { shares.revokeForPath(m.from); movedFile(m.from, m.to); }
  return r;
});
route('GET', '/api/fs/search', async ({ url }) => fsops.searchNames(absPath(q(url, 'path')), q(url, 'q')));
// ---- The trash (trash.js): deleting moves to a repository's or the server's trash.
const SERVER_TRASH = path.join(CONFIG_DIR, 'trash');
/**
 * Delete an entry: to its trash, or permanently (asked for, or an entry of a
 * trash itself). Returns the trash item ({ id, path, trash: 'repo' | 'server',
 * repo }) or null.
 */
async function trashOrRemove(abs, { permanent = false } = {}) {
  const where = trash.trashFor(abs, SERVER_TRASH);
  if (permanent || where.permanent) { await fsp.rm(abs, { recursive: true, force: false }); return null; }
  const it = await trash.moveToTrash(where.dir, where.base, abs);
  return { id: it.id, path: it.path, type: it.type, trash: where.base ? 'repo' : 'server', repo: where.base };
}
/** The trash a repository's file tree shows: its own (Git), else the server's (a folder workspace: its items only). */
function trashOf(repoParam) {
  if (!repoParam) return { dir: SERVER_TRASH, base: null, within: null };
  const repo = repoOf(repoParam);
  return files.isGitRepo(repo) ? { dir: trash.repoTrash(repo), base: repo, within: null } : { dir: SERVER_TRASH, base: null, within: repo };
}
const inTrashScope = (t, it) => !t.within || it.path.startsWith(t.within + path.sep);
/** The ids asked for, limited to the items this view of the trash shows (a folder workspace: its own). */
async function scopedIds(t, ids) {
  const list = Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
  if (!t.within) return list;
  const mine = new Set((await trash.listTrash(t.dir)).filter((it) => inTrashScope(t, it)).map((it) => it.id));
  return list.filter((id) => mine.has(id));
}
route('GET', '/api/trash', async ({ url }) => {
  const t = trashOf(q(url, 'repo'));
  return { trash: t.base ? 'repo' : 'server', items: (await trash.listTrash(t.dir)).filter((it) => inTrashScope(t, it)) };
});
route('POST', '/api/trash/restore', async ({ body }) => {
  const t = trashOf(body.repo);
  const ids = await scopedIds(t, body.ids);
  const resolution = ['replace', 'keep'].includes(body.resolution) ? body.resolution : null;
  const r = await trash.restoreItems(t.dir, t.base, ids, { resolution, trashExisting: (abs) => trashOrRemove(abs).then(() => shares.revokeForPath(abs)) });
  // An agent's deletion restored: rejected in that paper's review too.
  if (t.base) for (const it of r.restored) if (it.by && it.original === it.path) getRepoContext(t.base).review.markRestored(it.path);
  return r;
});
route('POST', '/api/trash/delete', async ({ body }) => { const t = trashOf(body.repo); return trash.purgeItems(t.dir, await scopedIds(t, body.ids)); });
route('POST', '/api/trash/empty', async ({ body }) => {
  const t = trashOf(body.repo);
  if (!t.within) return trash.emptyTrash(t.dir);
  return trash.purgeItems(t.dir, (await trash.listTrash(t.dir)).filter((it) => inTrashScope(t, it)).map((it) => it.id));
});
/** Cleanup: the server's trash and the recent repositories' (only those with a trash/ folder). */
async function cleanTrashes() {
  for (const d of trash.trashesToClean(SERVER_TRASH, loadConfig().recentRepositories || [])) {
    try { await trash.cleanTrash(d); } catch (e) { console.warn(`WebAiTeX: cleaning ${d}: ${e.message}`); }
  }
}

// Before deleting: the project configuration files among the paths (update29), to explain them first.
// Retryable request failures a page saw (update30): one service-log line each, to find why first requests fail.
const LOG_FIELD = (v, n = 120) => String(v == null ? '' : v).replace(/[\r\n\t]+/g, ' ').slice(0, n);
route('POST', '/api/client-log/retries', async ({ body }) => {
  const list = Array.isArray(body.entries) ? body.entries.slice(0, 200) : [];
  for (const e of list) {
    if (!e || typeof e !== 'object') continue;
    const at = Number.isFinite(e.at) ? new Date(e.at).toISOString() : '?';
    console.warn(`WebAiTeX client: retryable failure ${LOG_FIELD(e.method, 8)} ${LOG_FIELD(e.path, 200)} ${LOG_FIELD(e.status, 16)} on attempt ${LOG_FIELD(e.attempt, 2)} after ${Number.isFinite(e.ms) ? Math.round(e.ms) : '?'} ms at ${at} (${LOG_FIELD(e.client, 10)}): ${LOG_FIELD(e.outcome, 40)}`);
  }
  return { logged: list.length };
});

// The repository browser lists no .gitignore (it never deletes one on its own; update30): the other files are explained.
route('POST', '/api/fs/delete-check', async ({ body }) => {
  const r = await configFilesIn(pathList(body.paths));
  return { ...r, found: r.found.filter((f) => f.kind !== 'gitignore') };
});
route('POST', '/api/fs/delete', async ({ body }) => {
  const r = await fsops.removeEntries(pathList(body.paths), (p) => trashOrRemove(p, { permanent: body.permanent === true }));
  for (const p of r.removed) shares.revokeForPath(p);
  return { removed: r.removed, trashed: r.results.filter(Boolean) };
});
route('POST', '/api/fs/extract/inspect', async ({ body }) => fsops.inspectArchive(absPath(body.archive), absPath(body.dest)));
route('POST', '/api/fs/extract', async ({ body }) => fsops.extract(absPath(body.archive), absPath(body.dest), {
  mode: ['auto', 'folder', 'here'].includes(body.mode) ? body.mode : 'auto', resolution: body.resolution || null, folder: body.folder || null, deleteArchive: body.deleteArchive === true,
}));
route('GET', '/api/fs/text', async ({ url }) => { const p = absPath(q(url, 'path')); return files.readText(p, { repo: path.dirname(p) }); });

// The desktop app opens a folder or entry of its computer: the server
// resolves it (server/desktopresolve.js). The app asks each candidate
// server in turn, so a miss is an answer, not an error.
route('POST', '/api/desktop/resolve', async ({ body }) => {
  const b = body || {};
  const str = (v) => (typeof v === 'string' ? v : null);
  // The kind of server this is for the desktop app: one folder (This computer) or two (Another server).
  const r = resolveDesktopOpen({ native: str(b.native), rel: str(b.rel), entry: str(b.entry), isEntry: b.isEntry === true, kind: b.kind === 'remote' ? 'remote' : 'local' }, { root: fileBrowserRoot() });
  if (r.error) return { ok: false, ...r.error };
  return { ok: true, ...r };
});
/**
 * Direct links: ?repo= relative (to the file browser starting directory, or
 * to ?base=, an absolute directory such as a paired server
 * root, which the result may not leave) or absolute (leading /), and an
 * optional repository-relative ?file=.
 */
route('GET', '/api/fs/resolve', async ({ url }) => {
  const raw = q(url, 'repo') || '';
  if (!raw) throw new HttpError(400, 'Choose a repository');
  const base = q(url, 'base') ? absPath(q(url, 'base')) : null;
  const p = completeRepo(raw, base || fileBrowserRoot());
  if (base && relativeTo(base, p) === null) throw new HttpError(400, `${p} is outside ${base}`, { reason: 'outside-base', path: p });
  entries.checkRepository(p);
  // Inside the root, the target can be written back as a (relative) link.
  const where = rootRelation(p);
  const file = q(url, 'file');
  if (!file) return { repo: p, file: null, ...where };
  return { ...(await resolveRepoFile(p, file)), ...where };
});

/** A document of a repository for a link or entry: { repo, file, fileStatus (ok, missing or outside), paperRoot }. */
async function resolveRepoFile(p, file) {
  let rel;
  try { rel = path.relative(p, repoPath(p, file)).split(path.sep).join('/'); } catch (e) { return { repo: p, file, fileStatus: e.status === 404 ? 'missing' : 'outside' }; }
  let fst = null;
  try { fst = fs.statSync(path.join(p, rel)); } catch { /* missing */ }
  let paperRoot = null;
  if (fst && fst.isFile() && /\.pdf$/i.test(rel)) {
    const ctx = getRepoContext(p);
    for (const root of await listPapers(p)) {
      try { if ((await ctx.getPaper(root)).pdfPath === path.join(p, rel)) { paperRoot = root; break; } } catch { /* skip */ }
    }
  }
  // A folder of the repository (a folder's link): the repository opens with the folder shown in its tree.
  return { repo: p, file: rel, fileStatus: fst && fst.isFile() ? 'ok' : fst && fst.isDirectory() ? 'dir' : 'missing', paperRoot };
}

// Share links. Signed-in routes manage them; /api/share/* are public and
// authorize reads of the shared content only.
route('POST', '/api/shares', async ({ body }) => {
  const repo = repoOf(body.repo);
  const abs = repoPath(repo, body.path);
  try { fs.accessSync(abs, fs.constants.R_OK); if (!fs.statSync(abs).isFile()) throw new Error('x'); } catch { throw new HttpError(404, 'File not found or not readable'); }
  const rel = path.relative(repo, abs).split(path.sep).join('/');
  if (isExplainPage(rel)) throw new HttpError(400, 'Shared pages run no scripts: this page can’t be shared'); // (update46)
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
  if (isExplainPage(rel) || isPrivatePath(rel)) throw new HttpError(400, 'Files of .webaitex-local can’t be shared');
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
  // Its trash is cleaned when it is opened (also outside the recent list).
  if (fs.existsSync(trash.repoTrash(repo))) trash.cleanTrash(trash.repoTrash(repo)).catch(() => {});
  const ctx = getRepoContext(repo);
  // Its own time of opening, and a type if it has none yet; the list of projects follows on every device.
  projectOpened(repo);
  projectNews([repo]);
  settling(repo);
  auth.touch(session, clientIp(req), `Opened ${path.basename(repo)}`);
  // In-flight drafts come back as tabs before unreferenced attachments are removed.
  const { workspace, draftsRev } = openWorkspace(localDir(repo, false), { queued: outDrafts(repo), sent: queues.sentDrafts(repo) });
  return { repo, name: path.basename(repo), workspace, draftsRev, settings: ctx.own, papers: await listPapers(repo), ...rootRelation(repo) };
});
// Settings → Set for repository (update24): { repo, set: { key: value }, unset: [path] }; the answer is the repository's own settings.
route('PUT', '/api/repo/settings', async ({ body }) => ({
  settings: getRepoContext(repoOf(body.repo)).updateSettings({ set: body.set || {}, unset: body.unset || [] }),
}));
// Its type (repotype.js): given when it is opened without one, changed only by the user (Settings → This Project).
const settles = new Map(); // repository → its type being worked out
function settling(repo) {
  if (!settles.has(repo)) settles.set(repo, settleType(repo).then((done) => { if (done) typeChanged(repo); }, (e) => console.warn(`WebAiTeX: project type: ${e.message}`)).finally(() => settles.delete(repo)));
  return settles.get(repo);
}
function typeChanged(repo) { broadcastRepo(repo, { type: 'repo-type' }); projectNews([repo]); }
const projectInfo = async (repo) => { await settles.get(repo); return { type: await currentType(repo), tags: peekNotes(repo).tags }; };
// What Settings → This Project shows.
route('GET', '/api/repo/project', async ({ url }) => projectInfo(repoOf(q(url, 'repo'))));
route('PUT', '/api/repo/type', async ({ body }) => {
  const repo = repoOf(body.repo);
  if (!REPO_TYPES.includes(body.type)) throw new HttpError(400, 'Invalid project type');
  setType(repo, body.type);
  typeChanged(repo);
  return projectInfo(repo);
});
route('GET', '/api/repo/tree', async ({ url }) => ({ entries: await files.listRepoDir(repoOf(q(url, 'repo')), q(url, 'dir') || '.') }));
route('GET', '/api/repo/file', async ({ url }) => {
  const { repo, abs, folder } = await namedFile({ repo: q(url, 'repo'), path: q(url, 'path'), directoryOnly: q(url, 'directoryOnly') });
  const r = await files.readText(abs, { repo });
  if (folder) return { ...r, kind: 'source', writable: false, realPath: null }; // (read there; its history is a repository's)
  let real = abs;
  try { real = fs.realpathSync(abs); } catch { /* keep */ }
  const kind = await fileKind(repo, abs);
  const version = kind === 'source' ? { rev: textHash(r.text), history: getRepoContext(repo).undo.state(relPath(repo, abs)) } : {};
  return { ...r, ...version, kind, writable: kind !== 'build' && canWrite(repo, abs), realPath: real !== abs ? real : null };
});
/**
 * The file a page reads: { repo, abs, folder }. In a folder without Git
 * (directoryOnly) only the interactive pages an agent wrote there.
 */
async function namedFile({ repo: dir, path: rel, directoryOnly }) {
  const folder = directoryOnly === true || directoryOnly === 'true';
  const repo = files.agentDirectory(dir, folder);
  const abs = repoPath(repo, rel);
  if (folder || isExplainPage(relPath(repo, abs))) await pageFile(repo, rel, { folder });
  return { repo, abs, folder };
}
route('PUT', '/api/repo/file', async ({ body }) => {
  const repo = repoOf(body.repo);
  const abs = repoPath(repo, body.path);
  if (typeof body.text !== 'string') throw new HttpError(400, 'Missing text');
  // Into the file's undo history (undo.js): the version the page edited, and its steps from there.
  return getRepoContext(repo).undo.save(abs, body.text, {
    expectedMtime: body.expectedMtime, encoding: body.encoding || null, recreate: body.recreate === true,
    rev: typeof body.rev === 'string' ? body.rev : null, steps: body.steps || null, join: body.join === true,
    client: typeof body.client === 'string' ? body.client.slice(0, 64) : null,
  });
});
/**
 * Undo or redo (dir) the newest step of a file, whoever made it. With `task`
 * and `paths`: that agent turn's edits in other files, all checked first and
 * done together; files changed again since are left and named (skipped).
 */
route('POST', '/api/repo/undo', async ({ body }) => {
  const repo = repoOf(body.repo);
  const dir = body.dir === 'redo' ? 'redo' : 'undo';
  const { undo } = getRepoContext(repo);
  if (body.task) {
    const paths = (Array.isArray(body.paths) ? body.paths : []).filter((p) => typeof p === 'string').slice(0, 1000).map((p) => relPath(repo, repoPath(repo, p)));
    return undo.turn(String(body.task), dir, paths);
  }
  return undo.step(relPath(repo, repoPath(repo, body.path)), dir);
});
// Whether files still exist (an open tab whose file was deleted): { exists: { path: bool } }.
route('POST', '/api/repo/exists', async ({ body }) => {
  const { dir: repo } = workspaceDir(body);
  const paths = Array.isArray(body.paths) ? body.paths.filter((p) => typeof p === 'string').slice(0, 500) : [];
  const exists = {};
  for (const p of paths) {
    let abs;
    try { abs = repoPath(repo, p); } catch (e) { if (e.status === 404) exists[p] = false; continue; }
    exists[p] = fs.existsSync(abs);
  }
  return { exists };
});
// A deleted file's bar (Restore): the newest trash item for each path, and whether Git's HEAD has it.
route('POST', '/api/repo/restorable', async ({ body }) => {
  const repo = repoOf(body.repo);
  const paths = Array.isArray(body.paths) ? body.paths.filter((p) => typeof p === 'string').slice(0, 100) : [];
  const t = trashOf(body.repo);
  const items = await trash.listTrash(t.dir); // newest first
  const tracked = files.isGitRepo(repo);
  const out = {};
  for (const p of paths) {
    let abs;
    try { abs = repoPath(repo, p); } catch { continue; }
    const key = t.base ? p : abs;
    const it = items.find((x) => x.path === key && inTrashScope(t, x));
    out[p] = { trash: it ? { id: it.id, trash: t.base ? 'repo' : 'server', repo: t.base, by: it.by || null } : null, git: tracked ? await git.inHead(repo, p) : false };
  }
  return { restorable: out };
});
// A deleted file's Restore: Git's HEAD (source 'git', any file) or the text the tab holds (source 'text').
// Something there now: 409 conflict unless resolution: 'replace', or 'keep' (Keep Both: " (restored)").
route('POST', '/api/repo/restore-file', async ({ body }) => {
  const repo = repoOf(body.repo);
  let abs = repoPath(repo, body.path);
  files.assertWritable(repo, abs);
  if (body.source !== 'git' && (body.source !== 'text' || typeof body.text !== 'string')) throw new HttpError(400, 'Nothing to restore from');
  const data = body.source === 'git' ? await git.showHead(repo, body.path) : null;
  if (fs.existsSync(abs)) {
    if (body.resolution === 'keep') abs = trash.restoredName(abs);
    else if (body.resolution !== 'replace') throw new HttpError(409, `${body.path} already exists`, { conflict: body.path });
  }
  await getRepoContext(repo).undo.own(relPath(repo, abs), { kind: 'file' }, () => ownWrite(abs, async () => {
    if (data) {
      await fsp.mkdir(path.dirname(abs), { recursive: true });
      await fsp.writeFile(abs, data);
    } else await files.writeText(repo, abs, body.text, { encoding: body.encoding || null, recreate: true });
  }));
  return { path: path.relative(repo, abs).split(path.sep).join('/') };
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
  movedFile(repoPath(repo, body.from), repoPath(repo, r.path));
  return r;
});
route('POST', '/api/repo/delete-check', async ({ body }) => {
  const repo = repoOf(body.repo);
  const paths = (Array.isArray(body.paths) ? body.paths : []).map((p) => repoPath(repo, String(p)));
  return configFilesIn(paths, (abs) => relPath(repo, abs));
});
route('POST', '/api/repo/delete', async ({ body }) => {
  const repo = repoOf(body.repo);
  const paths = Array.isArray(body.paths) ? body.paths : [body.path];
  const trashed = [];
  for (const p of paths) {
    const it = await files.deleteEntry(repo, p, (abs) => trashOrRemove(abs, { permanent: body.permanent === true }));
    shares.revokeForPath(repoPath(repo, p));
    if (it) trashed.push(it);
  }
  return { ok: true, trashed };
});
route('PUT', '/api/repo/upload', async ({ url, req }) => {
  const repo = repoOf(q(url, 'repo'));
  const dir = q(url, 'dir') || '.';
  const sub = safeSub(q(url, 'sub'));
  await uploadFolders(repoPath(repo, dir), sub);
  return files.saveUpload(repo, path.join(dir, sub || '.'), q(url, 'name'), q(url, 'conflict') || 'fail', req);
}, { rawBody: true });
route('GET', '/api/markdown/changes', async ({ url }) => markdownChange(repoOf(q(url, 'repo')), String(q(url, 'path') || '')));
// The counts on Markdown tabs' changes buttons, and clearing one when its comparison is opened (every device).
route('GET', '/api/markdown/counts', async ({ url }) => markdownCounts(repoOf(q(url, 'repo'))));
route('POST', '/api/markdown/seen', async ({ body }) => {
  const repo = repoOf(body.repo);
  const rel = String(body.path || '');
  if (markMarkdownSeen(repo, rel, typeof body.id === 'string' ? body.id : null)) broadcastRepo(repo, { type: 'markdown-seen', path: rel });
  return { ok: true };
});
// Trimmed reading: margins adjusted by hand, per PDF path (every device).
route('GET', '/api/pdf/margins', async ({ url }) => ({ margins: readMargins(repoOf(q(url, 'repo'))) }));
route('PUT', '/api/pdf/margins', async ({ body }) => {
  const repo = repoOf(body.repo);
  const rel = relPath(repo, repoPath(repo, String(body.path || '')));
  const margins = body.margins == null ? null : validMargins(body.margins);
  if (body.margins != null && !margins) throw new HttpError(400, 'Invalid margins');
  writeMargins(repo, rel, margins);
  broadcastRepo(repo, { type: 'pdf-margins', path: rel, margins });
  return { ok: true };
});
route('GET', '/api/repo/workspace', async ({ url }) => ({ workspace: getRepoContext(repoOf(q(url, 'repo'))).loadWorkspace() }));
// A page's workspace: all its keys, and what changed in the drafts.
route('PUT', '/api/repo/workspace', async ({ body }) => saveWorkspace(body, body.workspace, { all: true }));
// Later, and when it is closing (a keepalive request is limited to 64 KB), only
// its changed top-level keys; they replace those keys of the saved workspace.
route('POST', '/api/repo/workspace/patch', async ({ body }) => saveWorkspace(body, body.patch, {}));
/**
 * The drafts belong to every device: a page doesn't replace them, it sends what
 * it changed (`drafts`, draftstore.js mergeDrafts) and gets them as they are now,
 * with what was written elsewhere. (`draftStore` as a key sets them.)
 */
function saveWorkspace(body, values, { all }) {
  const { dir, directoryOnly } = workspaceDir(body);
  const local = localDir(dir, directoryOnly);
  const sent = queues.sentDrafts(dir);
  const patch = values && typeof values === 'object' && !Array.isArray(values) ? values : {};
  const keys = Object.keys(patch).filter((k) => /^[A-Za-z][A-Za-z0-9]{0,40}$/.test(k) && (!directoryOnly || k === 'draftStore'));
  if (!keys.length && !body.drafts && !all) return { ok: true };
  const saved = readWorkspace(local);
  const cur = saved && saved !== 'unreadable' ? saved : {};
  const ws = all ? { draftStore: cur.draftStore } : { ...cur };
  for (const k of keys) ws[k] = patch[k];
  if (body.phone && keys.includes('readingPositions')) ws.readingPositions = positionsFromPhone(cur.readingPositions, patch.readingPositions);
  const set = keys.includes('draftStore');
  if (set && ws.draftStore) ws.draftStore = withArrived(local, withoutDrafts(ws.draftStore, sent)); // (a page that has not heard yet that one was sent must not bring it back)
  const r = body.drafts ? mergeDrafts(local, ws.draftStore, { ...body.drafts, page: body.page }, { sent }) : null;
  if (r && !r.stale) ws.draftStore = r.store;
  if (directoryOnly) writeWorkspace(local, { draftStore: ws.draftStore || null }); else getRepoContext(dir).saveWorkspace(ws);
  if (set) draftsChanged(local);
  if (set || r) afterSave(local, ws);
  if (set || (r && !r.stale)) broadcastDrafts(dir, local, ws.draftStore, body.page, r ? r.others : []);
  return { ok: true, ...(r ? { drafts: { store: r.store, rev: r.rev, moved: r.moved, taken: r.taken, stale: r.stale } } : {}) };
}
/**
 * The drafts (and so the Notes shown in documents) changed on one page: the
 * other pages of the repository or folder take them at once (a Note deleted
 * anywhere goes everywhere). `page` names the sender, which ignores it; moved:
 * drafts of the other pages that go on under another id.
 */
function broadcastDrafts(dir, local, draftStore, page = null, moved = []) {
  broadcastRepo(dir, { type: 'drafts', page: typeof page === 'string' ? page.slice(0, 64) : null, draftStore: draftStore || null, rev: draftsRev(local), moved });
}
/** The drafts as they are now, for a page that is connected again or comes back to the front: it may have missed something. */
route('GET', '/api/drafts', async ({ url }) => {
  const { dir, directoryOnly } = workspaceDir({ repo: q(url, 'repo'), directoryOnly: q(url, 'directoryOnly') });
  return currentDrafts(localDir(dir, directoryOnly), { page: q(url, 'page'), seen: Number(q(url, 'seen')) || 0, sent: queues.sentDrafts(dir) });
});

// Draft attachments: uploaded originals (images pasted or dropped, recordings
// made on this device), copies of repository images and of what a sent message
// has, and their files for thumbnails and for playing.
route('PUT', '/api/drafts/attachment', async ({ url, req }) => {
  const { dir, directoryOnly } = workspaceDir({ repo: q(url, 'repo'), directoryOnly: q(url, 'directoryOnly') });
  const r = await saveAttachment(localDir(dir, directoryOnly), q(url, 'id'), q(url, 'mime'), req);
  attachmentIn(dir, directoryOnly, r.id);
  return r;
}, { rawBody: true });
route('POST', '/api/drafts/attachment/copy', async ({ body }) => {
  const repo = repoOf(body.repo);
  const r = await copyRepoImage(localDir(repo, false), repo, String(body.path || ''), body.id);
  attachmentIn(repo, false, r.id);
  return r;
});
// What a sent message has, from the conversation's history, for a draft that rewrites it: nothing is downloaded for it.
route('POST', '/api/drafts/attachment/sent', async ({ body }) => {
  const { dir, directoryOnly } = workspaceDir(body);
  if (!AGENTS.includes(body.agent) || typeof body.sessionId !== 'string') throw new HttpError(400, 'Unknown conversation');
  const x = convpage.imageAt((await conversation(body.agent, body.sessionId)).messages || [], -1, '', String(body.sha || ''));
  if (!x) throw new HttpError(404, 'This is no longer in the conversation');
  const r = await writeAttachment(localDir(dir, directoryOnly), body.id, Buffer.from(x.data, 'base64'), x.type === 'audio' ? AUDIO_MIME : x.mime);
  return { ...r, name: nameOfImage(r.sha) };
});
/** An image is saved: the drafts and the queued messages that were sent without waiting for it have it (update39). */
function attachmentIn(dir, directoryOnly, id) {
  const local = localDir(dir, directoryOnly);
  const store = imageArrived(local, id);
  if (store) broadcastDrafts(dir, local, store);
  const el = store && store.elements[id];
  queues.imageIn(id, el ? { sha: el.sha, name: el.name, mime: el.mime, ...(el.type === 'audio' ? { seconds: el.seconds } : {}) } : null);
}
route('GET', '/api/drafts/message', async ({ url }) => {
  const { dir, directoryOnly } = workspaceDir({ repo: q(url, 'repo'), directoryOnly: q(url, 'directoryOnly') });
  const m = await draftMessage(dir, directoryOnly, q(url, 'draftId'));
  m.release();
  return { text: m.text, imageCount: m.imageCount };
});
route('GET', '/api/drafts/attachment', async ({ url, req, res }) => {
  const { dir, directoryOnly } = workspaceDir({ repo: q(url, 'repo'), directoryOnly: q(url, 'directoryOnly') });
  const file = attachmentPath(localDir(dir, directoryOnly), q(url, 'id'));
  // (Nobody keeps a recording: the browser neither.)
  await streamFile(req, res, file, { keep: file.endsWith('.wav') ? null : 'always' });
  return undefined;
});
// Reset WebAiTeX state for a repository (or another project): empty its
// .webaitex-local/ (tabs and layout, reading positions, unsent drafts and
// their attachments, the repository's settings, its type and tags, review
// snapshots, build records, the trash and discarded/). The folder stays, so it
// is still a project. Files, .webaitex entries and conversations are kept.
// Works without opening the repository, also when its state files are unreadable.
route('GET', '/api/repo/state', async ({ url }) => repoStateSummary(projectOf(q(url, 'repo'))));
route('POST', '/api/repo/state/reset', async ({ body }) => {
  const repo = projectOf(body.repo);
  dropRepoContext(repo);
  // Queued messages are drafts of this state: they go with it.
  queues.dropRepo(repo);
  const local = path.join(repo, LOCAL_DIR);
  for (const f of await fsp.readdir(local).catch(() => [])) await fsp.rm(path.join(local, f), { recursive: true, force: true });
  projectNews([repo]);
  // Browsers showing the repository continue with fresh state (default settings).
  if ([...sockets].some((s) => s.repo === repo)) wireContext(getRepoContext(repo));
  broadcastAll({ type: 'repo-state-reset', repo, settings: contextSettings(repo) });
  return { ok: true };
});

function contextSettings(repo) { return [...sockets].some((s) => s.repo === repo) ? getRepoContext(repo).own : null; }

/** What a reset would delete: { exists, drafts: unsent drafts, unreviewed: changes awaiting review, pages: interactive pages, trash: items in the trash, type, tags }. */
async function repoStateSummary(repo) {
  const dir = path.join(repo, LOCAL_DIR);
  const exists = fs.existsSync(dir);
  const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  let drafts = 0;
  const ws = exists && readJson(path.join(dir, 'workspace.json'));
  if (ws && ws.draftStore) {
    const store = normalizeStore(ws.draftStore);
    const closed = new Set((store.closed || []).map((c) => c.id));
    drafts = Object.keys(store.drafts).filter((id) => !closed.has(id) && !draftIsEmpty(store, id)).length;
  }
  let unreviewed = 0;
  let temDirs = [];
  try { temDirs = fs.readdirSync(path.join(dir, 'temfile')); } catch { /* none */ }
  for (const d of temDirs) {
    const r = readJson(path.join(dir, 'temfile', d, 'round.json'));
    if (r && Array.isArray(r.items) && r.status !== 'reviewed') unreviewed += r.items.filter((i) => i && i.status === 'pending' && !i.undone).length;
  }
  let pages = 0;
  try { pages = fs.readdirSync(path.join(dir, 'explain'), { recursive: true }).filter((f) => /\.html?$/i.test(f)).length; } catch { /* none */ }
  return { exists, drafts, unreviewed, pages, queued: queues.queuedCount(repo), trash: (await trash.listTrash(trash.repoTrash(repo))).length, type: peekType(repo), tags: peekNotes(repo).tags };
}
route('GET', '/api/repo/search', async ({ url }) => searchRepo(repoOf(q(url, 'repo')), q(url, 'q'), { regex: q(url, 'regex') === '1', caseSensitive: q(url, 'case') === '1', wholeWord: q(url, 'word') === '1' }));
route('GET', '/api/repo/papers', async ({ url }) => ({ papers: await listPapers(repoOf(q(url, 'repo'))) }));

// Raw file access (any path readable by the service user).
route('GET', '/api/raw', async ({ url, req, res }) => {
  let abs = q(url, 'path');
  const repo = q(url, 'repo');
  if (repo && !path.isAbsolute(abs)) abs = repoPath(repoOf(repo), abs);
  if (!abs || !path.isAbsolute(abs)) throw new HttpError(400, 'Path required');
  // A document that could run scripts never gets WebAiTeX's own origin, also when its address is opened by itself.
  if (/\.(x?html?|svg|xml|xsl)$/i.test(abs)) res.setHeader('Content-Security-Policy', 'sandbox');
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

/** The papers a source file belongs to: by the sources, and by what the builds read. */
async function rootsOfSource(repo, file) {
  const ctx = getRepoContext(repo);
  const { roots } = await ctx.texIndex.rootsOf(file, { deps: paperDeps(repo, ctx) });
  return roots;
}
const paperDeps = (repo, ctx) => (rel) => [...ctx.papers].filter(([, p]) => [...(p.deps || [])].includes(path.join(repo, rel))).map(([root]) => root);
route('POST', '/api/paper/open', async ({ body }) => {
  const repo = repoOf(body.repo);
  const root = await findRoot(repo, body.file);
  const ctx = getRepoContext(repo);
  ctx.modes.open(root);
  const p = await ctx.getPaper(root);
  if (p.settings.autoBuild && (p.pending || !p.pdfVersion()) && p.state !== 'building') p.scheduleBuild(50);
  return { root, status: p.status(), review: ctx.review.get(root) };
});
// A PDF that is a paper's build output (its SyncTeX names the paper): that paper's root, else null.
route('POST', '/api/paper/of-pdf', async ({ body }) => {
  const repo = repoOf(body.repo);
  const ctx = getRepoContext(repo);
  return { root: await paperOfPdf(repo, String(body.path || ''), (root) => ctx.getPaper(root)) };
});
// The papers a source file belongs to (update39): a Note names its PDF beside the source when that is not one paper.
route('POST', '/api/paper/of-source', async ({ body }) => {
  const repo = repoOf(body.repo);
  return { roots: await rootsOfSource(repo, relPath(repo, repoPath(repo, String(body.file || '')))) };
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
// The document's own automatic builds or review mode, while it is open (docmodes.js).
route('POST', '/api/paper/mode', async ({ body }) => {
  const ctx = getRepoContext(repoOf(body.repo));
  const patch = Object.fromEntries(['autoBuild', 'reviewMode'].filter((k) => k in body).map((k) => [k, body[k]]));
  const p = await ctx.setMode(body.root, patch);
  return { status: p.status() };
});
// A damaged PDF (two writers at once): delete it and its SyncTeX, then build again.
route('POST', '/api/paper/delete-pdf', async ({ body }) => {
  const { p } = await paperOf(body);
  for (const f of [p.pdfPath, ...['.synctex.gz', '.synctex'].map((ext) => path.join(p.outDir, p.jobname + ext))]) await fsp.rm(f, { force: true });
  p.pending = true;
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
// What a page of the PDF has besides its text: the running head and foot, figures and tables (web/pdf/reading.js).
route('POST', '/api/paper/page-layout', async ({ body }) => {
  const { p } = await paperOf(body);
  return { layout: await pageLayout(p, body.page), version: p.pdfVersion() };
});
// The entries of the document's navigation rail: sections, theorems and numbered formulas.
route('POST', '/api/paper/outline', async ({ body }) => {
  const { repo, p } = await paperOf(body);
  return paperOutline(getRepoContext(repo).texIndex, p, { places: !!body.places, have: body.have || null });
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
  const { repo, ctx, p } = await paperOf(body);
  const kind = body.kind === 'cite' ? 'cite' : 'ref';
  const key = String(body.key || '');
  return ctx.texIndex.place(p, kind, key, () => refPreview(repo, p, { kind, key }));
});
// The tables the chat and the Markdown preview display formulas and references with (update35).
route('POST', '/api/paper/display', async ({ body }) => {
  const { ctx, p } = await paperOf(body);
  return displayTable(ctx.texIndex, p, body.have);
});
// For Notes in a message: the papers of each Note's file, with the macros at its lines (update37).
route('POST', '/api/paper/notes', async ({ body }) => {
  const repo = repoOf(body.repo);
  const ctx = getRepoContext(repo);
  const inside = (f) => { try { return relPath(repo, repoPath(repo, f)); } catch { return null; } };
  const line = (n) => (Number.isInteger(n) && n > 0 ? n : 0);
  const notes = (Array.isArray(body.notes) ? body.notes : []).slice(0, 200).map((n) => ({ file: (typeof n?.file === 'string' && inside(n.file)) || '', start: line(n?.start), end: line(n?.end), pdf: typeof n?.pdf === 'string' ? inside(n.pdf) : null }));
  return {
    notes: await noteTables(ctx.texIndex, notes, {
      deps: paperDeps(repo, ctx),
      paperOfPdf: (pdf) => paperOfPdf(repo, pdf, (root) => ctx.getPaper(root)),
    }),
  };
});
// The first of the repository's other papers that has each name (labels, citation keys, macros).
route('POST', '/api/paper/find', async ({ body }) => {
  const names = (v) => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && x && x.length <= 300).slice(0, 500);
  return getRepoContext(repoOf(body.repo)).texIndex.find({ labels: names(body.labels), cites: names(body.cites), macros: names(body.macros), skip: names(body.skip) });
});
// A file link's hover excerpt for a TeX line or lines: its paper (the given one, where several use the file), and the PDF region.
route('POST', '/api/paper/line-preview', async ({ body }) => {
  const repo = repoOf(body.repo);
  const abs = path.resolve(repo, String(body.file || ''));
  if (abs !== repo && !abs.startsWith(repo + path.sep)) throw new HttpError(400, 'Not a file of this repository');
  const root = body.root ? relPath(repo, repoPath(repo, String(body.root))) : await findRoot(repo, path.relative(repo, abs));
  const ctx = getRepoContext(repo);
  const p = await ctx.getPaper(root);
  return { root, ...(await linePreview(repo, p, abs, body.line, body.endLine)) };
});
// The places a reply's links quote (update46): in one paper (root), or each in the paper it belongs to, those in `roots` (open ones) first.
route('POST', '/api/paper/mark-places', async ({ body }) => {
  const repo = repoOf(body.repo);
  const ctx = getRepoContext(repo);
  const links = (Array.isArray(body.links) ? body.links : []).slice(0, MAX_LINKS);
  const places = links.map(() => ({ elsewhere: true }));
  const papers = {};
  const look = async (root, which) => {
    const r = await markPlaces(repo, await ctx.getPaper(root), ctx.texIndex, which.map((k) => links[k]));
    papers[root] = { version: r.version, building: r.building, slides: r.slides };
    r.places.forEach((x, i) => { places[which[i]] = { root, ...x }; });
  };
  if (body.root) { await look(relPath(repo, repoPath(repo, String(body.root))), links.map((_, k) => k)); return { papers, places }; }
  const left = () => links.map((_, k) => k).filter((k) => places[k].elsewhere);
  for (const root of (Array.isArray(body.roots) ? body.roots : []).slice(0, 20)) if (left().length) await look(relPath(repo, repoPath(repo, String(root))), left());
  const tried = new Set();
  for (const k of left()) {
    const file = path.normalize(String(links[k].file || ''));
    if (!places[k].elsewhere || tried.has(file)) continue;
    tried.add(file);
    const root = fs.existsSync(repoPath(repo, file)) ? await findRoot(repo, file).catch(() => null) : null;
    const same = left().filter((i) => path.normalize(String(links[i].file || '')) === file);
    if (root) await look(root, same); else for (const i of same) places[i] = { missing: 'none' };
  }
  return { papers, places };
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
  const { undo } = getRepoContext(repo);
  return applyReplacements(repo, edits, (abs, text, opts) => undo.own(relPath(repo, abs), { kind: 'replace' }, () => files.writeText(repo, abs, text, opts)));
});
route('POST', '/api/paper/snippet', async ({ body }) => {
  const repo = repoOf(body.repo);
  const abs = path.isAbsolute(body.file) ? body.file : repoPath(repo, body.file);
  const { text, mtimeMs } = await files.readText(abs, { repo });
  const lines = text.split('\n');
  const ctxN = body.context ?? 3;
  const from = Math.max(1, body.from - ctxN);
  const to = Math.min(lines.length, (body.to || body.from) + ctxN);
  return { file: toRepoRelOrAbs(repo, abs), from, to, lines: lines.slice(from - 1, to), mtimeMs, writable: canWrite(repo, abs) && await fileKind(repo, abs) !== 'build', matchFrom: body.from, matchTo: body.to || body.from };
});

// Review / Changes.
route('GET', '/api/review', async ({ url }) => {
  const ctx = getRepoContext(repoOf(q(url, 'repo')));
  return { round: ctx.review.get(q(url, 'root')) };
});
route('GET', '/api/review/rounds', async ({ url }) => ({ rounds: getRepoContext(repoOf(q(url, 'repo'))).review.all() }));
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
route('GET', '/api/review/summary', async ({ url }) => getRepoContext(repoOf(q(url, 'repo'))).review.summary());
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
  // New Git Repository → Create with an agent: the type chosen there is that of the repository the agent makes.
  if (body.newRepo && REPO_TYPES.includes(body.newRepo.type)) promiseType(path.join(dir, safeSub(body.newRepo.name)), body.newRepo.type);
  if (projectOpened(dir)) projectNews([dir]);
  const { workspace, draftsRev } = openWorkspace(localDir(dir, true), { queued: outDrafts(dir), sent: queues.sentDrafts(dir) });
  return { path: dir, workspace, draftsRev };
});
// An agent that is signed in now but wasn't at the last look: its model list is read again at once (update28).
const lastSignedIn = {};
route('GET', '/api/agents/capabilities', async () => {
  const auth = await agents.authStatus();
  for (const a of AGENTS) {
    const now = !!(auth[a] && auth[a].signedIn);
    if (now && lastSignedIn[a] === false) await agents.refreshModels(a).catch(() => {});
    lastSignedIn[a] = now;
  }
  return { capabilities: agents.capabilities(), auth, sandbox: sandboxStatus() };
});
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
    const native = nativeTitle(agent, x);
    return { ...x, nativeTitle: native, title: m.title || native, pinned: !!m.pinned, hidden: !!m.hidden };
  });
  return { ...r, sessions };
});
route('PUT', '/api/agents/conversation-meta', async ({ body }) => {
  if (!AGENTS.includes(body.agent) || typeof body.id !== 'string' || !/^[\w.-]{1,128}$/.test(body.id)) throw new HttpError(400, 'Unknown conversation');
  return { meta: setConversationMeta(body.agent, body.id, body.patch || {}) };
});
// A conversation: whole (internal uses), or in batches (page=latest|before|after|around, update28).
const historyStamp = async (agent, id) => {
  // Antigravity: changed by each turn WebAiTeX ran (a reader process replays the history).
  if (agent === 'antigravity') return antigravityStamp(id);
  if (agent !== 'claude') return null;
  try { const f = await claudeSessionFile(id); if (!f) return null; const st = await fsp.stat(f); return `${st.mtimeMs}:${st.size}`; } catch { return null; }
};
const conversation = (agent, id) => convpage.fullHistory(agent, id, { read: (a, i) => agents.readSession(a, i), stamp: historyStamp });
route('GET', '/api/agents/session', async ({ url }) => {
  const agent = q(url, 'agent');
  const id = q(url, 'id');
  const page = q(url, 'page');
  const imageUrl = (seq) => (p, sha) => `/api/agents/session/image?${new URLSearchParams({ agent, id, seq: String(seq), path: p, sha })}`;
  // (A recording is loaded when it is played, never with the conversation.)
  if (!page) { const whole = await agents.readSession(agent, id); return { ...whole, messages: (whole.messages || []).map((m, i) => (hasAudio(m.parts) ? convpage.lazyImages(m, imageUrl(i), nameOfImage, 'audio') : m)) }; }
  const full = await conversation(agent, id);
  const sl = convpage.slice(full.messages || [], {
    before: page === 'before' ? q(url, 'before') : null,
    after: page === 'after' ? q(url, 'after') : null,
    around: page === 'around' ? q(url, 'target') : null,
    aroundSeq: page === 'around' && q(url, 'seq') ? q(url, 'seq') : null,
    limit: q(url, 'limit') || convpage.BATCH,
  });
  // The navigation rail's index (update31): sent unless the page already has it for this many messages (railHave).
  const index = convpage.userIndex(full);
  const count = (full.messages || []).length;
  const rail = q(url, 'railHave') === String(count) ? {} : { rail: index, railTotal: count };
  const { messages: _all, userIndex: _u, userIndexOf: _o, ...rest } = full;
  const since = agents.turnSince(agent, id);
  const timed = (m) => (since ? whileRunning(m, since, m.seq === count - 1) : m);
  return { ...rest, ...sl, ...rail, messages: sl.messages.map((m) => convpage.lazyImages(timed(m), imageUrl(m.seq), nameOfImage)) };
});
// An image of a batch, on demand. Its address names its content (update39), so the browser keeps it for good. A recording likewise, but the browser doesn't keep it.
route('GET', '/api/agents/session/image', async ({ url, req, res }) => {
  if (q(url, 'copy')) {
    // WebAiTeX's own copy of an image sent to Antigravity (agysent.js).
    const c = agyImageCopy(q(url, 'copy'));
    if (!c) throw new HttpError(404, 'The image is no longer in this conversation');
    await streamFile(req, res, c.file, { contentType: c.mime, keep: c.mime.startsWith('audio/') ? null : 'always' });
    return undefined;
  }
  const full = await conversation(q(url, 'agent'), q(url, 'id'));
  const img = convpage.imageAt(full.messages || [], Number(q(url, 'seq')), q(url, 'path'), q(url, 'sha'));
  if (!img || !/^(?:image|audio)\/[\w.+-]+$/.test(img.mime)) throw new HttpError(404, 'The image is no longer in this conversation');
  const data = Buffer.from(img.data, 'base64');
  res.writeHead(200, { 'Content-Type': img.mime, 'Content-Length': data.length, 'Cache-Control': img.type === 'audio' ? 'no-store' : KEPT, 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
  return undefined;
});
// Search the whole conversation (every message, loaded or not): the total, and each match's position and message.
route('GET', '/api/agents/session/search', async ({ url }) => {
  const full = await conversation(q(url, 'agent'), q(url, 'id'));
  return convpage.search(full.messages || [], q(url, 'q'));
});
// The replies that Notes in a message link to (update39): whether each is still there ('ok', 'gone', or 'unknown' when it
// cannot be told), under which reference, and with `text` what it says (the passage's preview).
const NO_CONVERSATION = /thread not (?:loaded|found)|invalid thread id|no rollout|(?:session|conversation) not found/i;
route('POST', '/api/agents/replies', async ({ body }) => {
  const replies = [];
  for (const ref of (Array.isArray(body.refs) ? body.refs : []).slice(0, 200)) {
    const r = parseReplyRef(ref, { sure: true });
    if (!r) { replies.push({ status: 'gone' }); continue; }
    try {
      const found = convpage.findReply((await conversation(r.agent, r.sessionId)).messages || [], r);
      // (A turn that runs may not be in the history yet.)
      if (!found) replies.push({ status: agents.find(r.agent, r.sessionId)?.session.running ? 'unknown' : 'gone' });
      else replies.push({ status: 'ok', base: replyRef(r.agent, r.sessionId, found.ids), ...(body.text === true ? { texts: found.texts } : {}) });
    } catch (e) { replies.push({ status: e.notFound || NO_CONVERSATION.test(e.message || '') ? 'gone' : 'unknown' }); }
  }
  return { replies };
});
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
  await streamFile(req, res, abs, { download: q(url, 'download') === '1', keep: 'check' }); // (the file at this path may be another one later)
  return undefined;
});
route('POST', '/api/terminal/check', async ({ body }) => ({ cwd: terminalDirectory(body.cwd) }));
route('GET', '/api/agents/running', async ({ url }) => ({ running: agents.running(q(url, 'repo')) }));
// Send a saved draft: the server resolves that draft of the workspace, builds
// its message and reads its images from the attachment originals.
route('POST', '/api/agents/send', async ({ body, session, req }) => {
  const { dir: repo, directoryOnly } = workspaceDir(body);
  if (directoryOnly && body.paper) throw new HttpError(400, 'Paper review requires an open repository');
  if (!AGENTS.includes(body.agent)) throw new HttpError(400, 'Unknown agent');
  // Nothing came of a new conversation's first message: what the page queued behind it doesn't wait for it.
  const failed = (e) => { if (!body.sessionId && typeof body.clientTaskId === 'string') queues.notStarted(body.clientTaskId); throw e; };
  return sendingDraft(repo, directoryOnly, body.draftId, async (msg) => {
    const ctx = body.paper ? getRepoContext(repo) : null;
    auth.touch(session, clientIp(req), `Sent a message to ${NATIVE_NAMES[body.agent]}`);
    const r = await agents.send({
      agent: body.agent, repo, sessionId: body.sessionId || null, fresh: body.fresh, pendingKey: typeof body.pendingKey === 'string' ? body.pendingKey : null, paper: body.paper || null, parts: msg.parts, settings: body.settings || {}, clientTaskId: body.clientTaskId,
      onStart: turnStart(taskRounds({ repo, directoryOnly, paper: body.paper, agent: body.agent, sessionId: body.sessionId, ctx }), { msg, draftId: body.draftId, paper: body.paper || null, repo, directoryOnly }),
    });
    // The agent took it: the draft leaves the saved drafts here, as a queued one does, so leaving the
    // project before the page releases it can't bring its Notes back (update36).
    releaseSent(repo, directoryOnly, body.draftId);
    return { sessionId: r.sessionId, tempKey: r.tempKey, task: r.task, details: { ...r.details, images: msg.imageCount } };
  }).catch(failed);
});

/**
 * Change review for a task (from its start to its end): Markdown per
 * repository, TeX for the targeted paper and every other open document, each
 * in its own review mode. Returns the paper rounds' ids.
 */
function taskRounds({ repo, directoryOnly, paper, agent, sessionId, ctx }) {
  return async (task) => {
    if (!directoryOnly) await startMarkdownRound(repo, task, agent).catch((e) => console.error('markdown round', e));
    if (directoryOnly) return null;
    const c = ctx || getRepoContext(repo);
    await c.undo.scan().catch((e) => console.error('undo history', e)); // what changed before the turn isn't the agent's
    return c.review.startRounds({ paper, others: c.modes.openRoots(), agent, sessionId, task: task.id });
  };
}

/** What happens when a turn starts: rounds (taskRounds), and the recordings of its message are watched over (voicesend.js). */
function turnStart(rounds, { msg, draftId = null, paper = null, repo, directoryOnly }) {
  return (task) => {
    recordings.give(task, { kept: draftId && hasAudio(msg.parts) ? keepDraft(repo, directoryOnly, draftId, msg.ids) : null, parts: msg.parts, paper, dir: repo, directoryOnly });
    return rounds ? rounds(task) : null;
  };
}

// Goals: the agents' native operations (see AgentService.goalAction).
// Context usage and native compaction (update28).
route('GET', '/api/agents/context', async ({ url }) => ({ context: await agents.contextUsage(q(url, 'agent'), q(url, 'sessionId')) }));
route('POST', '/api/agents/compact', async ({ body, session, req }) => {
  if (!AGENTS.includes(body.agent)) throw new HttpError(400, 'Unknown agent');
  if (!body.sessionId) throw new HttpError(400, 'This conversation has no messages yet');
  const { dir: repo } = workspaceDir(body);
  auth.touch(session, clientIp(req), `Compact (${NATIVE_NAMES[body.agent]})`);
  try { return await agents.compact({ agent: body.agent, repo, sessionId: body.sessionId, settings: body.settings || {} }); } catch (e) { throw new HttpError(409, e.message); }
});
route('GET', '/api/agents/goal', async ({ url }) => {
  try { return { goal: await agents.goalState(q(url, 'agent'), q(url, 'sessionId')) }; } catch (e) { throw new HttpError(502, e.message); }
});
route('POST', '/api/agents/goal', async ({ body, session, req }) => {
  if (!AGENTS.includes(body.agent)) throw new HttpError(400, 'Unknown agent');
  const action = String(body.action || '');
  if (!['set', 'edit', 'pause', 'resume', 'clear', 'get'].includes(action)) throw new HttpError(400, 'Unknown goal operation');
  const objective = typeof body.objective === 'string' ? body.objective.trim() : '';
  if ((action === 'set' || action === 'edit') && !objective) throw new HttpError(400, 'The goal condition is empty');
  if (objective.length > 4000) throw new HttpError(400, 'The goal condition is limited to 4000 characters');
  const { dir: repo, directoryOnly } = workspaceDir(body);
  auth.touch(session, clientIp(req), `Goal ${action} (${NATIVE_NAMES[body.agent]})`);
  const paper = !directoryOnly && typeof body.paper === 'string' ? body.paper : null;
  try {
    // Claude Code sets (or replaces) a goal with its /goal message, which starts working at once.
    if (body.agent === 'claude' && action === 'set') {
      const r = await agents.send({
        agent: 'claude', repo, sessionId: body.sessionId || null, fresh: body.fresh, paper, parts: [{ type: 'text', text: `/goal ${objective}` }], settings: body.settings || {}, clientTaskId: body.clientTaskId,
        onStart: taskRounds({ repo, directoryOnly, paper, agent: 'claude', sessionId: body.sessionId }),
      });
      return { sessionId: r.sessionId, tempKey: r.tempKey, task: r.task, goal: null };
    }
    if (body.agent === 'codex') agents.nextAutoTask = { agent: 'codex', sessionId: body.sessionId || null, paper, directoryOnly };
    const r = await agents.goalAction({ agent: body.agent, repo, sessionId: body.sessionId || null, action, objective, settings: body.settings || {} });
    if (!body.sessionId) queues.gotId(body.agent, body.fresh, r.sessionId);
    return r;
  } catch (e) {
    if (!body.sessionId && typeof body.clientTaskId === 'string') queues.notStarted(body.clientTaskId);
    throw new HttpError(409, e.message);
  }
});
route('POST', '/api/agents/steer', async ({ body, session, req }) => {
  if (!AGENTS.includes(body.agent)) throw new HttpError(400, 'Unknown agent');
  if (typeof body.sessionId !== 'string' || !body.sessionId) throw new HttpError(400, 'Steering needs a started conversation');
  const clientId = typeof body.clientId === 'string' && /^[\w-]{1,64}$/.test(body.clientId) ? body.clientId : null;
  if (!clientId) throw new HttpError(400, 'Missing message id');
  const { dir, directoryOnly } = workspaceDir(body);
  const msg = await draftMessage(dir, directoryOnly, body.draftId);
  auth.touch(session, clientIp(req), `Steered ${NATIVE_NAMES[body.agent]}`);
  const key = `${body.agent}:${body.sessionId}`;
  const { task = null } = agents.find(body.agent, body.sessionId) || {};
  queues.setStatus(key, clientId, 'steering');
  if (task) recordings.give(task, { kept: hasAudio(msg.parts) ? keepDraft(dir, directoryOnly, body.draftId, msg.ids) : null, parts: msg.parts, paper: task.paper, dir, directoryOnly, steer: true });
  try {
    const r = await agents.steer({ agent: body.agent, sessionId: body.sessionId, parts: msg.parts, clientId });
    try { releaseQueued(dir, directoryOnly, body.draftId); } catch (e) { console.error('release draft', e.message); }
    queues.markSent(dir, body.draftId);
    return r;
  } catch (e) {
    if (task && hasAudio(msg.parts)) recordings.refused(task);
    queues.setStatus(key, clientId, 'steerFailed', e.message);
    throw new HttpError(409, e.message);
  } finally { msg.release(); }
});
// Pencil edit and Retry: rewind the original conversation natively before a
// user message, then submit the revision (a saved draft) or, for Retry, the
// original input of that turn read from native history.
route('POST', '/api/agents/rewind-send', async ({ body, session, req }) => {
  const { dir: repo, directoryOnly } = workspaceDir(body);
  if (!AGENTS.includes(body.agent)) throw new HttpError(400, 'Unknown agent');
  if (typeof body.sessionId !== 'string' || !body.sessionId) throw new HttpError(400, 'Missing conversation');
  const target = body.target && typeof body.target === 'object' ? body.target : null;
  if (!target) throw new HttpError(400, 'Missing target message');
  let msg;
  if (body.draftId) msg = await draftMessage(repo, directoryOnly, body.draftId);
  else {
    const hist = await agents.readSession(body.agent, body.sessionId);
    const m = (hist.messages || []).find((x) => x.role === 'user' && (body.agent === 'codex' ? x.turnId === target.turnId : x.id === target.messageUuid));
    if (!m) throw new HttpError(409, 'The message is no longer part of this conversation', { stage: 'rewind' });
    // A recording that is gone is never left out silently.
    if ((m.parts || []).some((p) => p.type === 'audio' && !p.data)) throw new HttpError(409, 'A recording of this message is no longer kept, so the message can’t be sent again.', { stage: 'rewind', code: 'recording-gone' });
    const parts = (m.parts || []).filter((p) => p.type === 'text' || ((p.type === 'image' || p.type === 'audio') && p.data)).map((p) => (p.type === 'audio' ? { ...p, name: nameOfImage(convpage.contentName(Buffer.from(p.data, 'base64'))) } : p));
    if (!parts.length) throw new HttpError(409, 'The original input of this turn is not available', { stage: 'rewind' });
    msg = { parts, imageCount: parts.filter((p) => p.type !== 'text').length, release: () => {} };
  }
  auth.touch(session, clientIp(req), `Rewrote a conversation of ${NATIVE_NAMES[body.agent]}`);
  try {
    const r = await agents.rewindSend({ agent: body.agent, repo, sessionId: body.sessionId, target, parts: msg.parts, settings: body.settings || {}, clientTaskId: body.clientTaskId, onStart: turnStart(null, { msg, draftId: body.draftId, repo, directoryOnly }) });
    releaseSent(repo, directoryOnly, body.draftId);
    return { sessionId: r.sessionId, task: r.task, rewound: true, details: { ...r.details, images: msg.imageCount } };
  } catch (e) {
    // The conversation no longer has the message, and no draft does: its recordings would be lost.
    if (e.stage === 'send' && !body.draftId && hasAudio(msg.parts)) queues.refused({ agent: body.agent, sessionId: body.sessionId, repo, directoryOnly, message: recordings.putBack({ parts: msg.parts, dir: repo, directoryOnly }), error: e.message });
    throw new HttpError(e.stage === 'send' ? 502 : 409, e.message, { stage: e.stage || 'rewind' });
  } finally { msg.release(); }
});
route('POST', '/api/agents/branch', async ({ body }) => {
  const { dir: repo } = workspaceDir(body);
  if (!AGENTS.includes(body.agent)) throw new HttpError(400, 'Unknown agent');
  const last = body.last ? branchPoint(body.sessionId, body.before) : null;
  try {
    const r = await agents.branch({ agent: body.agent, repo, sessionId: body.sessionId, at: body.at || null, last });
    // (A branch begins with the same message.)
    if (r.sessionId && (conversationMeta()[`${body.agent}:${body.sessionId}`] || {}).voice) setConversationMeta(body.agent, r.sessionId, { voice: true });
    return r;
  } catch (e) { throw new HttpError(409, e.message); }
});
route('POST', '/api/agents/btw', async ({ body }) => {
  if (typeof body.question !== 'string' || !body.question.trim()) throw new HttpError(400, 'The question is empty');
  try { return { answer: await agents.sideQuestion({ agent: body.agent, sessionId: body.sessionId, question: body.question }) }; } catch (e) { throw new HttpError(409, e.message); }
});
/** Which reply a conversation in use elsewhere is branched from (update39): the last finished one (before: before that turn), or the one a limit cut off when its continuation waits. */
const branchPoint = (sessionId, before) => ({ before: typeof before === 'string' && before ? before : null, failed: ((queues.get(`codex:${sessionId}`) || {}).items || []).some((i) => i.kind === 'continue') });
// What the notice of a conversation in use elsewhere needs, asked again while it shows: who has it, and whether it can be
// branched (unknown: trying it says why; not asked again once it can: branch=1).
route('GET', '/api/agents/codex-lock', async ({ url }) => {
  const sessionId = q(url, 'sessionId');
  const branch = q(url, 'branch') === '1' || await lastFinishedTurn(sessionId, branchPoint(sessionId, q(url, 'before'))).then((x) => !!x, () => true);
  return { ...(await lockHolder(sessionId, q(url, 'folder'))), platform: process.platform, branch };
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
// A conversation's settings changed: the running session follows (permission mode, network switches).
const SETTING_KEYS = ['model', 'effort', 'speed', 'workMode', 'permissionMode', 'networkAccess', 'webTools', 'useDefaults'];
const settingsOf = (x) => { const src = x && typeof x === 'object' ? x : {}; return Object.fromEntries(SETTING_KEYS.filter((k) => k in src).map((k) => [k, src[k] == null ? null : (typeof src[k] === 'boolean' ? src[k] : String(src[k]))])); };
route('POST', '/api/agents/settings', async ({ body }) => {
  if (!AGENTS.includes(body.agent)) throw new HttpError(400, 'Unknown agent');
  const settings = settingsOf(body.settings);
  queues.settingsChanged(body.agent, body.sessionId, settings);
  return agents.changeSettings({ agent: body.agent, sessionId: typeof body.sessionId === 'string' ? body.sessionId : null, taskId: typeof body.taskId === 'string' ? body.taskId : null, settings });
});
route('POST', '/api/agents/approval', async ({ body }) => ({ ok: agents.respondApproval(body.agent, body.sessionId, body.requestId, body.decision, body.answers) }));

// ---------------------------------------------------------------------------
// WebSocket fan-out.

const sockets = new Set(); // { ws, sessionId, repo }

function broadcastAll(msg) {
  const data = JSON.stringify(msg);
  for (const s of sockets) if (s.ws.readyState === 1) s.ws.send(data);
}

/** To the pages that have this repository open. The message names it: a page that has gone to another one meanwhile drops it (update39). */
const pagesChanged = (dir, paths) => broadcastRepo(dir, { type: 'fs', paths });
function broadcastRepo(repo, msg) {
  const data = JSON.stringify({ ...msg, repo });
  for (const s of sockets) if (s.repo === repo && s.ws.readyState === 1) s.ws.send(data);
}

/**
 * The documents a page has open (docmodes.js): it names them after connecting
 * and whenever they change. Going to another repository closes them here.
 */
function openDocs(entry, repo, page, roots) {
  let ctx = null;
  if (repo && entry.repo) { try { const r = repoOf(repo); if (r === entry.repo) ctx = getRepoContext(r); } catch { /* not a repository */ } }
  if (entry.docs && entry.docs.ctx !== ctx) { entry.docs.ctx.modes.page(entry.docs.page, []); entry.docs = null; }
  if (!ctx || typeof page !== 'string' || !/^[\w-]{1,64}$/.test(page) || !Array.isArray(roots)) return;
  entry.docs = { ctx, page };
  ctx.modes.page(page, roots.filter((r) => typeof r === 'string').slice(0, 500), entry.sessionId);
}

/** Its connection ended: 1001 and 1000 are a page that was closed, left or reloaded, anything else a lost connection. */
function pageGone(entry, code) {
  if (!entry.docs) return;
  const { ctx, page } = entry.docs;
  entry.docs = null;
  // Reconnected meanwhile (the same page on a new connection): still open.
  if ([...sockets].some((s) => s.docs && s.docs.ctx === ctx && s.docs.page === page)) return;
  ctx.modes.pageGone(page, { closed: code === 1001 || code === 1000 });
}

/** The images a page is uploading (update39): the queued messages that wait for them know whether they are still coming. */
function pageUploads(entry, page, images) {
  if (typeof page !== 'string' || !/^[\w-]{1,64}$/.test(page) || !Array.isArray(images)) return;
  entry.uploads = page;
  queues.uploads(page, images.filter((x) => x && isUuid(x.id)).slice(0, 500).map((x) => ({ id: x.id, error: typeof x.error === 'string' && x.error ? x.error.slice(0, 300) : null })));
}
function uploadsGone(entry, code) {
  const page = entry.uploads;
  entry.uploads = null;
  if (page && ![...sockets].some((s) => s.uploads === page)) queues.pageGone(page, { closed: code === 1001 || code === 1000 });
}

const wiredContexts = new WeakSet();
function wireContext(ctx) {
  if (wiredContexts.has(ctx)) return;
  wiredContexts.add(ctx);
  ctx.on('broadcast', (msg) => broadcastRepo(ctx.repo, msg));
  // A deletion rejected in the review wrote the file back: its trash item goes.
  ctx.on('deletionRejected', ({ file, since }) => {
    const abs = path.join(ctx.repo, file);
    const where = trash.trashFor(abs, SERVER_TRASH);
    if (where.permanent) return;
    trash.purgeAgentItems(where.dir, where.base ? file : abs, { since })
      .then((ids) => { if (ids.length) broadcastRepo(ctx.repo, { type: 'trash-changed' }); })
      .catch((e) => console.warn(`WebAiTeX: trash: ${e.message}`));
  });
}

agents.on('event', (ev) => {
  const { repo, ...rest } = ev;
  // The conversation changed: its parsed history is read again next time.
  if (ev.sessionId) convpage.invalidate(ev.agent, ev.sessionId);
  broadcastRepo(repo, { type: 'agent', event: rest });
});
// An agent's own TeX build holds the repository's builds until it ends.
agents.on('repoType', ({ repo }) => typeChanged(repo));
agents.on('agentBuild', ({ repo, id, running }) => getRepoContext(repo).agentBuild(id, running));
// Its tools that write files: whose step a change on the disk belongs to (undo.js).
agents.on('writes', ({ repo, agent, sessionId, task, id, files: named, running, background }) => {
  if (!task) return;
  const claim = { task: { id: task.id, agent, session: sessionId, title: task.title || '' }, id, files: named, running, background };
  openRepoContext(repo)?.undo.claim(claim);
  // A file it names in another open repository.
  if (named) for (const c of allContexts()) if (c.repo !== repo && named.some((f) => f.startsWith(c.repo + path.sep))) c.undo.claim(claim);
});
agents.on('models', (caps) => broadcastAll({ type: 'models', capabilities: caps }));
// A task the agent started by itself (a goal it continues): shown as running;
// its change review starts now (the paper of the request that resumed it).
agents.on('taskStart', ({ repo, agent, sessionId, task, turn }) => {
  if (!files.isGitRepo(repo)) holdFolder(repo, pagesChanged, task.id); // (its first page is kept out of Syncthing also with no browser open)
  openRepoContext(repo)?.reports.taskStarted(task.id);
  broadcastRepo(repo, { type: 'task-start', agent, sessionId, task, turn });
  if (!task.auto) return;
  const hint = agents.nextAutoTask && agents.nextAutoTask.agent === agent && (!agents.nextAutoTask.sessionId || agents.nextAutoTask.sessionId === sessionId) ? agents.nextAutoTask : null;
  agents.nextAutoTask = null;
  const directoryOnly = hint ? hint.directoryOnly : !fs.existsSync(path.join(repo, '.git'));
  taskRounds({ repo, directoryOnly, paper: hint && hint.paper, agent, sessionId })(task).then((ids) => { task.rounds = ids; }).catch((e) => console.error('review', e));
});
agents.on('taskEnd', async ({ repo, agent, sessionId, task, status, stopReason }) => {
  if (task) openRepoContext(repo)?.reports.taskEnded(task.id);
  if (task) releaseFolder(repo, task.id);
  if (task) for (const c of allContexts()) if (c.repo === repo || c.undo.claims.some((x) => x.task.id === task.id)) c.undo.taskEnded(task.id).catch((e) => console.error('undo history', e));
  broadcastRepo(repo, { type: 'task-end', agent, sessionId, task, status, stopReason: stopReason || null });
  // One net comparison per task, recorded when it finished or was stopped (not when it failed).
  const record = status !== 'failed';
  // Files the task deleted, with the text its start snapshots held (one per file, from either snapshot).
  const deleted = new Map();
  const onDeleted = (rel, text) => { if (!deleted.has(rel)) deleted.set(rel, text); };
  const md = endMarkdownRound(repo, task, { record, onDeleted }).then((changed) => { if (changed && changed.length) broadcastRepo(repo, { type: 'markdown-round', id: task.id, changed, counts: markdownCounts(repo).counts }); }).catch((e) => console.error('markdown round', e));
  if (task && task.rounds && task.rounds.length) {
    try { await getRepoContext(repo).review.endRounds(task.rounds, { record, onDeleted }); } catch (e) { console.error('review', e); }
  }
  await md;
  if (deleted.size) await trashAgentDeletions(repo, deleted, { by: agent, title: (sessionId && (conversationMeta()[`${agent}:${sessionId}`] || {}).title) || (task && task.title) || '' });
});

/** Files an agent deleted go to the trash, written from its task's snapshots (no file is read for it). */
async function trashAgentDeletions(repo, deleted, { by, title }) {
  let n = 0;
  for (const [rel, text] of deleted) {
    const abs = path.join(repo, rel);
    const where = trash.trashFor(abs, SERVER_TRASH);
    if (where.permanent) continue;
    try { await trash.addDeletedText(where.dir, where.base, abs, text, { by, title }); n += 1; } catch (e) { console.warn(`WebAiTeX: trash: ${rel}: ${e.message}`); }
  }
  if (n) broadcastRepo(repo, { type: 'trash-changed' });
}

notify.events.on('popup', ({ scope, event }) => {
  const msg = { type: 'notification', event };
  if (scope === 'all') broadcastAll(msg); else broadcastRepo(scope, msg);
});
notify.events.on('changed', (view) => broadcastAll({ type: 'notifications', view }));
const taskMonitor = watchAgents(agents);

// ---------------------------------------------------------------------------
// The message queue of every conversation (agentqueue.js): kept and sent by
// the server, also with every page closed and across restarts.

/** A conversation's settings at the moment a queued message goes out. */
function queueSettings(conv) {
  if (conv.settings) return conv.settings; // (a folder without Git: only the pages know them)
  const ws = readWorkspace(localDir(conv.repo, conv.directoryOnly)) || {};
  const defaults = (loadConfig().agentDefaults || {})[conv.agent] || {};
  return conversationSettings(ws.agentSettings, `${conv.agent}:${conv.sessionId || conv.fresh}`, !conv.sessionId, defaults);
}
/** A draft the agent has: out of the saved drafts, on every page too. */
function releaseQueued(dir, directoryOnly, draftId) {
  const local = localDir(dir, directoryOnly);
  const store = releaseSavedDraft(local, draftId);
  if (store) broadcastDrafts(dir, local, store);
}
/** One handed to the agent outside the queue: also on the sent list (update36). */
function releaseSent(dir, directoryOnly, draftId) {
  if (!draftId) return;
  queues.markSent(dir, draftId);
  try { releaseQueued(dir, directoryOnly, draftId); } catch (e) { console.error('release draft', e.message); }
}
// The drafts on their way to an agent right now: none goes out twice (sent on two devices at once).
const goingOut = new Set();
const outKey = (dir, draftId) => `${dir}\n${draftId}`;
/** The drafts of a workspace that are being sent or wait in a queue: they are in no draft strip. */
const outDrafts = (dir) => [...queues.queuedDrafts(dir), ...[...goingOut].filter((k) => k.startsWith(`${dir}\n`)).map((k) => k.slice(dir.length + 1))];
/** Send a saved draft: fn(its message, draftMessage). queued: it comes from the queue. */
async function sendingDraft(dir, directoryOnly, draftId, fn, { queued = false } = {}) {
  const key = outKey(dir, draftId);
  if (goingOut.has(key) || (!queued && queues.queuedDrafts(dir).includes(draftId))) throw draftGone();
  goingOut.add(key);
  try {
    const msg = await draftMessage(dir, directoryOnly, draftId);
    try { return await fn(msg); } finally { msg.release(); }
  } finally { goingOut.delete(key); }
}
async function sendQueued(conv, item) {
  const { repo, directoryOnly, agent } = conv;
  const paper = directoryOnly ? null : item.paper || null;
  const send = (msg) => agents.send({
    agent, repo, sessionId: conv.sessionId || null, fresh: conv.fresh, pendingKey: conv.pendingKey || null, paper, parts: msg.parts, settings: queueSettings(conv), clientTaskId: item.id,
    onStart: turnStart(taskRounds({ repo, directoryOnly, paper, agent, sessionId: conv.sessionId }), { msg, draftId: item.draftId, paper, repo, directoryOnly }),
  });
  if (!item.draftId) return send({ parts: Array.isArray(item.parts) && item.parts.length ? item.parts : [{ type: 'text', text: item.text || '' }] });
  return sendingDraft(repo, directoryOnly, item.draftId, async (msg) => {
    const r = await send(msg);
    releaseQueued(repo, directoryOnly, item.draftId);
    return r;
  }, { queued: true });
}
const recordings = watchRecordings(agents, { changed: (dir, directoryOnly, store) => broadcastDrafts(dir, localDir(dir, directoryOnly), store) });
const queues = createQueues({
  agents,
  sendItem: sendQueued,
  putBack: (task, end) => { if (end.refused) { recordings.refused(task); return []; } return recordings.ended(task, end); },
  broadcast: (repo, msg) => broadcastRepo(repo, msg),
  notify: (type, ev) => {
    const title = (ev.sessionId && (conversationMeta()[`${ev.agent}:${ev.sessionId}`] || {}).title) || ev.title || ev.first || '';
    notify.deliver(type, { ...ev, title, timeZone: loadConfig().lastTimeZone || null }).catch((e) => console.error('notify', e));
  },
});

route('GET', '/api/agents/queues', async ({ url }) => {
  const { dir } = workspaceDir({ repo: q(url, 'repo'), directoryOnly: q(url, 'directoryOnly') });
  return { queues: queues.list(dir) };
});
/**
 * The queue of a conversation: add (a saved draft, at the end), remove (×),
 * retry (a message that failed to send), without (send it without the images
 * that couldn't be uploaded), force (Force send now), options (a hold's
 * notification switches), move (all that waits in it, and the saved drafts
 * in items, goes to the queue of the conversation `to` and is sent there). A
 * message can join while its images are uploading (item.needs, by body.page).
 */
route('POST', '/api/agents/queue', async ({ body }) => {
  if (!AGENTS.includes(body.agent)) throw new HttpError(400, 'Unknown agent');
  const { dir, directoryOnly } = workspaceDir(body);
  const key = typeof body.key === 'string' ? body.key : null;
  const own = () => { const c = key && queues.get(key); if (!c || c.repo !== dir) throw new HttpError(404, 'This queue no longer exists'); return c; };
  const itemOf = (x) => {
    const it = x && typeof x === 'object' ? x : {};
    const needs = missingImages(localDir(dir, directoryOnly), (Array.isArray(it.needs) ? it.needs : []).filter(isUuid).slice(0, 50));
    return { id: it.id, text: it.text, images: it.images, paper: directoryOnly ? null : it.paper, locations: it.locations, needs };
  };
  switch (body.action) {
    case 'add': {
      if (!isUuid(body.draftId)) throw new HttpError(400, 'Unknown draft');
      if (queues.sentDrafts(dir).includes(body.draftId) || outDrafts(dir).includes(body.draftId)) throw draftGone();
      const sessionId = typeof body.sessionId === 'string' && body.sessionId ? body.sessionId : null;
      const named = (v) => (typeof v === 'string' && /^[\w-]{1,64}$/.test(v) ? v : null);
      if (!sessionId && !isNewConversation(body.fresh)) throw new HttpError(400, 'Missing conversation');
      return queues.add({
        agent: body.agent, sessionId, fresh: sessionId ? null : body.fresh, taskId: named(body.taskId), pendingKey: named(body.pendingKey), repo: dir, directoryOnly, settings: directoryOnly ? settingsOf(body.settings) : null, page: named(body.page),
        item: { ...itemOf(body.item), draftId: body.draftId },
      });
    }
    case 'move': {
      if (typeof body.sessionId !== 'string' || typeof body.to !== 'string' || !body.sessionId || !body.to) throw new HttpError(400, 'Missing conversation');
      const items = (Array.isArray(body.items) ? body.items : []).slice(0, 100);
      if (!items.every((x) => x && isUuid(x.draftId))) throw new HttpError(400, 'Unknown draft');
      return { conv: queues.move({ agent: body.agent, sessionId: body.sessionId, to: body.to, repo: dir, directoryOnly, settings: directoryOnly ? settingsOf(body.settings) : null, page: typeof body.page === 'string' && /^[\w-]{1,64}$/.test(body.page) ? body.page : null, items: items.map((x) => ({ ...itemOf(x), draftId: x.draftId, at: x.at })) }) };
    }
    case 'remove': own(); return { item: queues.remove(key, String(body.id || '')) };
    case 'retry': own(); return { conv: queues.retry(key, String(body.id || '')) };
    case 'without': own(); return { conv: queues.without(key, String(body.id || ''), (Array.isArray(body.without) ? body.without : []).filter(isUuid), { text: body.text, images: body.images }) };
    case 'force': own(); return { ok: await queues.force(key), conv: queues.get(key) };
    case 'options': own(); return { conv: queues.setHoldOptions(key, { notifyStart: body.notifyStart, notifyFinish: body.notifyFinish }) };
    default: throw new HttpError(400, 'Unknown queue operation');
  }
});
// A page with images on their way was left or reloaded (its connection says so too, when it can).
route('POST', '/api/agents/queue/left', async ({ body }) => {
  for (const s of sockets) if (s.uploads === body.page) s.uploads = null;
  if (typeof body.page === 'string') queues.pageGone(body.page, { closed: true });
  return { ok: true };
});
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

async function serveStatic(req, res, url, status = 200) {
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
      'Cache-Control': status !== 200 ? 'no-store' : immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      ETag: etag, Vary: 'Accept-Encoding',
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'SAMEORIGIN',
    };
    if (status === 200 && req.headers['if-none-match'] === etag) { res.writeHead(304, base); res.end(); return; }
    // A precompressed copy (npm run build) when the client accepts it.
    const enc = acceptedEncoding(req);
    const pre = enc ? `${abs}.${enc === 'br' ? 'br' : 'gz'}` : null;
    const pst = pre ? await fsp.stat(pre).catch(() => null) : null;
    if (pst && pst.mtimeMs >= st.mtimeMs - 5000) {
      res.writeHead(status, { ...base, 'Content-Encoding': enc, 'Content-Length': pst.size });
      if (req.method === 'HEAD') { res.end(); return; }
      fs.createReadStream(pre).pipe(res);
      return;
    }
    res.writeHead(status, { ...base, 'Content-Length': st.size });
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
    // Workbench data (API calls, repository files) needs the page's address (update37).
    const api = url.pathname.startsWith('/api/');
    const data = api || url.pathname.startsWith('/r/');
    const refused = localCheck(req, { strict: api, data, setCookie: (c) => res.setHeader('Set-Cookie', c) });
    if (refused) {
      if (data) return send(res, 403, refused);
      // The page itself: the app shell (no workbench data), whose refusal page asks the API why.
      // Its scripts and styles load as usual.
      if (!path.extname(url.pathname) || url.pathname.endsWith('.html')) return serveStatic(req, res, url, 403);
    }
  }
  if (LOCAL()) {
    // Share links give a file to someone else: local mode, which serves this computer only, has none.
    if (url.pathname.startsWith('/s/') || url.pathname.startsWith('/api/share/')) return send(res, 404, url.pathname.startsWith('/api/') ? { error: 'Not found' } : 'Not found');
    if (url.pathname === '/api/shares' || url.pathname.startsWith('/api/shares/')) return send(res, 403, { error: 'Share links are not available in local mode.' });
  }
  if (url.pathname.startsWith('/r/')) return serveRepoResource(req, res, url);
  if (url.pathname.startsWith('/x/')) return servePage(req, res, url, { of: checkPageToken, streamFile, dist: DIST, address: addressOf });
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
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const m = originMismatch(req);
    if (m) { logMismatch(m); return send(res, 403, { error: 'Cross-origin request rejected', reason: m.reason, origin: m.origin, host: m.host }); }
  }
  if (session) auth.touch(session, clientIp(req));
  texIndexActivity();
  // A retried write (web/api.js, update29): the same Idempotency-Key within the session gets the first response.
  let ticket = null;
  const idemKey = session && req.method !== 'GET' && req.method !== 'HEAD' ? idempotency.keyOf(req, session.id) : null;
  if (idemKey) {
    const b = idempotency.begin(idemKey);
    if (b.repeat) {
      const prev = await b.repeat;
      if (prev) { req.resume(); return send(res, prev.status, prev.body); }
    } else ticket = b;
  }
  try {
    const body = r.handler.length && ['POST', 'PUT', 'DELETE'].includes(req.method) && !r.rawBody ? await readBody(req, r.isPublic ? 4096 : 32 * 1024 * 1024) : {};
    const out = await r.handler({ req, res, url, body, session });
    if (out !== undefined && !res.headersSent) { if (ticket) ticket.finish(200, out); send(res, 200, out); } else if (ticket) ticket.finish(null);
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error(e);
    const errBody = { error: e.message, ...(e.extra || {}) };
    if (ticket) ticket.finish(res.headersSent || status >= 500 ? null : status, errBody);
    if (!res.headersSent) send(res, status, errBody);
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
  if (!v || Date.now() > v.e || v.page) return null;
  if (v.share) {
    const r = shares.resolveShare(v.share);
    if (!r.share) return null;
    return { ...v, r: r.share.repo, shared: r.share };
  }
  if (typeof v.r !== 'string') return null;
  if (!auth.activeSessionById(v.s)) return null;
  return v;
}

// A page that runs (server/pages.js): one HTML file, with a token of its own kind.
function pageToken(sessionId, { repo, rel, folder }) {
  const payload = Buffer.from(JSON.stringify({ page: rel, s: sessionId, r: repo, d: folder || undefined, e: Date.now() + RESOURCE_TTL_MS })).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', resourceSecret()).update(payload).digest('base64url')}`;
}
function checkPageToken(token) {
  const [payload, sig] = String(token || '').split('.');
  if (!payload || !sig) return null;
  const want = crypto.createHmac('sha256', resourceSecret()).update(payload).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  const v = JSON.parse(Buffer.from(payload, 'base64url').toString());
  if (!v.page || Date.now() > v.e || !auth.activeSessionById(v.s)) return null;
  return { repo: v.r, rel: v.page, folder: !!v.d };
}
route('POST', '/api/page/token', async ({ body, session }) => {
  const folder = body.directoryOnly === true;
  const repo = files.agentDirectory(body.repo, folder);
  const { rel } = await pageFile(repo, body.path, { folder });
  return { frame: `/x/${pageToken(session.id, { repo, rel, folder })}/frame`, ttlMs: RESOURCE_TTL_MS };
});
/** Where WebAiTeX shows a place of a file (its address). */
const addressOf = ({ repo, file, place }) => { const w = rootRelation(repo); return `/${writeAddress({ repo: w.inRoot ? w.rel : repo, file, place })}`; };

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
  return { running: true, pid: process.pid, version: VERSION, desktopVersion: DESKTOP_VERSION, checkout: ROOT, mode: MODE, ...listening };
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
      handleControl(cmd).then((result) => c.end(`${JSON.stringify(result)}\n`), (e) => c.end(`${JSON.stringify({ error: e.message, status: e.status || 500 })}\n`));
    });
  });
  srv.listen(sock, () => { try { fs.chmodSync(sock, 0o600); } catch { /* ignore */ } });
  // Without it, `webaitex status`, `sessions` and `revoke` cannot reach this process (e.g. a configuration path longer than a socket path may be).
  srv.on('error', (e) => console.error(`Control socket ${sock} unavailable: ${e.message}`));
  return srv;
}

/**
 * `webaitex config set/unset` while the server runs: the running process
 * applies the change, so its own copy of the settings stays current, and
 * open pages receive it (web Settings update at once).
 */
async function applyConfig(cmd) {
  const before = new Map(allContexts().map((ctx) => [ctx, ctx.settings]));
  const r = await applySettings({ set: cmd.set || {}, unset: cmd.unset || [] }, { local: LOCAL() });
  for (const [ctx, b] of before) ctx.settingsChanged(b);
  broadcastAll({ type: 'settings', settings: settingsView(), root: effectiveRoot() });
  return r;
}

async function handleControl(cmd) {
  let result;
  if (cmd.op === 'list') result = { sessions: auth.listSessions() };
      else if (cmd.op === 'status') result = statusReport();
      else if (cmd.op === 'revoke') result = { removed: cmd.all ? auth.revokeAll() : auth.revoke(cmd.ids || []) };
      else if (cmd.op === 'passkeys') result = { passkeys: passkeys.list(), config: passkeys.rpConfig() };
      else if (cmd.op === 'passkeys-revoke') {
        const removed = passkeys.remove(cmd.all ? passkeys.list().map((p) => p.id) : cmd.ids || []);
        result = { removed, sessions: auth.revokeByPasskey(removed) };
      }
      else if (cmd.op === 'config-set') result = await applyConfig(cmd);
      else result = { error: 'unknown op' };
      return result;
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
    // The browser always sends its Origin with a WebSocket: the page's address (update37).
    if (LOCAL() && localCheck(req, { strict: true, data: true })) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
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
      const entry = { ws, sessionId: session.id, repo: null, held: null, docs: null };
      sockets.add(entry);
      // The repository file index lives while a workbench has the repository open.
      const hold = (repo) => { if (entry.held === repo) return; if (entry.held) releaseIndex(entry.held); entry.held = repo; if (repo) holdIndex(repo); };
      // A folder without Git is watched for its interactive pages meanwhile.
      const watch = (dir) => { if (entry.folder === dir) return; if (entry.folder) releaseFolder(entry.folder); entry.folder = dir; if (dir) holdFolder(dir, pagesChanged); };
      ws.on('message', (data) => {
        let m; try { m = JSON.parse(String(data)); } catch { return; }
        if (m.type === 'unsubscribe') { entry.repo = null; hold(null); watch(null); openDocs(entry, null, null, []); }
        if (m.type === 'docs') openDocs(entry, m.repo, m.page, m.roots);
        if (m.type === 'uploads') pageUploads(entry, m.page, m.images);
        if (m.type === 'leaving') { pageGone(entry, 1001); uploadsGone(entry, 1001); } // its connection may stay for a while (kept for the Back button)
        // The time zone of the browser last used: notices show times in it (usage-limit holds).
        if (typeof m.timeZone === 'string' && m.timeZone.length < 64 && m.timeZone !== loadConfig().lastTimeZone) {
          try { new Intl.DateTimeFormat('en-US', { timeZone: m.timeZone }); saveConfig({ lastTimeZone: m.timeZone }); } catch { /* unknown zone */ }
        }
        if (m.type === 'subscribe' && m.repo) {
          try {
            const repo = files.agentDirectory(m.repo, m.directoryOnly === true);
            entry.repo = repo;
            if (m.directoryOnly !== true) { wireContext(getRepoContext(repo)); hold(repo); watch(null); } else { hold(null); watch(repo); }
            ws.send(JSON.stringify({ type: 'subscribed', repo, running: agents.running(repo), ended: agents.recentlyEnded(repo), tasks: taskMonitor.list(repo), queues: queues.list(repo), named: queues.named() }));
          } catch (e) { ws.send(JSON.stringify({ type: 'error', message: e.message })); }
        }
        if (m.type === 'ping') ws.send('{"type":"pong"}');
      });
      ws.on('close', (code) => { sockets.delete(entry); hold(null); watch(null); pageGone(entry, code); uploadsGone(entry, code); });
    });
  });

  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(p, h, resolve); });
  const proto = cfg.tlsCert ? 'https' : 'http';
  const addr = server.address();
  listening = { host: addr && typeof addr === 'object' ? addr.address : h, port: addr && typeof addr === 'object' ? addr.port : p, proto, overrides, startedAt: Date.now() };
  startControlSocket();
  sweepOrphanTempDirs();
  // The trashes: at start, then once a day (no watching).
  cleanTrashes();
  setInterval(cleanTrashes, 24 * 3600 * 1000).unref();
  // Queues and usage-limit holds of before the restart: their timers run again, and idle queues send.
  queues.load();
  // The latest version on GitHub every 6 hours (not under the test runner, or with WEBAITEX_LATEST_CHECK=0).
  updates.markAllLoaded();
  // What the commands for a terminal lead to there (shells.js), before a page asks.
  webaitexCommand().catch((e) => console.error('terminal commands:', e.message));
  if (process.env.WEBAITEX_LATEST_CHECK === '1' || (!process.env.NODE_TEST_CONTEXT && process.env.WEBAITEX_LATEST_CHECK !== '0')) { startLatestChecks(); updates.startUpdateChecks(); }
  console.log(`WebAiTeX ${VERSION} listening on ${proto}://${h.includes(':') ? `[${h}]` : h}:${listening.port} (${MODE === 'local' ? 'local mode: no sign-in, this computer only' : 'authenticated mode'})`);
  // Local mode where it looks like a VPS: a prominent warning, and it starts (update37).
  if (MODE === 'local') { const w = localModeWarning(serverSignals({ cfg })); if (w) console.warn(w); }
  // Fetch model lists for all configured native agents at startup.
  agents.refreshModels().catch((e) => console.error('model list:', e.message));
  const shutdown = (code = 0) => { agents.shutdown(); for (const c of allContexts()) c.dispose(); removeSessionTempDirsSync(); process.exit(typeof code === 'number' ? code : 0); };
  exitForRestart = () => shutdown(RESTART_EXIT_CODE);
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return server;
}

export { relPath };
