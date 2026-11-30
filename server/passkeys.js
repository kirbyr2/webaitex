// Passkeys (WebAuthn): passwordless sign-in with discoverable credentials and
// user verification, next to the terminal-approved one-time code. The server
// keeps each credential's public key and metadata (passkeys.json); private
// keys and the biometric or PIN check stay with the credential provider
// (iCloud Keychain, Google Password Manager, Windows Hello, a security key…).
//
// Passkeys work only on an explicitly configured relying party: the RP ID (a
// domain) and the exact origins the browser shows, e.g.
//   "passkey": { "rpId": "tex.example.com", "origins": ["https://tex.example.com"] }
// in config.json (or Settings → Login and Security). Any other address keeps
// the one-time code.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { CONFIG_DIR, loadConfig, saveConfig, writeJsonAtomic } from './config.js';

const FILE = path.join(CONFIG_DIR, 'passkeys.json');
export const CHALLENGE_TTL_MS = 5 * 60_000;
const MAX_PASSKEYS = 50;
const MAX_CHALLENGES = 200;

let clock = () => Date.now();
export function setClock(fn) { clock = fn || (() => Date.now()); }
const now = () => clock();

// ---------------------------------------------------------------------------
// Configuration.

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Check and normalize { rpId, origins }; throws with a readable message. */
export function normalizeConfig(v) {
  if (v == null || (typeof v === 'object' && !v.rpId && !(v.origins || []).length)) return { rpId: '', origins: [] };
  if (typeof v !== 'object' || Array.isArray(v)) throw new Error('Invalid passkey settings');
  const rpId = String(v.rpId || '').trim().toLowerCase().replace(/\.$/, '');
  if (!rpId) throw new Error('Enter the passkey domain (RP ID).');
  if (rpId.length > 253 || !/^(localhost|([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]*[a-z0-9])?)$/.test(rpId) || /^\d+(\.\d+){3}$/.test(rpId)) {
    throw new Error('The passkey domain (RP ID) must be a domain name such as tex.example.com, without a scheme, port or path. IP addresses are not allowed.');
  }
  const list = Array.isArray(v.origins) ? v.origins : String(v.origins || '').split(/[\s,]+/);
  const origins = [];
  for (const raw of list.map((o) => String(o).trim()).filter(Boolean)) {
    let u;
    try { u = new URL(raw); } catch { throw new Error(`Not a valid origin: ${raw}`); }
    if (u.origin === 'null' || u.pathname !== '/' || u.search || u.hash || u.username || u.password || raw.replace(/\/$/, '').toLowerCase() !== u.origin) {
      throw new Error(`An origin is a scheme, host and optional port only, such as https://tex.example.com: ${raw}`);
    }
    const host = u.hostname;
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOOPBACK.has(host))) throw new Error(`Passkeys need HTTPS (http:// only for localhost): ${raw}`);
    if (!(host === rpId || host.endsWith(`.${rpId}`))) throw new Error(`The origin ${raw} is not on the passkey domain ${rpId}.`);
    if (!origins.includes(u.origin)) origins.push(u.origin);
  }
  if (!origins.length) throw new Error('Enter at least one origin, such as https://tex.example.com.');
  return { rpId, origins };
}

/** The saved relying-party settings, or null when passkeys are not set up. */
export function rpConfig() {
  try {
    const c = normalizeConfig(loadConfig().passkey);
    return c.rpId ? c : null;
  } catch { return null; }
}

export function saveRpConfig(v) {
  const c = normalizeConfig(v);
  saveConfig({ passkey: c });
  return c;
}

/** Whether a page at this origin can use passkeys. */
export function originAllowed(origin) {
  const c = rpConfig();
  return !!(c && typeof origin === 'string' && c.origins.includes(origin));
}

// ---------------------------------------------------------------------------
// Credential store.

let store = null; // { userId, credentials: [] }

