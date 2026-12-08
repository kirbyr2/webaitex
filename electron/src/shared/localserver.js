// Preparing a server the app runs (Run this server with the app): its
// checkout, Node.js and environment, each time it starts. On macOS and Linux
// these are files and programs of this computer; on Windows they are inside
// the default WSL distribution, reached through wsl.exe.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { readShellEnv, findNode, satisfies } = require('./shellenv');
const { checkCheckout } = require('./checkout');
const { DEFAULT_CHECKOUT } = require('./servers');
const { RunError } = require('./runner');

function run(cmd, args, { timeout = 15000 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') }));
  });
}

/** The computer the server runs on: this one, or WSL on Windows. { home(), exists(p), read(p), run(cmd, args) } */
function hostFor(platform = process.platform) {
  if (platform !== 'win32') {
    return {
      home: async () => os.homedir(),
      exists: async (p) => fs.existsSync(p),
      read: async (p) => fs.readFileSync(p, 'utf8'),
      run: (cmd, args) => run(cmd, args),
    };
  }
  const wsl = (args) => run('wsl.exe', ['--exec', ...args]);
  return {
    home: async () => (await wsl(['sh', '-c', 'printf %s "$HOME"'])).stdout.trim(),
    exists: async (p) => (await wsl(['test', '-e', p])).code === 0,
    read: async (p) => { const r = await wsl(['cat', p]); if (r.code) throw new Error(r.stderr || `cannot read ${p}`); return r.stdout; },
    run: (cmd, args) => wsl([cmd, ...args]),
  };
}

/** ~ and ~/… expanded against home (POSIX paths). */
const expandHome = (p, home) => (p === '~' ? home : p.startsWith('~/') ? path.posix.join(home, p.slice(2)) : p);

/**
 * { checkout, node, env, envError } for a server, or a RunError naming what
 * is missing and the command that fixes it.
 */
async function prepareServer(server, { platform = process.platform, host = hostFor(platform), shellEnv = readShellEnv } = {}) {
  const home = await host.home();
  const shown = server.checkout || DEFAULT_CHECKOUT;
  const dir = expandHome(shown, home).replace(/\/+$/, '');
  const paths = ['bin/webaitex.js', 'node_modules/ws/package.json', 'dist/index.html'].map((p) => path.posix.join(dir, p));
  const present = new Set();
  for (const p of paths) if (await host.exists(p)) present.add(p);
  const c = checkCheckout(dir, { exists: (p) => present.has(p) });
  if (!c.ok) throw new RunError(`checkout_${c.missing}`, { dir: shown }, { command: c.command });

  const { env, error } = await shellEnv({ platform });
  let node = null;
  if (platform === 'win32') {
    const r = await host.run('env', [`PATH=${env.PATH}`, 'sh', '-c', 'command -v node']);
    node = r.code === 0 && r.stdout.trim().startsWith('/') ? r.stdout.trim().split('\n')[0] : null;
  } else node = findNode(env.PATH, { exists: (p) => fs.existsSync(p) });
  if (!node) throw new RunError('noNode', { path: env.PATH }, { detail: error });
  const v = await host.run(node, ['-v']);
  const version = v.stdout.trim();
  let range = null;
  try { range = JSON.parse(await host.read(path.posix.join(dir, 'package.json'))).engines.node; } catch { range = null; }
  if (range && !satisfies(version, range)) throw new RunError('nodeVersion', { node, version: version || '?', range });
  return { checkout: dir, node, env, envError: error };
}

module.exports = { hostFor, expandHome, prepareServer };
