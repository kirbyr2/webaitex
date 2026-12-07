// The downloaded Mac app (Electron Remote only): the workflow that builds it,
// the update dialog and the docs agree on the file name
// (src/shared/releasefiles.js); Electron Local is built from its checkout.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { REMOTE_APP, LOCAL_APP, macZipName, releaseBase, releasePage, macInstallLines, localBuildLines, releaseNotesSection, NOTES_HEADING, macXattrCommand } = require('../src/shared/releasefiles');

const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('the names', () => {
  assert.equal(macZipName('0.2.12'), 'WebAiTeX-Remote-0.2.12-mac-arm64.zip');
  assert.equal(releaseBase('0.2.12'), 'https://github.com/kirbyr2/webaitex/releases/download/v0.2.12');
  assert.equal(releasePage('0.2.12'), 'https://github.com/kirbyr2/webaitex/releases/tag/v0.2.12');
  assert.equal(macXattrCommand(), 'xattr -cr ~/Applications/"WebAiTeX Remote.app"');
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

/** Run shell lines with curl, ditto, git, osascript, pgrep (running for its first `running` checks) and open stubbed; returns their calls. */
function runInstall(script, { running = 0 } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-install-'));
  try {
    const log = path.join(home, 'calls.log');
    const stubs = [
      `curl() { echo "curl $*" >> "${log}"; touch "$(basename "\${@: -1}")"; }`,
      `ditto() { echo "ditto $*" >> "${log}"; }`,
      `git() { echo "git $*" >> "${log}"; }`,
      `node() { echo 0.9.1; }`,
      `osascript() { echo "osascript $*" >> "${log}"; }`,
      `n=0; pgrep() { n=$((n + 1)); [ $n -le ${running} ] || return 1; echo "pgrep running" >> "${log}"; }`,
      `sleep() { :; }`,
      `open() { echo "open $*" >> "${log}"; }`,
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

test('the update dialog downloads the same file for Remote, quitting the app first (waiting for it) and opening it last; Local updates its checkout, then builds and installs', { skip: process.platform === 'win32' }, () => {
  const tidy = (calls) => calls.map((c) => c.replace(/\/\S*\/Applications/, '~'));
  // Running: quit, wait while it is still running, then install and open.
  const remote = runInstall(macInstallLines('0.9.1').join('\n'), { running: 3 });
  assert.deepEqual(tidy(remote.calls), ['pgrep running', `osascript -e quit app "${REMOTE_APP}"`, 'pgrep running', 'pgrep running', ...expected('0.9.1'), `open ~/${REMOTE_APP}.app`]);
  // Not running: nothing to quit (osascript isn't asked, so it can't launch the app).
  const idle = runInstall(macInstallLines('0.9.1').join('\n'));
  assert.deepEqual(tidy(idle.calls), [...expected('0.9.1'), `open ~/${REMOTE_APP}.app`]);
  const lines = localBuildLines({ checkout: '"$HOME/checkout"', platform: 'darwin' });
  assert.match(lines[0], new RegExp(`osascript -e 'quit app "${LOCAL_APP}"'`));
  assert.deepEqual(lines.slice(1, 3), ['cd "$HOME/checkout" && git pull --ff-only && scripts/install.sh', 'cd electron && npm ci && npm run package:local']);
  assert.match(lines[3], /^rm -rf ~\/Applications\/"WebAiTeX\.app" && mkdir -p ~\/Applications && ditto "out\/WebAiTeX-darwin-/);
  assert.equal(lines[4], `open ~/Applications/"${LOCAL_APP}.app"`);
  assert.doesNotMatch(lines.join('\n'), /curl/);
  // Each app's quit line waits for that app only.
  assert.doesNotMatch(lines[0], /Remote/);
  for (const p of ['linux', 'win32']) assert.doesNotMatch(localBuildLines({ platform: p }).join('\n'), /osascript|pgrep|open ~/, p);
});

test('the release notes\' install section: the version\'s zip, the same lines as Copy Update Commands, the browser-download line', () => {
  const sec = releaseNotesSection('0.9.1');
  assert.ok(sec.startsWith(`${NOTES_HEADING}\n`));
  assert.equal(NOTES_HEADING, '## Install on an Apple Silicon Mac (Electron Remote)');
  assert.ok(sec.includes(`Run in Terminal (it quits ${REMOTE_APP}, updates it and opens it again):`));
  for (const l of macInstallLines('0.9.1')) assert.ok(sec.includes(`\n    ${l}\n`), l);
  assert.ok(sec.includes('v=0.9.1;'));
  assert.ok(sec.includes('WebAiTeX-Remote-$v-mac-arm64.zip'));
  assert.ok(sec.includes(`osascript -e 'quit app "${REMOTE_APP}"'`) && sec.includes(`open ~/Applications/"${REMOTE_APP}.app"`));
  assert.ok(sec.includes(`then run ${macXattrCommand()} before opening it.`));
  assert.ok(sec.includes('Electron Local and other platforms: build from source (INSTALL_AGENT.md).'));
  // The release page shows what the zip name says: the commands, run, fetch this version's zip.
  const shell = runInstall(sec.split('\n').filter((l) => l.startsWith('    ')).map((l) => l.slice(4)).join('\n'));
  assert.ok(shell.calls.includes(`curl -fLO ${releaseBase('0.9.1')}/${macZipName('0.9.1')}`));
});

/** The workflow's "Attach to the GitHub Release" script, run with gh stubbed; release: null (none yet) or its notes. */
function runAttach(release) {
  const wf = read('.github/workflows/desktop.yml');
  const step = wf.slice(wf.indexOf('- name: Attach to the GitHub Release'));
  const body = step.slice(step.indexOf('run: |') + 'run: |'.length).split('\n').filter((l) => l.startsWith('          ') || !l.trim()).map((l) => l.slice(10)).join('\n');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-attach-'));
  try {
    fs.mkdirSync(path.join(dir, 'electron', 'src', 'shared'), { recursive: true });
    fs.copyFileSync(path.join(root, 'electron', 'src', 'shared', 'releasefiles.js'), path.join(dir, 'electron', 'src', 'shared', 'releasefiles.js'));
    const log = path.join(dir, 'gh.log');
    if (release != null) fs.writeFileSync(path.join(dir, 'existing.md'), release);
    const stubs = [
      `gh() { echo "gh $*" >> "${log}"; case "$1 $2" in`,
      `  "release view") if [ ! -f "${dir}/existing.md" ]; then return 1; fi; if [ "$4" = "--json" ]; then cat "${dir}/existing.md"; fi ;;`,
      `  "release create"|"release edit") for a in "$@"; do if [ "$prev" = "--notes-file" ]; then cp "$a" "${dir}/notes.out"; fi; prev="$a"; done ;;`,
      `esac; }`,
      `git() { printf 'Release 0.9.1: things\n\nCo-Authored-By: x\n'; }`,
    ].join('\n');
    const r = spawnSync('bash', ['-c', `set -e\n${stubs}\n${body}`], { cwd: dir, env: { ...process.env, VERSION: '0.9.1' }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const calls = fs.readFileSync(log, 'utf8').trim().split('\n');
    const notes = fs.existsSync(path.join(dir, 'notes.out')) ? fs.readFileSync(path.join(dir, 'notes.out'), 'utf8') : null;
    return { calls, notes };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('the workflow adds the install section to the release notes once: on create, or by an edit when it is missing', { skip: process.platform === 'win32' }, () => {
  const sec = releaseNotesSection('0.9.1');
  // A new release: the commit message, then the section.
  const created = runAttach(null);
  assert.ok(created.calls.some((c) => c.startsWith('gh release create v0.9.1 --verify-tag')));
  assert.ok(created.notes.startsWith('Release 0.9.1: things\n'));
  assert.ok(created.notes.includes(sec));
  assert.ok(created.calls.at(-1).startsWith('gh release upload v0.9.1 release/'));
  // Run again on a release without the section: added by an edit.
  const edited = runAttach('Release 0.9.1: things');
  assert.ok(edited.calls.some((c) => c.startsWith('gh release edit v0.9.1 --notes-file')));
  assert.ok(edited.notes.startsWith('Release 0.9.1: things') && edited.notes.includes(sec));
  assert.ok(!edited.calls.some((c) => c.startsWith('gh release create')));
  // With the section already there: not touched.
  const again = runAttach(edited.notes);
  assert.ok(!again.calls.some((c) => /gh release (edit|create)/.test(c)));
  assert.equal(again.notes, null);
  assert.equal(edited.notes.split(NOTES_HEADING).length, 2, 'never twice');
});

test('the docs say where the apps may be downloaded from', () => {
  assert.match(read('INSTALL_AGENT.md').split('\n').slice(0, 8).join('\n'), /server and web app are installed from source[\s\S]*may be downloaded[\s\S]*GitHub Releases[\s\S]*nowhere else/);
  assert.doesNotMatch(read('INSTALL_AGENT.md') + read('README.md'), /source code only/);
});
