'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { compareVersions, aboutLines, createVersionTracker } = require('../src/shared/versions');
const { matches, appDialog, updateSteps, copiedDialog, GUIDE_URL } = require('../src/shared/compat');
const { releasePage, macZipName, releaseBase, REMOTE_APP, LOCAL_APP } = require('../src/shared/releasefiles');
const { LANGUAGES, translate } = require('../src/shared/i18n');

const en = (k, v) => translate('en', k, v);

/** A fake server per origin: an /api/auth body answers, null refuses, a function decides per call. */
function fakeFetch(servers) {
  const calls = [];
  const fetchImpl = async (url) => {
    const u = new URL(url);
    calls.push(u.href);
    assert.equal(u.pathname, '/api/auth');
    let s = servers[u.origin];
    if (typeof s === 'function') s = await s();
    if (!s) throw new Error('net::ERR_CONNECTION_REFUSED');
    return { ok: true, json: async () => s };
  };
  return { fetchImpl, calls };
}

function tracker(servers, appVersion = '0.2.7') {
  const { fetchImpl, calls } = fakeFetch(servers);
  const warnings = [];
  const changes = [];
  const v = createVersionTracker({ appVersion, fetchImpl, onChange: (s) => changes.push(s), onChecked: (s) => { if (!matches(s)) warnings.push({ origin: s.origin, desktop: s.desktop, server: s.server, required: s.required }); } });
  return { v, calls, warnings, changes };
}

test('versions compare numerically, pre-releases first', () => {
  assert.equal(compareVersions('0.2.5', '0.2.4'), 1);
  assert.equal(compareVersions('0.2.10', '0.2.9'), 1);
  assert.equal(compareVersions('0.2.4', '0.3.0'), -1);
  assert.equal(compareVersions('v1.0.0', '1.0'), 0);
  assert.equal(compareVersions('1.0.0-beta', '1.0.0'), -1);
  assert.equal(compareVersions('1.0.0', '1.0.0-rc.1'), 1);
  assert.equal(compareVersions('dev', '1.0.0'), null);
});

test('one comparison: the installed desktop is exactly the server\'s required version', () => {
  // Equal backend and desktop versions.
  assert.equal(matches({ desktop: '0.2.10', required: '0.2.10' }), true);
  // Backend 0.2.10 changed only the backend: it keeps requiring 0.2.9; older and newer desktops both mismatch.
  assert.equal(matches({ desktop: '0.2.9', required: '0.2.9' }), true);
  assert.equal(matches({ desktop: '0.2.8', required: '0.2.9' }), false);
  assert.equal(matches({ desktop: '0.2.11', required: '0.2.9' }), false);
  assert.equal(matches({ desktop: '0.2.10', required: '0.2.9' }), false);
});

