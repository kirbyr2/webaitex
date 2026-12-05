'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { compareVersions, aboutLines, createVersionTracker } = require('../src/shared/versions');
const { compatStatus, compatDialog, compatAboutLine, updateSteps } = require('../src/shared/compat');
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
  const v = createVersionTracker({ appVersion, fetchImpl, onChange: (s) => changes.push(s), onIncompatible: (p) => warnings.push(p) });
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

test('compatibility: server >= desktop, desktop >= desktopMin', () => {
  // Equal versions: the pairing a release is tested with.
  assert.equal(compatStatus({ desktop: '0.2.7', server: '0.2.7', desktopMin: '0.2.6' }).status, 'compatible');
  // A newer server: compatible while the desktop app is at least desktopMin.
  assert.equal(compatStatus({ desktop: '0.2.6', server: '0.2.9', desktopMin: '0.2.6' }).status, 'compatible');
  // A server older than the desktop app: update the server.
  assert.equal(compatStatus({ desktop: '0.2.7', server: '0.2.6', desktopMin: '0.2.6' }).status, 'server-too-old');
  // A server older than the check (no desktopMin) is older than any desktop app: update the server.
  assert.equal(compatStatus({ desktop: '0.2.7', server: '0.2.5', desktopMin: null }).status, 'server-too-old');
  assert.equal(compatStatus({ desktop: '0.2.6', server: '0.2.5' }).status, 'server-too-old');
  // The desktop app below the server's minimum: rebuild the desktop app.
  assert.equal(compatStatus({ desktop: '0.2.5', server: '0.2.7', desktopMin: '0.2.6' }).status, 'desktop-too-old');
  // Pre-releases sort before their release.
  assert.equal(compatStatus({ desktop: '0.2.6-rc.1', server: '0.2.7', desktopMin: '0.2.6' }).status, 'desktop-too-old');
  assert.equal(compatStatus({ desktop: '0.2.6', server: '0.2.6-beta', desktopMin: '0.2.6' }).status, 'server-too-old');
  // Unknown server version: nothing to say.
  assert.equal(compatStatus({ desktop: '0.2.7', server: null }).status, 'unknown');
});

test('the update dialog names the side and the commands for this computer', () => {
  const remoteDesktop = compatDialog(en, { edition: 'remote', platform: 'darwin', desktop: '0.2.5', server: '0.2.7', desktopMin: '0.2.6' });
  assert.equal(remoteDesktop.side, 'desktop');
  assert.match(remoteDesktop.commands, /webaitex-remote\/src && git pull --ff-only && cd electron && npm ci && npm run package:remote/);
  assert.match(remoteDesktop.detail, /Desktop app: 0\.2\.5\nConnected server: 0\.2\.7/);
  assert.match(remoteDesktop.detail, /Quit this app first/);
  const remoteServer = compatDialog(en, { edition: 'remote', platform: 'linux', desktop: '0.2.7', server: '0.2.5', desktopMin: null, checkout: '/home/u/.local/share/webaitex' });
  assert.equal(remoteServer.side, 'server');
  assert.equal(remoteServer.commands, 'cd /home/u/.local/share/webaitex && git pull --ff-only && scripts/install.sh --service');
  assert.match(compatDialog(en, { edition: 'remote', platform: 'linux', desktop: '0.2.7', server: '0.2.5' }).commands, /<server checkout>/);
  const local = compatDialog(en, { edition: 'local', platform: 'win32', desktop: '0.2.5', server: '0.2.7', desktopMin: '0.2.6', checkout: '/home/mei/webaitex' });
  assert.match(local.commands, /^cd \/home\/mei\/webaitex && git pull --ff-only && scripts\/install\.sh\ncd electron && npm ci && npm run package:local$/);
  assert.match(local.detail, /WSL/);
  assert.equal(compatDialog(en, { edition: 'local', platform: 'linux', desktop: '0.2.7', server: '0.2.7', desktopMin: '0.2.6' }), null, 'compatible: no dialog');
  assert.equal(updateSteps({ edition: 'remote', platform: 'win32', side: 'desktop' }).commands[0].startsWith('cd %LOCALAPPDATA%\\WebAiTeX\\src'), true);
  assert.equal(compatAboutLine(en, { desktop: '0.2.7', server: '0.2.7', desktopMin: '0.2.6' }), 'Compatible with this server.');
  assert.equal(compatAboutLine(en, { desktop: '0.2.7', server: '0.2.6', desktopMin: '0.2.6' }), 'This desktop app needs a server at least as new as itself: 0.2.7 or newer.');
  assert.match(remoteServer.detail, /needs a server at least as new as itself: 0\.2\.7 or newer/);
});

