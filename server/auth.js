// Browser sign-in requests approved in a terminal, browser sessions, rate
// limiting and revocation. The browser holds a random binding secret in an
// HttpOnly cookie; `webaitex login <code>` approves the request and prints a
// one-time response code that only that browser can redeem. Only hashes of
// secrets are kept.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG_DIR, loadConfig, writeJsonAtomic } from './config.js';

export const REQUEST_COOKIE = 'webaitex_login_request';
const SESSIONS_FILE = path.join(CONFIG_DIR, 'sessions.json');
export const COOKIE_NAME = 'webaitex_session';
export const REQUEST_TTL_MS = 5 * 60_000;
export const DAY_MS = 86400_000;
/** A browser whose last successful visit is older than this verifies again before access is restored. */
export const VERIFY_AFTER_MS = 30 * DAY_MS;
export const VERIFY_CODE_TTL_MS = 10 * 60_000;
const VERIFY_MAX_ATTEMPTS = 5;
// The clock, replaceable in unit tests.
let clock = () => Date.now();
export function setClock(fn) { clock = fn || (() => Date.now()); }
const now0 = () => clock();
const RESPONSE_TTL_MS = 60_000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const requests = new Map();
const requestDir = path.join(CONFIG_DIR, 'sign-in-requests');
const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9]{10}$/.test(id);
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function randomCode() {
  return Array.from({ length: 10 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
}

function removeRequest(id) {
  requests.delete(id);
  fs.rmSync(path.join(requestDir, id), { recursive: true, force: true });
}

let lastSweep = null;
function sweepRequests(now) {
  if (lastSweep !== null && now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const id of fs.readdirSync(requestDir)) {
    if (!validId(id)) continue;
    const createdAt = fs.statSync(path.join(requestDir, id)).mtimeMs;
    if (now - createdAt >= REQUEST_TTL_MS) removeRequest(id);
  }
}

/**
 * A request approved in the terminal. Without a purpose it signs a browser in;
 * with purpose 'passkey' it re-authorizes the signed-in session `sessionId`
 * to add a passkey (and issues no session).
 */
export function startLogin({ ip, userAgent, browserIp = null, peerIp = null, purpose = null, sessionId = null }, previousBinding) {
  fs.mkdirSync(requestDir, { mode: 0o700, recursive: true });
  const createdAt = Date.now();
  sweepRequests(createdAt);
  const previousHash = previousBinding && sha256(previousBinding);
  for (const [id, request] of requests) {
    if (request.expiresAt <= createdAt || request.bindingHash === previousHash) removeRequest(id);
  }
  let id;
  for (;;) {
    id = randomCode();
    try { fs.mkdirSync(path.join(requestDir, id), { mode: 0o700 }); break; }
    catch (err) { if (err.code !== 'EEXIST') throw err; }
  }
  const binding = crypto.randomBytes(32).toString('base64url');
  const expiresAt = createdAt + REQUEST_TTL_MS;
  // Terminal metadata is untrusted. Do not allow control sequences in it.
  const agent = String(userAgent || '').slice(0, 300).replace(/[^ -~]/g, '?');
  const record = { id, ip, browserIp: browserIp || null, peerIp: peerIp || null, userAgent: agent, createdAt, expiresAt, ...(purpose ? { purpose, sessionId } : {}) };
  writeJsonAtomic(path.join(requestDir, id, 'request.json'), record);
  requests.set(id, { ...record, bindingHash: sha256(binding) });
  return { id, binding, expiresAt };
}

export function inspectLogin(id) {
  if (!validId(id)) return null;
  const dir = path.join(requestDir, id);
  try {
    const request = JSON.parse(fs.readFileSync(path.join(dir, 'request.json'), 'utf8'));
    if (request.expiresAt <= Date.now() || fs.existsSync(path.join(dir, 'decision.json'))) return null;
    return request;
  } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
}

export function decideLogin(id, approved) {
  const request = inspectLogin(id);
  if (!request) return null;
  const dir = path.join(requestDir, id);
  const tmp = path.join(dir, crypto.randomUUID());
  const code = approved ? randomCode() : null;
  const decision = {
    hash: code ? sha256(code) : null,
    expiresAt: Math.min(request.expiresAt, Date.now() + RESPONSE_TTL_MS),
  };
  try {
    fs.writeFileSync(tmp, JSON.stringify(decision), { flag: 'wx', mode: 0o600 });
    // Install the complete decision exactly once, including racing terminal approvals.
    fs.linkSync(tmp, path.join(dir, 'decision.json'));
  } catch (err) {
    if (err.code === 'EEXIST' || err.code === 'ENOENT') return null;
    throw err;
  } finally { fs.rmSync(tmp, { force: true }); }
  return code ? { approved: true, code } : { approved: false };
}

const sameHash = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));