test('About and the notice: one window; a mismatch gives one sentence and one fix, building the desktop app from the server\'s release', () => {
  const remote = appDialog(en, { edition: 'remote', platform: 'darwin', appName: 'WebAiTeX Remote', desktop: '0.2.8', server: '0.2.10', required: '0.2.9' });
  assert.equal(remote.title, 'Desktop version mismatch');
  assert.equal(remote.message, 'WebAiTeX Remote');
  assert.equal(remote.mismatch, true);
  assert.deepEqual(remote.detail.split('\n').slice(0, 4), ['Desktop app: 0.2.8', 'Connected server: 0.2.10', 'Required desktop app: 0.2.9', 'Desktop app 0.2.8 doesn’t match this server (0.2.10), which requires desktop app 0.2.9.']);
  assert.deepEqual(remote.buttons, ['Copy Update Commands', 'Open Update Guide', 'Later', 'Ignore This Version']);
  assert.deepEqual(remote.actions, ['copy', 'guide', 'later', 'ignore']);
  assert.equal(remote.defaultId, 0, 'Copy Update Commands is the default');
  assert.equal(remote.onePaste, false, 'built from source: no one-paste commands');
  assert.match(remote.detail, /Quit this app first, then run:/);
  assert.doesNotMatch(remote.detail, /xattr/);
  assert.equal(remote.actions[remote.cancelId], 'later');
  assert.equal(remote.commands, 'cd ~/.local/share/webaitex-remote/src && git fetch --tags && git checkout --detach v0.2.10 && cd electron && npm ci && npm run package:remote');
  assert.match(remote.detail, /release v0\.2\.10, which is desktop app 0\.2\.9:/);
  assert.match(remote.detail, /INSTALL_AGENT\.md step 6D/);
  // A newer desktop: the same single fix (no older/newer wording).
  const newer = appDialog(en, { edition: 'remote', platform: 'win32', desktop: '0.2.11', server: '0.2.10', required: '0.2.9' });
  assert.equal(newer.commands, 'cd %LOCALAPPDATA%\\WebAiTeX\\src && git fetch --tags && git checkout --detach v0.2.10 && cd electron && npm ci && npm run package:remote');
  assert.doesNotMatch(newer.detail, /older|newer/i);
  // Electron Local: update the checkout that runs its server, build from it and install it.
  // On macOS one paste quits it, builds, installs and opens it again.
  const local = appDialog(en, { edition: 'local', platform: 'darwin', desktop: '0.2.8', server: '0.2.10', required: '0.2.9', checkout: '/Users/mei/webaitex' });
  assert.deepEqual(local.commands.split('\n'), [
    `pgrep -qf '[W]ebAiTeX.app/Contents/MacOS/' && osascript -e 'quit app "WebAiTeX"'; while pgrep -qf '[W]ebAiTeX.app/Contents/MacOS/'; do sleep 1; done`,
    'cd /Users/mei/webaitex && git pull --ff-only && scripts/install.sh',
    'cd electron && npm ci && npm run package:local',
    'rm -rf ~/Applications/"WebAiTeX.app" && mkdir -p ~/Applications && ditto "out/WebAiTeX-darwin-$(node -p process.arch)/WebAiTeX.app" ~/Applications/"WebAiTeX.app"',
    'open ~/Applications/"WebAiTeX.app"',
  ]);
  assert.match(local.detail, /Update the checkout that runs the server, then build and install the desktop app from it \(release 0\.2\.10, desktop app 0\.2\.9\)/);
  assert.match(local.detail, /Click Copy Update Commands, paste them into Terminal and press Return: the app quits, updates and opens again\./);
  assert.doesNotMatch(local.detail, /Quit this app first|open the app again|xattr/);
  assert.equal(local.onePaste, true);
  assert.deepEqual(local.actions, ['copy', 'guide', 'later', 'ignore'], 'Local keeps Open Update Guide');
  const win = appDialog(en, { edition: 'local', platform: 'win32', desktop: '0.2.8', server: '0.2.10', required: '0.2.9' });
  assert.match(win.detail, /Windows-side clone/);
  assert.match(win.detail, /INSTALL_AGENT\.md step 6D/);
  assert.match(win.detail, /Quit this app first/);
  assert.equal(win.onePaste, false);
  assert.doesNotMatch(win.commands, /osascript|open ~/);
  const linux = updateSteps({ edition: 'local', platform: 'linux', server: '0.2.10' }).commands;
  assert.equal(linux[0], 'cd <checkout> && git pull --ff-only && scripts/install.sh');
  assert.equal(linux[1], 'cd electron && npm ci && npm run package:local');
  assert.match(linux[2], /cp -a "out\/WebAiTeX-linux-\$\(node -p process\.arch\)" ~\/\.local\/share\/webaitex-desktop\/app/);
  assert.equal(linux.length, 3, 'no quit or open line on Linux');
  const linuxDialog = appDialog(en, { edition: 'local', platform: 'linux', desktop: '0.2.8', server: '0.2.10', required: '0.2.9' });
  assert.match(linuxDialog.detail, /Quit this app first[\s\S]*open the app again/);
  assert.deepEqual(linuxDialog.actions, ['copy', 'guide', 'later', 'ignore']);
  // A match: About as before, the description and copyright with OK.
  const ok = appDialog(en, { edition: 'local', platform: 'linux', desktop: '0.2.9', server: '0.2.10', required: '0.2.9' });
  assert.equal(ok.mismatch, false);
  assert.equal(ok.title, 'About WebAiTeX');
  assert.deepEqual(ok.buttons, ['OK']);
  assert.equal(ok.detail, 'Desktop app: 0.2.9\nConnected server: 0.2.10\nRequired desktop app: 0.2.9\nMatches this server.\n\nA PDF-first LaTeX workbench.\n© 2026 kirbyr2 · MIT License');
  // No server answer yet: About without the comparison.
  assert.equal(appDialog(en, { edition: 'remote', platform: 'linux', desktop: '0.2.9', status: 'unavailable' }).detail.split('\n').slice(0, 3).join('\n'), 'Desktop app: 0.2.9\nConnected server: version not available\n');
});

