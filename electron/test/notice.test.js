// The version notice (notice.js) with the real version tracker (versions.js)
// against fake servers, and fake app events: when it opens by itself, Later,
// Ignore This Version, one window for all windows and About.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createVersionTracker } = require('../src/shared/versions');
const { createNotice } = require('../src/shared/notice');

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 5; i++) await tick(); };

/**
 * An app: a server per origin ({ version, desktopVersion }, changeable), a
 * window that is visible or not, and the windows the notice opened.
 */
function harness({ desktop = '0.3.0', servers = { 'https://a.example': { version: '0.3.1', desktopVersion: '0.3.1' } }, edition = 'remote' } = {}) {
  const shown = []; // { kind, state, answer(action) }
  let fronts = 0;
  let visible = true;
  const ignored = {}; // origin (Remote) or 'local' -> required version
  const versions = createVersionTracker({
    appVersion: desktop,
    fetchImpl: async (url) => {
      const s = servers[new URL(url).origin];
      if (!s) throw new Error('refused');
      return { ok: true, json: async () => ({ ...s }) };
    },
    onChecked: (state) => notice.checked(state),
  });
  const key = (state) => (edition === 'remote' ? state.origin : 'local');
  const notice = createNotice({
    present: (state, kind) => new Promise((resolve) => shown.push({ kind, state, answer: resolve })),
    front: () => { fronts += 1; },
    canShow: () => visible,
    isIgnored: (state) => ignored[key(state)] === state.required,
    ignore: (state) => { ignored[key(state)] = state.required; },
    refresh: () => versions.refresh(),
  });
  return {
    versions, notice, shown, servers, ignored,
    get fronts() { return fronts; },
    /** Launch: the first window connects (its page loads and asks for the version). */
    async launch(origin = 'https://a.example') { notice.trigger(); versions.setOrigin(origin); await settle(); },
    /** A page loads in a window (did-finish-load): the version is asked for again; no event. */
    async pageLoad() { versions.refresh(); await settle(); },
    /** The window is closed into the background, then the Dock icon shows it again. */
    async hide() { visible = false; },
    async returnFromBackground() { visible = true; notice.trigger(); await settle(); },
    async answer(action) { shown.at(-1).answer(action); await settle(); },
  };
}

test('the notice shows at launch, once, while the versions do not match', async () => {
  const h = harness();
  await h.launch();
  assert.equal(h.shown.length, 1);
  assert.equal(h.shown[0].kind, 'notice');
  assert.equal(h.shown[0].state.required, '0.3.1');
  // Reloads, focus and reconnects are no events: no second notice.
  await h.answer('later');
  await h.pageLoad();
  await h.pageLoad();
  assert.equal(h.shown.length, 1);
});

test('matching versions: no notice at launch or later', async () => {
  const h = harness({ desktop: '0.3.1' });
  await h.launch();
  await h.hide();
  await h.returnFromBackground();
  assert.equal(h.shown.length, 0);
});

test('Later: it shows again when the app comes back from the background', async () => {
  const h = harness();
  await h.launch();
  await h.answer('later');
  await h.hide();
  await h.pageLoad(); // hidden: nothing
  assert.equal(h.shown.length, 1);
  await h.returnFromBackground();
  assert.equal(h.shown.length, 2);
  assert.equal(h.shown[1].kind, 'notice');
});

test('a hidden app shows the notice when a window is shown again, not before', async () => {
  const h = harness();
  await h.hide();
  await h.launch();
  assert.equal(h.shown.length, 0);
  await h.returnFromBackground();
  assert.equal(h.shown.length, 1);
});

test('a server version change while the app runs shows it again (and a newly mismatching one)', async () => {
  const h = harness({ desktop: '0.3.1' });
  await h.launch();
  assert.equal(h.shown.length, 0, 'matches at first');
  // The server is upgraded: it now requires another desktop version.
  h.servers['https://a.example'] = { version: '0.3.2', desktopVersion: '0.3.2' };
  await h.pageLoad();
  assert.equal(h.shown.length, 1, 'newly mismatching');
  await h.answer('later');
  // Upgraded again, still not matching.
  h.servers['https://a.example'] = { version: '0.3.3', desktopVersion: '0.3.3' };
  await h.pageLoad();
  assert.equal(h.shown.length, 2, 'still mismatching, another version');
});

test('Ignore This Version stops it until the required version changes; per server for Remote', async () => {
  const h = harness({ servers: { 'https://a.example': { version: '0.3.1', desktopVersion: '0.3.1' }, 'https://b.example': { version: '0.3.1', desktopVersion: '0.3.1' } } });
  await h.launch();
  await h.answer('ignore');
  assert.deepEqual(h.ignored, { 'https://a.example': '0.3.1' });
  await h.hide();
  await h.returnFromBackground();
  h.servers['https://a.example'] = { version: '0.3.1-fix', desktopVersion: '0.3.1' }; // a server-only release: the same requirement
  await h.pageLoad();
  assert.equal(h.shown.length, 1, 'ignored');
  // Change Server Address: another server, not ignored there.
  h.notice.trigger();
  h.versions.setOrigin('https://b.example');
  await settle();
  assert.equal(h.shown.length, 2, 'another server');
  await h.answer('later');
  // Back to the first server, which now requires another version: reminders resume.
  h.servers['https://a.example'] = { version: '0.3.2', desktopVersion: '0.3.2' };
  h.notice.trigger();
  h.versions.setOrigin('https://a.example');
  await settle();
  assert.equal(h.shown.length, 3);
  assert.equal(h.shown[2].state.required, '0.3.2');
});

test('Ignore for Electron Local: one setting for the app', async () => {
  const h = harness({ edition: 'local' });
  await h.launch();
  await h.answer('ignore');
  assert.deepEqual(h.ignored, { local: '0.3.1' });
  await h.hide();
  await h.returnFromBackground();
  assert.equal(h.shown.length, 1);
});

test('two windows: one notice; another event while it is open brings it to the front', async () => {
  const h = harness();
  await h.launch();
  // A second window loads its page, and the app comes back from the background meanwhile.
  await h.pageLoad();
  await h.returnFromBackground();
  assert.equal(h.shown.length, 1);
  assert.ok(h.fronts >= 1, 'brought to the front');
  await h.answer('copy');
  assert.equal(h.notice.open, false);
});

test('About is the same window: with the mismatch and its buttons even when ignored, never a second copy', async () => {
  const h = harness();
  await h.launch();
  await h.answer('ignore');
  const about = h.notice.about(h.versions.snapshot());
  assert.equal(h.shown.length, 2);
  assert.equal(h.shown[1].kind, 'about');
  assert.equal(h.shown[1].state.required, '0.3.1', 'the mismatch is shown even though ignored');
  // About again, or an event, while it is open: brought to the front, not opened again.
  h.notice.about(h.versions.snapshot());
  await h.returnFromBackground();
  assert.equal(h.shown.length, 2);
  assert.equal(h.fronts, 1);
  await h.answer('ok');
  assert.equal(await about, 'ok');
  // While the notice itself is open, About brings it to the front too.
  h.servers['https://a.example'] = { version: '0.3.2', desktopVersion: '0.3.2' };
  await h.pageLoad();
  assert.equal(h.shown.length, 3);
  h.notice.about(h.versions.snapshot());
  assert.equal(h.shown.length, 3);
  assert.equal(h.fronts, 2);
});