/** pending | approved | denied | expired | unknown, for the browser that owns the request. */
export function loginState(id, binding) {
  const request = validId(id) ? requests.get(id) : null;
  if (!request || typeof binding !== 'string' || !sameHash(request.bindingHash, sha256(binding))) return 'unknown';
  if (request.expiresAt <= Date.now()) return 'expired';
  let decision;
  try { decision = JSON.parse(fs.readFileSync(path.join(requestDir, id, 'decision.json'), 'utf8')); }
  catch (err) { if (err.code === 'ENOENT') return 'pending'; throw err; }
  if (!decision.hash) return 'denied';
  return Date.now() >= decision.expiresAt ? 'expired' : 'approved';
}

/** A readable summary of a User-Agent string for the approval prompt. */
export function describeUserAgent(ua) {
  const s = String(ua || '');
  if (!s) return '(not reported)';
  const browser = [
    [/Edg(?:e|A|iOS)?\/(\d+)/, 'Edge'], [/OPR\/(\d+)/, 'Opera'], [/Firefox\/(\d+)/, 'Firefox'], [/FxiOS\/(\d+)/, 'Firefox'],
    [/CriOS\/(\d+)/, 'Chrome'], [/HeadlessChrome\/(\d+)/, 'Headless Chrome'], [/Chrome\/(\d+)/, 'Chrome'], [/Version\/(\d+)[\d.]* .*Safari\//, 'Safari'],
  ].map(([re, name]) => { const m = re.exec(s); return m ? `${name} ${m[1]}` : null; }).find(Boolean) || 'Unknown browser';
  const os = /iPad/.test(s) ? 'iPadOS' : /iPhone|iPod/.test(s) ? 'iOS' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows'
    : /Mac OS X|Macintosh/.test(s) ? 'macOS' : /CrOS/.test(s) ? 'ChromeOS' : /Linux/.test(s) ? 'Linux' : 'unknown OS';
  const device = /iPad|Tablet/.test(s) ? 'tablet' : /Mobi|iPhone|Android/.test(s) ? 'mobile' : 'desktop';
  return `${browser} on ${os} (${device})`;
}

/** The approved request for this browser and response code (consumed), or null. */
function redeemRequest(id, code, binding, purpose) {
  const request = requests.get(id);
  if (!request || (request.purpose || null) !== purpose || !binding || typeof code !== 'string' || code.length !== 10) return null;
  if (!sameHash(request.bindingHash, sha256(binding))) return null;
  let decision;
  try { decision = JSON.parse(fs.readFileSync(path.join(requestDir, id, 'decision.json'), 'utf8')); }
  catch (err) { if (err.code === 'ENOENT') return null; throw err; }
  if (!decision.hash || Date.now() >= decision.expiresAt) { removeRequest(id); return null; }
  if (!sameHash(decision.hash, sha256(code))) {
    // A few typos are fine; guessing is not.
    request.failures = (request.failures || 0) + 1;
    if (request.failures >= 5) removeRequest(id);
    return null;
  }
  // Each request belongs to one server process; consume it before use.
  removeRequest(id);
  return request;
}

export function redeemLogin(id, code, binding) {
  const request = redeemRequest(id, code, binding, null);
  return request ? issueSession(request, 'SSH approval') : null;
}

/** Terminal re-authorization of a signed-in session (adding a passkey); true when granted. */
export function redeemAuthorization(id, code, binding, s) {
  const request = requests.get(id);
  if (!request || request.sessionId !== s.id) return false;
  if (!redeemRequest(id, code, binding, 'passkey')) return false;
  authorize(s);
  return true;
}

/** A fresh authorization of a session (sign-in, terminal approval or passkey) allows adding a passkey for a few minutes. */
export const AUTHORIZE_TTL_MS = 5 * 60_000;
export function authorize(s) { s.authorizedAt = now0(); persist(); }
export const authorizedRecently = (s) => !!s && !s.local && Number.isFinite(s.authorizedAt) && now0() - s.authorizedAt >= 0 && now0() - s.authorizedAt < AUTHORIZE_TTL_MS;
export function consumeAuthorization(s) { delete s.authorizedAt; persist(); }
/** Whether this sign-in still owes the update notices (asking consumes them). */
export function takeUpdateNotices(s) {
  if (!s || s.local || !s.updateNotices) return false;
  delete s.updateNotices;
  persist();
  return true;
}
/** Whether this sign-in still owes the passkey reminder; asking consumes it (one showing per sign-in, not per page load). */
export function takePasskeyReminder(s) {
  if (!s || s.local || !s.passkeyReminder) return false;
  delete s.passkeyReminder;
  persist();
  return true;
}

/** Revoke the sessions signed in with these passkeys. */
export function revokeByPasskey(passkeyIds, reason = 'passkey removed') {
  const want = new Set(passkeyIds);
  return revoke([...load().values()].filter((s) => s.passkeyId && want.has(s.passkeyId)).map((s) => s.id), reason);
}

// Bound both memory use and the request rate across public clients.
const attempts = { start: [], redeem: [] };
export function rateLimited(ip, kind) {
  const now = Date.now();
  const recent = attempts[kind] = attempts[kind].filter((entry) => entry.at > now - 60_000);
  if (recent.length >= 120 || recent.filter((entry) => entry.ip === ip).length >= 12) return true;
  recent.push({ ip, at: now });
  return false;
}

// ---------------------------------------------------------------------------
// Local mode (`webaitex serve --local`): every admitted request uses one
// built-in session that is never stored, listed, renewed or revoked. Which
// requests are admitted is decided in localmode.js.
let localSession = null;
export function enableLocalMode() {
  const now = Date.now();
  localSession = { id: 'local', local: true, createdAt: now, lastSeen: now, lastVisit: now, expiresAt: Number.MAX_SAFE_INTEGER, activity: [] };
  return localSession;
}
export const localModeSession = () => localSession;

// ---------------------------------------------------------------------------
// Sessions.
let sessions = null; // id -> session
const listeners = new Set();
let lastPersist = 0;

function load() {
  if (sessions) return sessions;
  sessions = new Map();
  try {
    const arr = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
    for (const s of arr) sessions.set(s.id, s);
  } catch { /* none */ }
  return sessions;
}

function persist() {
  lastPersist = Date.now();
  writeJsonAtomic(SESSIONS_FILE, [...load().values()]);
}

export function reloadSessionsFromDisk() {
  sessions = null;
  load();
}

export function onRevoke(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export const sessionDays = () => Number(loadConfig().sessionDays) || 180;

/**
 * A new browser session. browserIp is the browser-reported (Cloudflare)
 * address looked up once for the sign-in request; ip is the client address
 * (a trusted proxy's forwarded one); peerIp is the request source address,
 * the direct peer of the request that started the sign-in. The first pair
 * stays; visits update the current pair (currentIp, currentPeerIp).
 */
export function issueSession({ ip, userAgent, browserIp = null, peerIp = null }, method = 'SSH approval', { passkeyId = null } = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  const id = crypto.randomBytes(6).toString('hex');
  const now = now0();
  const s = {
    id, tokenHash: sha256(token), createdAt: now, lastSeen: now, lastVisit: now, expiresAt: now + sessionDays() * DAY_MS,
    ip, browserIp: browserIp || null, currentIp: browserIp || null, peerIp: peerIp || null, currentPeerIp: peerIp || null, userAgent: String(userAgent || '').slice(0, 300), loginMethod: method,
    // The page load right after sign-in restores nothing new: no second login event.
    freshSignIn: true,
    // Signing in is a fresh authorization (adding a passkey right away needs no second approval).
    authorizedAt: now,
    // The passkey setup reminder and the update notices may be shown once for this sign-in (consumed when shown).
    passkeyReminder: true,
    updateNotices: true,
    ...(passkeyId ? { passkeyId } : {}),
    activity: [{ at: now, what: 'Signed in', ip }],
  };
  load().set(id, s);
  persist();
  return { token, session: s };
}

/** The last successful visit. */
export const lastVisitOf = (s) => s.lastVisit || s.createdAt || 0;

/** Whether opening the workbench needs a fresh verification before access is restored. */
export function needsVerification(s, now = now0()) {
  return now - lastVisitOf(s) > VERIFY_AFTER_MS;
}

/** A valid session by cookie token (expired sessions are removed), including ones that need verification. */
export function lookupAny(token) {
  if (!token) return null;
  const h = sha256(token);
  for (const s of load().values()) {
    if (s.tokenHash === h) {
      if (now0() > s.expiresAt) { revoke([s.id], 'expired'); return null; }
      return s;
    }
  }
  return null;
}

/** A session usable for requests: valid and not waiting for verification. */
export function lookup(token) {
  const s = lookupAny(token);
  return s && !needsVerification(s) ? s : null;
}

/**
 * Opening or refreshing the workbench with a valid cookie: renew the server
 * session and (by the caller) the browser cookie together, and record the
 * visit. Returns { session, event } where event is true when this visit is a
 * restoration to report (not the first page load after a sign-in).
 */
/**
 * A successful workbench open or reload. `currentIp` is this page load's
 * public outbound IP reported by the browser (null when the lookup failed:
 * the previous value is not carried forward).
 */
/** Reloads, new tabs and reconnects within this long from the same IP are one visit (0.4.0 §10). */
export const VISIT_MERGE_MS = 12 * 3600_000;

/**
 * A page load of a signed-in browser (POST /api/session/visit). It renews the
 * session; `event` says whether it is worth a sign-in notification: only
 * after more than 12 hours away, or when the public IP the browser reports
 * changed. Visits within 12 hours from the same IP make one "Restored" entry
 * of the device's record, whose time is updated. The load right after a
 * sign-in reports nothing (that sign-in already did).
 */
export function restoreVisit(s, ip, currentIp = undefined, peerIp = undefined) {
  const now = now0();
  if (peerIp !== undefined) s.currentPeerIp = peerIp || null;
  const away = now - lastVisitOf(s) > VISIT_MERGE_MS;
  const ipChanged = currentIp !== undefined && (currentIp || null) !== (s.currentIp || null);
  if (currentIp !== undefined) s.currentIp = currentIp || null;
  const fresh = !!s.freshSignIn;
  delete s.freshSignIn;
  s.lastVisit = now;
  s.lastSeen = now;
  s.expiresAt = now + sessionDays() * DAY_MS;
  if (ip) s.ip = ip;
  const notable = !fresh && (away || ipChanged);
  if (!fresh) {
    const top = (s.activity || [])[0];
    if (!notable && top && top.what === 'Restored' && top.ip === ip) top.at = now;
    else s.activity = [{ at: now, what: 'Restored', ip }, ...(s.activity || [])].slice(0, 20);
  }
  persist();
  return { session: s, event: notable };
}

// ---------------------------------------------------------------------------
// Verification of a browser whose last visit is more than 30 days ago: a
// short-lived, single-use code bound to one request of that session.

const verifications = new Map(); // requestId -> { sessionId, codeHash, expiresAt, attempts }

export function startVerification(s) {
  const now = now0();
  for (const [id, v] of verifications) if (v.expiresAt <= now || v.sessionId === s.id) verifications.delete(id);
  const requestId = crypto.randomBytes(9).toString('base64url');
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const expiresAt = now + VERIFY_CODE_TTL_MS;
  verifications.set(requestId, { sessionId: s.id, codeHash: sha256(code), expiresAt, attempts: 0 });
  return { requestId, code, expiresAt };
}

/** ok | invalid | expired | locked. A wrong code never extends the deadline. */
export function redeemVerification(s, requestId, code) {
  const v = typeof requestId === 'string' ? verifications.get(requestId) : null;
  if (!v || v.sessionId !== s.id) return 'expired';
  if (now0() >= v.expiresAt) { verifications.delete(requestId); return 'expired'; }
  const ok = typeof code === 'string' && /^\d{6}$/.test(code.trim()) && sameHash(v.codeHash, sha256(code.trim()));
  if (!ok) {
    v.attempts += 1;
    if (v.attempts >= VERIFY_MAX_ATTEMPTS) { verifications.delete(requestId); return 'locked'; }
    return 'invalid';
  }
  verifications.delete(requestId); // single use
  return 'ok';
}

export function verificationState(requestId) {
  const v = verifications.get(requestId);
  return v ? { expiresAt: v.expiresAt, attemptsLeft: VERIFY_MAX_ATTEMPTS - v.attempts } : null;
}

export function touch(s, ip, what) {
  if (s.local) return; // local mode: nothing to record
  const now = now0();
  s.lastSeen = now;
  if (ip) s.ip = ip;
  if (what) {
    s.activity = [{ at: now, what, ip }, ...(s.activity || [])].slice(0, 20);
  }
  if (what || now - lastPersist > 60_000) persist();
}

export function listSessions() {
  return [...load().values()].map(({ tokenHash, ...rest }) => rest).sort((a, b) => b.lastSeen - a.lastSeen);
}

/** A session by id that is valid and verified (used by signed resource links). */
export function activeSessionById(id) {
  if (localSession && id === localSession.id) return localSession;
  const s = load().get(id);
  if (!s || now0() > s.expiresAt || needsVerification(s)) return null;
  return s;
}

export function revoke(ids, reason = 'revoked') {
  const map = load();
  const removed = [];
  for (const id of ids) if (map.delete(id)) removed.push(id);
  if (removed.length) {
    persist();
    for (const fn of listeners) fn(removed, reason);
  }
  return removed;
}

export function revokeAll(exceptId = null) {
  return revoke([...load().keys()].filter((id) => id !== exceptId));
}

export function parseCookies(header) {
  const out = Object.create(null);
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export function sessionCookie(token, { secure, maxAgeSec, name = COOKIE_NAME }) {
  const attrs = [`${name}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (maxAgeSec != null) attrs.push(`Max-Age=${maxAgeSec}`);
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}

export const SESSIONS_PATH = SESSIONS_FILE;