test('an Apple Silicon Mac downloads Electron Remote from the GitHub Release; Local builds from its checkout there too; Intel Macs build Remote', () => {
  const remote = appDialog(en, { edition: 'remote', platform: 'darwin', arch: 'arm64', desktop: '0.2.8', server: '0.2.10', required: '0.2.9' });
  const rl = remote.commands.split('\n');
  assert.equal(rl[0], `pgrep -qf '[W]ebAiTeX Remote.app/Contents/MacOS/' && osascript -e 'quit app "${REMOTE_APP}"'; while pgrep -qf '[W]ebAiTeX Remote.app/Contents/MacOS/'; do sleep 1; done`, 'quits first');
  assert.equal(rl.at(-1), `open ~/Applications/"${REMOTE_APP}.app"`, 'opens it again last');
  assert.match(remote.commands, /^v=0\.2\.9; base=https:\/\/github\.com\/kirbyr2\/webaitex\/releases\/download\/v\$v$/m);
  assert.match(remote.commands, /curl -fLO "\$base\/WebAiTeX-Remote-\$v-mac-arm64\.zip"/);
  assert.match(remote.commands, /rm -rf ~\/Applications\/"WebAiTeX Remote\.app" && ditto -x -k "WebAiTeX-Remote-\$v-mac-arm64\.zip" ~\/Applications/);
  assert.doesNotMatch(remote.commands, /Local|npm|git /);
  assert.match(remote.detail, /download desktop app 0\.2\.9/i);
  assert.match(remote.detail, /Click Copy Update Commands, paste them into Terminal and press Return: the app quits, updates and opens again\./);
  assert.doesNotMatch(remote.detail, /6D|Quit this app first|open the app again/);
  // Open Release Page (the required version's release) in place of Open Update Guide; the browser-download line.
  assert.deepEqual(remote.buttons, ['Copy Update Commands', 'Open Release Page', 'Later', 'Ignore This Version']);
  assert.deepEqual(remote.actions, ['copy', 'release', 'later', 'ignore']);
  assert.equal(remote.releaseUrl, 'https://github.com/kirbyr2/webaitex/releases/tag/v0.2.9');
  assert.equal(remote.releaseUrl, releasePage('0.2.9'));
  assert.equal(`${releaseBase('0.2.9')}/${macZipName('0.2.9')}`, 'https://github.com/kirbyr2/webaitex/releases/download/v0.2.9/WebAiTeX-Remote-0.2.9-mac-arm64.zip');
  assert.ok(remote.detail.includes('Downloaded with a browser instead? Unzip it, move it to ~/Applications, then run xattr -cr ~/Applications/"WebAiTeX Remote.app" before opening it.'));
  assert.ok(remote.detail.indexOf('xattr') > remote.detail.indexOf(rl.at(-1)), 'after the commands');
  assert.equal(remote.onePaste, true);
  // Local on Apple Silicon: no download; update the checkout, build and install (ditto).
  const local = appDialog(en, { edition: 'local', platform: 'darwin', arch: 'arm64', desktop: '0.2.8', server: '0.2.10', required: '0.2.9', checkout: '/Users/mei/webaitex' });
  const lines = local.commands.split('\n');
  assert.match(lines[0], /osascript -e 'quit app "WebAiTeX"'/);
  assert.equal(lines[1], 'cd /Users/mei/webaitex && git pull --ff-only && scripts/install.sh');
  assert.equal(lines[2], 'cd electron && npm ci && npm run package:local');
  assert.equal(lines[4], 'open ~/Applications/"WebAiTeX.app"');
  assert.match(lines[3], /ditto "out\/WebAiTeX-darwin-\$\(node -p process\.arch\)\/WebAiTeX\.app" ~\/Applications\/"WebAiTeX\.app"/);
  assert.doesNotMatch(local.commands, /curl|mac-arm64\.zip|Remote/);
  assert.doesNotMatch(local.detail, /GitHub Releases|xattr/);
  assert.equal(local.releaseUrl, null);
  assert.deepEqual(local.buttons, ['Copy Update Commands', 'Open Update Guide', 'Later', 'Ignore This Version']);
  // Intel Macs (and an x64 app under Rosetta) keep the build commands, the guide and today's text.
  const intel = appDialog(en, { edition: 'remote', platform: 'darwin', arch: 'x64', desktop: '0.2.8', server: '0.2.10', required: '0.2.9' });
  assert.match(intel.commands, /npm run package:remote/);
  assert.doesNotMatch(intel.commands, /osascript|open ~/);
  assert.deepEqual(intel.actions, ['copy', 'guide', 'later', 'ignore']);
  assert.doesNotMatch(intel.detail, /xattr|Click Copy Update Commands/);
  assert.equal(intel.onePaste, false);
  assert.match(appDialog(en, { edition: 'local', platform: 'linux', arch: 'arm64', desktop: '0.2.8', server: '0.2.10', required: '0.2.9' }).commands, /npm run package:local/);
});

