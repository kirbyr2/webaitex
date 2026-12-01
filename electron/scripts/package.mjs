// Build a desktop edition for this computer (or --platform / --arch):
//   node scripts/package.mjs --edition local|remote [--platform P] [--arch A] [--out DIR]
// The app is staged in build/ (sources, edition.json, icons) and packaged
// with @electron/packager into out/ (default). Nothing here is distributed:
// each user's agent builds the app on their own machine.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const { writeIcons } = require('./icons.js');

const EDITIONS = {
  local: { productName: 'WebAiTeX', executableName: 'webaitex-desktop', bundleId: 'io.github.kirbyr2.webaitex.desktop', description: 'WebAiTeX with its local server' },
  remote: { productName: 'WebAiTeX Remote', executableName: 'webaitex-remote', bundleId: 'io.github.kirbyr2.webaitex.remote', description: 'WebAiTeX client for a WebAiTeX server' },
};

function parseArgs(argv) {
  const o = { platform: process.platform, arch: process.arch, out: path.join(root, 'out') };
  for (let i = 0; i < argv.length; i++) {
    const [k, v] = argv[i].includes('=') ? argv[i].split(/=(.*)/s) : [argv[i], argv[i + 1]];
    if (!argv[i].includes('=')) i++;
    if (k === '--edition') o.edition = v;
    else if (k === '--platform') o.platform = v;
    else if (k === '--arch') o.arch = v;
    else if (k === '--out') o.out = path.resolve(v);
    else throw new Error(`unknown option ${k}`);
  }
  if (!EDITIONS[o.edition]) throw new Error('--edition must be local or remote');
  if (!['linux', 'darwin', 'win32'].includes(o.platform)) throw new Error('--platform must be linux, darwin or win32');
  if (!['x64', 'arm64'].includes(o.arch)) throw new Error('--arch must be x64 or arm64');
  if (o.edition === 'local' && o.platform === 'win32') console.log('Note: on Windows, WebAiTeX Local runs its server inside WSL 2.');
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
    // Both editions declare webaitex://; Launch Services picks one, and that app hands a link
    // for the other edition's server over to it (src/shared/linkroute.js).
    CFBundleURLTypes: [{ CFBundleURLName: 'io.github.kirbyr2.webaitex.link', CFBundleURLSchemes: ['webaitex'] }],
    // Imported, not exported: both editions declare it, and neither owns it.
    UTImportedTypeDeclarations: [
      { UTTypeIdentifier: uti, UTTypeDescription: 'WebAiTeX project entry', UTTypeConformsTo: ['public.data'], UTTypeTagSpecification: { 'public.filename-extension': ['webaitex'] } },
    ],
  };
}

const copyDir = (from, to) => fs.cpSync(from, to, { recursive: true, filter: (f) => !/(^|[\\/])(\.DS_Store|node_modules)$/.test(f) });

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const ed = EDITIONS[o.edition];
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const electronVersion = require('electron/package.json').version;

  // Stage the app: only what it runs.
  const stage = path.join(root, 'build', `${o.edition}-${o.platform}-${o.arch}`);
  fs.rmSync(stage, { recursive: true, force: true });
  const app = path.join(stage, 'app');
  // Only this edition's code: the Remote app has no backend code at all.
  const parts = ['main.js', 'shared', o.edition, ...(o.edition === 'remote' ? ['pages'] : [])];
  for (const part of parts) copyDir(path.join(root, 'src', part), path.join(app, 'src', part));
  // The lowest server version this app needs (and the server's features list), read at run time.
  fs.copyFileSync(path.join(root, '..', 'shared', 'compat.json'), path.join(app, 'src', 'shared', 'compat.json'));
  fs.writeFileSync(path.join(app, 'edition.json'), `${JSON.stringify({ edition: o.edition })}\n`);
  fs.writeFileSync(path.join(app, 'package.json'), `${JSON.stringify({
    name: `webaitex-${o.edition}`, productName: ed.productName, version: pkg.version, description: ed.description,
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
    name: ed.productName,
    executableName: ed.executableName,
    appVersion: pkg.version,
    electronVersion,
    platform: o.platform,
    arch: o.arch,
    overwrite: true,
    asar: true,
    prune: false, // the staged app has no dependencies
    quiet: true,
    icon: o.platform === 'win32' ? icons.ico : o.platform === 'darwin' ? icons.icns : undefined,
    appBundleId: ed.bundleId,
    appCategoryType: 'public.app-category.productivity',
    // macOS: folders and project entries can be dropped on the Dock icon or opened with the
    // app; folders only as an alternative (Finder stays their default), entries by choice.
    extendInfo: macDocumentTypes(),
    appCopyright: `© ${new Date().getFullYear()} kirbyr2`,
    win32metadata: { CompanyName: 'kirbyr2', ProductName: ed.productName, FileDescription: ed.productName, OriginalFilename: `${ed.executableName}.exe`, InternalName: ed.executableName },
  });

  // macOS: an ad-hoc signature, which Apple Silicon requires to run the app.
  if (o.platform === 'darwin' && process.platform === 'darwin') {
    const bundle = path.join(dir, `${ed.productName}.app`);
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
