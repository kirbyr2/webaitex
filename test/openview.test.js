// The view a newly opened tab starts in: Settings → Reader defaults for a
// plain open, the requested place otherwise (web/prefs.js newTabView). The
// pages themselves: test/e2e.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { newTabView, READER_DEFAULTS } from '../web/prefs.js';
import { READER_DEFAULTS as SERVER_READER_DEFAULTS } from '../server/config.js';

const with_ = (readerDefaults) => ({ settings: { readerDefaults } });

test('defaults: a paper opens in PDF (Split without a PDF), Markdown and HTML in Preview', () => {
  const s = with_({});
  assert.equal(newTabView('paper', { hasPdf: true }, s), 'pdf');
  assert.equal(newTabView('paper', { hasPdf: false }, s), 'split');
  assert.equal(newTabView('markdown', {}, s), 'preview');
});

test('the setting decides a plain open', () => {
  for (const v of ['pdf', 'tex', 'split']) assert.equal(newTabView('paper', { hasPdf: true }, with_({ paperView: v })), v);
  assert.equal(newTabView('paper', { hasPdf: false }, with_({ paperView: 'tex' })), 'tex');
  assert.equal(newTabView('paper', { hasPdf: false }, with_({ paperView: 'pdf' })), 'split', 'no PDF yet');
  for (const v of ['preview', 'source', 'split']) assert.equal(newTabView('markdown', {}, with_({ docView: v })), v);
});

test('a request for a place keeps its own view', () => {
  for (const s of [with_({}), with_({ paperView: 'split', docView: 'source' })]) {
    assert.equal(newTabView('paper', { line: 12, hasPdf: true }, s), 'tex', 'a line link opens the source');
    assert.equal(newTabView('paper', { isRoot: false, hasPdf: true }, s), 'tex', 'a .tex file other than the root');
    assert.equal(newTabView('paper', { view: 'pdf', line: 3 }, s), 'pdf', 'an explicit view');
    assert.equal(newTabView('markdown', { line: 4 }, s), 'split');
    assert.equal(newTabView('markdown', { view: 'preview', line: 4 }, s), 'preview');
  }
});

test('the reader defaults agree between the web app, the server and its validator', () => {
  assert.deepEqual(READER_DEFAULTS, SERVER_READER_DEFAULTS);
  // The field checks shared by Settings and a repository's settings.json (server/reposettings.js, update24).
  const v = fs.readFileSync(new URL('../server/reposettings.js', import.meta.url), 'utf8');
  for (const k of Object.keys(READER_DEFAULTS)) assert.match(v, new RegExp(`'${k}'`), `${k} is validated`);
});