test('after Copy Update Commands: a confirmation, with Open Terminal (the default) only for the one-paste macOS commands', () => {
  const mac = copiedDialog(en, { onePaste: true });
  assert.equal(mac.message, 'Update commands copied. Paste them into Terminal and press Return.');
  assert.deepEqual(mac.buttons, ['Open Terminal', 'OK']);
  assert.deepEqual(mac.actions, ['terminal', 'ok']);
  assert.equal(mac.defaultId, 0);
  const other = copiedDialog(en, { onePaste: false });
  assert.deepEqual(other.buttons, ['OK']);
  assert.deepEqual(other.actions, ['ok']);
  // Which dialog gets which: only the macOS installs (Remote's download on arm64, Local's build).
  const d = (edition, platform, arch) => appDialog(en, { edition, platform, arch, desktop: '0.2.8', server: '0.2.10', required: '0.2.9' });
  assert.deepEqual(copiedDialog(en, d('remote', 'darwin', 'arm64')).actions, ['terminal', 'ok']);
  assert.deepEqual(copiedDialog(en, d('local', 'darwin', 'x64')).actions, ['terminal', 'ok']);
  for (const [e, p, a] of [['remote', 'darwin', 'x64'], ['remote', 'linux', 'x64'], ['local', 'linux', 'x64'], ['local', 'win32', 'x64'], ['remote', 'win32', 'x64']]) assert.deepEqual(copiedDialog(en, d(e, p, a)).actions, ['ok'], `${e} ${p} ${a}`);
  // The shell copies, confirms, opens Terminal or the release page.
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'shared', 'app.js'), 'utf8');
  assert.match(appSrc, /clipboard\.writeText\(d\.commands\);[\s\S]{0,300}copiedDialog\(t, \{ onePaste: d\.onePaste \}\)[\s\S]{0,400}execFile\('open', \['-a', 'Terminal'\]/);
  assert.match(appSrc, /action === 'release' && d\.releaseUrl\) shell\.openExternal\(d\.releaseUrl\)/);
  assert.match(appSrc, /action === 'guide'\) shell\.openExternal\(GUIDE_URL\)/);
  assert.ok(GUIDE_URL.includes('INSTALL_AGENT.md'));
  assert.equal(LOCAL_APP, 'WebAiTeX');
});

test('matching versions: About names both, no warning', async () => {
  const { v, warnings } = tracker({ 'http://127.0.0.1:9328': { version: '0.2.8', desktopVersion: '0.2.7', passkeyHandoff: true } });
  v.setOrigin('http://127.0.0.1:9328/');
  assert.equal(v.snapshot().status, 'checking');
  assert.deepEqual(aboutLines(en, v.snapshot()), ['Desktop app: 0.2.7', 'Connected server: checking…']);
  const s = await v.settled();
  assert.equal(s.status, 'known');
  assert.equal(s.required, '0.2.7');
  assert.equal(s.passkeyHandoff, true);
  assert.deepEqual(aboutLines(en, s), ['Desktop app: 0.2.7', 'Connected server: 0.2.8']);
  assert.deepEqual(warnings, []);
});

