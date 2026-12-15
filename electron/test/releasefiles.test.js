// The desktop app GitHub builds for six platforms and architectures: the
// workflow, the release notes' sections, the version notice and the install
// guides agree on the file names and texts (src/shared/releasefiles.js). The
// app is downloaded, never installed by commands; the only commands are the server's.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  PLATFORMS, platformOf, fileName, linuxFolder, machineArch, releaseBase, releasePage, downloadUrl, releaseNotesSection, NOTES_HEADING, WHICH_EN, HOWTO_EN,
  serverUpdateCommand, serverUpdateLines, serverNotesSection, SERVER_HEADING,
} = require('../src/shared/releasefiles');
const { launcherText, launcherIcon, ensureLauncher, LAUNCHER } = require('../src/shared/linuxlauncher');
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
  assert.equal(downloadUrl('0.3.0', 'mac-arm64'), 'https://github.com/kirbyr2/webaitex/releases/download/v0.3.0/WebAiTeX-0.3.0-mac-arm64.zip');
  assert.equal(platformOf({ platform: 'linux', arch: 'arm64' }).key, 'linux-aarch64');
  assert.equal(platformOf({ platform: 'linux', arch: 'ia32' }), null);
  assert.equal(platformOf({ platform: 'freebsd', arch: 'x64' }), null);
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
  // No x64 written into the installer: only through the platform table.
  assert.doesNotMatch(read('electron/scripts/installer.mjs').replace(/^\/\/.*$/gm, ''), /x64/);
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

test('no desktop install commands are made any more; the server\'s update commands stay', () => {
  const src = read('electron/src/shared/releasefiles.js') + read('electron/src/shared/compat.js');
  assert.doesNotMatch(src, /installLines|runUpdateLines|xattr|ditto -x|Invoke-WebRequest|curl -fLO|Start-Process|pkill|osascript/);
  assert.equal(serverUpdateCommand({ service: true }), 'cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh --service');
  assert.equal(serverUpdateCommand(), 'cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh');
  assert.deepEqual(serverUpdateLines({ platform: 'darwin', checkout: '~/src/w' }), { shell: 'sh', lines: ['cd ~/src/w && git pull --ff-only && scripts/install.sh'] });
  assert.deepEqual(serverUpdateLines({ platform: 'win32', checkout: null }), { shell: 'powershell', lines: ["wsl.exe -e bash -lc 'cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh'"] });
});

