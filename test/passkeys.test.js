// Passkeys (WebAuthn): run with `npm test`. A software authenticator (P-256,
// "none" attestation) stands in for the credential provider; servers run in
// their own processes with temporary configuration directories.
import './fixtures/pageaddress.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'webaitex.js');
const children = [];
const tempDirs = [];
function tempConfig() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-pk-'));
  tempDirs.push(dir);
  return dir;
}
after(() => {
  for (const c of children) c.kill('SIGTERM');
  for (const d of tempDirs) fs.rmSync(d, { recursive: true, force: true });
});

function startServer(args = []) {
  const cfg = tempConfig();
  const child = spawn(process.execPath, [CLI, 'serve', '--port', '0', ...args], {
    env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg, WEBAITEX_MODE: '' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${out}`)), 15000);
    const onData = (d) => {
      out += d;
      const m = /listening on http:\/\/[^:\s]+:(\d+)/.exec(out);
      // Requests go to localhost: http://localhost is a secure context, the one http origin WebAuthn allows.
      if (m) { clearTimeout(timer); resolve({ base: `http://localhost:${m[1]}`, cfg, child, log: () => out }); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited (${code}):\n${out}`)); });
  });
}

// ---------------------------------------------------------------------------
// A minimal CBOR encoder (unsigned/negative integers, byte and text strings, maps).

function cborHead(major, n) {
  if (n < 24) return Buffer.from([(major << 5) | n]);
  if (n < 256) return Buffer.from([(major << 5) | 24, n]);
  if (n < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b; }
  const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b;
}
function cbor(v) {
  if (Number.isInteger(v)) return v >= 0 ? cborHead(0, v) : cborHead(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([cborHead(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([cborHead(3, b.length), b]); }
  if (v instanceof Map) return Buffer.concat([cborHead(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error(`cbor: unsupported ${typeof v}`);
}

const b64u = (b) => Buffer.from(b).toString('base64url');
const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
const FLAGS = { UP: 0x01, UV: 0x04, BE: 0x08, BS: 0x10, AT: 0x40 };

/**
 * A software passkey provider: discoverable P-256 credentials. Synced
 * providers (iCloud Keychain, Google Password Manager) report backup flags and
 * a signature counter of 0; a security key (synced: false) counts up.
 */
class Authenticator {
  constructor({ synced = true } = {}) { this.creds = []; this.synced = synced; }
  create(options, origin, { uv = true, clientOrigin = origin } = {}) {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = publicKey.export({ format: 'jwk' });
    const id = crypto.randomBytes(16);
    const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
    const backup = this.synced ? FLAGS.BE | FLAGS.BS : 0;
    const flags = FLAGS.UP | FLAGS.AT | backup | (uv ? FLAGS.UV : 0);
    const idLen = Buffer.alloc(2); idLen.writeUInt16BE(id.length);
    const authData = Buffer.concat([sha256(options.rp.id), Buffer.from([flags]), Buffer.alloc(4), Buffer.alloc(16), idLen, id, cose]);
    const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: options.challenge, origin: clientOrigin, crossOrigin: false }));
    const cred = { id, privateKey, rpId: options.rp.id, userHandle: options.user.id, counter: 0 };
    this.creds.push(cred);
    return {
      id: b64u(id), rawId: b64u(id), type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: {},
      response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]))), transports: ['hybrid', 'internal'] },
    };
  }
  /** An assertion with a discoverable credential (no allow list: the provider picks it). */
  get(options, origin, { cred = this.creds.at(-1), uv = true, clientOrigin = origin, type = 'webauthn.get' } = {}) {
    if (!this.synced) cred.counter += 1;
    const counter = Buffer.alloc(4); counter.writeUInt32BE(cred.counter);
    const authData = Buffer.concat([sha256(options.rpId), Buffer.from([FLAGS.UP | (this.synced ? FLAGS.BE | FLAGS.BS : 0) | (uv ? FLAGS.UV : 0)]), counter]);
    const clientDataJSON = Buffer.from(JSON.stringify({ type, challenge: options.challenge, origin: clientOrigin, crossOrigin: false }));
    const signature = crypto.sign('sha256', Buffer.concat([authData, sha256(clientDataJSON)]), cred.privateKey);
    return {
      id: b64u(cred.id), rawId: b64u(cred.id), type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: {},
      response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authData), signature: b64u(signature), userHandle: cred.userHandle },
    };
  }
  /** The same passkey on another device (a synced copy, as through iCloud Keychain). */
  syncedCopy() { const a = new Authenticator({ synced: this.synced }); a.creds = this.creds.map((c) => ({ ...c })); return a; }
}

