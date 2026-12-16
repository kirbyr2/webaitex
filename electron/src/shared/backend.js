// A server the app runs (Run this server with the app): the WebAiTeX server
// of a checkout on this computer, in local mode (no sign-in), started when a
// window connects to it and stopped when no window uses it any more and when
// the app quits (runner.js decides when).
//
// The server runs under a small supervisor (plain Node). The supervisor
// starts the server in its own process group and stops the whole group when
// its stdin closes: when the app quits, and also when the app crashes or is
// killed, since the pipe then closes with it. On Windows the supervisor and
// the server run inside WSL 2 (wsl.exe relays the pipe).
'use strict';

const { pageFetch } = require('./check');

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const DEFAULT_PORT = 9328;

// The supervisor: argv[2] is a base64 JSON { argv, env, cwd }.
const SUPERVISOR = `
const { spawn } = require('node:child_process');
const spec = JSON.parse(Buffer.from(process.argv[2], 'base64').toString('utf8'));
const env = { ...process.env, ...spec.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(process.execPath, spec.argv, { cwd: spec.cwd || env.HOME || undefined, env, detached: true, stdio: ['ignore', 'inherit', 'inherit'] });
process.stderr.write('webaitex-desktop: server pid ' + child.pid + '\\n');
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  try { process.kill(-child.pid, 'SIGTERM'); } catch {}
  setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} process.exit(0); }, 5000).unref();
};
process.stdin.on('end', stop);
process.stdin.on('error', stop);
process.stdin.resume();
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, stop);
child.on('error', (e) => { process.stderr.write(String(e && e.message) + '\\n'); process.exit(1); });
child.on('exit', (code) => process.exit(code === null ? 1 : code));
`;
// The -e code has no spaces or double quotes, so it survives every command
// line (wsl.exe included); the script and its arguments travel as base64.
const BOOT = "eval(Buffer.from(process.argv[1],'base64').toString())";
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

/**
 * The command that runs the supervised server: { command, args, options }.
 * cfg: { checkout, node, env (PATH and proxies, from the login shell), port }.
 */
function backendCommand(cfg, { platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const spec = {
    argv: [path.posix.join(cfg.checkout, 'bin', 'webaitex.js'), 'serve', '--port', String(cfg.port), '--local'],
    // WEBAITEX_MANAGED_BY: the app restarts this backend itself (Restart backend), never the server.
    env: { ...(cfg.env || {}), WEBAITEX_MODE: 'local', WEBAITEX_MANAGED_BY: 'desktop' },
  };
  const nodeArgs = ['-e', BOOT, b64(SUPERVISOR), b64(JSON.stringify(spec))];
  const stdio = ['pipe', 'pipe', 'pipe'];
  if (platform === 'win32') {
    return {
      command: 'wsl.exe',
      args: ['--cd', '~', '--exec', cfg.node, ...nodeArgs],
      options: { stdio, windowsHide: true, env },
    };
  }
  return { command: cfg.node, args: nodeArgs, options: { stdio, cwd: home, env: { ...env, ELECTRON_RUN_AS_NODE: '' } } };
}

/** The URL in the server's "listening on" line (localhost and wildcards as 127.0.0.1), or null. */
function listeningUrl(line) {
  const m = /WebAiTeX .* listening on (https?:\/\/\S+)/.exec(line);
  if (!m) return null;
  const u = new URL(m[1]);
  if (['localhost', '0.0.0.0', '[::]'].includes(u.hostname)) u.hostname = '127.0.0.1';
  return u.href;
}

/** Whether a WebAiTeX server answers at base (its /api/auth reply, or null). */
async function probe(base, fetchImpl = fetch) {
  try {
    // The address it is asked at (a local-mode server refuses requests without it, update37).
    const r = await pageFetch(fetchImpl)(new URL('api/auth', base), { signal: AbortSignal.timeout(1500) });
    const j = await r.json();
    return j && typeof j.version === 'string' ? j : null;
  } catch {
    return null;
  }
}

/**
 * Start the server. Resolves { url } once it listens; onExit(code, logTail)
 * is called if it stops while the app still needs it.
 */
function startBackend(cfg, { logFile, onExit, platform = process.platform, timeoutMs = 60000 }) {
  const { command, args, options } = backendCommand(cfg, { platform });
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const log = fs.createWriteStream(logFile, { flags: 'a' });
  log.write(`\n--- ${new Date().toISOString()} starting WebAiTeX (local mode, port ${cfg.port}${platform === 'win32' ? ', WSL 2' : ''}) from ${cfg.checkout} with ${cfg.node}\n`);
  if (cfg.envError) log.write(`--- the login shell's environment: ${cfg.envError}\n`);
  const child = spawn(command, args, options);
  let tail = '';
  let serverPid = null;
  let stopping = false;
  const backend = { child, url: null, stop, wait: null };

  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`The server did not start within ${timeoutMs / 1000} s.\n\n${tail}`)), timeoutMs);
    let buf = '';
    const onData = (d) => {
      const s = d.toString('utf8');
      log.write(s);
      tail = (tail + s).slice(-4000);
      buf += s;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        const pid = /^webaitex-desktop: server pid (\d+)/.exec(line);
        if (pid) serverPid = Number(pid[1]);
        const url = !backend.url && listeningUrl(line);
        if (url) { backend.url = url; clearTimeout(timer); resolve(backend); }
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (e) => { clearTimeout(timer); reject(new Error(`${command}: ${e.message}`)); });
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      log.write(`--- server stopped (${signal || code})\n`);
      if (!backend.url) reject(new Error(`The server stopped (${signal || `exit code ${code}`}).\n\n${tail}`));
      else if (!stopping && onExit) onExit(code, tail);
    });
  });
  backend.wait = new Promise((resolve) => child.on('exit', resolve));

  /** Stop the server: close the supervisor's stdin, then force it after a grace period. */
  async function stop() {
    if (stopping) return backend.wait;
    stopping = true;
    if (child.exitCode !== null || child.signalCode !== null) return undefined;
    try { child.stdin.end(); } catch { /* closed */ }
    const done = await Promise.race([backend.wait.then(() => true), new Promise((r) => setTimeout(() => r(false), 8000))]);
    if (!done) {
      if (platform === 'win32' && serverPid) {
        // Make sure nothing keeps running inside WSL.
        spawn('wsl.exe', ['--exec', 'kill', '-KILL', `-${serverPid}`], { stdio: 'ignore', windowsHide: true });
      }
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    }
    return undefined;
  }
  return ready;
}

module.exports = { DEFAULT_PORT, backendCommand, listeningUrl, probe, startBackend, SUPERVISOR, BOOT };
