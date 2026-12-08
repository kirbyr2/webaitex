// The environment of a server the app runs, read from the user's login shell
// each time it starts it (as VS Code does). An app opened from Finder or a
// launcher doesn't have the terminal's PATH, so TeX, Python, the AI CLIs and
// Node.js are found this way. macOS and Linux run `$SHELL -l -i -c` with a
// command that prints the environment between markers; Windows does the same
// through wsl.exe in the default distribution (bash -lic). Read at every
// start: a CLI installed later is found on the next one.
'use strict';

const { execFile } = require('node:child_process');

const MARK = '__WEBAITEX_ENV_7f3a__';
/** The variables the server gets from the shell. */
const KEEP = ['PATH', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'all_proxy'];
/** When the shell fails or times out. */
const FALLBACK_PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:/Library/TeX/texbin';
const TIMEOUT_MS = 10000;

/** The command the shell runs: the environment (NUL-separated) between two markers. */
const envCommand = () => `printf '%s' '${MARK}'; env -0; printf '%s' '${MARK}'`;

/** The variables printed between the markers (env -0 output), or null. */
function parseMarkedEnv(out) {
  const s = Buffer.isBuffer(out) ? out.toString('utf8') : String(out || '');
  const a = s.indexOf(MARK);
  const b = s.indexOf(MARK, a + MARK.length);
  if (a < 0 || b < 0) return null;
  const env = {};
  for (const item of s.slice(a + MARK.length, b).split('\0')) {
    const i = item.indexOf('=');
    if (i > 0) env[item.slice(0, i)] = item.slice(i + 1);
  }
  return env;
}

/** What the server is started with: PATH and the proxy variables. */
const pickEnv = (env) => Object.fromEntries(KEEP.filter((k) => typeof env[k] === 'string' && env[k]).map((k) => [k, env[k]]));

/**
 * Read the login shell's environment: { env, error } (error: null, or why the
 * default PATH is used instead). run(cmd, args, opts) → Promise<{ stdout }>
 * (tests pass their own).
 */
async function readShellEnv({ platform = process.platform, shell = process.env.SHELL, run = runFile, timeoutMs = TIMEOUT_MS } = {}) {
  const cmd = platform === 'win32' ? 'wsl.exe' : (shell && shell.startsWith('/') ? shell : '/bin/sh');
  const args = platform === 'win32' ? ['--exec', 'bash', '-lic', envCommand()] : ['-l', '-i', '-c', envCommand()];
  try {
    const { stdout } = await run(cmd, args, { timeout: timeoutMs });
    const env = parseMarkedEnv(stdout);
    if (!env || !env.PATH) return { env: { PATH: FALLBACK_PATH }, error: `${cmd} printed no environment; using ${FALLBACK_PATH}` };
    return { env: pickEnv(env), error: null };
  } catch (e) {
    const why = e && (e.killed || e.code === 'ETIMEDOUT' || /timed? ?out/i.test(e.message || '')) ? `timed out after ${timeoutMs / 1000} s` : String((e && e.message) || e);
    return { env: { PATH: FALLBACK_PATH }, error: `${cmd}: ${why}; using ${FALLBACK_PATH}` };
  }
}

function runFile(cmd, args, { timeout }) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024, windowsHide: true, encoding: 'buffer', env: { ...process.env, ELECTRON_RUN_AS_NODE: '' } }, (err, stdout) => {
      if (err && !parseMarkedEnv(stdout)) reject(err); else resolve({ stdout });
    });
  });
}

/** Whether a version (v22.12.0) satisfies an engines range of the forms ">=20", ">=22.12.0", "^20", "20.x" (others: true). */
function satisfies(version, range) {
  const v = String(version || '').replace(/^v/, '').split('.').map(Number);
  if (!v.length || v.some((n) => !Number.isFinite(n))) return false;
  const cmp = (a, b) => { for (let i = 0; i < 3; i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) return d; } return 0; };
  return String(range || '').split('||').some((alt) => alt.trim().split(/\s+/).filter(Boolean).every((part) => {
    const m = /^(>=|>|<=|<|\^|~|=)?v?(\d+)(?:\.(\d+|x))?(?:\.(\d+|x))?$/.exec(part);
    if (!m) return true;
    const want = [Number(m[2]), m[3] && m[3] !== 'x' ? Number(m[3]) : 0, m[4] && m[4] !== 'x' ? Number(m[4]) : 0];
    const c = cmp(v, want);
    switch (m[1]) {
      case '>=': return c >= 0;
      case '>': return c > 0;
      case '<=': return c <= 0;
      case '<': return c < 0;
      case '^': return c >= 0 && v[0] === want[0];
      case '~': return c >= 0 && v[0] === want[0] && v[1] === want[1];
      default: return m[3] && m[3] !== 'x' ? c === 0 : v[0] === want[0];
    }
  }));
}

/** The first `node` on a PATH: its path, or null. exists(p) → boolean. */
function findNode(PATH, { exists, sep = ':' } = {}) {
  for (const dir of String(PATH || '').split(sep)) {
    if (!dir || !dir.startsWith('/')) continue;
    const p = `${dir.replace(/\/+$/, '')}/node`;
    if (exists(p)) return p;
  }
  return null;
}

module.exports = { MARK, KEEP, FALLBACK_PATH, TIMEOUT_MS, envCommand, parseMarkedEnv, pickEnv, readShellEnv, satisfies, findNode };
