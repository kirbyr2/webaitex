// shared/links.js: one target, three forms (direct link, webaitex:// link,
// project entry), exact round trips and rejected input.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseLink, parseDirectLink, parseWebaitexLink, writeDirectLink, writeWebaitexLink, convertLink, markdownLink, parseAddress, writeAddress,
  relativeTo, completeRepo, makeServer, serverFromUrl, encodePath, parseEntry, entryContent, entryTarget,
} from '../shared/links.js';
import { toCommonJs, SHARED_COPIES } from '../scripts/sync-shared.js';

const ROOT = '/srv/tex';
const server = makeServer('https', 'latex.example.org', 4443);
const target = { server, repo: '/srv/tex/papers/algebra', file: 'main (1).tex' };

test('writes both link forms relative to the root, percent-encoded', () => {
  assert.equal(writeDirectLink(target, ROOT), 'https://latex.example.org:4443/#/papers/algebra//main%20%281%29.tex');
  assert.equal(writeWebaitexLink(target, ROOT), 'webaitex://latex.example.org:4443/open?repo=papers/algebra&file=main%20%281%29.tex');
});

test('round trips are exact: write → parse → complete gives the same target', () => {
  const names = ['main.tex', 'a b/c+d.tex', 'ü/ñ é.tex', "x'!*().tex", '100%.tex', 'a&b=c#d?.tex', 'chapters/1/intro.tex', 'a:L12', '中文 笔记.md', 'x//y?.tex'.replace('//', '/')];
  const servers = [server, makeServer('https', 'tex.example.org', 443), makeServer('http', 'localhost', 8080), makeServer('https', '127.0.0.1', 8443), makeServer('https', '[::1]', 9000)];
  for (const s of servers) {
    for (const file of names) {
      for (const repo of ['/srv/tex/papers/algebra', '/srv/tex/Ü n+i', '/srv/tex']) {
        const tg = { server: s, repo, file };
        for (const write of [writeDirectLink, writeWebaitexLink]) {
          const link = write(tg, ROOT);
          const p = parseLink(link);
          assert.ok(p.ok, `${link}: ${p.reason}`);
          assert.deepEqual(p.server, s, link);
          assert.equal(completeRepo(p.repo, ROOT), repo, link);
          assert.equal(p.file, file, link);
          // The other form, and back.
          const other = convertLink(link);
          assert.ok(other.ok);
          assert.equal(convertLink(other.link).link, link);
        }
      }
    }
  }
});

test('loopback uses HTTP unless tls=1; other hosts use HTTPS', () => {
  assert.equal(parseWebaitexLink('webaitex://localhost:8080/open?repo=a').server.protocol, 'http');
  assert.equal(parseWebaitexLink('webaitex://localhost:8080/open?repo=a&tls=1').server.protocol, 'https');
  assert.equal(parseWebaitexLink('webaitex://tex.example.org/open?repo=a').server.port, 443);
  assert.equal(writeWebaitexLink({ server: makeServer('https', 'localhost', 8443), repo: '/srv/tex/a', file: '' }, ROOT), 'webaitex://localhost:8443/open?repo=a&tls=1');
});

// ---- Addresses (update39): /#/<repository>//<file>:L…

const roundTrip = (a) => {
  const text = writeAddress(a);
  const p = parseAddress(text);
  assert.ok(p.ok, `${text}: ${p.reason}`);
  assert.deepEqual({ repo: p.repo, file: p.file, place: p.place }, { file: '', place: null, ...a }, text);
  return text;
};

test('addresses: the forms', () => {
  assert.equal(roundTrip({ repo: 'papers/algebra' }), '#/papers/algebra');
  assert.equal(roundTrip({ repo: 'papers/algebra', file: 'sections/intro.tex' }), '#/papers/algebra//sections/intro.tex');
  assert.equal(roundTrip({ repo: 'p', file: 'main.tex', place: { line: 128 } }), '#/p//main.tex:L128');
  assert.equal(roundTrip({ repo: 'p', file: 'main.tex', place: { line: 214, endLine: 218 } }), '#/p//main.tex:L214-218');
  assert.equal(roundTrip({ repo: 'p', file: 'main.tex', place: { line: 128, column: 24 } }), '#/p//main.tex:L128:24');
  assert.equal(roundTrip({ repo: 'p', file: 'main.pdf', place: { page: 12 } }), '#/p//main.pdf:P12');
  // Outside the root: its absolute path; the root itself.
  assert.equal(roundTrip({ repo: '/srv/papers/algebra', file: 'main.tex' }), '#//srv/papers/algebra//main.tex');
  assert.equal(roundTrip({ repo: '/srv/x' }), '#//srv/x');
  assert.equal(roundTrip({ repo: '.', file: 'main.tex' }), '#/.//main.tex');
  assert.equal(roundTrip({ repo: '.' }), '#/.');
  assert.deepEqual(parseAddress('#/'), { ok: true, repo: '', file: '', place: null });
});

