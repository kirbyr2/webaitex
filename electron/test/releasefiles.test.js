// The desktop app GitHub builds for four platforms: the workflow, the release
// notes' Install section, the update commands and the install guides agree on
// the file names and lines (src/shared/releasefiles.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  PLATFORMS, platformOf, fileName, releaseBase, releasePage, installLines, runUpdateLines, releaseNotesSection, NOTES_HEADING, macXattrCommand, unsignedNote,
} = require('../src/shared/releasefiles');
const { installerConfig } = require('../scripts/installer.mjs');

const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('the names', () => {
  assert.deepEqual(PLATFORMS.map((p) => fileName('0.3.0', p.key)), [
    'WebAiTeX-0.3.0-mac-arm64.zip', 'WebAiTeX-0.3.0-mac-x64.zip', 'WebAiTeX-0.3.0-win-x64-setup.exe', 'WebAiTeX-0.3.0-linux-x64.tar.gz',
  ]);
  assert.equal(releaseBase('0.3.0'), 'https://github.com/kirbyr2/webaitex/releases/download/v0.3.0');
  assert.equal(releasePage('0.3.0'), 'https://github.com/kirbyr2/webaitex/releases/tag/v0.3.0');
  assert.equal(releasePage(), 'https://github.com/kirbyr2/webaitex/releases/latest');
  assert.equal(macXattrCommand(), 'xattr -cr ~/Applications/"WebAiTeX.app"');
  assert.equal(platformOf({ platform: 'linux', arch: 'arm64' }), null, 'nothing built for Linux on ARM');
  assert.equal(installLines({ platform: 'win32', arch: 'arm64', version: '1' }), null);
  assert.deepEqual(unsignedNote('linux'), null);
  assert.throws(() => fileName('1', 'mac-ppc'));
  // The packager builds the app the zips hold; the installer names its file the same way.
  const pkg = read('electron/scripts/package.mjs');
  assert.match(pkg, /APP_NAME/);
  assert.match(pkg, /BUNDLE_ID/);
  const cfg = installerConfig({ version: '0.3.0', out: '/x', icon: null });
  assert.equal(cfg.appId, 'io.github.kirbyr2.webaitex');
  assert.equal(cfg.nsis.artifactName, 'WebAiTeX-0.3.0-win-x64-setup.exe');
  assert.deepEqual([cfg.nsis.oneClick, cfg.nsis.perMachine, cfg.nsis.allowElevation, cfg.nsis.createDesktopShortcut, cfg.nsis.deleteAppDataOnUninstall], [true, false, false, false, false]);
  assert.equal(cfg.publish, null);
});

