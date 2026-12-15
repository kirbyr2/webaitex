'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { compareVersions, createVersionTracker } = require('../src/shared/versions');
const { matches, appDialog, updateSteps, copiedDialog, aboutLines, AGENT_PROMPT } = require('../src/shared/compat');
const { releasePage, downloadUrl, serverUpdateLines } = require('../src/shared/releasefiles');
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

test('About and the notice: one window per server; a mismatch names the server and offers the download, no commands', () => {
  const vps = appDialog(en, { platform: 'darwin', arch: 'arm64', desktop: '0.2.8', server: '0.2.10', required: '0.2.9', address: 'tex.example.org' });
  assert.equal(vps.title, 'Desktop version mismatch');
  assert.equal(vps.message, 'WebAiTeX');
  assert.equal(vps.mismatch, true);
  assert.ok(vps.detail.startsWith('Desktop app: 0.2.8\nServer tex.example.org: 0.2.10\nRequired desktop app: 0.2.9\n'));
  assert.ok(vps.detail.includes('Desktop app 0.2.8 doesn’t match tex.example.org (release 0.2.10), which requires desktop app 0.2.9.'));
  assert.ok(vps.detail.includes('Download desktop app 0.2.9, which tex.example.org requires'));
  assert.equal(vps.commands, null, 'no commands for the desktop app');
  assert.doesNotMatch(vps.detail, /curl|xattr|ditto|osascript/);
  assert.ok(vps.detail.includes(en('downloadMac')));
  assert.match(en('downloadMac'), /Open Anyway/);
  assert.equal(vps.downloadUrl, downloadUrl('0.2.9', 'mac-arm64'));
  assert.ok(!vps.detail.includes(AGENT_PROMPT), 'no agent line in the notice: the guide has it');
  assert.equal(vps.guide, null, 'the app older than required: no guide button');
  assert.deepEqual(vps.actions, ['download', 'release', 'later', 'ignore']);
  assert.deepEqual(vps.buttons, ['Download', 'Open Release Page', 'Later', 'Ignore This Version']);
  assert.equal(vps.defaultId, 0);
  assert.equal(vps.cancelId, 2);
  assert.equal(vps.releaseUrl, releasePage('0.2.9'));
  // The machine's file: Intel Mac, Windows on Arm, Linux on aarch64.
  assert.equal(appDialog(en, { platform: 'darwin', arch: 'x64', desktop: '0.2.8', server: '0.2.10', required: '0.2.9' }).downloadUrl, downloadUrl('0.2.9', 'mac-x64'));
  assert.equal(appDialog(en, { platform: 'win32', arch: 'arm64', desktop: '0.2.8', server: '0.2.10', required: '0.2.9' }).downloadUrl, downloadUrl('0.2.9', 'win-arm64'));
  assert.equal(appDialog(en, { platform: 'linux', arch: 'arm64', desktop: '0.2.8', server: '0.2.10', required: '0.2.9' }).downloadUrl, downloadUrl('0.2.9', 'linux-aarch64'));
  // A server run with the app: its server update command stays (a server command), and Download for the desktop app.
  const here = appDialog(en, { platform: 'darwin', arch: 'x64', run: true, checkout: '~/src/webaitex', desktop: '0.2.8', server: '0.2.10', required: '0.2.9', address: 'localhost:9328' });
  assert.equal(here.commands, 'cd ~/src/webaitex && git pull --ff-only && scripts/install.sh');
  assert.equal(here.commands, serverUpdateLines({ platform: 'darwin', checkout: '~/src/webaitex' }).lines.join('\n'));
  assert.ok(here.detail.includes(here.commands));
  assert.ok(here.detail.includes('localhost:9328 runs with this app from ~/src/webaitex'));
  assert.equal(here.downloadUrl, downloadUrl('0.2.9', 'mac-x64'));
  assert.ok(!here.detail.includes(AGENT_PROMPT));
  // … with Update Guide…, opening the guide's This computer tab; Copy Update Commands stays first.
  assert.deepEqual(here.actions, ['copy', 'download', 'guide', 'release', 'later', 'ignore']);
  assert.equal(here.buttons[2], 'Update Guide…');
  assert.equal(here.guide, 'local');
  // The app newer than the checkout requires: only the server's command.
  const hereOld = appDialog(en, { platform: 'darwin', arch: 'arm64', run: true, checkout: '~/w', desktop: '0.3.1', server: '0.3.0', required: '0.3.0', address: 'localhost:9328' });
  assert.deepEqual(hereOld.actions, ['copy', 'guide', 'release', 'later', 'ignore']);
  assert.equal(hereOld.downloadUrl, null);
  assert.equal(hereOld.releaseUrl, releasePage(null));
  // Another server, the app newer than it requires: the server needs updating; Update Guide… opens the VPS tab, no commands, no way back.
  const old = appDialog(en, { platform: 'darwin', arch: 'arm64', kind: 'remote', desktop: '0.3.1', server: '0.3.0', required: '0.3.0', address: 'tex.example.org' });
  assert.equal(old.mismatch, true);
  assert.ok(old.detail.includes('The server at tex.example.org needs updating'));
  assert.deepEqual(old.actions, ['guide', 'later', 'ignore']);
  assert.deepEqual(old.buttons, ['Update Guide…', 'Later', 'Ignore This Version']);
  assert.deepEqual([old.guide, old.commands, old.releaseUrl], ['vps', null, null]);
  assert.ok(!old.detail.includes(AGENT_PROMPT));
  assert.equal(AGENT_PROMPT, 'Update WebAiTeX following INSTALL_AGENT.md section 9');
  // Windows: the installer's note; a server run with the app updates in WSL from PowerShell.
  const win = appDialog(en, { platform: 'win32', arch: 'x64', desktop: '0.2.8', server: '0.2.10', required: '0.2.9', address: 'tex.example.org' });
  assert.equal(win.commands, null);
  assert.ok(win.detail.includes('SmartScreen'));
  const winRun = appDialog(en, { platform: 'win32', arch: 'x64', run: true, checkout: '~/w', desktop: '0.2.8', server: '0.2.10', required: '0.2.9', address: 'localhost:9328' });
  assert.equal(winRun.shell, 'powershell');
  assert.equal(winRun.commands, "wsl.exe -e bash -lc 'cd ~/w && git pull --ff-only && scripts/install.sh'");
  assert.ok(winRun.detail.includes('PowerShell'));
  // Nothing built for this computer (32-bit Linux): only the release page.
  const arm = appDialog(en, { platform: 'linux', arch: 'ia32', desktop: '0.2.8', server: '0.2.10', required: '0.2.9', address: 'tex.example.org' });
  assert.equal(arm.commands, null);
  assert.equal(arm.downloadUrl, null);
  assert.deepEqual(arm.actions, ['release', 'later', 'ignore']);
  assert.equal(arm.cancelId, 1);
  assert.ok(arm.detail.includes(en('compatNoBuild')));
  // Matching: About with OK.
  const ok = appDialog(en, { platform: 'darwin', arch: 'arm64', desktop: '0.2.9', server: '0.2.10', required: '0.2.9', address: 'tex.example.org' });
  assert.equal(ok.mismatch, false);
  assert.equal(ok.title, 'About WebAiTeX');
  assert.deepEqual(ok.actions, ['ok']);
  assert.ok(ok.detail.includes('Matches this server.'));
  // A window on the server list: only the app's version.
  const none = appDialog(en, { platform: 'darwin', arch: 'arm64', desktop: '0.2.9', status: 'none' });
  assert.equal(none.mismatch, false);
  assert.ok(none.detail.startsWith('Desktop app: 0.2.9\nServer: No server connected'));
  assert.deepEqual(none.actions, ['ok']);
  // About Desktop App with a server: About Current Server opens that server's About page.
  const about = appDialog(en, { platform: 'darwin', arch: 'arm64', desktop: '0.2.9', server: '0.2.10', required: '0.2.9', address: 'tex.example.org', about: true });
  assert.deepEqual(about.actions, ['ok', 'server', 'check']);
  assert.equal(about.buttons[1], 'About Current Server');
  assert.equal(about.buttons[2], 'Check for Updates Now');
  assert.equal(updateSteps({ platform: 'linux', arch: 'x64', server: '0.2.10', required: '0.2.9' }).download, downloadUrl('0.2.9', 'linux-x86_64'));
  // Download opens the file in the browser.
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'shared', 'app.js'), 'utf8'), /action === 'download' && d\.downloadUrl\) shell\.openExternal\(d\.downloadUrl\)/);
});

