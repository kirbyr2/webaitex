// The downloaded Mac apps: the workflow that builds them, the update dialog
// and the docs agree on the file names (src/shared/releasefiles.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { APP_NAMES, macZipName, releaseBase, macInstallLines, macLocalUpdateLines } = require('../src/shared/releasefiles');

const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('the names', () => {
  assert.equal(macZipName('local', '0.2.12'), 'WebAiTeX-Local-0.2.12-mac-arm64.zip');
  assert.equal(macZipName('remote', '0.2.12'), 'WebAiTeX-Remote-0.2.12-mac-arm64.zip');
  assert.equal(releaseBase('0.2.12'), 'https://github.com/kirbyr2/webaitex/releases/download/v0.2.12');
  // The app inside each zip is the one the packager builds.
  const pkg = read('electron/scripts/package.mjs');
  assert.match(pkg, new RegExp(`local: \\{ productName: '${APP_NAMES.local}'`));
  assert.match(pkg, new RegExp(`remote: \\{ productName: '${APP_NAMES.remote}'`));
});

test('the workflow only builds both apps on v* tags with these names (after the smoke test), and checks them', () => {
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
  // No test suite on GitHub: only the desktop apps' smoke test before packaging.
  assert.doesNotMatch(wf, /npm test|npm run build/);
  const order = ['npm ci', 'node --test test/smoke.test.js', 'npm run package:local', 'npm run package:remote', 'ditto -c -k --keepParent', 'codesign --verify --deep', 'CFBundleShortVersionString', 'gh release upload'];
  let at = -1;
  for (const step of order) { const i = wf.indexOf(step); assert.ok(i > at, `${step} in order`); at = i; }
  assert.match(wf, /releasefiles\.js'\)\.macZipName\('\$ed', process\.env\.VERSION\)/);
  assert.match(wf, /releasefiles\.js'\)\.APP_NAMES\['\$ed'\]/);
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

const expected = (eds, v) => eds.flatMap((ed) => [
  `curl -fLO ${releaseBase(v)}/${macZipName(ed, v)}`,
  `ditto -x -k ${macZipName(ed, v)} ~`,
]);

test('the install command in the docs downloads these files and replaces the apps', { skip: process.platform === 'win32' }, () => {
  for (const doc of ['README.md', 'INSTALL_AGENT.md']) {
    const blocks = [...read(doc).matchAll(/```sh\n(v=<version>[\s\S]*?)```/g)].map((m) => m[1]);
    assert.equal(blocks.length, 1, doc);
    for (const [loop, eds] of [['Local Remote', ['local', 'remote']], ['Local', ['local']], ['Remote', ['remote']]]) {
      const script = blocks[0].replace('<version>', '0.9.1').replace('for app in Local Remote', `for app in ${loop}`);
      const { calls, apps } = runInstall(script);
      assert.deepEqual(calls.map((c) => c.replace(/\/\S*\/Applications/, '~')), expected(eds, '0.9.1'), `${doc}: ${loop}`);
      if (eds.includes('local')) assert.ok(!apps.includes(`${APP_NAMES.local}.app`), 'the old copy is removed');
    }
    assert.match(read(doc), /xattr -cr ~\/Applications\/WebAiTeX\*\.app/, doc);
    assert.match(read(doc), /`for app in Local` or `for app in Remote`/, doc);
  }
});

test('the update dialog downloads the same files; Local updates its checkout first', { skip: process.platform === 'win32' }, () => {
  const remote = runInstall(macInstallLines(['remote'], '0.9.1').join('\n'));
  assert.deepEqual(remote.calls.map((c) => c.replace(/\/\S*\/Applications/, '~')), expected(['remote'], '0.9.1'));
  const local = runInstall(macLocalUpdateLines('"$HOME/checkout"').join('\n'));
  assert.deepEqual(local.calls.map((c) => c.replace(/\/\S*\/Applications/, '~')), ['git pull --ff-only', 'install.sh', ...expected(['local'], '0.9.1')]);
  assert.ok(!local.apps.includes(`${APP_NAMES.local}.app`));
});

test('the docs say where the apps may be downloaded from', () => {
  assert.match(read('INSTALL_AGENT.md').split('\n').slice(0, 8).join('\n'), /server and web app are installed from source[\s\S]*may be downloaded[\s\S]*GitHub Releases[\s\S]*nowhere else/);
  assert.doesNotMatch(read('INSTALL_AGENT.md') + read('README.md'), /source code only/);
});