test('the workflow: four builds on v* tags, a trial build from a branch, the release notes once', () => {
  const wf = read('.github/workflows/desktop.yml');
  assert.match(wf, /tags: \['v\*'\]/);
  assert.match(wf, /workflow_dispatch:\n\s+inputs:\n\s+tag:[\s\S]*\n\s+ref:/);
  for (const [key, os] of [['mac-arm64', 'macos-latest'], ['mac-x64', 'macos-latest'], ['win-x64', 'windows-latest'], ['linux-x64', 'ubuntu-latest']]) {
    assert.match(wf, new RegExp(`\\{ key: ${key}, os: ${os},`), key);
  }
  assert.match(wf, /fail-fast: false/);
  assert.match(wf, /retention-days: 3/);
  assert.match(wf, /if: needs\.plan\.outputs\.mode == 'release'/, 'only a release tag publishes');
  assert.match(wf, /mode=trial/);
  assert.match(wf, /no desktop release/);
  // No test suite on GitHub: only the desktop app's smoke test before packaging; nothing built at the root.
  assert.doesNotMatch(wf, /npm test|npm run build|package:local|package:remote|Remote/);
  const order = ['npm ci', 'node --test test/smoke.test.js', 'node scripts/package.mjs', 'ditto -c -k --keepParent', 'installer.mjs', 'codesign --verify --deep', 'CFBundleShortVersionString', 'upload-artifact', 'download-artifact', 'gh release upload'];
  let at = -1;
  for (const step of order) { const i = wf.indexOf(step); assert.ok(i > at, `${step} in order`); at = i; }
  assert.match(wf, /releasefiles\.js'\)\.fileName\(process\.env\.VERSION, process\.env\.KEY\)/);
  assert.match(wf, /must hold only/);
  assert.match(wf, /io\.github\.kirbyr2\.webaitex/);
  assert.match(wf, /--title "WebAiTeX \$VERSION"/);
  assert.match(wf, /tar -czf "release\/\$file" -C electron\/out WebAiTeX-linux-x64/);
});

/** Run shell lines with the network and the desktop stubbed; returns their calls and ~/Applications. */
function runSh(script, { running = 0, checkout = false } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-install-'));
  try {
    const log = path.join(home, 'calls.log');
    const stubs = [
      `curl() { echo "curl $*" >> "${log}"; touch "$(basename "\${@: -1}")"; }`,
      `ditto() { echo "ditto $*" >> "${log}"; }`,
      `tar() { echo "tar $*" >> "${log}"; mkdir -p WebAiTeX-linux-x64; }`,
      `git() { echo "git $*" >> "${log}"; }`,
      `node() { echo 0.9.1; }`,
      `osascript() { echo "osascript $*" >> "${log}"; }`,
      `pkill() { echo "pkill $*" >> "${log}"; }`,
      `n=0; pgrep() { n=$((n + 1)); [ $n -le ${running} ] || return 1; echo "pgrep running" >> "${log}"; }`,
      `sleep() { :; }`,
      `open() { echo "open $*" >> "${log}"; }`,
      `nohup() { echo "nohup $*" >> "${log}"; }`,
    ].join('\n');
    if (checkout) {
      fs.mkdirSync(path.join(home, '.local', 'share', 'webaitex', 'scripts'), { recursive: true });
      fs.writeFileSync(path.join(home, '.local', 'share', 'webaitex', 'scripts', 'install.sh'), `#!/bin/sh\necho "install.sh" >> "${log}"\n`, { mode: 0o755 });
    }
    fs.mkdirSync(path.join(home, 'Applications', 'WebAiTeX.app'), { recursive: true });
    const r = spawnSync('bash', ['-c', `${stubs}\n${script}`], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const tidy = (c) => c.split(home).join('~');
    const launcher = path.join(home, '.local', 'share', 'applications', 'webaitex-desktop.desktop');
    return {
      calls: fs.readFileSync(log, 'utf8').trim().split('\n').map(tidy),
      launcher: fs.existsSync(launcher) ? tidy(fs.readFileSync(launcher, 'utf8')) : null,
      linuxApp: fs.existsSync(path.join(home, '.local', 'share', 'webaitex-desktop', 'app')),
    };
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}

test('macOS: quit (waiting for it), download this version\'s zip, replace the app, open it', { skip: process.platform === 'win32' }, () => {
  for (const arch of ['arm64', 'x64']) {
    const file = fileName('0.9.1', `mac-${arch}`);
    const { lines } = installLines({ platform: 'darwin', arch, version: '0.9.1' });
    const running = runSh(lines.join('\n'), { running: 3 });
    assert.deepEqual(running.calls, ['pgrep running', 'osascript -e quit app "WebAiTeX"', 'pgrep running', 'pgrep running',
      `curl -fLO ${releaseBase('0.9.1')}/${file}`, `ditto -x -k ${file} ~/Applications`, 'open ~/Applications/WebAiTeX.app']);
    // Not running: nothing to quit (osascript isn't asked, so it can't launch the app).
    assert.deepEqual(runSh(lines.join('\n')).calls.slice(0, 1), [`curl -fLO ${releaseBase('0.9.1')}/${file}`]);
  }
});

test('Linux: the tarball into ~/.local/share/webaitex-desktop/app, a launcher, started in the background', { skip: process.platform === 'win32' }, () => {
  const { lines } = installLines({ platform: 'linux', arch: 'x64', version: '0.9.1' });
  const r = runSh(lines.join('\n'));
  assert.deepEqual(r.calls, ['pkill -x webaitex-desktop', `curl -fLO ${releaseBase('0.9.1')}/WebAiTeX-0.9.1-linux-x64.tar.gz`, 'tar -xzf WebAiTeX-0.9.1-linux-x64.tar.gz',
    'nohup ~/.local/share/webaitex-desktop/app/webaitex-desktop']);
  assert.ok(r.linuxApp);
  assert.match(r.launcher, /^Exec=~\/\.local\/share\/webaitex-desktop\/app\/webaitex-desktop %U$/m);
  assert.match(r.launcher, /^MimeType=x-scheme-handler\/webaitex;application\/x-webaitex-entry;$/m);
});

test('Windows: quit, download the installer, run it silently, open the app', () => {
  const { shell, lines } = installLines({ platform: 'win32', arch: 'x64', version: '0.9.1' });
  assert.equal(shell, 'powershell');
  assert.match(lines[0], /^Stop-Process -Name webaitex-desktop .*; Wait-Process -Name webaitex-desktop /);
  assert.equal(lines[1], '$v = \'0.9.1\'; $f = Join-Path $env:TEMP "WebAiTeX-$v-win-x64-setup.exe"');
  assert.equal(lines[2], 'Invoke-WebRequest "https://github.com/kirbyr2/webaitex/releases/download/v$v/WebAiTeX-$v-win-x64-setup.exe" -OutFile $f');
  assert.equal(lines[3], 'Start-Process $f -ArgumentList \'/S\' -Wait; Remove-Item $f');
  assert.equal(lines[4], 'Start-Process "$env:LOCALAPPDATA\\Programs\\WebAiTeX\\webaitex-desktop.exe"');
});

test('a server the app runs: update its checkout, then install the desktop version it now requires', { skip: process.platform === 'win32' }, () => {
  const { lines } = runUpdateLines({ platform: 'darwin', arch: 'arm64', checkout: '~/.local/share/webaitex' });
  const r = runSh(lines.join('\n'), { checkout: true });
  assert.deepEqual(r.calls, ['git pull --ff-only', 'install.sh', `curl -fLO ${releaseBase('0.9.1')}/WebAiTeX-0.9.1-mac-arm64.zip`, 'ditto -x -k WebAiTeX-0.9.1-mac-arm64.zip ~/Applications', 'open ~/Applications/WebAiTeX.app']);
  const win = runUpdateLines({ platform: 'win32', arch: 'x64', checkout: '~/.local/share/webaitex' }).lines;
  assert.equal(win[1], "wsl.exe -e bash -lc 'cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh'");
  assert.match(win[2], /^\$v = \(\(wsl\.exe -e bash -lc 'cat ~\/\.local\/share\/webaitex\/electron\/package\.json'\).*ConvertFrom-Json\)\.version$/);
  assert.equal(win[3], '$f = Join-Path $env:TEMP "WebAiTeX-$v-win-x64-setup.exe"');
});

test('the release notes\' install section: four blocks, the same lines as Copy Update Commands, the unsigned-app notes', () => {
  const sec = releaseNotesSection('0.9.1');
  assert.ok(sec.startsWith(`${NOTES_HEADING}\n`));
  assert.equal(NOTES_HEADING, '## Install the desktop app');
  assert.equal(sec.match(/^### /gm).length, 4);
  for (const p of PLATFORMS) {
    const { lines } = installLines({ platform: p.platform, arch: p.arch, version: '0.9.1' });
    assert.ok(sec.includes(lines.join('\n')), p.key);
    assert.ok(sec.includes(`\`${fileName('0.9.1', p.key)}\``), p.key);
  }
  assert.ok(sec.includes(`then run \`${macXattrCommand()}\` before opening it.`));
  assert.ok(sec.includes('SmartScreen'));
});

/** The workflow's "Attach to the GitHub Release" script, run with gh stubbed; release: null (none yet) or its notes. */
function runAttach(release) {
  const wf = read('.github/workflows/desktop.yml');
  const step = wf.slice(wf.indexOf('- name: Attach to the GitHub Release'));
  const body = step.slice(step.indexOf('run: |') + 'run: |'.length).split('\n').filter((l) => l.startsWith('          ') || !l.trim()).map((l) => l.slice(10)).join('\n');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-attach-'));
  try {
    fs.mkdirSync(path.join(dir, 'electron', 'src', 'shared'), { recursive: true });
    for (const f of ['releasefiles.js', 'identity.js']) fs.copyFileSync(path.join(root, 'electron', 'src', 'shared', f), path.join(dir, 'electron', 'src', 'shared', f));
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
  const created = runAttach(null);
  assert.ok(created.calls.some((c) => c.startsWith('gh release create v0.9.1 --verify-tag')));
  assert.ok(created.notes.startsWith('Release 0.9.1: things\n'));
  assert.ok(created.notes.includes(sec));
  assert.ok(created.calls.at(-1).startsWith('gh release upload v0.9.1 release/'));
  const edited = runAttach('Release 0.9.1: things');
  assert.ok(edited.calls.some((c) => c.startsWith('gh release edit v0.9.1 --notes-file')));
  assert.ok(edited.notes.startsWith('Release 0.9.1: things') && edited.notes.includes(sec));
  assert.ok(!edited.calls.some((c) => c.startsWith('gh release create')));
  const again = runAttach(edited.notes);
  assert.ok(!again.calls.some((c) => /gh release (edit|create)/.test(c)));
  assert.equal(again.notes, null);
  assert.equal(edited.notes.split(NOTES_HEADING).length, 2, 'never twice');
});

test('the install guides give the same lines for each platform', () => {
  for (const lang of ['en', 'zh', 'zh-Hant', 'ja', 'fr', 'de']) {
    const doc = read(`docs/install/${lang}.md`);
    for (const p of PLATFORMS) {
      const { lines } = installLines({ platform: p.platform, arch: p.arch, version: '<version>' });
      assert.ok(doc.includes(lines.join('\n')), `${lang}: ${p.key}`);
    }
    assert.ok(doc.includes(macXattrCommand()), lang);
  }
  assert.match(read('README.md'), /docs\/install\/en\.md/);
  assert.doesNotMatch(read('README.md') + read('INSTALL_AGENT.md'), /Electron (Remote|Local)|desktop\.json|package:(local|remote)/);
});