test('after Copy Update Commands: a confirmation, with Open Terminal (the default) on macOS', () => {
  const mac = copiedDialog(en, { platform: 'darwin' });
  assert.deepEqual(mac.actions, ['terminal', 'ok']);
  assert.equal(mac.defaultId, 0);
  assert.equal(mac.message, 'Update commands copied. Paste them into Terminal and press Return.');
  assert.deepEqual(copiedDialog(en, { platform: 'win32' }).actions, ['ok']);
  assert.match(copiedDialog(en, { platform: 'win32' }).message, /PowerShell/);
  assert.deepEqual(copiedDialog(en, { platform: 'linux' }).actions, ['ok']);
});

test('matching versions: About names both, no warning', async () => {
  const { v, warnings } = tracker({ 'http://127.0.0.1:9328': { version: '0.2.8', desktopVersion: '0.2.7', passkeyHandoff: true } });
  v.setOrigin('http://127.0.0.1:9328/');
  assert.equal(v.snapshot().status, 'checking');
  assert.deepEqual(aboutLines(en, { ...v.snapshot(), address: '127.0.0.1:9328' }), ['Desktop app: 0.2.7', 'Server 127.0.0.1:9328: checking…']);
  const s = await v.settled();
  assert.equal(s.status, 'known');
  assert.equal(s.required, '0.2.7');
  assert.equal(s.passkeyHandoff, true);
  assert.deepEqual(aboutLines(en, { ...s, address: '127.0.0.1:9328' }), ['Desktop app: 0.2.7', 'Server 127.0.0.1:9328: 0.2.8']);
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
  assert.deepEqual(aboutLines(en, { ...s, address: 'down.example' }), ['Desktop app: 0.2.7', 'Server down.example: version not available']);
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
  assert.deepEqual(aboutLines(en, v.snapshot()), ['Desktop app: 0.2.7', 'Server: No server connected']);
});

