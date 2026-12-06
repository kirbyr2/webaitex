// The downloaded Mac app (Electron Remote only): the workflow that builds it,
// the update dialog and the docs agree on the file name
// (src/shared/releasefiles.js); Electron Local is built from its checkout.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { REMOTE_APP, LOCAL_APP, macZipName, releaseBase, macInstallLines, localBuildLines } = require('../src/shared/releasefiles');

const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('the names', () => {
  assert.equal(macZipName('0.2.12'), 'WebAiTeX-Remote-0.2.12-mac-arm64.zip');
  assert.equal(releaseBase('0.2.12'), 'https://github.com/kirbyr2/webaitex/releases/download/v0.2.12');
  // The app inside the zip (and Local's, built here) are the ones the packager builds.
  const pkg = read('electron/scripts/package.mjs');
  assert.match(pkg, new RegExp(`local: \\{ productName: '${LOCAL_APP}'`));
  assert.match(pkg, new RegExp(`remote: \\{ productName: '${REMOTE_APP}'`));
  assert.doesNotMatch(read('electron/src/shared/releasefiles.js'), /WebAiTeX-Local-/, 'no Local file is named');
});

test('the workflow only builds Electron Remote on v* tags with that name (after the smoke test), and checks it', () => {
  const wf = read('.github/workflows/desktop.yml');
  assert.match(wf, /tags: \['v\*'\]/);
  // Run again by hand for the same tag: that tag's commit, the same checks and upload.
  assert.match(wf, /workflow_dispatch:\n\s+inputs:\n\s+tag:/);
  assert.match(wf, /TAG: \$\{\{ inputs\.tag \|\| github\.ref_name \}\}/);
  assert.match(wf, /ref: refs\/tags\/\$\{\{ steps\.tag\.outputs\.tag \}\}/);
  assert.match(wf, /gh release upload "\$tag" release\/\*\.zip --clobber/);
  assert.match(wf, /runs-on: macos-1[4-9]/, 'an Apple Silicon runner');
  assert.match(wf, /fetch-depth: 0/);
  assert.match(wf, /require\('\.\/electron\/package\.json'\)\.version/);
  assert.match(wf, /no desktop release/);
  // No test suite on GitHub: only the desktop app's smoke test before packaging; nothing built at the root.
  assert.doesNotMatch(wf, /npm test|npm run build|package:local|WebAiTeX-Local/);
  const order = ['npm ci', 'node --test test/smoke.test.js', 'npm run package:remote', 'ditto -c -k --keepParent', 'codesign --verify --deep', 'CFBundleShortVersionString', 'gh release upload'];
  let at = -1;
  for (const step of order) { const i = wf.indexOf(step); assert.ok(i > at, `${step} in order`); at = i; }
  assert.match(wf, /releasefiles\.js'\)\.macZipName\(process\.env\.VERSION\)/);
  assert.match(wf, /releasefiles\.js'\)\.REMOTE_APP/);
  assert.match(wf, /must hold only/, 'the release gets the one zip');
  assert.match(wf, /"electron\/out\/\$app-darwin-arm64\/\$app\.app"/);
  assert.match(wf, /--title "WebAiTeX \$VERSION"/);
});

/** Run shell lines with curl and ditto stubbed; returns their calls. */
function runInstall(script) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-install-'));
  try {
    const log = path.join(home, 'calls.log');
    const stubs = [
      `curl() { echo "curl $*" >> "${log}"; touch "$(basename "\${@: -1}")"; }`,
      `ditto() { echo "ditto $*" >> "${log}"; }`,
      `git() { echo "git $*" >> "${log}"; }`,
      `node() { echo 0.9.1; }`,
    ].join('\n');
    fs.mkdirSync(path.join(home, 'checkout', 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(home, 'checkout', 'scripts', 'install.sh'), `#!/bin/sh\necho "install.sh" >> "${log}"\n`, { mode: 0o755 });
    fs.mkdirSync(path.join(home, 'Applications', 'WebAiTeX.app'), { recursive: true });
    const r = spawnSync('bash', ['-c', `${stubs}\n${script}`], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return { calls: fs.readFileSync(log, 'utf8').trim().split('\n'), apps: fs.readdirSync(path.join(home, 'Applications')) };
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}

const expected = (v) => [
  `curl -fLO ${releaseBase(v)}/${macZipName(v)}`,
  `ditto -x -k ${macZipName(v)} ~`,
];

test('the install command in the docs downloads this file and replaces Electron Remote', { skip: process.platform === 'win32' }, () => {
  for (const doc of ['README.md', 'INSTALL_AGENT.md']) {
    const blocks = [...read(doc).matchAll(/```sh\n(v=<version>[\s\S]*?)```/g)].map((m) => m[1]);
    assert.equal(blocks.length, 1, doc);
    const { calls, apps } = runInstall(blocks[0].replace('<version>', '0.9.1'));
    assert.deepEqual(calls.map((c) => c.replace(/\/\S*\/Applications/, '~')), expected('0.9.1'), doc);
    assert.ok(apps.includes(`${LOCAL_APP}.app`), 'Electron Local is left alone');
    assert.match(read(doc), /xattr -cr ~\/Applications\/"WebAiTeX Remote\.app"/, doc);
    assert.doesNotMatch(read(doc), /WebAiTeX-Local-|for app in/, doc);
  }
});

test('the update dialog downloads the same file for Remote; Local updates its checkout, then builds and installs', { skip: process.platform === 'win32' }, () => {
  const remote = runInstall(macInstallLines('0.9.1').join('\n'));
  assert.deepEqual(remote.calls.map((c) => c.replace(/\/\S*\/Applications/, '~')), expected('0.9.1'));
  const lines = localBuildLines({ checkout: '"$HOME/checkout"', platform: 'darwin' });
  assert.deepEqual(lines.slice(0, 2), ['cd "$HOME/checkout" && git pull --ff-only && scripts/install.sh', 'cd electron && npm ci && npm run package:local']);
  assert.match(lines[2], /^rm -rf ~\/Applications\/"WebAiTeX\.app" && mkdir -p ~\/Applications && ditto "out\/WebAiTeX-darwin-/);
  assert.doesNotMatch(lines.join('\n'), /curl/);
});

test('the docs say where the apps may be downloaded from', () => {
  assert.match(read('INSTALL_AGENT.md').split('\n').slice(0, 8).join('\n'), /server and web app are installed from source[\s\S]*may be downloaded[\s\S]*GitHub Releases[\s\S]*nowhere else/);
  assert.doesNotMatch(read('INSTALL_AGENT.md') + read('README.md'), /source code only/);
});
