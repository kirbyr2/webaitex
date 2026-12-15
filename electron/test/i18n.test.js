'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { LANGUAGES, STRINGS, normalizeLanguage, pickLanguage, translate } = require('../src/shared/i18n');

test('the desktop shell has the languages of WebAiTeX', () => {
  const web = fs.readFileSync(path.join(__dirname, '..', '..', 'web', 'i18n.js'), 'utf8');
  const list = /export const LANGUAGES = \[([\s\S]*?)\];/.exec(web)[1];
  const ids = [...list.matchAll(/id: '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual([...ids].sort(), [...LANGUAGES].sort());
  assert.deepEqual(Object.keys(STRINGS).sort(), [...LANGUAGES].sort());
});

test('every language has every string, with the same placeholders', () => {
  const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const lang of LANGUAGES) {
    assert.deepEqual(Object.keys(STRINGS[lang]).sort(), Object.keys(STRINGS.en).sort(), lang);
    for (const [k, s] of Object.entries(STRINGS[lang])) {
      assert.ok(s.trim(), `${lang}.${k} is empty`);
      assert.deepEqual(vars(s), vars(STRINGS.en[k]), `${lang}.${k}`);
    }
  }
});

test('locale tags map to WebAiTeX languages', () => {
  const cases = { en: 'en', 'en-US': 'en', 'en_GB': 'en', zh: 'zh', 'zh-CN': 'zh', 'zh-Hans': 'zh', 'zh-SG': 'zh', 'zh-TW': 'zh-Hant', 'zh-HK': 'zh-Hant', 'zh-Hant': 'zh-Hant', 'zh-Hant-TW': 'zh-Hant', 'ja-JP': 'ja', 'fr-CA': 'fr', 'de-AT': 'de', ru: 'ru', 'ru-RU': 'ru', 'es-ES': null, '': null, undefined: null };
  for (const [tag, want] of Object.entries(cases)) assert.equal(normalizeLanguage(tag === 'undefined' ? undefined : tag), want, tag);
  assert.equal(pickLanguage(['es-ES', 'de-DE', 'fr']), 'de');
  assert.equal(pickLanguage(['es-ES']), 'en');
  assert.equal(pickLanguage([]), 'en');
});

test('translate fills placeholders and falls back to English', () => {
  assert.equal(translate('fr', 'quit', { app: 'WebAiTeX' }), 'Quitter WebAiTeX');
  assert.equal(translate('xx', 'quit', { app: 'A' }), 'Quit A');
  assert.equal(translate('de', 'no-such-key'), 'no-such-key');
  assert.equal(translate('ru', 'quit', { app: 'WebAiTeX' }), 'Завершить WebAiTeX');
});
