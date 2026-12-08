// The Windows installer: wraps the app folder that scripts/package.mjs built
// (out/WebAiTeX-win32-x64) into an NSIS installer with electron-builder
// (--prepackaged: electron-builder packages nothing itself):
//   node scripts/installer.mjs [--app DIR] [--out DIR]
// One click, for the current user only, into %LOCALAPPDATA%\Programs\WebAiTeX,
// without admin rights; a Start menu shortcut carrying the AppUserModelID
// (notifications need it), no desktop shortcut; listed in Settings → Apps;
// /S installs silently (the update commands) after closing a running app;
// uninstalling keeps %APPDATA%\webaitex-desktop. It also registers webaitex://
// (scripts/installer.nsh). The configuration is installerConfig() (tested).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const { APP_NAME, BUNDLE_ID, EXECUTABLE } = require('../src/shared/identity.js');
const { fileName } = require('../src/shared/releasefiles.js');

/** electron-builder's configuration for the installer of a version. */
export function installerConfig({ version, out, icon = null }) {
  return {
    appId: BUNDLE_ID, // also the shortcut's AppUserModelID
    productName: APP_NAME,
    executableName: EXECUTABLE,
    copyright: `© ${new Date().getFullYear()} kirbyr2`,
    directories: { output: out },
    win: { target: [{ target: 'nsis', arch: ['x64'] }], ...(icon ? { icon } : {}), signAndEditExecutable: false },
    nsis: {
      oneClick: true,
      perMachine: false,
      allowElevation: false,
      createDesktopShortcut: false,
      createStartMenuShortcut: true,
      shortcutName: APP_NAME,
      deleteAppDataOnUninstall: false,
      runAfterFinish: true,
      artifactName: fileName(version, 'win-x64'),
      include: path.join(here, 'installer.nsh'),
    },
    publish: null,
  };
}

function parseArgs(argv) {
  const o = { app: path.join(root, 'out', `${APP_NAME}-win32-x64`), out: path.join(root, 'out', 'installer') };
  for (let i = 0; i < argv.length; i++) {
    const [k, v] = argv[i].includes('=') ? argv[i].split(/=(.*)/s) : [argv[i], argv[++i]];
    if (k === '--app') o.app = path.resolve(v);
    else if (k === '--out') o.out = path.resolve(v);
    else throw new Error(`unknown option ${k}`);
  }
  return o;
}

function main() {
  const o = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(path.join(o.app, `${EXECUTABLE}.exe`))) throw new Error(`${o.app} has no ${EXECUTABLE}.exe: run scripts/package.mjs --platform win32 --arch x64 first`);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const ico = path.join(root, 'build', 'win32-x64', 'icons', 'icon.ico');
  const config = installerConfig({ version: pkg.version, out: o.out, icon: fs.existsSync(ico) ? ico : null });
  const file = path.join(root, 'build', 'installer.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(config, null, 2));
  const cli = path.join(root, 'node_modules', 'electron-builder', 'cli.js');
  const r = spawnSync(process.execPath, [cli, '--win', 'nsis', '--x64', '--prepackaged', o.app, '--config', file, '--publish', 'never'], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) throw new Error('electron-builder failed');
  const setup = path.join(o.out, fileName(pkg.version, 'win-x64'));
  if (!fs.existsSync(setup)) throw new Error(`${setup} was not written`);
  console.log(setup);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error(`installer: ${e.message}`); process.exit(1); }
}
