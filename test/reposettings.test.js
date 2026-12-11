// Repository settings (update24): <repo>/.webaitex-local/settings.json has the
// format of the global config.json, limited to the per-repository keys, and is
// merged on top of it when read; Follow global deletes one key; a PDF's own
// trim wins over the merged default. Everything lives in temporary directories.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-reposettings-'));
process.env.WEBAITEX_CONFIG_DIR = path.join(tmp, 'config');
fs.mkdirSync(process.env.WEBAITEX_CONFIG_DIR);
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const { mergeSettings, overridePaths, hasOverride, withoutOverride, pageOverrides, REPO_SETTING_KEYS } = await import('../shared/reposettings.js');
const { cleanRepoSettings, changeRepoSettings } = await import('../server/reposettings.js');
const { CLI_ONLY_SETTINGS, EDITABLE_SETTINGS } = await import('../server/settings.js');
const { saveConfig } = await import('../server/config.js');
const { RepoContext } = await import('../server/repos.js');
const { marginsWithDefault } = await import('../web/pdf/trim.js');
const { trimDefaultOf } = await import('../web/prefs.js');
const { setState, getState } = await import('../web/store.js');

function newRepo(name) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q', dir]);
  return dir;
}
const file = (repo) => path.join(repo, '.webaitex-local', 'settings.json');
const read = (repo) => JSON.parse(fs.readFileSync(file(repo), 'utf8'));

test('merge: plain objects key by key; arrays, activityIcons and other values as a whole; a missing key follows global', () => {
  const global = {
    autoBuild: true, reviewMode: 'direct', activityIcons: ['files', 'codex', 'git'], trustedProxies: ['127.0.0.1'],
    readerDefaults: { pdfZoom: 'fit-width', wordWrap: true, mdZoom: 1 }, editorDefaults: { fontSize: 14, tabWidth: 4 },
  };
  const own = { autoBuild: false, activityIcons: ['claude'], readerDefaults: { pdfZoom: 'fit-page' } };
  const m = mergeSettings(global, own);
  assert.equal(m.autoBuild, false);
  assert.equal(m.reviewMode, 'direct', 'missing: follows global');
  assert.deepEqual(m.activityIcons, ['claude'], 'activityIcons replaces as a whole');
  assert.deepEqual(m.readerDefaults, { pdfZoom: 'fit-page', wordWrap: true, mdZoom: 1 }, 'the other fields still follow global');
  assert.deepEqual(m.editorDefaults, global.editorDefaults);
  assert.deepEqual(mergeSettings({ a: [1, 2, 3] }, { a: [4] }).a, [4], 'arrays replace as a whole');
  assert.deepEqual(global.readerDefaults, { pdfZoom: 'fit-width', wordWrap: true, mdZoom: 1 }, 'global untouched');
  assert.deepEqual(mergeSettings(global, {}), global);
});

test('which keys a repository may set: the UI and LaTeX per-repository items; global-only and unknown keys are dropped when reading', () => {
  assert.deepEqual([...REPO_SETTING_KEYS].sort(), ['activityIcons', 'autoBuild', 'bibInputs', 'editorDefaults', 'mdEncoding', 'newTexDefaults', 'readerDefaults', 'reviewMode', 'swapPanels', 'swapSplit', 'texmfHome', 'trimDefault']);
  // Every per-repository key is a setting web Settings changes; none is command-line only.
  for (const k of REPO_SETTING_KEYS) { assert.ok(EDITABLE_SETTINGS.has(k), k); assert.ok(!CLI_ONLY_SETTINGS.has(k), k); }
  const raw = {
    port: 1, host: '0.0.0.0', claudePath: '/tmp/evil', sandbox: 'off', passkey: {}, texBinDir: '/x', gitignoreTemplate: 'x', theme: 'default', keyBindings: {}, agentDefaults: {},
    someFutureKey: true,
    autoBuild: false, reviewMode: 'nope', trimDefault: 'none', mdEncoding: 'utf8', texmfHome: '/home/me/texmf',
    readerDefaults: { pdfZoom: 'fit-page', wordWrap: 'yes', bogus: 1 }, editorDefaults: { fontSize: 1000 }, activityIcons: ['files', 'files'],
  };
  assert.deepEqual(cleanRepoSettings(raw), {
    autoBuild: false, trimDefault: 'none', mdEncoding: 'UTF-8', texmfHome: '/home/me/texmf', readerDefaults: { pdfZoom: 'fit-page' },
  });
  assert.deepEqual(cleanRepoSettings([1]), {});
  assert.deepEqual(cleanRepoSettings(null), {});
  assert.throws(() => changeRepoSettings({}, { set: { port: 1 } }), /Not a repository setting: port/);
  assert.throws(() => changeRepoSettings({}, { set: { claudePath: 'x' } }), /Not a repository setting/);
  assert.throws(() => changeRepoSettings({}, { unset: ['texBinDir'] }), /Not a repository setting/);
  assert.throws(() => changeRepoSettings({}, { unset: ['autoBuild.x'] }), /Not a repository setting/);
  assert.throws(() => changeRepoSettings({}, { set: { readerDefaults: { pdfZoom: 'huge' } } }), /Invalid value for readerDefaults/);
});