function load() {
  if (store) return store;
  try {
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    store = { userId: data.userId, credentials: Array.isArray(data.credentials) ? data.credentials : [] };
  } catch { store = { userId: null, credentials: [] }; }
  return store;
}
function persist() { writeJsonAtomic(FILE, load()); }
export function reloadFromDisk() { store = null; load(); }

/** One stable WebAuthn user handle for this installation (it has one user). */
function userHandle() {
  const s = load();
  if (!s.userId) { s.userId = crypto.randomBytes(32).toString('base64url'); persist(); }
  return s.userId;
}

/** The management list: names and dates, no key material. */
export function list() {
  return load().credentials.map((c) => ({
    id: c.id, credentialId: c.credentialId, name: c.name, createdAt: c.createdAt, lastUsedAt: c.lastUsedAt || null, deviceType: c.deviceType || null, backedUp: !!c.backedUp,
    transports: c.transports || [], createdFrom: c.createdFrom || null,
  })).sort((a, b) => b.createdAt - a.createdAt);
}

export const count = () => load().credentials.length;

export function rename(id, name) {
  const c = load().credentials.find((x) => x.id === id);
  if (!c) return null;
  c.name = cleanName(name) || c.name;
  persist();
  return c.name;
}

/** Remove credentials (the caller revokes their sessions). Returns the removed ids. */
export function remove(ids) {
  const s = load();
  const want = new Set(ids);
  const removed = s.credentials.filter((c) => want.has(c.id)).map((c) => c.id);
  if (removed.length) { s.credentials = s.credentials.filter((c) => !want.has(c.id)); persist(); }
  return removed;
}

const cleanName = (v) => String(v || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 64);

// ---------------------------------------------------------------------------
// Challenges: random, single-use, short-lived, held in memory and bound to
// what they were issued for (sign-in, or registration by one session).

const challenges = new Map(); // id -> { challenge, kind, sessionId, expiresAt }

function sweep() {
  const t = now();
  for (const [id, c] of challenges) if (c.expiresAt <= t) challenges.delete(id);
  while (challenges.size >= MAX_CHALLENGES) challenges.delete(challenges.keys().next().value);
}

function remember(challenge, kind, sessionId = null) {
  sweep();
  const id = crypto.randomBytes(16).toString('base64url');
  challenges.set(id, { challenge, kind, sessionId, expiresAt: now() + CHALLENGE_TTL_MS });
  return id;
}

function take(id, kind, sessionId = null) {
  const c = typeof id === 'string' ? challenges.get(id) : null;
  if (c) challenges.delete(id); // single use, whatever the outcome
  if (!c || c.kind !== kind || c.expiresAt <= now() || (sessionId && c.sessionId !== sessionId)) return null;
  return c;
}

// 400 (not 401): a failed passkey check is not a missing or expired session.
export class PasskeyError extends Error {
  constructor(message, extra = undefined) { super(message); this.status = 400; this.extra = extra; }
}

function requireConfig(origin) {
  const c = rpConfig();
  if (!c) throw new PasskeyError('Passkeys are not set up on this server. Use the one-time code.');
  if (!c.origins.includes(origin)) throw new PasskeyError('Passkeys are not set up for this address. Use the one-time code, or open WebAiTeX at its configured address.');
  return c;
}

// ---------------------------------------------------------------------------
// Registration (a signed-in session with a fresh authorization).

export async function registrationOptions({ origin, sessionId, label = 'WebAiTeX' }) {
  const c = requireConfig(origin);
  if (count() >= MAX_PASSKEYS) throw new PasskeyError(`At most ${MAX_PASSKEYS} passkeys can be registered. Remove one first.`);
  const options = await generateRegistrationOptions({
    rpName: 'WebAiTeX',
    rpID: c.rpId,
    userName: label,
    userDisplayName: label,
    userID: Buffer.from(userHandle(), 'base64url'),
    attestationType: 'none',
    excludeCredentials: load().credentials.map((x) => ({ id: x.credentialId, transports: x.transports })),
    authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
    timeout: CHALLENGE_TTL_MS,
  });
  return { challengeId: remember(options.challenge, 'register', sessionId), options };
}