test('addresses: any name survives, and one that looks like a line or page stays a name', () => {
  const names = ['a b', '中文', '100%', '100%25', 'a#b', 'a?b', 'a:b', 'a:L12', 'notes:P3', 'a:L1-2', "x'!*()", 'a+b', 'a&b=c', '~x', 'ü/ñ é', 'a\\b', '.hidden', 'x:L12.tex'];
  const places = [null, { line: 7 }, { line: 7, endLine: 9 }, { line: 7, column: 3 }, { page: 2 }];
  for (const repo of [...names, 'a/b/c/d/e/f', ...names.map((n) => `/srv/${n}`)]) {
    roundTrip({ repo });
    for (const file of [...names, ...names.map((n) => `deep/er/${n}`)]) for (const place of places) roundTrip({ repo, file, ...(place ? { place } : {}) });
  }
  assert.equal(writeAddress({ repo: 'p', file: 'a:L12' }), '#/p//a%3AL12');
  assert.equal(parseAddress('#/p//a:L12').file, 'a');
  assert.equal(parseAddress('#/p//a%3AL12:L4').file, 'a:L12');
});

test('addresses: only the form is read; what is no address is null, a bad one says why', () => {
  for (const s of ['', '#', '#foo', '#section-2', '#papers/x', '?repo=a', null]) assert.equal(parseAddress(s), null, String(s));
  const bad = { '#/p%ZZ': 'bad-repo', '#/p%00': 'bad-repo', '#/p//%E4%': 'bad-file', '#/p//../x': 'bad-file', '#/p//a/../../x': 'bad-file', '#/p///etc/passwd': 'bad-file', '#/p//%2Fetc': 'bad-file', '#/p//a%0Ab': 'bad-file' };
  for (const [s, reason] of Object.entries(bad)) assert.deepEqual(parseAddress(s), { ok: false, reason }, s);
  assert.equal(parseAddress(`#/${'a'.repeat(9000)}`).reason, 'too-long');
  // As typed by hand.
  assert.deepEqual(parseAddress('#/papers/algebra/'), { ok: true, repo: 'papers/algebra', file: '', place: null });
  assert.deepEqual(parseAddress('#/papers/algebra//'), { ok: true, repo: 'papers/algebra', file: '', place: null });
  assert.deepEqual(parseAddress('#/p//sections/').file, 'sections');
  assert.deepEqual(parseAddress('#/p//x.tex:L9-4').place, { line: 4, endLine: 9 });
  assert.deepEqual(parseAddress('#/p//x.tex:L0').place, { line: 1 });
  assert.deepEqual(parseAddress('#/p//中文.md').file, '中文.md');
});

test('direct links carry a line or page; the old ?repo= form is no link', () => {
  const at = writeDirectLink({ ...target, place: { line: 3, endLine: 5 } }, ROOT);
  assert.equal(at, 'https://latex.example.org:4443/#/papers/algebra//main%20%281%29.tex:L3-5');
  assert.deepEqual(parseLink(at).place, { line: 3, endLine: 5 });
  assert.equal(convertLink(at).link, writeWebaitexLink(target, ROOT));
  for (const old of ['https://tex.example.org/?repo=papers%2Falgebra&file=main.tex', 'https://tex.example.org/?repo=a', 'https://tex.example.org/?repo=a#/a', 'https://tex.example.org/', 'https://tex.example.org/#/', 'https://tex.example.org/x#/a']) assert.equal(parseDirectLink(old).reason, 'not-a-link', old);
  // A repository outside the root, by its absolute path, in both forms.
  const p = parseDirectLink('https://tex.example.org/#//home/me/papers/x//main.tex');
  assert.equal(completeRepo(p.repo, ROOT), '/home/me/papers/x');
  assert.equal(convertLink(convertLink('https://tex.example.org/#//home/me/x//main.tex').link).link, 'https://tex.example.org/#//home/me/x//main.tex');
});

