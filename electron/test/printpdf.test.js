'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openPdf, tempName } = require('../src/shared/printpdf');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-printpdf-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const PDF = Buffer.from('%PDF-1.7\n%%EOF\n');
const isAppUrl = (u) => u.startsWith('https://server.example/');

test('Local opens the original PDF file in the system app', async () => {
  const file = path.join(tmp, 'paper.pdf');
  fs.writeFileSync(file, PDF);
  const opened = [];
  const r = await openPdf({ url: 'https://server.example/api/raw?x', path: file, name: 'paper.pdf' }, { edition: 'local', isAppUrl, tmpDir: tmp, openPath: async (f) => { opened.push(f); return ''; }, fetchPdf: () => { throw new Error('no download in Local'); } });
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(opened, [file]);
  assert.equal((await openPdf({ path: path.join(tmp, 'gone.pdf') }, { edition: 'local', isAppUrl, tmpDir: tmp, openPath: async () => '' })).ok, false);
});

test('Remote downloads the shown PDF with the window session, then opens the copy', async () => {
  const opened = [];
  const fetched = [];
  const r = await openPdf({ url: 'https://server.example/api/paper/pdf?root=main.tex', path: '/home/x/main.pdf', name: 'main.pdf' }, {
    edition: 'remote', isAppUrl, tmpDir: tmp, openPath: async (f) => { opened.push(f); return ''; }, fetchPdf: async (u) => { fetched.push(u); return PDF; },
  });
  assert.equal(r.ok, true);
  assert.deepEqual(fetched, ['https://server.example/api/paper/pdf?root=main.tex']);
  assert.equal(path.basename(opened[0]), 'main.pdf');
  assert.deepEqual(fs.readFileSync(opened[0]), PDF);
  // Only the server's own URLs, and only PDFs.
  assert.deepEqual(await openPdf({ url: 'https://evil.example/x.pdf' }, { edition: 'remote', isAppUrl, tmpDir: tmp, openPath: async () => '', fetchPdf: async () => PDF }), { ok: false, error: 'not allowed' });
  assert.equal((await openPdf({ url: 'https://server.example/x' }, { edition: 'remote', isAppUrl, tmpDir: tmp, openPath: async () => '', fetchPdf: async () => Buffer.from('<html>') })).ok, false);
  assert.equal(tempName('../../etc/passwd'), 'passwd.pdf');
});