export async function verifyRegistration({ origin, sessionId, challengeId, response, name, userAgent }) {
  const c = requireConfig(origin);
  const ch = take(challengeId, 'register', sessionId);
  if (!ch) throw new PasskeyError('This passkey request expired. Try again.');
  let v;
  try {
    v = await verifyRegistrationResponse({
      response, expectedChallenge: ch.challenge, expectedOrigin: c.origins, expectedRPID: c.rpId, requireUserVerification: true,
    });
  } catch (e) { throw new PasskeyError(`The passkey could not be verified: ${e.message}`); }
  if (!v.verified || !v.registrationInfo) throw new PasskeyError('The passkey could not be verified.');
  const info = v.registrationInfo;
  const cred = info.credential;
  const s = load();
  if (s.credentials.some((x) => x.credentialId === cred.id)) throw new PasskeyError('This passkey is already registered.');
  const record = {
    id: crypto.randomBytes(6).toString('hex'),
    credentialId: cred.id,
    publicKey: Buffer.from(cred.publicKey).toString('base64url'),
    counter: cred.counter || 0,
    transports: Array.isArray(response?.response?.transports) ? response.response.transports.filter((x) => typeof x === 'string').slice(0, 8) : (cred.transports || []),
    deviceType: info.credentialDeviceType || null,
    backedUp: !!info.credentialBackedUp,
    aaguid: info.aaguid || null,
    rpId: c.rpId,
    name: cleanName(name) || 'Passkey',
    createdAt: now(),
    lastUsedAt: null,
    createdFrom: String(userAgent || '').slice(0, 300),
  };
  s.credentials.push(record);
  persist();
  return { id: record.id, name: record.name };
}

// ---------------------------------------------------------------------------
// Authentication (sign-in without a username, or a re-authorization).

export async function authenticationOptions({ origin, kind = 'login', sessionId = null }) {
  const c = requireConfig(origin);
  const options = await generateAuthenticationOptions({
    rpID: c.rpId,
    userVerification: 'required',
    // Empty: the browser offers the discoverable passkeys for this RP ID.
    allowCredentials: [],
    timeout: CHALLENGE_TTL_MS,
  });
  return { challengeId: remember(options.challenge, kind, sessionId), options };
}

/** Verify an assertion; returns the credential record (its counter and last use updated). */
export async function verifyAuthentication({ origin, challengeId, response, kind = 'login', sessionId = null }) {
  const c = requireConfig(origin);
  const ch = take(challengeId, kind, sessionId);
  if (!ch) throw new PasskeyError('This passkey request expired. Try again.');
  const id = response && typeof response.id === 'string' ? response.id : '';
  const cred = load().credentials.find((x) => x.credentialId === id);
  if (!cred) throw new PasskeyError('This passkey is not registered on this server (it may have been removed). Use the one-time code.', { reason: 'unknown-credential' });
  if (cred.rpId && cred.rpId !== c.rpId) throw new PasskeyError('This passkey belongs to a different passkey domain.');
  let v;
  try {
    v = await verifyAuthenticationResponse({
      response,
      expectedChallenge: ch.challenge,
      expectedOrigin: c.origins,
      expectedRPID: c.rpId,
      requireUserVerification: true,
      credential: { id: cred.credentialId, publicKey: Buffer.from(cred.publicKey, 'base64url'), counter: cred.counter || 0, transports: cred.transports },
    });
  } catch (e) { throw new PasskeyError(`The passkey could not be verified: ${e.message}`); }
  if (!v.verified) throw new PasskeyError('The passkey could not be verified.');
  cred.counter = v.authenticationInfo.newCounter;
  cred.backedUp = !!v.authenticationInfo.credentialBackedUp;
  cred.lastUsedAt = now();
  persist();
  return cred;
}

export const PASSKEYS_PATH = FILE;