test('a target outside the root has no link', () => {
  assert.equal(writeDirectLink({ server, repo: '/home/me/x', file: '' }, ROOT), null);
  assert.equal(writeWebaitexLink({ server, repo: '/srv/texx/a', file: '' }, ROOT), null);
  assert.equal(relativeTo('/srv/tex', '/srv/tex/../etc'), null);
  assert.equal(relativeTo('/', '/a/b'), 'a/b');
});

test('invalid input is rejected with a reason; links only open things', () => {
  const cases = {
    'https://evil.example/somewhere': 'not-a-link',
    'ftp://x/#/a': 'not-a-link',
    'https://tex.example.org/s/0123456789abcdef0123456789abcdef0123': 'share-link',
    'https://tex.example.org/s/01234567-89ab-cdef-0123-456789abcdef': 'share-link',
    'webaitex://tex.example.org/delete?repo=a': 'unknown-action',
    'webaitex://tex.example.org/open?repo=a&run=rm': 'unknown-parameter',
    'webaitex://tex.example.org/open?repo=a&repo=b': 'unknown-parameter',
    'webaitex://tex.example.org/open?repo=a&tls=2': 'unknown-parameter',
    'webaitex://tex.example.org/open?file=main.tex': 'no-repo',
    'webaitex://tex.example.org/open?repo=a&file=/etc/passwd': 'bad-file',
    'webaitex://tex.example.org/open?repo=a&file=C:%5Cx': 'bad-file',
    'webaitex://tex.example.org/open?repo=a%0Ab': 'bad-repo',
    'webaitex://tex.example.org:0/open?repo=a': 'bad-port',
    'webaitex://tex.example.org:99999/open?repo=a': 'bad-port',
    'webaitex://tex.example.org:x/open?repo=a': 'bad-port',
    'webaitex://us er@tex/open?repo=a': 'bad-host',
    'webaitex://exa mple.org/open?repo=a': 'bad-host',
    [`webaitex://tex.example.org/open?repo=${'a'.repeat(5000)}`]: 'too-long',
  };
  for (const [link, reason] of Object.entries(cases)) {
    const p = parseLink(link);
    assert.equal(p.ok, false, link);
    assert.equal(p.reason, reason, link.slice(0, 80));
  }
  assert.equal(parseLink('webaitex://tex.example.org/open?repo=a&file=../../x').reason, 'bad-file');
  assert.equal(parseLink('webaitex://tex.example.org/open?repo=a&file=b/../../x').reason, 'bad-file');
});

test('Markdown forms escape the label and keep the URL encoded', () => {
  const url = writeWebaitexLink(target, ROOT);
  assert.equal(markdownLink('main [draft].tex', url), `[main \\[draft\\].tex](${url})`);
  assert.ok(!/[ ()]/.test(url.slice(url.indexOf('?'))));
  assert.equal(encodePath("a b/(c)!'*"), 'a%20b/%28c%29%21%27%2A');
});

test('serverFromUrl reads default ports', () => {
  assert.deepEqual(serverFromUrl('https://tex.example.org/'), { protocol: 'https', host: 'tex.example.org', port: 443 });
  assert.deepEqual(serverFromUrl('http://localhost:8080'), { protocol: 'http', host: 'localhost', port: 8080 });
});

test('an entry is the third form of the same target', () => {
  const dir = '/srv/tex/papers';
  const { content } = entryContent(dir, '/srv/tex/papers/algebra', 'main.tex');
  const parsed = parseEntry(content);
  assert.ok(parsed.ok);
  const tg = entryTarget(dir, parsed, (a, b) => path.posix.resolve(a, b));
  assert.equal(tg.repo, '/srv/tex/papers/algebra');
  assert.equal(tg.file, 'main.tex');
});

test('the desktop apps\' CommonJS copy matches shared/links.js', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const name of SHARED_COPIES) {
    const want = toCommonJs(fs.readFileSync(path.join(here, '..', 'shared', name), 'utf8'), name);
    assert.equal(fs.readFileSync(path.join(here, '..', 'electron', 'src', 'shared', name), 'utf8'), want, `electron/src/shared/${name} is out of date: run npm run sync-shared`);
  }
});
