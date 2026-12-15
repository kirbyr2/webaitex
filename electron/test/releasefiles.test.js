// The desktop app GitHub builds for six platforms and architectures: the
// workflow, the release notes' Install section, the update commands and the
// install guides agree on the file names and lines (src/shared/releasefiles.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  PLATFORMS, platformOf, fileName, linuxFolder, machineArch, releaseBase, releasePage, installLines, runUpdateLines, releaseNotesSection, NOTES_HEADING, macXattrCommand, unsignedNote, WHICH_EN, winLocationLine,
} = require('../src/shared/releasefiles');
const { installerConfig, parseArgs, builderArgs, INSTALLER_LANGUAGES } = require('../scripts/installer.mjs');

const root = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('the names: six files; Linux says x86_64 / aarch64, Windows and macOS x64 / arm64; never Node\'s arch', () => {
  assert.equal(PLATFORMS.length, 6);
  assert.deepEqual(PLATFORMS.map((p) => fileName('0.3.1', p.key)), [
    'WebAiTeX-0.3.1-mac-arm64.zip', 'WebAiTeX-0.3.1-mac-x64.zip', 'WebAiTeX-0.3.1-win-x64-setup.exe', 'WebAiTeX-0.3.1-win-arm64-setup.exe',
    'WebAiTeX-0.3.1-linux-x86_64.tar.gz', 'WebAiTeX-0.3.1-linux-aarch64.tar.gz',
  ]);
  assert.deepEqual(PLATFORMS.map((p) => [p.key, p.arch, p.title]), [
    ['mac-arm64', 'arm64', 'macOS (Apple Silicon)'], ['mac-x64', 'x64', 'macOS (Intel)'], ['win-x64', 'x64', 'Windows (x64)'], ['win-arm64', 'arm64', 'Windows (arm64)'],
    ['linux-x86_64', 'x64', 'Linux (x86_64)'], ['linux-aarch64', 'arm64', 'Linux (aarch64)'],
  ]);
  for (const p of PLATFORMS) assert.ok(p.key.endsWith(`-${p.label}`), p.key);
  assert.deepEqual([linuxFolder('linux-x86_64'), linuxFolder('linux-aarch64')], ['WebAiTeX-linux-x86_64', 'WebAiTeX-linux-aarch64']);
  // Only fileName and linuxFolder make names, from the label.
  const src = read('electron/src/shared/releasefiles.js');
  assert.doesNotMatch(src.replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, ''), /\$\{(p\.)?arch\}|\+ ?arch\b/, 'no name from Node\'s arch');
  assert.equal(releaseBase('0.3.0'), 'https://github.com/kirbyr2/webaitex/releases/download/v0.3.0');
  assert.equal(releasePage('0.3.0'), 'https://github.com/kirbyr2/webaitex/releases/tag/v0.3.0');
  assert.equal(releasePage(), 'https://github.com/kirbyr2/webaitex/releases/latest');
  assert.equal(macXattrCommand(), 'xattr -cr ~/Applications/"WebAiTeX.app"');
  assert.equal(platformOf({ platform: 'linux', arch: 'arm64' }).key, 'linux-aarch64');
  assert.equal(platformOf({ platform: 'linux', arch: 'ia32' }), null);
  assert.equal(installLines({ platform: 'freebsd', arch: 'x64', version: '1' }), null);
  assert.deepEqual(unsignedNote('linux'), null);
  assert.throws(() => fileName('1', 'mac-ppc'));
  // The packager builds the app the zips hold; the installer names its file the same way.
  const pkg = read('electron/scripts/package.mjs');
  assert.match(pkg, /APP_NAME/);
  assert.match(pkg, /BUNDLE_ID/);
  const cfg = installerConfig({ version: '0.3.0', out: '/x', icon: null, arch: 'x64' });
  assert.equal(cfg.appId, 'io.github.kirbyr2.webaitex');
  assert.equal(cfg.nsis.artifactName, 'WebAiTeX-0.3.0-win-x64-setup.exe');
  assert.deepEqual(cfg.win.target, [{ target: 'nsis', arch: ['x64'] }]);
  assert.equal(cfg.nsis.deleteAppDataOnUninstall, false);
  assert.equal(cfg.publish, null);
});

