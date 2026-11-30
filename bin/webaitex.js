#!/usr/bin/env node
// WebAiTeX command-line entry point.
import fs from 'node:fs';
import net from 'node:net';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8'));

function usage() {
  console.log(`WebAiTeX ${pkg.version}

Usage:
  webaitex [serve] [--host HOST] [--port PORT] [--local]
                                                 Start the server (default 127.0.0.1:9328).
                                                 --local: local mode, without browser sign-in,
                                                 reachable from this computer only
                                                 (also WEBAITEX_MODE=local)
  webaitex status                                Show whether the server runs, its mode and where it listens
  webaitex login <request-code>                  Inspect and approve a browser sign-in
  webaitex sessions                              List signed-in browser sessions
  webaitex revoke <session-id>... | --all        Revoke sessions (takes effect immediately)
  webaitex passkeys                              List registered passkeys and the passkey domain
  webaitex passkeys revoke <passkey-id>... | --all
                                                 Remove passkeys and end the sessions signed in with them
  webaitex config                                Show the configuration file location
  webaitex --version`);
}

async function control(cmd) {
  const { CONFIG_DIR } = await import('../server/config.js');
  const sock = path.join(CONFIG_DIR, 'control.sock');
  return new Promise((resolve) => {
    const c = net.connect(sock);
    let buf = '';
    c.on('connect', () => c.write(`${JSON.stringify(cmd)}\n`));
    c.on('data', (d) => { buf += d; });
    c.on('end', () => { try { resolve(JSON.parse(buf)); } catch { resolve(null); } });
    c.on('error', () => resolve(null));
  });
}

/** Ask the running server for its status; distinguishes "not running" from other failures. */
async function queryStatus(sock) {
  return new Promise((resolve) => {
    const c = net.connect(sock);
    let buf = '';
    const timer = setTimeout(() => { c.destroy(); resolve({ error: 'the server did not answer within 5 seconds' }); }, 5000);
    c.on('connect', () => c.write(`${JSON.stringify({ op: 'status' })}\n`));
    c.on('data', (d) => { buf += d; });
    c.on('end', () => {
      clearTimeout(timer);
      try { resolve({ reply: JSON.parse(buf) }); } catch { resolve({ error: 'unreadable reply from the server' }); }
    });
    c.on('error', (e) => {
      clearTimeout(timer);
      if (e.code === 'ENOENT' || e.code === 'ECONNREFUSED') resolve({ notRunning: true });
      else if (e.code === 'EACCES' || e.code === 'EPERM') resolve({ error: `permission denied on ${sock}. Run this as the WebAiTeX service user.` });
      else resolve({ error: `${e.code || 'error'}: ${e.message}` });
    });
  });
}

const hostPort = (host, port) => `${String(host).includes(':') ? `[${host}]` : host}:${port}`;

async function status() {
  const { CONFIG_DIR, CONFIG_PATH, readSavedConfig } = await import('../server/config.js');
  const sock = path.join(CONFIG_DIR, 'control.sock');
  const saved = readSavedConfig();
  const savedAddr = hostPort(saved.host, saved.port);
  const r = await queryStatus(sock);
  if (r.notRunning) {
    console.log('Not running');
    console.log(`Saved configuration: ${savedAddr}  (${CONFIG_PATH})`);
    process.exitCode = 3;
    return;
  }
  if (r.error || !r.reply || r.reply.error) {
    const why = r.error || (r.reply && r.reply.error === 'unknown op' ? 'the running server predates this command; restart it to enable status' : (r.reply && r.reply.error) || 'no reply');
    console.error(`Could not query the running WebAiTeX server: ${why}`);
    process.exitCode = 1;
    return;
  }
  const s = r.reply;
  const live = hostPort(s.host, s.port);
  const ov = s.overrides || {};
  const next = hostPort(ov.host ? ov.host.value : saved.host, ov.port ? ov.port.value : saved.port);
  console.log(`WebAiTeX ${s.version} is running (pid ${s.pid}, since ${new Date(s.startedAt).toLocaleString()})`);
  console.log(`Currently listening on ${live}  (${s.proto})`);
  console.log(s.mode === 'local' ? 'Mode: local (no sign-in; this computer only)' : 'Mode: authenticated (browser sign-in approved with webaitex login)');
  const notes = [ov.host && `host from the ${ov.host.from}: ${ov.host.value}`, ov.port && `port from the ${ov.port.from}: ${ov.port.value}`].filter(Boolean);
  if (savedAddr !== live || notes.length) {
    console.log(`Saved configuration: ${savedAddr}  (${CONFIG_PATH})`);
    if (notes.length) console.log(`Overrides of the running process: ${notes.join('; ')}`);
    if (next !== live) console.log(`After a restart (same command line and environment): ${next}`);
    else if (savedAddr !== live) console.log(`After a restart: still ${live}, because the overrides above take precedence over the saved configuration.`);
  }
}

