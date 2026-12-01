// shared/links.js: one target, three forms (direct link, webaitex:// link,
// project entry), exact round trips and rejected input.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseLink, parseDirectLink, parseWebaitexLink, writeDirectLink, writeWebaitexLink, convertLink, markdownLink,
  relativeTo, completeRepo, makeServer, serverFromUrl, encodePath, parseEntry, entryContent, entryTarget,
} from '../shared/links.js';
import { toCommonJs, SHARED_COPIES } from '../scripts/sync-shared.js';

const ROOT = '/srv/tex';
const server = makeServer('https', 'latex.example.org', 4443);
const target = { server, repo: '/srv/tex/papers/algebra', file: 'main (1).tex' };

test('writes both link forms relative to the root, percent-encoded', () => {
  assert.equal(writeDirectLink(target, ROOT), 'https://latex.example.org:4443/?repo=papers/algebra&file=main%20%281%29.tex');
  assert.equal(writeWebaitexLink(target, ROOT), 'webaitex://latex.example.org:4443/open?repo=papers/algebra&file=main%20%281%29.tex');
});

test('round trips are exact: write → parse → complete gives the same target', () => {
  const names = ['main.tex', 'a b/c+d.tex', 'ü/ñ é.tex', "x'!*().tex", '100%.tex', 'a&b=c#d?.tex', 'chapters/1/intro.tex'];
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

test('older absolute links still parse', () => {
  const p = parseDirectLink('https://tex.example.org/?repo=/home/me/papers/x&file=main.tex');
  assert.ok(p.ok);
  assert.equal(completeRepo(p.repo, ROOT), '/home/me/papers/x');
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
    'ftp://x/?repo=a': 'not-a-link',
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