test('compatible versions: About names both, no warning', async () => {
  const { v, warnings } = tracker({ 'http://127.0.0.1:9328': { version: '0.2.7', desktopMin: '0.2.6', passkeyHandoff: true, desktopFeatures: [{ label: 'x', since: '0.2.7' }] } });
  v.setOrigin('http://127.0.0.1:9328/');
  assert.equal(v.snapshot().status, 'checking');
  assert.deepEqual(aboutLines(en, v.snapshot()), ['Desktop app: 0.2.7', 'Connected server: checking…']);
  const s = await v.settled();
  assert.equal(s.status, 'known');
  assert.equal(s.desktopMin, '0.2.6');
  assert.equal(s.passkeyHandoff, true);
  assert.deepEqual(s.features, [{ label: 'x', since: '0.2.7' }]);
  assert.deepEqual(aboutLines(en, s), ['Desktop app: 0.2.7', 'Connected server: 0.2.7']);
  assert.deepEqual(warnings, []);
});

test('an incompatible pair: one warning per server and version pair', async () => {
  const servers = { 'https://a.example': { version: '0.2.5' }, 'https://b.example': { version: '0.2.9', desktopMin: '0.2.8' } };
  const { v, warnings } = tracker(servers);
  v.setOrigin('https://a.example/');
  await v.settled();
  assert.deepEqual(warnings, [{ origin: 'https://a.example', desktop: '0.2.7', server: '0.2.5', desktopMin: null }]);
  // Signing in, another repository, a reload or a reconnect to the same version: no repeat.
  await v.refresh();
  await v.refresh();
  v.unavailable();
  assert.equal(v.snapshot().status, 'unavailable');
  await v.refresh();
  assert.equal(warnings.length, 1);
  // Another server: the old version is forgotten at once, then compared again.
  v.setOrigin('https://b.example/');
  assert.equal(v.snapshot().server, null);
  assert.equal(v.snapshot().status, 'checking');
  await v.settled();
  assert.equal(warnings.length, 2);
  assert.equal(warnings[1].desktopMin, '0.2.8');
  // Back to the first server, still 0.2.5: already shown in this session.
  v.setOrigin('https://a.example/');
  await v.settled();
  assert.equal(warnings.length, 2);
  // Upgraded to a compatible version (at least the desktop app's): nothing.
  servers['https://a.example'] = { version: '0.2.7', desktopMin: '0.2.6' };
  await v.refresh();
  assert.equal(warnings.length, 2);
});

test('an unavailable server: About says so, and nothing is compared until it answers', async () => {
  const servers = { 'https://down.example': null };
  const { v, warnings } = tracker(servers);
  v.setOrigin('https://down.example');
  const s = await v.settled();
  assert.equal(s.status, 'unavailable');
  assert.deepEqual(aboutLines(en, s), ['Desktop app: 0.2.7', 'Connected server: version not available']);
  assert.deepEqual(warnings, []);
  servers['https://down.example'] = { version: '0.2.3' };
  await v.refresh();
  assert.equal(warnings.length, 1);
  // A reply without a version is not a version.
  servers['https://down.example'] = { mode: 'auth' };
  assert.equal((await v.refresh()).status, 'unavailable');
});

test('switching servers ignores the old server’s late answer', async () => {
  let release;
  const slow = new Promise((r) => { release = r; });
  const { v, warnings } = tracker({ 'https://old.example': () => slow, 'https://new.example': { version: '0.2.7' } });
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
    for (const [edition, platform] of [['local', 'linux'], ['local', 'win32'], ['remote', 'darwin'], ['remote', 'win32']]) {
      for (const [desktop, server, desktopMin] of [['0.2.5', '0.2.7', '0.2.6'], ['0.2.7', '0.2.5', null]]) {
        const d = compatDialog(t, { edition, platform, desktop, server, desktopMin });
        assert.ok(d.detail.includes(desktop) && d.detail.includes(server), lang);
        assert.ok(!/\{\w+\}/.test(d.detail + d.title), `${lang}: ${d.detail}`);
      }
    }
    for (const k of ['copyCommands', 'openGuide', 'later']) assert.ok(t(k).trim(), lang);
  }
});