test('Linux: the app writes its own applications-menu launcher at each start, and leaves an unchanged one alone', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-launcher-'));
  try {
    const calls = [];
    const run = async (cmd, args) => { calls.push([cmd, ...args].join(' ')); return { code: 0, stdout: '' }; };
    const exe = path.join(home, 'apps', 'Web AiTeX', 'webaitex-desktop');
    fs.mkdirSync(path.dirname(exe), { recursive: true });
    assert.equal(launcherIcon(exe, '/fallback.png'), '/fallback.png');
    fs.writeFileSync(path.join(path.dirname(exe), 'icon.png'), '');
    const icon = launcherIcon(exe, '/fallback.png');
    assert.equal(icon, path.join(path.dirname(exe), 'icon.png'));
    assert.equal(LAUNCHER, '.local/share/applications/webaitex-desktop.desktop');
    assert.equal(await ensureLauncher({ home, exe, icon, run }), 'create');
    const text = fs.readFileSync(path.join(home, LAUNCHER), 'utf8');
    assert.equal(text, launcherText({ exe, icon }));
    assert.match(text, /^Name=WebAiTeX$/m);
    assert.ok(text.includes(`Exec="${exe}" %U\n`), 'its own path, quoted');
    assert.ok(text.includes(`Icon=${icon}\n`));
    assert.match(text, /^MimeType=x-scheme-handler\/webaitex;application\/x-webaitex-entry;$/m);
    assert.doesNotMatch(text, /NoDisplay/, 'shown in the applications menu');
    assert.ok(calls.some((c) => c.startsWith('update-desktop-database')));
    assert.ok(calls.includes('xdg-mime default webaitex-desktop.desktop x-scheme-handler/webaitex'), 'the link handler when none is set');
    calls.length = 0;
    assert.equal(await ensureLauncher({ home, exe, icon, run }), 'ok');
    assert.deepEqual(calls, []);
    // A moved app updates it; another default for webaitex: links stays.
    const other = async (cmd, args) => { calls.push([cmd, ...args].join(' ')); return { code: 0, stdout: cmd === 'xdg-mime' ? 'other.desktop\n' : '' }; };
    assert.equal(await ensureLauncher({ home, exe: '/opt/w/webaitex-desktop', icon: null, run: other }), 'update');
    assert.match(fs.readFileSync(path.join(home, LAUNCHER), 'utf8'), /^Exec=\/opt\/w\/webaitex-desktop %U$/m);
    assert.ok(!calls.some((c) => c.startsWith('xdg-mime default')));
    // The packaged app calls it on Linux at startup.
    assert.match(read('electron/src/shared/app.js'), /process\.platform === 'linux' && app\.isPackaged[\s\S]{0,300}ensureLauncher\(/);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('the release notes: Update the server with both commands; the desktop section with six links, the hints and no commands', () => {
  const srv = serverNotesSection();
  assert.ok(srv.startsWith(`${SERVER_HEADING}\n`));
  assert.equal(SERVER_HEADING, '## Update the server');
  assert.ok(srv.includes('```sh\ncd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh --service\n```'));
  assert.ok(srv.includes('```sh\ncd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh\n```'));
  assert.ok(srv.includes('https://github.com/kirbyr2/webaitex#installation'));
  // A prompt to copy for an agent, in its own block: the app's update prompt with INSTALL_AGENT.md §9's link.
  const { AGENT_PROMPT } = require('../src/shared/compat');
  assert.ok(srv.includes(`\`\`\`text\n${AGENT_PROMPT} (https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md#9-update)\n\`\`\``));
  assert.match(read('INSTALL_AGENT.md'), /^## 9\. Update$/m, 'the anchor #9-update');
  const sec = releaseNotesSection('0.9.1');
  assert.ok(sec.startsWith(`${NOTES_HEADING}\n`));
  assert.equal(NOTES_HEADING, '## Desktop app');
  const links = sec.match(/^- \[[^\]]+\]\([^)]+\)$/gm);
  assert.deepEqual(links, PLATFORMS.map((p) => `- [${p.title}](${downloadUrl('0.9.1', p.key)})`));
  assert.doesNotMatch(sec, /```/, 'no shell or PowerShell block');
  for (const platform of ['darwin', 'win32', 'linux']) {
    assert.ok(sec.includes(HOWTO_EN[platform]), platform);
    if (WHICH_EN[platform]) assert.ok(sec.includes(WHICH_EN[platform]), platform);
  }
  assert.equal(WHICH_EN.darwin, null);
  assert.match(WHICH_EN.win32, /Settings → System → About → System type/);
  assert.match(WHICH_EN.linux, /uname -m.*x86_64.*aarch64/);
  assert.match(HOWTO_EN.darwin, /Unzip it, move WebAiTeX\.app to Applications \(or ~\/Applications\).*Open Anyway.*Privacy & Security/);
  assert.match(HOWTO_EN.win32, /SmartScreen.*More info → Run anyway/);
  assert.match(HOWTO_EN.linux, /~\/\.local\/share\/webaitex-desktop\/app.*webaitex-desktop/);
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

test('the workflow adds the desktop section to the release notes once: on create, or by an edit when it is missing', { skip: process.platform === 'win32' }, () => {
  const sec = releaseNotesSection('0.9.1');
  const created = runAttach(null);
  assert.ok(created.calls.some((c) => c.startsWith('gh release create v0.9.1 --verify-tag')));
  assert.ok(created.notes.startsWith('Release 0.9.1: things\n'));
  assert.ok(created.notes.includes(serverNotesSection()), 'the server section too');
  assert.ok(created.notes.includes(sec));
  assert.ok(created.notes.indexOf(SERVER_HEADING) < created.notes.indexOf(NOTES_HEADING));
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

test('every release page gets the server section; one without a desktop build names the desktop version it needs', () => {
  const wf = read('.github/workflows/desktop.yml');
  const step = wf.slice(wf.indexOf('- name: Create the GitHub Release'), wf.indexOf('  build:'));
  assert.match(step, /git log -1 --format=%B HEAD > notes\.md\n\s+\{ echo; node -e "process\.stdout\.write\(require\('\.\/electron\/src\/shared\/releasefiles\.js'\)\.serverNotesSection\(\)\)"; \} >> notes\.md/);
  assert.match(step, /if \[ "\$MODE" = skip \]; then[\s\S]*The desktop app is unchanged: this version needs desktop app \[\$DESKTOP\]\(\$page\)/);
});

test('the guides: downloads from the release page, no desktop install commands; the server commands stay', () => {
  const desktopCommands = /xattr|ditto -x|Invoke-WebRequest|curl -fLO|Start-Process|osascript|pkill -x webaitex-desktop|printf '\[Desktop Entry\]/;
  for (const lang of ['en', 'zh', 'zh-Hant', 'ja', 'fr', 'de', 'ru']) {
    const doc = read(`docs/install/${lang}.md`);
    assert.doesNotMatch(doc, desktopCommands, lang);
    assert.ok(doc.includes('releases/latest'), `${lang}: the release page`);
    assert.ok(doc.includes('git pull --ff-only && scripts/install.sh'), `${lang}: the server's update command`);
  }
  for (const f of ['README.md', 'INSTALL_AGENT.md']) {
    assert.doesNotMatch(read(f), desktopCommands, f);
    assert.ok(read(f).includes('releases/latest'), f);
    assert.ok(read(f).includes('git pull --ff-only && scripts/install.sh'), f);
  }
  assert.match(read('README.md'), /docs\/install\/en\.md/);
  assert.doesNotMatch(read('README.md') + read('INSTALL_AGENT.md'), /Electron (Remote|Local)|desktop\.json|package:(local|remote)/);
});
