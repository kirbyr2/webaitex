// This device's language in the web app (web/i18n.js): a browser keeps it in
// localStorage, the desktop app through its bridge; System default follows
// the device. The server is never asked (see modes.test.js).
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

beforeEach(() => { store.clear(); delete globalThis.window.webaitexDesktop; prefs = ['fr-CA', 'en']; setState({ settings: {}, languageChoice: undefined }); });

test('a browser: System default follows navigator.languages; a choice is kept in localStorage', () => {
  assert.equal(i18n.applyLanguage(), 'fr');
  assert.equal(getState().languageChoice, null);
  i18n.chooseLanguage('ja');
  assert.equal(store.get('webaitex.language'), 'ja');
  assert.equal(getState().settings.language, 'ja');
  assert.equal(getState().languageChoice, 'ja');
  assert.equal(i18n.t('Server root'), 'サーバーのルート');
  i18n.chooseLanguage(null);
  assert.ok(!store.has('webaitex.language'));
  assert.equal(getState().settings.language, 'fr');
  store.set('webaitex.language', 'klingon');
  assert.equal(i18n.deviceLanguage(), 'fr');
});

test('a browser follows other tabs and the system', () => {
  i18n.watchLanguage();
  store.set('webaitex.language', 'de');
  for (const fn of events.storage) fn({ key: 'webaitex.language' });
  assert.equal(getState().settings.language, 'de');
  store.delete('webaitex.language');
  prefs = ['zh-TW'];
  for (const fn of events.languagechange) fn({});
  assert.equal(getState().settings.language, 'zh-Hant');
});

test('the desktop app: the app holds the choice; localStorage is not used', async () => {
  let st = { choice: null, language: 'de' };
  const calls = [];
  globalThis.window.webaitexDesktop = { language: () => ({ ...st }), setLanguage: async (c) => { calls.push(c); st = { choice: c, language: c || 'de' }; return st; }, onLanguage: () => () => {} };
  assert.equal(i18n.applyLanguage(), 'de');
  i18n.chooseLanguage('zh');
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls, ['zh']);
  assert.equal(getState().settings.language, 'zh');
  assert.equal(getState().languageChoice, 'zh');
  assert.equal(store.size, 0);
  i18n.chooseLanguage(null);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(calls, ['zh', null]);
  assert.equal(getState().settings.language, 'de');
});

test('every entry point uses the device choice; nothing sends the language to the server', () => {
  const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  const settings = read('web/components/Settings.jsx');
  assert.match(settings, /<LanguageSelect label=\{false\} \/>/);
  assert.match(settings, /Saved on this device \(this browser, or this desktop app\), not on the server\./);
  assert.match(read('web/components/Chrome.jsx'), /<option value="">\{t\('System default'\)\}<\/option>/);
  assert.match(read('web/share/ShareApp.jsx'), /watchLanguage\(\)/);
  const actions = read('web/actions.js');
  assert.doesNotMatch(actions, /saveSettings\(\{ language|clearSavedLanguage|patch\.language/);
  for (const p of ['web/components/Settings.jsx', 'web/components/Chrome.jsx', 'web/share/ShareApp.jsx', 'web/main.jsx', 'web/actions.js']) assert.doesNotMatch(read(p), /saveSettings\(\{\s*language/, p);
});
