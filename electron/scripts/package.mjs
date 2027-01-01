// Build the desktop app for this computer (or --platform / --arch):
//   node scripts/package.mjs [--platform P] [--arch A] [--out DIR]
// The app is staged in build/ (sources, icons) and packaged with
// @electron/packager into out/<name>-<platform>-<arch> (default out/). GitHub
// Actions runs this at a release for macOS (arm64 and x64), Windows and Linux
// (.github/workflows/desktop.yml); on Windows, scripts/installer.mjs then
// wraps the folder into the installer. File names: src/shared/releasefiles.js.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const { writeIcons } = require('./icons.js');
const { APP_NAME, BUNDLE_ID, EXECUTABLE } = require('../src/shared/identity.js');

function parseArgs(argv) {
  const o = { platform: process.platform, arch: process.arch, out: path.join(root, 'out') };
  for (let i = 0; i < argv.length; i++) {
    const [k, v] = argv[i].includes('=') ? argv[i].split(/=(.*)/s) : [argv[i], argv[i + 1]];
    if (!argv[i].includes('=')) i++;
    if (k === '--platform') o.platform = v;
    else if (k === '--arch') o.arch = v;
    else if (k === '--out') o.out = path.resolve(v);
    else throw new Error(`unknown option ${k}`);
  }
  if (!['linux', 'darwin', 'win32'].includes(o.platform)) throw new Error('--platform must be linux, darwin or win32');
  if (!['x64', 'arm64'].includes(o.arch)) throw new Error('--arch must be x64 or arm64');
  return o;
}

/** Info.plist additions: the document types the app opens, and webaitex:// links. */
function macDocumentTypes() {
  const uti = 'io.github.kirbyr2.webaitex.entry';
  return {
    CFBundleDocumentTypes: [
      { CFBundleTypeName: 'Folder', CFBundleTypeRole: 'Viewer', LSHandlerRank: 'Alternate', LSItemContentTypes: ['public.folder'] },
      { CFBundleTypeName: 'WebAiTeX project entry', CFBundleTypeRole: 'Viewer', LSHandlerRank: 'Default', LSItemContentTypes: [uti] },
    ],
    // webaitex:// links (src/shared/linkroute.js routes them to a window by server).
    CFBundleURLTypes: [{ CFBundleURLName: 'io.github.kirbyr2.webaitex.link', CFBundleURLSchemes: ['webaitex'] }],
    // Imported, not exported: the app opens these files but doesn't own the type.
    UTImportedTypeDeclarations: [
      { UTTypeIdentifier: uti, UTTypeDescription: 'WebAiTeX project entry', UTTypeConformsTo: ['public.data'], UTTypeTagSpecification: { 'public.filename-extension': ['webaitex'] } },
    ],
  };
}

/** Info.plist: what macOS shows when it asks for the microphone (without it the app is ended). */
const macMicrophone = () => ({ NSMicrophoneUsageDescription: 'WebAiTeX records the voice messages you send to an agent.' });

const copyDir = (from, to) => fs.cpSync(from, to, { recursive: true, filter: (f) => !/(^|[\\/])(\.DS_Store|node_modules)$/.test(f) });

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const electronVersion = require('electron/package.json').version;

  // Stage the app: only what it runs.
  const stage = path.join(root, 'build', `${o.platform}-${o.arch}`);
  fs.rmSync(stage, { recursive: true, force: true });
  const app = path.join(stage, 'app');
  // The app's code only: no server code (a server the app runs is a checkout on the computer).
  for (const part of ['main.js', 'shared', 'pages']) copyDir(path.join(root, 'src', part), path.join(app, 'src', part));
  fs.writeFileSync(path.join(app, 'package.json'), `${JSON.stringify({
    name: pkg.name, productName: APP_NAME, version: pkg.version, description: pkg.description,
    license: pkg.license, author: pkg.author, private: true, main: 'src/main.js',
  }, null, 2)}\n`);
  fs.copyFileSync(path.join(root, '..', 'LICENSE'), path.join(app, 'LICENSE'));
  const icons = writeIcons(path.join(root, '..', 'branding', 'webaitex-logo-small-512.png'), path.join(stage, 'icons'));
  fs.mkdirSync(path.join(app, 'assets'));
  fs.copyFileSync(icons.png, path.join(app, 'assets', 'icon.png'));

  const { packager } = await import('@electron/packager');
  const [dir] = await packager({
    dir: app,
    out: o.out,
    name: APP_NAME,
    executableName: EXECUTABLE,
    appVersion: pkg.version,
    electronVersion,
    platform: o.platform,
    arch: o.arch,
    overwrite: true,
    asar: true,
    prune: false, // the staged app has no dependencies
    quiet: true,
    icon: o.platform === 'win32' ? icons.ico : o.platform === 'darwin' ? icons.icns : undefined,
    appBundleId: BUNDLE_ID,
    appCategoryType: 'public.app-category.productivity',
    // macOS: folders and project entries can be dropped on the Dock icon or opened with the
    // app; folders only as an alternative (Finder stays their default), entries by choice.
    extendInfo: { ...macDocumentTypes(), ...macMicrophone() },
    appCopyright: `© ${new Date().getFullYear()} kirbyr2`,
    win32metadata: { CompanyName: 'kirbyr2', ProductName: APP_NAME, FileDescription: APP_NAME, OriginalFilename: `${EXECUTABLE}.exe`, InternalName: EXECUTABLE },
  });

  // macOS: an ad-hoc signature, which Apple Silicon requires to run the app.
  if (o.platform === 'darwin' && process.platform === 'darwin') {
    const bundle = path.join(dir, `${APP_NAME}.app`);
    const r = spawnSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('codesign failed');
  }
  fs.copyFileSync(icons.png, path.join(dir, 'icon.png')); // for the Linux .desktop entry
  console.log(dir);
}

main().catch((e) => {
  console.error(`package: ${e.message}`);
  process.exit(1);
});
