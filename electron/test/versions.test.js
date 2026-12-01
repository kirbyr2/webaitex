'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { compareVersions, aboutLines, mismatchText, createVersionTracker } = require('../src/shared/versions');
const { LANGUAGES, translate } = require('../src/shared/i18n');

const en = (k, v) => translate('en', k, v);

/** A fake server per origin: { version } answers, null refuses, a function decides per call. */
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

function tracker(servers, appVersion = '0.2.5') {
  const { fetchImpl, calls } = fakeFetch(servers);
  const warnings = [];
  const changes = [];
  const v = createVersionTracker({ appVersion, fetchImpl, onChange: (s) => changes.push(s), onMismatch: (p) => warnings.push(p) });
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

test('matching versions: About names both, no warning', async () => {
  const { v, warnings } = tracker({ 'http://127.0.0.1:9328': { version: '0.2.5' } });
  v.setOrigin('http://127.0.0.1:9328/');
  assert.equal(v.snapshot().status, 'checking');
  assert.deepEqual(aboutLines(en, v.snapshot()), ['Desktop app: 0.2.5', 'Connected server: checking…']);
  const s = await v.settled();
  assert.equal(s.status, 'known');
  assert.deepEqual(aboutLines(en, s), ['Desktop app: 0.2.5', 'Connected server: 0.2.5']);
  assert.deepEqual(warnings, []);
});

test('a newer desktop app or a newer server: one warning per server and version', async () => {
  const servers = { 'https://a.example': { version: '0.2.4' }, 'https://b.example': { version: '0.2.6' } };
  const { v, warnings } = tracker(servers);
  v.setOrigin('https://a.example/');
  await v.settled();
  assert.deepEqual(warnings, [{ origin: 'https://a.example', desktop: '0.2.5', server: '0.2.4' }]);
  const text = mismatchText(en, warnings[0]);
  assert.match(text.detail, /Desktop app: 0\.2\.5\nConnected server: 0\.2\.4/);
  assert.match(text.detail, /desktop app is newer/);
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
  assert.match(mismatchText(en, warnings[1]).detail, /server is newer/);
  // Back to the first server, still 0.2.4: already shown in this session.
  v.setOrigin('https://a.example/');
  await v.settled();
  assert.equal(warnings.length, 2);
  // The first server is upgraded, to a version that still differs: a new pair.
  servers['https://a.example'] = { version: '0.2.6' };
  await v.refresh();
  assert.equal(warnings.length, 3);
  servers['https://a.example'] = { version: '0.2.5' };
  await v.refresh();
  assert.equal(warnings.length, 3);
});

test('an unavailable server: About says so, and nothing is compared until it answers', async () => {
  const servers = { 'https://down.example': null };
  const { v, warnings } = tracker(servers);
  v.setOrigin('https://down.example');
  const s = await v.settled();
  assert.equal(s.status, 'unavailable');
  assert.deepEqual(aboutLines(en, s), ['Desktop app: 0.2.5', 'Connected server: version not available']);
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
  const { v, warnings } = tracker({ 'https://old.example': () => slow, 'https://new.example': { version: '0.2.5' } });
  v.setOrigin('https://old.example');
  v.setOrigin('https://new.example');
  await v.settled();
  release({ version: '0.1.0' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(v.snapshot().server, '0.2.5');
  assert.equal(v.snapshot().origin, 'https://new.example');
  assert.deepEqual(warnings, []);
  v.setOrigin(null);
  assert.deepEqual(aboutLines(en, v.snapshot()), ['Desktop app: 0.2.5', 'Connected server: not connected']);
});

test('About and the warning are translated in every language', () => {
  for (const lang of LANGUAGES) {
    const t = (k, vars) => translate(lang, k, vars);
    for (const status of ['known', 'checking', 'unavailable', 'none']) {
      for (const line of aboutLines(t, { desktop: '0.2.5', server: '0.2.4', status })) assert.ok(!/\{\w+\}/.test(line), `${lang}: ${line}`);
    }
    for (const server of ['0.2.4', '0.2.6', 'dev']) {
      const m = mismatchText(t, { desktop: '0.2.5', server });
      assert.ok(m.detail.includes('0.2.5') && m.detail.includes(server), lang);
      assert.ok(!/\{\w+\}/.test(m.detail + m.title), lang);
    }
    assert.ok(t('continue').trim(), lang);
  }
});