// ---------------------------------------------------------------------------
// A browser: a cookie jar and same-origin requests with an Origin header.

// Each browser is its own device with its own address (the server trusts
// X-Forwarded-For from loopback, its default reverse-proxy setting), so the
// per-address rate limits apply per device as they would in real use.
let nextIp = 1;
class Browser {
  constructor(base, { forwarded = true } = {}) { this.base = base; this.jar = new Map(); this.origin = base; this.ip = forwarded ? `198.51.100.${nextIp++}` : null; }
  async req(method, p, body) {
    const headers = { ...(this.ip ? { 'X-Forwarded-For': this.ip } : {}), Origin: this.origin, 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15' };
    if (this.jar.size) headers.Cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (method === 'GET') delete headers.Origin;
    const res = await fetch(`${this.base}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      const k = kv.slice(0, i); const v = kv.slice(i + 1);
      if (/Max-Age=0/.test(c) || !v) this.jar.delete(k); else this.jar.set(k, v);
    }
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  }
  get(p) { return this.req('GET', p); }
  post(p, b = {}) { return this.req('POST', p, b); }
  put(p, b = {}) { return this.req('PUT', p, b); }
}

/** Approve a request in the terminal (`webaitex login <id>`, answering y); returns stdout and stderr. */
function approve(cfg, id, answer = 'y') {
  const r = spawnSync(process.execPath, [CLI, 'login', id], { input: `${answer}\n`, env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg }, encoding: 'utf8' });
  return { code: r.stdout.trim(), err: r.stderr, status: r.status };
}
function cli(cfg, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg }, encoding: 'utf8' });
  return r.stdout + r.stderr;
}

async function sshSignIn(server, browser) {
  const r = await browser.post('/api/login/request', {});
  assert.equal(r.status, 200);
  const a = approve(server.cfg, r.data.requestId);
  assert.match(a.code, /^[A-Za-z0-9]{10}$/, a.err);
  const s = await browser.post('/api/login', { requestId: r.data.requestId, code: a.code });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  return s.data.sessionId;
}

async function register(browser, authn, name, opts) {
  const o = await browser.post('/api/passkeys/register/options');
  if (o.status !== 200) return o;
  return browser.post('/api/passkeys/register', { challengeId: o.data.challengeId, response: authn.create(o.data.options, browser.origin, opts), name });
}
async function passkeyLogin(browser, authn, opts) {
  const o = await browser.post('/api/passkey/login/options');
  if (o.status !== 200) return o;
  return browser.post('/api/passkey/login', { challengeId: o.data.challengeId, response: authn.get(o.data.options, browser.origin, opts) });
}

// ---------------------------------------------------------------------------

test('passkey settings validation', async () => {
  process.env.WEBAITEX_CONFIG_DIR = tempConfig();
  const { normalizeConfig } = await import('../server/passkeys.js');
  assert.deepEqual(normalizeConfig({ rpId: 'Tex.Example.com', origins: ['https://tex.example.com', 'https://TEX.example.com/'] }), { rpId: 'tex.example.com', origins: ['https://tex.example.com'] });
  assert.deepEqual(normalizeConfig({ rpId: 'example.com', origins: 'https://a.example.com https://b.example.com:8443' }).origins, ['https://a.example.com', 'https://b.example.com:8443']);
  assert.deepEqual(normalizeConfig({ rpId: 'localhost', origins: ['http://localhost:9328'] }).origins, ['http://localhost:9328']);
  assert.deepEqual(normalizeConfig(null), { rpId: '', origins: [] });
  for (const [v, re] of [
    [{ rpId: '203.0.113.5', origins: ['https://203.0.113.5'] }, /IP addresses/],
    [{ rpId: 'https://tex.example.com', origins: ['https://tex.example.com'] }, /domain name/],
    [{ rpId: 'tex.example.com', origins: ['http://tex.example.com'] }, /HTTPS/],
    [{ rpId: 'tex.example.com', origins: ['https://evil.example'] }, /not on the passkey domain/],
    [{ rpId: 'tex.example.com', origins: ['https://tex.example.com/app'] }, /scheme, host and optional port/],
    [{ rpId: 'tex.example.com', origins: [] }, /at least one origin/],
  ]) assert.throws(() => normalizeConfig(v), re, JSON.stringify(v));
});

test('challenges expire, and passkey sessions follow the session lifecycle', async () => {
  process.env.WEBAITEX_CONFIG_DIR = process.env.WEBAITEX_CONFIG_DIR || tempConfig();
  const pk = await import('../server/passkeys.js');
  const auth = await import('../server/auth.js');
  pk.saveRpConfig({ rpId: 'localhost', origins: ['http://localhost:1'] });
  const origin = 'http://localhost:1';
  let t = Date.now();
  pk.setClock(() => t);
  auth.setClock(() => t);
  try {
    const authn = new Authenticator();
    const o = await pk.registrationOptions({ origin, sessionId: 's1' });
    assert.equal(o.options.authenticatorSelection.residentKey, 'required');
    assert.equal(o.options.authenticatorSelection.userVerification, 'required');
    assert.equal(o.options.attestation, 'none');
    const created = authn.create(o.options, origin);
    // Another session cannot use this challenge.
    await assert.rejects(pk.verifyRegistration({ origin, sessionId: 's2', challengeId: o.challengeId, response: created }), /expired/);
    const o2 = await pk.registrationOptions({ origin, sessionId: 's1' });
    t += pk.CHALLENGE_TTL_MS + 1;
    await assert.rejects(pk.verifyRegistration({ origin, sessionId: 's1', challengeId: o2.challengeId, response: authn.create(o2.options, origin) }), /expired/);
    const o3 = await pk.registrationOptions({ origin, sessionId: 's1' });
    const added = await pk.verifyRegistration({ origin, sessionId: 's1', challengeId: o3.challengeId, response: authn.create(o3.options, origin), name: 'Mac' });
    const a = await pk.authenticationOptions({ origin });
    t += pk.CHALLENGE_TTL_MS + 1;
    await assert.rejects(pk.verifyAuthentication({ origin, challengeId: a.challengeId, response: authn.get(a.options, origin) }), /expired/);
    // A session from a passkey: re-verification after 30 days away, expiry after the session lifetime.
    const { session, token } = auth.issueSession({ ip: '127.0.0.1', userAgent: 'x' }, 'Passkey', { passkeyId: added.id });
    assert.equal(session.passkeyId, added.id);
    assert.ok(auth.authorizedRecently(session));
    t += auth.AUTHORIZE_TTL_MS + 1;
    assert.ok(!auth.authorizedRecently(session), 'the sign-in authorization lapses');
    assert.ok(auth.lookup(token));
    t += auth.VERIFY_AFTER_MS + 1;
    assert.equal(auth.lookup(token), null, 'needs verification after 30 days away');
    assert.ok(auth.lookupAny(token));
    t = session.expiresAt + 1;
    assert.equal(auth.lookupAny(token), null, 'expired');
  } finally { pk.setClock(null); auth.setClock(null); }
});

test('passkey registration, cross-device sign-in, re-authorization and revocation', async () => {
  const server = await startServer();
  const mac = new Browser(server.base);
  const macSession = await sshSignIn(server, mac);

  // Not set up: the one-time code only.
  assert.deepEqual((await mac.get(`/api/passkey/status?origin=${encodeURIComponent(server.base)}`)).data, { available: false });
  assert.equal((await new Browser(server.base).post('/api/passkey/login/options')).status, 400);
  assert.equal((await mac.put('/api/passkeys/config', { rpId: 'localhost', origins: ['http://example.com'] })).status, 400);
  const cfg = await mac.put('/api/passkeys/config', { rpId: 'localhost', origins: [server.base] });
  assert.equal(cfg.status, 200, JSON.stringify(cfg.data));
  assert.deepEqual((await mac.get(`/api/passkey/status?origin=${encodeURIComponent(server.base)}`)).data, { available: true });
  assert.deepEqual((await mac.get('/api/passkey/status?origin=http%3A%2F%2Flocalhost%3A1')).data, { available: false });

  // Registration right after sign-in (a fresh authorization), with user verification required.
  const keychain = new Authenticator();
  const bad = await register(mac, keychain, 'no UV', { uv: false });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /verif/i);
  const wrongOrigin = await register(mac, keychain, 'phish', { clientOrigin: 'https://evil.example' });
  assert.equal(wrongOrigin.status, 400);
  const r1 = await register(mac, keychain, 'MacBook · Safari');
  assert.equal(r1.status, 200, JSON.stringify(r1.data));
  assert.equal(r1.data.passkeys.length, 1);
  const pk1 = r1.data.passkeys[0];
  assert.equal(pk1.name, 'MacBook · Safari');
  assert.equal(pk1.lastUsedAt, null);
  assert.ok(pk1.backedUp, 'synced passkey');
  assert.ok(!('publicKey' in pk1), 'no key material in the list');
  // The authorization is used up: a second passkey needs a new one.
  const again = await register(mac, new Authenticator(), 'second');
  assert.equal(again.status, 403);
  assert.ok(again.data.authorize);
  // The server stores the public key and metadata only.
  const stored = JSON.parse(fs.readFileSync(path.join(server.cfg, 'passkeys.json'), 'utf8'));
  assert.deepEqual(Object.keys(stored.credentials[0]).sort(), ['aaguid', 'backedUp', 'counter', 'createdAt', 'createdFrom', 'credentialId', 'deviceType', 'id', 'lastUsedAt', 'name', 'publicKey', 'rpId', 'transports'].sort());
  assert.equal((fs.statSync(path.join(server.cfg, 'passkeys.json')).mode & 0o777), 0o600);

  // Sign-in on another device with the synced copy: no username, no SSH, no cookies.
  const iphone = new Browser(server.base);
  const phoneKeychain = keychain.syncedCopy();
  const s1 = await passkeyLogin(iphone, phoneKeychain);
  assert.equal(s1.status, 200, JSON.stringify(s1.data));
  assert.ok(iphone.jar.get('webaitex_session'), 'ordinary session cookie');
  assert.equal((await iphone.get('/api/auth')).data.authenticated, true);
  const sessions = (await mac.get('/api/sessions')).data.sessions;
  const phoneSession = sessions.find((s) => s.id === s1.data.sessionId);
  assert.equal(phoneSession.loginMethod, 'Passkey');
  assert.equal(phoneSession.passkeyId, pk1.id);
  assert.ok(phoneSession.expiresAt > Date.now() + 179 * 86400_000, 'the usual session lifetime');

  // Failures: wrong origin, no user verification, replayed challenge, a "create" assertion.
  const o = await iphone.post('/api/passkey/login/options');
  const resp = phoneKeychain.get(o.data.options, server.base);
  assert.equal((await new Browser(server.base).post('/api/passkey/login', { challengeId: o.data.challengeId, response: resp })).status, 200);
  assert.equal((await new Browser(server.base).post('/api/passkey/login', { challengeId: o.data.challengeId, response: resp })).status, 400, 'single-use challenge');
  assert.equal((await passkeyLogin(new Browser(server.base), phoneKeychain, { clientOrigin: 'https://evil.example' })).status, 400);
  assert.equal((await passkeyLogin(new Browser(server.base), phoneKeychain, { uv: false })).status, 400);
  assert.equal((await passkeyLogin(new Browser(server.base), phoneKeychain, { type: 'webauthn.create' })).status, 400);
  const stranger = new Authenticator();
  stranger.create({ rp: { id: 'localhost' }, user: { id: 'AAAA' }, challenge: 'x' }, server.base);
  const unknown = await passkeyLogin(new Browser(server.base), stranger);
  assert.equal(unknown.status, 400);
  assert.equal(unknown.data.reason, 'unknown-credential');

  // Re-authorization with an existing passkey (a sign-in challenge cannot be used for it), then a second passkey.
  const ao = await mac.post('/api/passkeys/authorize/options');
  assert.equal(ao.status, 200);
  const lo = await mac.post('/api/passkey/login/options');
  assert.equal((await mac.post('/api/passkeys/authorize/passkey', { challengeId: lo.data.challengeId, response: keychain.get(lo.data.options, server.base) })).status, 400);
  const az = await mac.post('/api/passkeys/authorize/passkey', { challengeId: ao.data.challengeId, response: keychain.get(ao.data.options, server.base) });
  assert.equal(az.status, 200, JSON.stringify(az.data));
  assert.ok(az.data.authorizedUntil > Date.now());
  const yubikey = new Authenticator({ synced: false });
  const r2 = await register(mac, yubikey, 'Security key');
  assert.equal(r2.status, 200, JSON.stringify(r2.data));

  // Re-authorization in the terminal: the CLI names the purpose; the request cannot sign anyone in.
  const req = await mac.post('/api/passkeys/authorize/request', {});
  assert.equal(req.status, 200);
  const shown = approve(server.cfg, req.data.requestId);
  assert.match(shown.err, /ADD A PASSKEY/);
  assert.match(shown.err, new RegExp(macSession));
  assert.equal((await mac.post('/api/login', { requestId: req.data.requestId, code: shown.code })).status, 401, 'not a sign-in');
  assert.equal((await mac.get(`/api/passkeys/authorize/status?requestId=${req.data.requestId}`)).data.state, 'approved');
  const other = new Browser(server.base);
  await sshSignIn(server, other);
  other.jar.set('webaitex_authorize_request', mac.jar.get('webaitex_authorize_request'));
  assert.equal((await other.post('/api/passkeys/authorize', { requestId: req.data.requestId, code: shown.code })).status, 400, 'bound to the requesting session');
  const req2 = await mac.post('/api/passkeys/authorize/request', {});
  const shown2 = approve(server.cfg, req2.data.requestId);
  assert.equal((await mac.post('/api/passkeys/authorize', { requestId: req2.data.requestId, code: 'WRONGCODE1' })).status, 400);
  const ok = await mac.post('/api/passkeys/authorize', { requestId: req2.data.requestId, code: shown2.code });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.ok(ok.data.authorizedUntil);

  // The command line lists passkeys.
  assert.match(cli(server.cfg, 'passkeys'), /MacBook · Safari[\s\S]*Synced/);

  // Revocation: the passkey and the sessions signed in with it end; others stay.
  const list = (await mac.get(`/api/passkeys?origin=${encodeURIComponent(server.base)}`)).data;
  assert.equal(list.available, true);
  assert.equal(list.passkeys.find((p) => p.id === pk1.id).sessions, 2);
  assert.ok(list.passkeys.find((p) => p.id === pk1.id).lastUsedAt);
  const rv = await mac.post('/api/passkeys/revoke', { ids: [pk1.id] });
  assert.deepEqual(rv.data.removed, [pk1.id]);
  assert.equal(rv.data.sessions.length, 2);
  assert.equal((await iphone.get('/api/auth')).data.authenticated, false, 'phone signed out');
  assert.equal((await mac.get('/api/auth')).data.authenticated, true, 'SSH session kept');
  const gone = await passkeyLogin(new Browser(server.base), phoneKeychain);
  assert.equal(gone.data.reason, 'unknown-credential', 'deleted on the server, still in the keychain: refused');
  assert.equal((await passkeyLogin(new Browser(server.base), yubikey)).status, 200, 'other passkeys keep working');
  // A security key's counter must grow: a cloned key replaying an old counter is refused.
  const clone = yubikey.syncedCopy();
  clone.creds[0].counter -= 1;
  assert.equal((await passkeyLogin(new Browser(server.base), clone)).status, 400);

  // The one-time code still works with passkeys set up.
  await sshSignIn(server, new Browser(server.base));
  const out = cli(server.cfg, 'passkeys', 'revoke', '--all');
  assert.match(out, /Removed passkeys/);
  assert.equal((await passkeyLogin(new Browser(server.base), yubikey)).data.reason, 'unknown-credential');
});

test('local mode has no passkeys', async () => {
  const server = await startServer(['--local']);
  const b = new Browser(server.base, { forwarded: false }); // local mode refuses proxied requests
  for (const p of ['/api/passkey/login/options', '/api/passkey/login', '/api/passkeys/register/options', '/api/passkeys/authorize/request']) {
    assert.equal((await b.post(p)).status, 400, p);
  }
  assert.equal((await b.get('/api/passkeys')).status, 400);
});

test('the passkey reminder: once per sign-in while no passkey exists; Don\'t ask again is kept on the server', async () => {
  const server = await startServer();
  const a = new Browser(server.base);
  await sshSignIn(server, a);
  // The first ask after the sign-in shows it; asking again (a reload, another repository) does not.
  assert.deepEqual((await a.get('/api/passkeys/reminder')).data, { show: true });
  assert.deepEqual((await a.get('/api/passkeys/reminder')).data, { show: false });
  // Later: the next sign-in asks again.
  const b = new Browser(server.base);
  await sshSignIn(server, b);
  // Don't ask again: no later sign-in shows it, in any browser.
  assert.equal((await b.post('/api/passkeys/reminder', { never: true })).status, 200);
  const c = new Browser(server.base);
  await sshSignIn(server, c);
  assert.deepEqual((await c.get('/api/passkeys/reminder')).data, { show: false });
  assert.equal(JSON.parse(fs.readFileSync(path.join(server.cfg, 'config.json'), 'utf8')).passkeyReminder, false);
  // Signed out: no reminder (the API needs a session).
  assert.equal((await new Browser(server.base).get('/api/passkeys/reminder')).status, 401);
});

test('the passkey reminder is not shown once a passkey is registered', async () => {
  const server = await startServer();
  const a = new Browser(server.base);
  await sshSignIn(server, a);
  const cfg = await a.put('/api/passkeys/config', { rpId: 'localhost', origins: [server.base] });
  assert.equal(cfg.status, 200, JSON.stringify(cfg.data));
  assert.equal((await register(a, new Authenticator(), 'Mac')).status, 200);
  const b = new Browser(server.base);
  await sshSignIn(server, b);
  assert.deepEqual((await b.get('/api/passkeys/reminder')).data, { show: false });
});