test('setting and Follow global: one key (or one field of a group) is written or deleted; the rest stays', () => {
  let own = changeRepoSettings({}, { set: { autoBuild: true } });
  assert.deepEqual(own, { autoBuild: true });
  own = changeRepoSettings(own, { set: { readerDefaults: { pdfZoom: 'fit-page' } } });
  own = changeRepoSettings(own, { set: { readerDefaults: { wordWrap: false } } });
  assert.deepEqual(own, { autoBuild: true, readerDefaults: { pdfZoom: 'fit-page', wordWrap: false } });
  assert.deepEqual(overridePaths(own), ['autoBuild', 'readerDefaults.pdfZoom', 'readerDefaults.wordWrap']);
  assert.deepEqual(pageOverrides(own, 'ui'), ['readerDefaults.pdfZoom', 'readerDefaults.wordWrap']);
  assert.deepEqual(pageOverrides(own, 'latex'), ['autoBuild']);
  // Follow global for one field: only that field goes.
  const a = changeRepoSettings(own, { unset: ['readerDefaults.pdfZoom'] });
  assert.deepEqual(a, { autoBuild: true, readerDefaults: { wordWrap: false } });
  // Follow global for one key: exactly that key goes.
  const b = changeRepoSettings(a, { unset: ['autoBuild'] });
  assert.deepEqual(b, { readerDefaults: { wordWrap: false } });
  // The last field of a group: the group goes.
  assert.deepEqual(withoutOverride(b, 'readerDefaults.wordWrap'), {});
  assert.equal(hasOverride(b, 'readerDefaults.wordWrap'), true);
  assert.equal(hasOverride(b, 'readerDefaults.pdfZoom'), false);
  assert.deepEqual(changeRepoSettings(b, { unset: ['reviewMode'] }), b, 'a key not set: nothing changes');
});

test('a repository: values equal to global are still written; a global change reaches repositories that follow it, open ones too; reading never copies global values', () => {
  saveConfig({ autoBuild: true, readerDefaults: { pdfZoom: 'fit-width', wordWrap: true } });
  const a = newRepo('a');
  const b = newRepo('b');
  const ca = new RepoContext(a);
  const cb = new RepoContext(b);
  assert.equal(fs.existsSync(file(a)), false, 'opening writes nothing');
  cb.updateSettings({ set: { autoBuild: true } });
  assert.deepEqual(read(b), { autoBuild: true }, 'equal to global, still written');
  cb.updateSettings({ set: { readerDefaults: { pdfZoom: 'fit-page' } } });
  saveConfig({ autoBuild: false, readerDefaults: { pdfZoom: 'fit-width', wordWrap: false } });
  assert.equal(ca.settings.autoBuild, false, 'A follows global at once');
  assert.equal(cb.settings.autoBuild, true, 'B keeps its own');
  assert.deepEqual([cb.settings.readerDefaults.pdfZoom, cb.settings.readerDefaults.wordWrap], ['fit-page', false], 'the fields B does not set follow global');
  cb.updateSettings({ unset: ['autoBuild'] });
  assert.deepEqual(read(b), { readerDefaults: { pdfZoom: 'fit-page' } }, 'only that key is deleted');
  assert.equal(cb.settings.autoBuild, false, 'and it follows global again');
  // Written by hand: a global-only and an unknown key are ignored, the rest applies.
  fs.writeFileSync(file(b), JSON.stringify({ port: 1, whatever: 2, autoBuild: true, readerDefaults: { pdfZoom: 'fit-page' } }, null, 2));
  cb.dispose();
  const again = new RepoContext(b);
  assert.deepEqual(again.own, { autoBuild: true, readerDefaults: { pdfZoom: 'fit-page' } });
  assert.equal('port' in again.settings, false);
  again.updateSettings({ set: { reviewMode: 'review' } });
  assert.equal(fs.readFileSync(file(b), 'utf8'), `${JSON.stringify({ autoBuild: true, readerDefaults: { pdfZoom: 'fit-page' }, reviewMode: 'review' }, null, 2)}`, 'two-space JSON; the dropped keys are gone');
  // Invalid JSON: moved to discarded/, and the repository follows global entirely.
  fs.writeFileSync(file(b), '{ not json');
  again.dispose();
  const third = new RepoContext(b);
  assert.deepEqual(third.own, {});
  assert.equal(third.settings.autoBuild, false);
  assert.equal(fs.readdirSync(path.join(b, '.webaitex-local', 'discarded')).filter((f) => f.startsWith('settings.json-')).length, 1);
  third.dispose();
  ca.dispose();
});

test('a PDF\'s trim: its own saved choice first, then the merged trimDefault (the repository\'s, else the global one)', () => {
  const prev = getState();
  try {
    setState({ settings: { trimDefault: 'whole' }, repo: { path: '/r', settings: {} } });
    assert.equal(trimDefaultOf(getState()), 'whole');
    assert.equal(marginsWithDefault(null, trimDefaultOf(getState())), null, 'whole adds nothing');
    setState({ repo: { path: '/r', settings: { trimDefault: 'none' } } });
    assert.equal(trimDefaultOf(getState()), 'none', 'the repository overrides global');
    assert.deepEqual(marginsWithDefault(null, trimDefaultOf(getState())), { sides: 'none', fixed: [] });
    // The PDF's own choice wins over both.
    const saved = { sides: 'auto', fixed: [] };
    assert.equal(marginsWithDefault(saved, trimDefaultOf(getState())), saved);
    // The repository follows global again: the global default applies.
    setState({ settings: { trimDefault: 'auto' }, repo: { path: '/r', settings: {} } });
    assert.deepEqual(marginsWithDefault(null, trimDefaultOf(getState())), { sides: 'auto', fixed: [] });
    // Elsewhere (no repository): global.
    setState({ repo: null });
    assert.equal(trimDefaultOf(getState()), 'auto');
  } finally { setState(prev); }
});