function noNewPrivsSet() {
  try { return /NoNewPrivs:\s*1/.test(fs.readFileSync('/proc/self/status', 'utf8')); } catch { return true; }
}

async function main() {
  const first = args[0];
  if (first === 'login') {
    const id = args[1];
    if (args.length !== 2 || !/^[a-zA-Z0-9]{10}$/.test(id || '')) {
      console.error('Usage: webaitex login <10-character request code>');
      process.exitCode = 2;
      return;
    }
    const { inspectLogin, decideLogin, describeUserAgent } = await import('../server/auth.js');
    const request = inspectLogin(id);
    if (!request) {
      console.error('Request not found, expired or already handled. Run this as the WebAiTeX service user (same configuration directory as the server), or start a new sign-in in the browser.');
      process.exitCode = 1;
      return;
    }
    const { createdAt, userAgent, browserIp } = request;
    const ago = Math.max(0, Math.round((Date.now() - createdAt) / 1000));
    const forPasskey = request.purpose === 'passkey';
    console.error([
      forPasskey ? 'WebAiTeX authorization request: ADD A PASSKEY' : 'WebAiTeX sign-in request',
      ...(forPasskey ? [`  Purpose:       allow the signed-in session ${String(request.sessionId || '').replace(/[^0-9a-f]/g, '')} to register a new passkey`] : []),
      `  Request code:  ${id}`,
      `  Requested at:  ${new Date(createdAt).toLocaleString()} (${ago} s ago)`,
      `  Browser outbound IP (browser-reported): ${browserIp || 'Unavailable'}`,
      `  Browser/OS:    ${describeUserAgent(userAgent)}  (reported by the browser)`,
      `  User agent:    ${userAgent || '(not reported)'}`,
    ].join('\n'));
    const reader = createInterface({ input: process.stdin, output: process.stderr });
    const answer = await new Promise((resolve) => {
      reader.once('close', () => resolve(''));
      reader.question(forPasskey ? 'Approve adding a passkey? [y/N] ' : 'Approve this sign-in? [y/N] ', resolve);
    });
    reader.close();
    const approved = /^(y|yes)$/i.test(answer.trim());
    const decision = decideLogin(id, approved);
    if (!decision) { console.error('Request no longer pending.'); process.exitCode = 1; return; }
    if (approved) {
      console.error('Approved. Enter this one-time response code in the browser that requested it (valid 60 seconds):');
      console.log(decision.code);
    } else { console.error(forPasskey ? 'Denied. No passkey can be added with this request.' : 'Sign-in denied. The request is cancelled.'); process.exitCode = 1; }
    return;
  }
  if (first === 'status') { await status(); return; }
  if (first === '--version' || first === '-v') { console.log(pkg.version); return; }
  if (first === '--help' || first === '-h' || first === 'help') { usage(); return; }
  if (first === 'config') {
    const { CONFIG_DIR, loadConfig } = await import('../server/config.js');
    console.log(path.join(CONFIG_DIR, 'config.json'));
    console.log(JSON.stringify(loadConfig(), null, 2));
    return;
  }
  if (first === 'sessions') {
    let list = (await control({ op: 'list' }))?.sessions;
    if (!list) { const auth = await import('../server/auth.js'); list = auth.listSessions(); }
    if (!list.length) { console.log('No signed-in sessions.'); return; }
    for (const s of list) {
      const when = (ms) => (ms ? new Date(ms).toISOString() : 'Unavailable');
      console.log([
        `${s.id}  ${s.userAgent || '(no user agent)'}`,
        `  Last visit: ${when(s.lastVisit || s.lastSeen)}   Recent activity: ${when(s.lastSeen)}   Expires: ${when(s.expiresAt)}`,
        `  First source IP: ${s.browserIp || 'Unavailable'}`,
        `  Current source IP: ${s.currentIp || 'Unavailable'}`,
      ].join('\n'));
    }
    return;
  }
  if (first === 'revoke') {
    const all = args.includes('--all');
    const ids = args.slice(1).filter((a) => !a.startsWith('--'));
    if (!all && !ids.length) { usage(); process.exitCode = 2; return; }
    let r = await control({ op: 'revoke', ids, all });
    if (!r) {
      const auth = await import('../server/auth.js');
      r = { removed: all ? auth.revokeAll() : auth.revoke(ids) };
    }
    console.log(r.removed.length ? `Revoked: ${r.removed.join(', ')}` : 'No matching sessions.');
    return;
  }
  if (first === 'passkeys') {
    const when = (ms) => (ms ? new Date(ms).toISOString() : 'never');
    if (args[1] === 'revoke') {
      const all = args.includes('--all');
      const ids = args.slice(2).filter((a) => !a.startsWith('--'));
      if (!all && !ids.length) { usage(); process.exitCode = 2; return; }
      let r = await control({ op: 'passkeys-revoke', ids, all });
      if (!r) {
        const pk = await import('../server/passkeys.js');
        const auth = await import('../server/auth.js');
        const removed = pk.remove(all ? pk.list().map((p) => p.id) : ids);
        r = { removed, sessions: auth.revokeByPasskey(removed) };
      }
      console.log(r.removed.length ? `Removed passkeys: ${r.removed.join(', ')}; ended sessions: ${r.sessions.length ? r.sessions.join(', ') : 'none'}` : 'No matching passkeys.');
      if (r.removed.length) console.log('Also delete the passkey in the password manager of each device; it cannot sign in here any more.');
      return;
    }
    if (args.length > 1) { usage(); process.exitCode = 2; return; }
    let r = await control({ op: 'passkeys' });
    if (!r) { const pk = await import('../server/passkeys.js'); r = { passkeys: pk.list(), config: pk.rpConfig() }; }
    console.log(r.config ? `Passkey domain (RP ID): ${r.config.rpId}\nOrigins: ${r.config.origins.join(' ')}` : 'Passkeys are not set up (Settings → Login and Security, or "passkey" in config.json).');
    if (!r.passkeys.length) { console.log('No passkeys registered.'); return; }
    for (const p of r.passkeys) console.log(`${p.id}  ${p.name}\n  Created: ${when(p.createdAt)}   Last used: ${when(p.lastUsedAt)}${p.backedUp ? '   Synced' : ''}`);
    return;
  }
  if (first && first !== 'serve' && !first.startsWith('--')) { usage(); process.exitCode = 2; return; }

  // Run the service without the ability to gain privileges (sudo, setuid).
  if (!noNewPrivsSet() && !process.env.WEBAITEX_NO_SETPRIV) {
    const setpriv = ['/usr/bin/setpriv', '/bin/setpriv'].find((p) => fs.existsSync(p));
    if (setpriv && typeof process.execve === 'function') {
      // Replace this process so signals and service managers see one PID.
      process.execve(setpriv, ['setpriv', '--no-new-privs', process.execPath, ...process.execArgv, fileURLToPath(import.meta.url), ...args], { ...process.env, WEBAITEX_NO_SETPRIV: '1' });
    }
    const r = spawnSync('setpriv', ['--no-new-privs', process.execPath, ...process.execArgv, fileURLToPath(import.meta.url), ...args], { stdio: 'inherit', env: { ...process.env, WEBAITEX_NO_SETPRIV: '1' } });
    if (r.error && r.error.code === 'ENOENT') {
      console.error('warning: setpriv not found; run the service with NoNewPrivileges=yes (see README).');
    } else {
      process.exit(r.status ?? 1);
    }
  }
  if (process.getuid && process.getuid() === 0) {
    console.error('Refusing to run as root. Run WebAiTeX as an unprivileged user.');
    process.exit(1);
  }
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  for (let i = first === 'serve' ? 1 : 0; i < args.length; i += 1) {
    if (args[i] === '--host' || args[i] === '--port') { if (args[i + 1] === undefined) { console.error(`${args[i]} needs a value`); process.exit(2); } i += 1; }
    else if (args[i] !== '--local') { console.error(`Unknown option: ${args[i]}`); usage(); process.exit(2); }
  }
  const envMode = (process.env.WEBAITEX_MODE || '').trim().toLowerCase();
  if (envMode && !['local', 'auth', 'authenticated'].includes(envMode)) {
    console.error(`WEBAITEX_MODE must be "local" or "auth", not "${process.env.WEBAITEX_MODE}".`);
    process.exit(2);
  }
  const local = args.includes('--local') || envMode === 'local';
  const { CONFIG_DIR } = await import('../server/config.js');
  const { loadEnvironmentFile } = await import('../server/envfile.js');
  const envFile = path.join(CONFIG_DIR, 'environment');
  const applied = loadEnvironmentFile(envFile);
  // Names only: values such as proxy URLs may hold credentials.
  if (applied.length) console.log(`Environment from ${envFile}: ${applied.join(', ')}`);
  const { startServer } = await import('../server/server.js');
  try {
    await startServer({ host: opt('--host'), port: opt('--port'), local });
  } catch (e) {
    console.error(e.code === 'EADDRINUSE' ? `The port is already in use: ${e.message}` : e.message || e);
    process.exit(1);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