test('a mismatch is reported by each check; a match is not', async () => {
  const servers = { 'https://a.example': { version: '0.2.5', desktopVersion: '0.2.5' }, 'https://b.example': { version: '0.2.9', desktopVersion: '0.2.8' } };
  const { v, warnings } = tracker(servers);
  v.setOrigin('https://a.example/');
  await v.settled();
  assert.deepEqual(warnings, [{ origin: 'https://a.example', desktop: '0.2.7', server: '0.2.5', required: '0.2.5' }]);
  // A reconnect checks again (the app shows its notice once per launch).
  v.unavailable();
  assert.equal(v.snapshot().status, 'unavailable');
  await v.refresh();
  assert.equal(warnings.length, 2);
  // Another server: the old version is forgotten at once, then compared again.
  v.setOrigin('https://b.example/');
  assert.equal(v.snapshot().server, null);
  assert.equal(v.snapshot().status, 'checking');
  await v.settled();
  assert.equal(warnings.length, 3);
  assert.equal(warnings[2].required, '0.2.8');
  // A server requiring this desktop version: nothing.
  servers['https://b.example'] = { version: '0.2.9', desktopVersion: '0.2.7' };
  await v.refresh();
  assert.equal(warnings.length, 3);
});

test('an unavailable server: About says so, and nothing is compared until it answers', async () => {
  const servers = { 'https://down.example': null };
  const { v, warnings } = tracker(servers);
  v.setOrigin('https://down.example');
  const s = await v.settled();
  assert.equal(s.status, 'unavailable');
  assert.deepEqual(aboutLines(en, s), ['Desktop app: 0.2.7', 'Connected server: version not available']);
  assert.deepEqual(warnings, []);
  servers['https://down.example'] = { version: '0.2.3', desktopVersion: '0.2.3' };
  await v.refresh();
  assert.equal(warnings.length, 1);
  // A reply without a version is not a version.
  servers['https://down.example'] = { mode: 'auth' };
  assert.equal((await v.refresh()).status, 'unavailable');
});

test('switching servers ignores the old server’s late answer', async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  const { v, warnings } = tracker({ 'https://old.example': () => slow, 'https://new.example': { version: '0.2.7', desktopVersion: '0.2.7' } });
  v.setOrigin('https://old.example');
  v.setOrigin('https://new.example');
  await v.settled();
  release({ version: '0.1.0' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(v.snapshot().server, '0.2.7');
  assert.equal(v.snapshot().origin, 'https://new.example');
  assert.deepEqual(warnings, []);
  v.setOrigin(null);
  assert.deepEqual(aboutLines(en, v.snapshot()), ['Desktop app: 0.2.7', 'Connected server: not connected']);
});

test('About and the update dialog are translated in every language', () => {
  for (const lang of LANGUAGES) {
    const t = (k, vars) => translate(lang, k, vars);
    for (const status of ['known', 'checking', 'unavailable', 'none']) {
      for (const line of aboutLines(t, { desktop: '0.2.7', server: '0.2.4', status })) assert.ok(!/\{\w+\}/.test(line), `${lang}: ${line}`);
    }
    for (const [edition, platform, arch] of [['local', 'linux'], ['local', 'win32'], ['remote', 'darwin'], ['remote', 'win32'], ['local', 'darwin', 'arm64'], ['remote', 'darwin', 'arm64']]) {
      const d = appDialog(t, { edition, platform, arch, desktop: '0.2.8', server: '0.2.10', required: '0.2.9' });
      assert.ok(d.detail.includes('0.2.8') && d.detail.includes('0.2.10') && d.detail.includes('0.2.9'), lang);
      assert.ok(!/\{\w+\}/.test(d.detail + d.title + d.message + d.buttons.join()), `${lang}: ${d.detail}`);
      if (lang !== 'en') assert.notEqual(d.title, en('compatMismatchTitle'), lang);
      const ok = appDialog(t, { edition, platform, arch, desktop: '0.2.9', server: '0.2.10', required: '0.2.9' });
      assert.ok(!/\{\w+\}/.test(ok.detail + ok.title), lang);
    }
    for (const k of ['copyUpdateCommands', 'openGuide', 'openReleasePage', 'later', 'ignoreVersion', 'updateCopied', 'openTerminal', 'compatOnePaste']) assert.ok(t(k).trim() && (lang === 'en' || t(k) !== en(k)), `${lang}: ${k}`);
    const xattr = t('compatBrowserDownload', { command: 'XATTR' });
    assert.ok(xattr.includes('XATTR') && xattr.includes('~/Applications') && !/\{\w+\}/.test(xattr), lang);
    for (const onePaste of [true, false]) { const c = copiedDialog(t, { onePaste }); assert.ok(!/\{\w+\}/.test(c.message + c.buttons.join()), lang); }
    if (lang !== 'en') assert.notEqual(t('ignoreVersion'), en('ignoreVersion'), lang);
  }
});
