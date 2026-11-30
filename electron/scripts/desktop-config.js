#!/usr/bin/env node
// Create or update Electron Local's settings (desktop.json). Run it with the
// Node.js and in the shell (PATH) that the WebAiTeX server should use:
//
//   node electron/scripts/desktop-config.js [--mode local|auth] [--port N] [--refresh] [--windows] [--file PATH]
//
// A new file records this checkout, this Node.js and this shell's PATH (on
// macOS plus /Library/TeX/texbin; under WSL without the /mnt/... Windows
// folders). An existing file keeps its values: --mode and --port change
// just those, and --refresh records the checkout, Node.js and PATH again.
// --windows (inside WSL 2) writes the file of the Windows app, which then
// runs this server inside this WSL distribution.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { desktopConfigDir } = require('../src/shared/paths');

function parseArgs(argv) {
  const o = { refresh: false, windows: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => { if (argv[i + 1] === undefined) throw new Error(`${a} needs a value`); return argv[++i]; };
    if (a === '--mode') o.mode = value();
    else if (a === '--port') o.port = value();
    else if (a === '--file') o.file = path.resolve(value());
    else if (a === '--refresh') o.refresh = true;
    else if (a === '--windows') o.windows = true;
    else if (a === '-h' || a === '--help') o.help = true;
    else throw new Error(`unknown option ${a}`);
  }
  if (o.mode !== undefined) {
    o.mode = o.mode === 'authenticated' ? 'auth' : o.mode;
    if (!['local', 'auth'].includes(o.mode)) throw new Error('--mode must be local or auth');
  }
  if (o.port !== undefined) {
    if (!/^\d{1,5}$/.test(o.port) || Number(o.port) < 1 || Number(o.port) > 65535) throw new Error('--port must be from 1 to 65535');
    o.port = Number(o.port);
  }
  return o;
}

const isWsl = (env = process.env) => Boolean(env.WSL_DISTRO_NAME) || /microsoft/i.test(os.release());

/** The PATH the server gets: Node.js's folder first, no duplicates, no Windows folders under WSL. */
function serverPath({ envPath = process.env.PATH || '', nodePath = process.execPath, platform = process.platform, wsl = isWsl(), texbin = fs.existsSync('/Library/TeX/texbin') } = {}) {
  const nodeDir = path.posix.dirname(nodePath);
  let dirs = [...new Set(envPath.split(':'))].filter((d) => d && d.startsWith('/') && !(wsl && /^\/mnt\/[a-z]\//i.test(`${d}/`)));
  if (platform === 'darwin' && texbin && !dirs.includes('/Library/TeX/texbin')) dirs.push('/Library/TeX/texbin');
  dirs = dirs.filter((d) => d !== nodeDir);
  return [nodeDir, ...dirs].join(':');
}

/** The Windows app's desktop.json, as a path inside WSL. */
function windowsConfigFile() {
  const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', cwd: fs.existsSync('/mnt/c') ? '/mnt/c' : undefined, stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\r/g, '').trim();
  let appData;
  try { appData = run('cmd.exe', ['/c', 'echo %APPDATA%']); } catch { throw new Error('cannot run cmd.exe: Windows interoperability is off in this WSL distribution'); }
  if (!appData || appData.includes('%')) throw new Error('cannot read %APPDATA% from Windows');
  return path.posix.join(run('wslpath', ['-u', appData]), 'webaitex-desktop', 'desktop.json');
}

function main() {
  let o;
  try { o = parseArgs(process.argv.slice(2)); } catch (e) { console.error(`desktop-config: ${e.message}`); process.exit(2); }
  if (o.help) { console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 13).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')); return; }
  if (process.platform === 'win32') { console.error('desktop-config: on Windows, run this inside WSL 2 with --windows'); process.exit(2); }
  if (o.windows && !isWsl()) { console.error('desktop-config: --windows works only inside WSL 2'); process.exit(2); }
  const file = o.file || (o.windows ? windowsConfigFile() : path.join(desktopConfigDir('local'), 'desktop.json'));
  let old = null;
  try { old = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') { console.error(`desktop-config: ${file}: ${e.message}`); process.exit(1); } }
  const checkout = path.resolve(__dirname, '..', '..');
  const record = !old || o.refresh;
  const cfg = {
    checkout: record ? checkout : old.checkout,
    node: record ? process.execPath : old.node,
    path: record ? serverPath() : old.path,
    port: o.port || (old && old.port) || 9328,
    mode: o.mode || (old && old.mode) || 'local',
  };
  if (o.windows || (old && old.wslDistro)) cfg.wslDistro = record && process.env.WSL_DISTRO_NAME ? process.env.WSL_DISTRO_NAME : old.wslDistro;
  if (!cfg.wslDistro) delete cfg.wslDistro;
  if (record && !fs.existsSync(path.join(checkout, 'dist', 'index.html'))) console.warn(`desktop-config: ${checkout} is not built yet; run scripts/install.sh there`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(cfg, null, 2)}\n`);
  console.log(`${old ? 'Updated' : 'Created'} ${file}`);
  console.log(JSON.stringify(cfg, null, 2));
}

if (require.main === module) main();

module.exports = { parseArgs, serverPath };
