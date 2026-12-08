// The Windows installer: wraps the app folder that scripts/package.mjs built
// (out/WebAiTeX-win32-<arch>) into an NSIS installer with electron-builder
// (--prepackaged: electron-builder packages nothing itself):
//   node scripts/installer.mjs [--arch x64|arm64] [--app DIR] [--out DIR]
// --arch: Node's name (default: this computer's); the file is named from the
// platform table (releasefiles.js). Both architectures install to the same
// folder, with the same AppUserModelID and Start menu shortcut.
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
const { fileName, platformOf } = require('../src/shared/releasefiles.js');

/** The Windows build of a Node arch (releasefiles.js's table), or an error. */
function windowsBuild(arch) {
  const p = platformOf({ platform: 'win32', arch });
  if (!p) throw new Error(`no Windows build for --arch ${arch}`);
  return p;
}

/** electron-builder's configuration for the installer of a version and Node arch. */
export function installerConfig({ version, out, icon = null, arch = process.arch }) {
  const p = windowsBuild(arch);
  return {
    appId: BUNDLE_ID, // also the shortcut's AppUserModelID
    productName: APP_NAME,
    executableName: EXECUTABLE,
    copyright: `© ${new Date().getFullYear()} kirbyr2`,
    directories: { output: out },
    win: { target: [{ target: 'nsis', arch: [p.arch] }], ...(icon ? { icon } : {}), signAndEditExecutable: false },
    nsis: {
      oneClick: true,
      perMachine: false,
      allowElevation: false,
      createDesktopShortcut: false,
      createStartMenuShortcut: true,
      shortcutName: APP_NAME,
      deleteAppDataOnUninstall: false,
      runAfterFinish: true,
      artifactName: fileName(version, p.key),
      include: path.join(here, 'installer.nsh'),
    },
    publish: null,
  };
}

export function parseArgs(argv) {
  const o = { arch: process.arch, app: null, out: path.join(root, 'out', 'installer') };
  for (let i = 0; i < argv.length; i++) {
    const [k, v] = argv[i].includes('=') ? argv[i].split(/=(.*)/s) : [argv[i], argv[++i]];
    if (k === '--arch') o.arch = v;
    else if (k === '--app') o.app = path.resolve(v);
    else if (k === '--out') o.out = path.resolve(v);
    else throw new Error(`unknown option ${k}`);
  }
  windowsBuild(o.arch);
  if (!o.app) o.app = path.join(root, 'out', `${APP_NAME}-win32-${o.arch}`);
  return o;
}

/** electron-builder's command line for the installer (after the CLI's path). */
export const builderArgs = ({ arch, app, config }) => ['--win', 'nsis', `--${windowsBuild(arch).arch}`, '--prepackaged', app, '--config', config, '--publish', 'never'];

function main() {
  const o = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(path.join(o.app, `${EXECUTABLE}.exe`))) throw new Error(`${o.app} has no ${EXECUTABLE}.exe: run scripts/package.mjs --platform win32 --arch ${o.arch} first`);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const ico = path.join(root, 'build', `win32-${o.arch}`, 'icons', 'icon.ico');
  const config = installerConfig({ version: pkg.version, out: o.out, icon: fs.existsSync(ico) ? ico : null, arch: o.arch });
  const file = path.join(root, 'build', 'installer.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(config, null, 2));
  const cli = path.join(root, 'node_modules', 'electron-builder', 'cli.js');
  const r = spawnSync(process.execPath, [cli, ...builderArgs({ arch: o.arch, app: o.app, config: file })], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) throw new Error('electron-builder failed');
  const setup = path.join(o.out, config.nsis.artifactName);
  if (!fs.existsSync(setup)) throw new Error(`${setup} was not written`);
  console.log(setup);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (e) { console.error(`installer: ${e.message}`); process.exit(1); }
}