test('the installer is a wizard: the folder (changeable, current user only, no elevation), a desktop shortcut page, Run WebAiTeX at the end; seven languages', () => {
  const { nsis } = installerConfig({ version: '0.3.2', out: '/x', icon: null, arch: 'x64' });
  assert.equal(nsis.oneClick, false, 'a wizard');
  assert.equal(nsis.allowToChangeInstallationDirectory, true, 'the folder can be changed');
  assert.deepEqual([nsis.perMachine, nsis.allowElevation], [false, false], 'for the current user only, without admin rights');
  assert.deepEqual([nsis.createStartMenuShortcut, nsis.createDesktopShortcut, nsis.runAfterFinish], [true, false, true], 'the Start menu always; the desktop shortcut is installer.nsh\'s');
  assert.equal(nsis.uninstallDisplayName, 'WebAiTeX', 'the name the docs\' commands look for in the registry');
  assert.deepEqual(nsis.installerLanguages, INSTALLER_LANGUAGES);
  assert.deepEqual(INSTALLER_LANGUAGES, ['en_US', 'zh_CN', 'zh_TW', 'ja_JP', 'fr_FR', 'de_DE', 'ru_RU']);
  const raw = fs.readFileSync(path.join(root, 'electron', 'scripts', 'installer.nsh'));
  assert.deepEqual([...raw.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 with a BOM, for the translations');
  const nsh = raw.toString('utf8');
  assert.match(nsh, /!macro customPageAfterChangeDir[\s\S]*Page custom webaitexShortcutPage webaitexShortcutPageLeave/);
  assert.match(nsh, /NSD_CreateCheckbox[^\n]*\$\(webaitexDesktopShortcut\)/);
  // A first install: on; installed before: as it was (also for /S, which shows no page).
  assert.match(nsh, /!macro customInit\s+StrCpy \$webaitexDesktopShortcut "1"[\s\S]*InstallLocation[\s\S]*FileExists\} "\$DESKTOP\\\$\{SHORTCUT_NAME\}\.lnk"[\s\S]*StrCpy \$webaitexDesktopShortcut "0"/);
  // The folder must be writable, else back to the folder page.
  assert.match(nsh, /FileOpen \$0 "\$INSTDIR\\\.webaitex-write-test" w[\s\S]*MessageBox[^\n]*webaitexNotWritable[\s\S]*SendMessage \$HWNDPARENT 0x408 -1 0\s+Abort/);
  // InstallLocation in the uninstall entry; the desktop shortcut made or removed by the choice; gone on uninstall.
  assert.match(nsh, /WriteRegStr HKCU "\$\{UNINSTALL_REGISTRY_KEY\}" InstallLocation "\$INSTDIR"/);
  assert.match(nsh, /\$\{if\} \$webaitexDesktopShortcut == "1"\s+CreateShortCut "\$DESKTOP/);
  assert.match(nsh, /!macro customUnInstall[\s\S]*\$\{ifNot\} \$\{isUpdated\}\s+WinShell::UninstShortcut "\$DESKTOP[^\n]*\s+Delete "\$DESKTOP/);
  // Each string in each language; installer-only parts stay out of the uninstaller (-WX makes an unused one an error).
  for (const name of ['webaitexShortcutsTitle', 'webaitexShortcutsSubtitle', 'webaitexDesktopShortcut', 'webaitexStartMenuNote', 'webaitexNotWritable']) {
    for (const lang of ['ENGLISH', 'SIMPCHINESE', 'TRADCHINESE', 'JAPANESE', 'FRENCH', 'GERMAN', 'RUSSIAN']) assert.match(nsh, new RegExp(`LangString ${name} \\$\\{LANG_${lang}\\} "[^"\\n]+"`), `${name} ${lang}`);
  }
  assert.match(nsh, /!ifndef BUILD_UNINSTALLER\s+Var webaitexDesktopShortcut/);
  assert.match(nsh, /!macro customHeader\s+!ifndef BUILD_UNINSTALLER/);
});

test('the installer with --arch arm64: the arm64 config and file, the same place and identity', () => {
  const arm = installerConfig({ version: '0.3.1', out: '/x', icon: null, arch: 'arm64' });
  const x64 = installerConfig({ version: '0.3.1', out: '/x', icon: null, arch: 'x64' });
  assert.deepEqual(arm.win.target, [{ target: 'nsis', arch: ['arm64'] }]);
  assert.equal(arm.nsis.artifactName, 'WebAiTeX-0.3.1-win-arm64-setup.exe');
  assert.deepEqual([arm.appId, arm.productName, arm.executableName, arm.nsis.shortcutName, arm.nsis.perMachine], [x64.appId, x64.productName, x64.executableName, x64.nsis.shortcutName, x64.nsis.perMachine]);
  const o = parseArgs(['--arch', 'arm64']);
  assert.equal(path.basename(o.app), 'WebAiTeX-win32-arm64');
  assert.equal(parseArgs(['--arch=x64']).app.endsWith('WebAiTeX-win32-x64'), true);
  assert.deepEqual(builderArgs({ arch: 'arm64', app: 'A', config: 'C' }), ['--win', 'nsis', '--arm64', '--prepackaged', 'A', '--config', 'C', '--publish', 'never']);
  assert.equal(builderArgs({ arch: 'x64', app: 'A', config: 'C' })[2], '--x64');
  assert.throws(() => parseArgs(['--arch', 'ia32']), /no Windows build/);
  // No x64 written into the installer or the Linux install line: only through the platform table.
  assert.doesNotMatch(read('electron/scripts/installer.mjs').replace(/^\/\/.*$/gm, ''), /x64/);
  for (const arch of ['x64', 'arm64']) {
    const line = installLines({ platform: 'linux', arch, version: '1' }).lines.join('\n');
    assert.doesNotMatch(line, /x64/);
    assert.ok(line.includes(`mv ${linuxFolder(platformOf({ platform: 'linux', arch }).key)} ~/.local/share/webaitex-desktop/app`));
  }
});

test('the file for the machine, not the running app: arm64 hardware gets arm64 even under translation', () => {
  for (const platform of ['darwin', 'win32', 'linux']) {
    assert.equal(machineArch({ arch: 'arm64' }), 'arm64', platform);
    assert.equal(machineArch({ arch: 'x64', translated: true }), 'arm64', platform);
    assert.equal(machineArch({ arch: 'x64', translated: false }), 'x64', platform);
    const key = platformOf({ platform, arch: machineArch({ arch: 'x64', translated: true }) }).key;
    assert.match(key, /arm64|aarch64/);
  }
  // The version notice asks for the machine's file.
  assert.match(read('electron/src/shared/app.js'), /arch: machineArch\(\{ arch: process\.arch, translated: !!app\.runningUnderARM64Translation \}\)/);
});

test('the workflow: six builds on v* tags (arm64 on arm64 runners), a trial build from a branch, the release notes once', () => {
  const wf = read('.github/workflows/desktop.yml');
  assert.match(wf, /tags: \['v\*'\]/);
  assert.match(wf, /workflow_dispatch:\n\s+inputs:\n\s+tag:[\s\S]*\n\s+ref:/);
  const rows = [['mac-arm64', 'macos-latest'], ['mac-x64', 'macos-latest'], ['win-x64', 'windows-latest'], ['win-arm64', 'windows-11-arm'], ['linux-x86_64', 'ubuntu-latest'], ['linux-aarch64', 'ubuntu-24.04-arm']];
  for (const [key, os] of rows) {
    const p = PLATFORMS.find((x) => x.key === key);
    assert.match(wf, new RegExp(`\\{ key: ${key}, os: ${os}, platform: ${p.platform}, arch: ${p.arch} \\}`), key);
  }
  assert.equal((wf.match(/^\s+- \{ key: /gm) || []).length, 6);
  // $ARCH throughout the steps; each row checks what it built.
  assert.match(wf, /installer\.mjs --arch "\$ARCH" --app "out\/WebAiTeX-win32-\$ARCH"/);
  assert.match(wf, /linuxFolder\(process\.env\.KEY\)/);
  assert.match(wf, /file -b/);
  assert.match(wf, /0x8664/);
  assert.match(wf, /0xAA64/);
  assert.match(wf, /app-arm64/);
  assert.doesNotMatch(wf, /WebAiTeX-linux-x64|WebAiTeX-win32-x64/);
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
  assert.match(wf, /tar -czf "release\/\$file" -C electron\/out "\$folder"/);
});

/** Run shell lines with the network and the desktop stubbed; returns their calls and ~/Applications. */
function runSh(script, { running = 0, checkout = false } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-install-'));
  try {
    const log = path.join(home, 'calls.log');
    const stubs = [
      `curl() { echo "curl $*" >> "${log}"; touch "$(basename "\${@: -1}")"; }`,
      `ditto() { echo "ditto $*" >> "${log}"; }`,
      `tar() { echo "tar $*" >> "${log}"; mkdir -p WebAiTeX-linux-x86_64 WebAiTeX-linux-aarch64; }`,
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
    const r = spawnSync('bash', ['-c', `${stubs}\n${script}\nwait`], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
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

test('Linux: the tarball into ~/.local/share/webaitex-desktop/app, a launcher, started in the background; both architectures', { skip: process.platform === 'win32' }, () => {
  for (const [arch, label] of [['x64', 'x86_64'], ['arm64', 'aarch64']]) {
    const { lines } = installLines({ platform: 'linux', arch, version: '0.9.1' });
    const r = runSh(lines.join('\n'));
    assert.deepEqual(r.calls, ['pkill -x webaitex-desktop', `curl -fLO ${releaseBase('0.9.1')}/WebAiTeX-0.9.1-linux-${label}.tar.gz`, `tar -xzf WebAiTeX-0.9.1-linux-${label}.tar.gz`,
      'nohup ~/.local/share/webaitex-desktop/app/webaitex-desktop']);
    assert.ok(r.linuxApp, label);
    assert.match(r.launcher, /^Exec=~\/\.local\/share\/webaitex-desktop\/app\/webaitex-desktop %U$/m);
    assert.match(r.launcher, /^MimeType=x-scheme-handler\/webaitex;application\/x-webaitex-entry;$/m);
  }
});

test('Windows: quit, download the installer, run it silently, open the app; arm64 the same into the same folder', () => {
  const arm = installLines({ platform: 'win32', arch: 'arm64', version: '0.9.1' }).lines;
  assert.equal(arm[1], '$v = \'0.9.1\'; $f = Join-Path $env:TEMP "WebAiTeX-$v-win-arm64-setup.exe"');
  assert.deepEqual(arm.slice(4), [winLocationLine(), "Start-Process (Join-Path $d 'webaitex-desktop.exe')"]);
  const { shell, lines } = installLines({ platform: 'win32', arch: 'x64', version: '0.9.1' });
  assert.equal(shell, 'powershell');
  assert.match(lines[0], /^Stop-Process -Name webaitex-desktop .*; Wait-Process -Name webaitex-desktop /);
  assert.equal(lines[1], '$v = \'0.9.1\'; $f = Join-Path $env:TEMP "WebAiTeX-$v-win-x64-setup.exe"');
  assert.equal(lines[2], 'Invoke-WebRequest "https://github.com/kirbyr2/webaitex/releases/download/v$v/WebAiTeX-$v-win-x64-setup.exe" -OutFile $f');
  assert.equal(lines[3], 'Start-Process $f -ArgumentList \'/S\' -Wait; Remove-Item $f');
  // The docs and release notes: the folder the installer recorded (InstallLocation in its uninstall entry), else the default.
  assert.equal(lines[4], winLocationLine());
  assert.equal(lines[4], "$d = (Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object DisplayName -eq 'WebAiTeX' | Select-Object -First 1).InstallLocation; if (-not $d) { $d = \"$env:LOCALAPPDATA\\Programs\\WebAiTeX\" }");
  assert.equal(lines[5], "Start-Process (Join-Path $d 'webaitex-desktop.exe')");
  assert.equal(lines.length, 6);
});

test('Windows: the update commands the app makes open it from where it is (process.execPath), not a fixed folder', () => {
  const exe = "D:\\Tools\\O'Neil $x\\WebAiTeX\\webaitex-desktop.exe";
  const { lines } = installLines({ platform: 'win32', arch: 'x64', version: '0.9.1', exe });
  assert.equal(lines.length, 5);
  assert.equal(lines[3], 'Start-Process $f -ArgumentList \'/S\' -Wait; Remove-Item $f');
  assert.equal(lines[4], "Start-Process 'D:\\Tools\\O''Neil $x\\WebAiTeX\\webaitex-desktop.exe'", 'single quotes: nothing expanded');
  assert.doesNotMatch(lines.join('\n'), /LOCALAPPDATA|Get-ItemProperty/);
  const run = runUpdateLines({ platform: 'win32', arch: 'x64', checkout: '~/.local/share/webaitex', exe }).lines;
  assert.equal(run.at(-1), lines[4]);
  // The notice (compat.js) passes the app's path through; macOS and Linux are unchanged.
  const { appDialog } = require('../src/shared/compat');
  const t = (k, v) => (v ? `${k} ${JSON.stringify(v)}` : k);
  const d = appDialog(t, { platform: 'win32', arch: 'x64', desktop: '0.9.0', server: '0.9.1', required: '0.9.1', exe });
  assert.ok(d.commands.includes(lines[4]), d.commands);
  const d2 = appDialog(t, { platform: 'win32', arch: 'x64', run: true, checkout: '~/w', desktop: '0.9.0', server: '0.9.1', required: '0.9.1', exe });
  assert.ok(d2.commands.includes(lines[4]), d2.commands);
  assert.deepEqual(installLines({ platform: 'darwin', arch: 'arm64', version: '1', exe }), installLines({ platform: 'darwin', arch: 'arm64', version: '1' }));
  // The app passes process.execPath when packaged; no fixed Windows folder is left in the code.
  assert.match(read('electron/src/shared/app.js'), /exe: app\.isPackaged \? process\.execPath : null/);
  assert.doesNotMatch(read('electron/src/shared/releasefiles.js'), /\bWIN_DIR\b/);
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

test('the release notes\' install section: six blocks, the same lines as Copy Update Commands, how to tell which, the unsigned-app notes', () => {
  const sec = releaseNotesSection('0.9.1');
  assert.ok(sec.startsWith(`${NOTES_HEADING}\n`));
  assert.equal(NOTES_HEADING, '## Install the desktop app');
  assert.deepEqual(sec.match(/^### .*$/gm), PLATFORMS.map((p) => `### ${p.title}`));
  // The Windows and Linux blocks say how to tell which one is needed.
  for (const block of sec.split(/^### /m).slice(1)) {
    const p = PLATFORMS.find((x) => block.startsWith(x.title));
    if (p.platform === 'darwin') assert.ok(!block.includes('Which one'), p.key);
    else assert.ok(block.includes(WHICH_EN[p.platform]), p.key);
  }
  assert.match(WHICH_EN.win32, /Settings → System → About → System type/);
  assert.match(WHICH_EN.linux, /uname -m.*x86_64.*aarch64/);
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
  for (const lang of ['en', 'zh', 'zh-Hant', 'ja', 'fr', 'de', 'ru']) {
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