test('About and the update dialog are translated in every language', () => {
  for (const lang of LANGUAGES) {
    const t = (k, vars) => translate(lang, k, vars);
    for (const status of ['known', 'checking', 'unavailable', 'none']) {
      for (const line of aboutLines(t, { desktop: '0.2.7', server: '0.2.4', status, address: 'x.example' })) assert.ok(!/\{\w+\}/.test(line), `${lang}: ${line}`);
    }
    for (const [platform, arch, run] of [['linux', 'x64', false], ['win32', 'x64', false], ['darwin', 'arm64', false], ['darwin', 'x64', true], ['win32', 'x64', true], ['linux', 'arm64', false]]) {
      const d = appDialog(t, { platform, arch, run, checkout: '~/w', desktop: '0.2.8', server: '0.2.10', required: '0.2.9', address: 'x.example' });
      assert.ok(d.detail.includes('0.2.8') && d.detail.includes('0.2.10') && d.detail.includes('0.2.9'), lang);
      assert.ok(!/\{\w+\}/.test(d.detail + d.title + d.message + d.buttons.join()), `${lang}: ${d.detail}`);
      if (lang !== 'en') assert.notEqual(d.title, en('compatMismatchTitle'), lang);
      const ok = appDialog(t, { platform, arch, desktop: '0.2.9', server: '0.2.10', required: '0.2.9', address: 'x.example' });
      assert.ok(!/\{\w+\}/.test(ok.detail + ok.title), lang);
    }
    for (const k of ['copyUpdateCommands', 'openReleasePage', 'later', 'ignoreVersion', 'updateCopied', 'updateCopiedPowerShell', 'openTerminal', 'compatOnePaste', 'compatOnePastePowerShell', 'compatNoBuild', 'download', 'downloadMac', 'downloadWin', 'downloadLinux']) assert.ok(t(k).trim() && (lang === 'en' || t(k) !== en(k)), `${lang}: ${k}`);
    for (const platform of ['darwin', 'win32', 'linux']) { const c = copiedDialog(t, { platform }); assert.ok(!/\{\w+\}/.test(c.message + c.buttons.join()), lang); }
  }
});
