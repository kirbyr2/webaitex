// 0.3.4 §6: a compiled PDF opens as its paper. Which PDFs are a paper's
// build output (an open paper's pdfRel, or the SyncTeX file beside the PDF
// naming a paper that builds to it), and links' #page=N.
// Run with `node --test test/paperpdf.test.js`.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const { paperOfPdf, synctexMainFile } = await import('../server/papers.js');
const { openPaperOfPdf } = await import('../web/actions.js');
const { parseFileRef } = await import('../web/filerefs.js');

const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'paperpdf-')));
after(() => fs.rmSync(repo, { recursive: true, force: true }));
const write = (rel, data) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), data); };
const synctex = (input) => zlib.gzipSync(`SyncTeX Version:1\nInput:1:${input}\nInput:2:/usr/share/texlive/article.cls\nOutput:pdf\nMagnification:1000\n`);
// getPaper as the repository context's, with the output each paper builds to.
const papers = (outputs) => async (root) => ({ root, pdfPath: path.join(repo, outputs[root]) });

write('paper/main.tex', '\\documentclass{article}\\begin{document}x\\end{document}\n');
write('paper/build/main.pdf', '%PDF-1.5\n');
write('paper/build/main.synctex.gz', synctex(path.join(repo, 'paper/./main.tex')));

test('an open paper: its pdfRel is its PDF', () => {
  const tabs = [{ type: 'paper', root: 'paper/main.tex' }, { type: 'pdf', path: 'other.pdf' }];
  const status = { 'paper/main.tex': { pdfRel: 'paper/build/main.pdf' }, 'closed.tex': { pdfRel: 'closed.pdf' } };
  assert.equal(openPaperOfPdf('paper/build/main.pdf', tabs, status), 'paper/main.tex');
  assert.equal(openPaperOfPdf('other.pdf', tabs, status), null);
  assert.equal(openPaperOfPdf('closed.pdf', tabs, status), null, 'only open papers (the rest is the server\'s)');
  assert.equal(openPaperOfPdf('paper/build/main.pdf', tabs, {}), null, 'not built yet');
});

test('a PDF whose SyncTeX file names its main file: that paper', async () => {
  assert.equal(await synctexMainFile(path.join(repo, 'paper/build/main.pdf')), path.join(repo, 'paper/./main.tex'));
  assert.equal(await paperOfPdf(repo, 'paper/build/main.pdf', papers({ 'paper/main.tex': 'paper/build/main.pdf' })), 'paper/main.tex');
  // An uncompressed .synctex, with the main file relative to where TeX ran.
  write('b/doc.tex', 'x');
  write('b/out/doc.pdf', '%PDF');
  write('b/out/doc.synctex', zlib.gunzipSync(synctex('./doc.tex')));
  assert.equal(await paperOfPdf(repo, 'b/out/doc.pdf', papers({ 'b/doc.tex': 'b/out/doc.pdf' })), 'b/doc.tex');
});

test('plain PDFs: SyncTeX naming a paper with another output, no SyncTeX file, a main file outside the repository', async () => {
  // A copy of the output elsewhere, with its SyncTeX: the paper builds to paper/build/main.pdf, not this.
  write('copy/main.pdf', '%PDF');
  write('copy/main.synctex.gz', synctex(path.join(repo, 'paper/main.tex')));
  assert.equal(await paperOfPdf(repo, 'copy/main.pdf', papers({ 'paper/main.tex': 'paper/build/main.pdf' })), null);
  write('alone.pdf', '%PDF');
  assert.equal(await paperOfPdf(repo, 'alone.pdf', papers({})), null);
  write('ext/x.pdf', '%PDF');
  write('ext/x.synctex.gz', synctex('/somewhere/else/x.tex'));
  assert.equal(await paperOfPdf(repo, 'ext/x.pdf', papers({})), null);
  write('bad/x.pdf', '%PDF');
  write('bad/x.synctex.gz', 'not gzip');
  assert.equal(await paperOfPdf(repo, 'bad/x.pdf', papers({})), null);
});

test('links: #page=N is a page (no longer an anchor); #L12 a line; other anchors stay', () => {
  assert.deepEqual(parseFileRef('/abs/build/x.pdf#page=11'), { path: '/abs/build/x.pdf', line: null, endLine: null, anchor: null, page: 11 });
  assert.equal(parseFileRef('x.pdf#page=3&zoom=100').page, 3);
  assert.deepEqual(parseFileRef('build/x.pdf:120'), { path: 'build/x.pdf', line: 120, endLine: null, anchor: null, page: null });
  assert.equal(parseFileRef('a.md#intro').anchor, 'intro');
  assert.equal(parseFileRef('a.md#intro').page, null);
  assert.equal(parseFileRef('a.tex#L5').line, 5);
});
