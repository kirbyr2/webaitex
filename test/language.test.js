// The language in the web app (web/i18n.js), in two layers (0.4.0 §2): this
// device reports one (the browser's navigator.languages, or the desktop app's
// View → Language through its bridge), and the server's Settings → UI →
// Language is Follow browser ('browser') or one language for every device.
// The server's applies unless it is Follow browser. WebAiTeX keeps nothing of
// its own in the browser (no localStorage).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const events = {};
globalThis.window = { addEventListener: (type, fn) => { (events[type] ||= []).push(fn); } };
let prefs = ['fr-CA', 'en'];
Object.defineProperty(globalThis, 'navigator', { configurable: true, get: () => ({ languages: prefs, language: prefs[0] }) });

const i18n = await import('../web/i18n.js');
const { getState, setState } = await import('../web/store.js');

beforeEach(() => { store.clear(); delete globalThis.window.webaitexDesktop; prefs = ['fr-CA', 'en']; setState({ settings: {}, authInfo: null }); });

test('a browser: Follow browser takes the first of navigator.languages WebAiTeX has; a language fixed by the server wins; nothing goes to localStorage', () => {
  assert.equal(i18n.deviceLanguage(), 'fr');
  assert.equal(i18n.applyLanguage(), 'fr');
  assert.equal(getState().settings.language, 'fr');
  // Before the settings load, GET /api/auth tells the server's choice.
  setState({ settings: {}, authInfo: { uiLanguage: 'ja' } });
  assert.equal(i18n.applyLanguage(), 'ja');
  assert.equal(i18n.t('Server root'), 'サーバーのルート');
  // The settings, once loaded, decide; Follow browser is the device's.
  setState({ settings: { uiLanguage: 'browser' }, authInfo: { uiLanguage: 'ja' } });
  assert.equal(i18n.applyLanguage(), 'fr');
  assert.deepEqual(i18n.withLanguage({ uiLanguage: 'de' }), { uiLanguage: 'de', language: 'de' });
  assert.deepEqual(i18n.withLanguage({ uiLanguage: 'browser' }), { uiLanguage: 'browser', language: 'fr' });
  prefs = ['ko', 'xx'];
  assert.equal(i18n.deviceLanguage(), 'en', 'none WebAiTeX has: English');
  assert.equal(store.size, 0);
});

test('a browser follows a change of its languages', () => {
  i18n.watchLanguage();
  assert.equal(getState().settings.language, 'fr');
  prefs = ['zh-TW'];
  for (const fn of events.languagechange) fn({});
  assert.equal(getState().settings.language, 'zh-Hant');
  // Fixed by the server: the browser's change doesn't matter.
  setState({ settings: { uiLanguage: 'de' } });
  prefs = ['ja'];
  for (const fn of events.languagechange) fn({});
  assert.equal(getState().settings.language, 'de');
});

test('the desktop app: its View → Language is the device language', () => {
  globalThis.window.webaitexDesktop = { language: () => ({ choice: 'zh', language: 'zh' }), onLanguage: () => () => {} };
  assert.equal(i18n.deviceLanguage(), 'zh');
  assert.equal(i18n.applyLanguage(), 'zh');
  globalThis.window.webaitexDesktop = { language: () => ({ choice: null, language: 'klingon' }) };
  assert.equal(i18n.deviceLanguage(), 'en', 'an unknown language from the app: English');
  setState({ settings: { uiLanguage: 'fr' } });
  globalThis.window.webaitexDesktop = { language: () => ({ choice: 'zh', language: 'zh' }) };
  assert.equal(i18n.applyLanguage(), 'fr', 'the server fixed it');
});

test('one control per layer: Settings → UI → Language saves uiLanguage and names the device\'s; no language switch of its own anywhere else', () => {
  const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  const settings = read('web/components/Settings.jsx');
  assert.match(settings, /data-setting="uiLanguage"[\s\S]{0,200}saveSettings\(\{ uiLanguage:/);
  assert.match(settings, /data-note="language-device"/);
  assert.doesNotMatch(read('web/components/Chrome.jsx'), /LanguageSwitcher|webaitex\.language/);
  assert.match(read('web/share/ShareApp.jsx'), /watchLanguage\(\)/);
  for (const p of ['web/i18n.js', 'web/components/Settings.jsx', 'web/components/Chrome.jsx', 'web/share/ShareApp.jsx', 'web/main.jsx', 'web/actions.js']) {
    assert.doesNotMatch(read(p), /localStorage[\s\S]{0,40}language|saveSettings\(\{\s*language/, p);
  }
});

test('Russian (update33): ru and ru-RU pick it; counts take the plural form Intl.PluralRules names; dates follow the language', () => {
  assert.equal(i18n.detectLanguage(['ru-RU', 'en']), 'ru');
  assert.equal(i18n.detectLanguage(['ru']), 'ru');
  setState({ settings: { uiLanguage: 'ru', language: 'ru' } });
  const files = (n) => i18n.t('{n} files', { n });
  assert.deepEqual([1, 3, 5, 11, 21, 22, 25].map(files), ['1 файл', '3 файла', '5 файлов', '11 файлов', '21 файл', '22 файла', '25 файлов']);
  // The count can be another variable (var), and the others are still filled in.
  assert.equal(i18n.t('{n} results in {f} files', { n: 7, f: 2 }), 'Результатов: 7 в 2 файлах');
  assert.equal(i18n.uiLocale(), 'ru');
  // Another language keeps its plain string.
  setState({ settings: { uiLanguage: 'de', language: 'de' } });
  assert.equal(typeof i18n.t('{n} files', { n: 2 }), 'string');
});

test('every locale has the strings of the others, with the same placeholders in every plural form', async () => {
  const vars = (s) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();
  const dicts = {};
  for (const id of ['zh', 'zh-Hant', 'ja', 'fr', 'de', 'ru']) dicts[id] = (await import(`../web/locales/${id}.js`)).default;
  for (const [id, d] of Object.entries(dicts)) {
    assert.deepEqual(Object.keys(d).sort(), Object.keys(dicts.de).sort(), id);
    for (const [k, v] of Object.entries(d)) {
      const forms = typeof v === 'string' ? [v] : (assert.ok(v.other, `${id}: ${k} has an "other" form`), Object.entries(v).filter(([c]) => c !== 'var').map(([, s]) => s));
      for (const s of forms) assert.deepEqual(vars(s), vars(k), `${id}: ${k}`);
    }
  }
});
