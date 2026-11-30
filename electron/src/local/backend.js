// The Local edition's backend: the WebAiTeX server of a local checkout, run
// for as long as the app is open.
//
// The server runs under a small supervisor (plain Node). The supervisor
// starts the server in its own process group and stops the whole group when
// its stdin closes: when the app quits, and also when the app crashes or is
// killed, since the pipe then closes with it. On Windows the supervisor and
// the server run inside WSL 2 (wsl.exe relays the pipe).
'use strict';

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

class ConfigError extends Error {}

/**
 * The Local edition's settings (desktop.json), with WEBAITEX_DESKTOP_MODE and
 * WEBAITEX_DESKTOP_PORT as overrides. Paths are POSIX paths: on Windows they
 * are paths inside the WSL 2 distribution (wslDistro, default: the default one).
 */
function readLocalConfig(file, env = process.env, platform = process.platform) {
  let c;
  try { c = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    throw new ConfigError(e.code === 'ENOENT' ? `${file} is missing. INSTALL_AGENT.md describes how to create it.` : `${file}: ${e.message}`);
  }
  if (!c || typeof c !== 'object') throw new ConfigError(`${file}: not a JSON object`);
  for (const k of ['checkout', 'node']) {
    if (typeof c[k] !== 'string' || !c[k].startsWith('/')) throw new ConfigError(`${file}: "${k}" must be an absolute path${platform === 'win32' ? ' inside WSL' : ''}`);
  }
  const mode = String(env.WEBAITEX_DESKTOP_MODE || c.mode || 'local').toLowerCase();
  if (!['local', 'auth'].includes(mode)) throw new ConfigError(`mode must be "local" or "auth", not "${mode}"`);
  const port = Number(env.WEBAITEX_DESKTOP_PORT || c.port || DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ConfigError(`port must be from 1 to 65535`);
  const wslDistro = c.wslDistro == null ? '' : String(c.wslDistro);
  if (wslDistro && !/^[\w.-]+$/.test(wslDistro)) throw new ConfigError(`${file}: invalid "wslDistro"`);
  return {
    checkout: c.checkout.replace(/\/+$/, ''),
    node: c.node,
    path: typeof c.path === 'string' && c.path ? c.path : '/usr/local/bin:/usr/bin:/bin',
    port,
    mode,
    wslDistro,
  };
}

/** The command that runs the supervised server: { command, args, options }. */
function backendCommand(cfg, { platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const spec = {
    argv: [path.posix.join(cfg.checkout, 'bin', 'webaitex.js'), 'serve', '--port', String(cfg.port), ...(cfg.mode === 'local' ? ['--local'] : [])],
    env: { PATH: cfg.path, WEBAITEX_MODE: cfg.mode },
  };
  const nodeArgs = ['-e', BOOT, b64(SUPERVISOR), b64(JSON.stringify(spec))];
  const stdio = ['pipe', 'pipe', 'pipe'];
  if (platform === 'win32') {
    return {
      command: 'wsl.exe',
      args: [...(cfg.wslDistro ? ['-d', cfg.wslDistro] : []), '--cd', '~', '--exec', cfg.node, ...nodeArgs],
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
    const r = await fetchImpl(new URL('api/auth', base), { signal: AbortSignal.timeout(1500) });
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
  log.write(`\n--- ${new Date().toISOString()} starting WebAiTeX (${cfg.mode} mode, port ${cfg.port}${platform === 'win32' ? ', WSL 2' : ''})\n`);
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
        spawn('wsl.exe', [...(cfg.wslDistro ? ['-d', cfg.wslDistro] : []), '--exec', 'kill', '-KILL', `-${serverPid}`], { stdio: 'ignore', windowsHide: true });
      }
      try { child.kill('SIGKILL'); } catch { /* gone */ }
    }
    return undefined;
  }
  return ready;
}

module.exports = { DEFAULT_PORT, ConfigError, readLocalConfig, backendCommand, listeningUrl, probe, startBackend, SUPERVISOR, BOOT };
