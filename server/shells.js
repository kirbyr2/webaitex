// What the names in a command lead to where the user runs it: in the built-in
// Terminal, whose shell starts with the service's environment, and in another
// terminal of the same account (over SSH, or an app's), whose login shell
// starts without it. Both read the shell's startup files, which often put
// another Node.js or another CLI first. cliinstall.js writes the commands by
// this, so that they reach the very program WebAiTeX uses.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function userShell() {
  const candidates = [process.env.SHELL, (() => { try { return os.userInfo().shell; } catch { return null; } })(), '/bin/bash', '/bin/sh'];
  return candidates.find((s) => s && path.isAbsolute(s) && fs.existsSync(s));
}

/** WSL's view of the Windows drives (/mnt/c/…): the programs there are Windows', never the ones meant here. */
export const onWindowsDrive = (p, wsl = isWsl()) => wsl && /^\/mnt\/[a-zA-Z](\/|$)/.test(p);
let wslHere = null;
function isWsl() {
  if (wslHere === null) wslHere = !!process.env.WSL_DISTRO_NAME || /microsoft/i.test((() => { try { return fs.readFileSync('/proc/version', 'utf8'); } catch { return ''; } })());
  return wslHere;
}

const NAMES = ['claude', 'codex', 'agy', 'npm', 'pnpm', 'bun', 'brew', 'webaitex'];
const VARS = ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'BUN_INSTALL', 'XDG_CONFIG_HOME', 'WEBAITEX_CONFIG_DIR'];
/** Where a package manager installs global packages, as it says itself in that shell. */
const ROOTS = { npm: 'npm prefix -g', pnpm: 'pnpm bin -g' };
const LOGIN_PATH = process.platform === 'darwin' ? '/usr/bin:/bin:/usr/sbin:/sbin' : '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

/**
 * Commands in a shell of the user's that reads its startup files: what each
 * printed, or null when the shell gave no answer. In a session of its own, so
 * it never takes the terminal `webaitex serve` was started in.
 */
function ask(args, env, commands, timeoutMs = 8000) {
  const mark = `@@webaitex-${Math.random().toString(36).slice(2)}@@`;
  // (Only what sh, bash, zsh and fish all understand.)
  const script = [...Object.entries(commands).map(([k, c]) => `echo ${mark}${k}; ${c}`), `echo ${mark}end`].join('; ');
  return new Promise((resolve) => {
    let out = ''; let p = null; let timer = null;
    const done = () => {
      clearTimeout(timer);
      const parts = out.split(mark).slice(1);
      if (!parts.some((x) => x.startsWith('end'))) { resolve(null); return; }
      resolve(Object.fromEntries(parts.map((x) => { const i = x.indexOf('\n'); return [x.slice(0, i), x.slice(i + 1).trim()]; })));
    };
    try { p = spawn(userShell(), [...args, '-c', script], { cwd: os.homedir(), env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { resolve(null); return; }
    timer = setTimeout(() => { try { process.kill(-p.pid, 'SIGKILL'); } catch { /* gone */ } done(); }, timeoutMs);
    p.stdout.on('data', (d) => { out += d; if (out.includes(`${mark}end`)) done(); });
    p.on('error', done);
    p.on('close', done);
  });
}

const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };

/** One place: leads(name, file): whether the plain name runs that file; has(name); vars; root(pm). */
function place(paths, vars, rootOf) {
  const roots = {};
  const at = (name) => (paths[name] && path.isAbsolute(paths[name]) && !onWindowsDrive(paths[name]) ? paths[name] : null);
  return {
    has: (name) => !!at(name),
    leads: (name, file) => !!at(name) && real(at(name)) === real(file),
    vars,
    root: (pm) => (at(pm) ? (roots[pm] = roots[pm] || rootOf(pm)) : Promise.resolve(null)),
  };
}

async function shellPlace(args, env) {
  const r = await ask(args, env, { ...Object.fromEntries(NAMES.map((n) => [n, `command -v ${n}`])), ...Object.fromEntries(VARS.map((v) => [v, `echo "$${v}"`])) });
  if (!r) return null;
  return place(Object.fromEntries(NAMES.map((n) => [n, r[n]])), Object.fromEntries(VARS.map((v) => [v, r[v] || ''])),
    async (pm) => ((await ask(args, env, { root: ROOTS[pm] })) || {}).root || null);
}

const KEEP_MS = 3600 * 1000;
let known = null; // { at, places: Promise }
/** The Terminal's shell and another terminal's (null: it gave no answer), asked once an hour, or now with `fresh`. */
export function terminalPlaces({ fresh = false } = {}) {
  if (!known || fresh || Date.now() - known.at > KEEP_MS) {
    const e = process.env;
    const login = Object.fromEntries(['HOME', 'USER', 'LOGNAME', 'LANG', 'SHELL'].filter((k) => e[k]).map((k) => [k, e[k]]));
    known = {
      at: Date.now(),
      places: Promise.all([
        shellPlace(['-i'], { ...e, TERM: 'xterm-256color', WEBAITEX_TERMINAL: '1' }),
        shellPlace(['-l', '-i'], { ...login, TERM: 'xterm-256color', PATH: LOGIN_PATH }),
      ]),
    };
  }
  return known.places;
}

/** The place an environment itself is: programs by its PATH, no shell (the server's own, or sudo's). which(name): the file a name leads to. */
export function envPlace(env, which) {
  const paths = Object.fromEntries(NAMES.map((n) => [n, which(n)]));
  return place(paths, Object.fromEntries(VARS.map((v) => [v, env[v] || ''])), (pm) => new Promise((resolve) => {
    let out = '';
    const [, ...args] = ROOTS[pm].split(' ');
    try {
      const p = spawn(paths[pm], args, { cwd: os.homedir(), env, stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000 });
      p.stdout.on('data', (d) => { out += d; });
      p.on('error', () => resolve(null));
      p.on('close', (code) => resolve(code === 0 ? out.trim() : null));
    } catch { resolve(null); }
  }));
}
