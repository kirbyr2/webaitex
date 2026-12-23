// Source files, build output and binary assets (update38): one classification
// for the server and the browser, and how each opens.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { nameKind, isBinaryName, looksBinary, mediaKind } from '../shared/filekind.js';
import { parseFls } from '../server/filekind.js';
import { encodeText } from '../server/encoding.js';
import { startWorkbench, paperSkip, skip, sleep } from './fixtures/workbench.mjs';

test('by name: build output, binary assets, everything else is source', () => {
  for (const f of ['main.aux', 'out/main.log', 'main.synctex.gz', 'main.run.xml', 'x.fdb_latexmk', 'A.BBL']) assert.equal(nameKind(f), 'build', f);
  for (const f of ['a.mp4', 'b.MP3', 'fig.png', 'paper.pdf', 'x.tar.gz', 'f.woff2', 'd.sqlite']) assert.equal(nameKind(f), 'binary', f);
  for (const f of ['main.tex', 'refs.bib', 's.css', 'config.xml', 'Makefile', '.latexmkrc', 'fig.svg', 'notes.txt', 'log']) assert.equal(nameKind(f), 'source', f);
  assert.deepEqual(['m.synctex.gz', 'm.dvi', 'm.log', 'm.zip'].map(isBinaryName), [true, true, false, true]);
  assert.ok(looksBinary(Buffer.from([65, 0, 66])) && !looksBinary(Buffer.from('é')) && !looksBinary(Buffer.concat([Buffer.alloc(9000, 65), Buffer.from([0])])));
  assert.deepEqual(['a.webm', 'a.wav', 'a.svg', 'a.mkv', 'a.zip'].map(mediaKind), ['video', 'audio', 'image', null, null]);
});

test('a build record: OUTPUT files from the working folder; the output folder only when it is one of its own', () => {
  const r = parseFls('PWD /r/paper\nINPUT main.tex\nINPUT ../out/kept.tex\nOUTPUT ../out/main.log\nOUTPUT gen.data\n', '/r/out/main.fls');
  assert.deepEqual([[...r.outputs], r.dir], [['/r/out/main.log', '/r/paper/gen.data'], '/r/out']);
  assert.ok(r.inputs.has('/r/out/kept.tex'));
  assert.equal(parseFls('PWD /r/paper\n', '/r/paper/main.fls').dir, null);
  assert.equal(parseFls('PWD /r/paper\n', '/r/main.fls').dir, null, 'a folder that holds the main file');
});

/** A second of silence. */
function wav() {
  const n = 8000;
  const b = Buffer.alloc(44 + n, 128);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40);
  return b;
}
/** Silent MPEG-1 Layer III frames (128 kbit/s, 44.1 kHz). */
const mp3 = () => Buffer.concat(Array.from({ length: 60 }, () => { const f = Buffer.alloc(417); f.set([0xff, 0xfb, 0x90, 0x64]); return f; }));

const OUT = String.raw`\newwrite\gen\immediate\openout\gen=table.gen\immediate\write\gen{Row one}\immediate\closeout\gen`;
const TEX = `\\documentclass{article}\n\\begin{document}\n${OUT}\nA paper.\\label{a}\n\\end{document}\n`;
let wb = null;
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: { 'p/main.tex': TEX, 'refs.bib': '@book{a,\n title={T}}\n', 'gbk.txt': '中文内容\n第二行\n', 'song.mp3': mp3(), 'tone.wav': wav(), 'fig.zip': crypto.randomBytes(5000), 'really.txt': Buffer.concat([Buffer.from('MZ'), Buffer.alloc(3000)]) } });
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const hash = (rel) => crypto.createHash('sha1').update(fs.readFileSync(path.join(wb.repo, rel))).digest('hex');
/** Open a file by its address; its tab. */
const openFile = async (rel) => {
  const page = await wb.open('refs.bib');
  await page.waitFor(`document.querySelectorAll('.cm-line').length > 1`);
  await page.eval(`(() => { const u = new URL(location.href); u.searchParams.set('file', ${JSON.stringify(rel)}); location.href = u; })()`);
  await page.waitFor(`document.querySelector('[role=tab][data-tab-id][aria-selected=true]')?.textContent.includes(${JSON.stringify(rel.split('/').pop())})`, 15000);
  return page;
};
const shown = '.doc-pane:not([hidden])';

test('video and audio play in the browser\'s player; an archive and a binary file called .txt show the notice with Download; no editor, no file changed', { skip }, async () => {
  const maker = await wb.open('refs.bib');
  // A 10 MB video: recorded by the browser, then padded with a box players skip.
  const made = await maker.eval(`new Promise((resolve, reject) => {
    const type = ['video/mp4', 'video/webm'].find((x) => MediaRecorder.isTypeSupported(x));
    const c = document.createElement('canvas'); c.width = 64; c.height = 64; const x = c.getContext('2d');
    const r = new MediaRecorder(c.captureStream(20), { mimeType: type }); const parts = [];
    r.ondataavailable = (e) => parts.push(e.data); r.onerror = reject;
    r.onstop = async () => { const b = new Uint8Array(await new Blob(parts).arrayBuffer()); let s = ''; for (const v of b) s += String.fromCharCode(v); resolve({ type, data: btoa(s) }); };
    r.start(); let n = 0; const id = setInterval(() => { x.fillStyle = 'hsl(' + n * 20 + ',80%,50%)'; x.fillRect(0, 0, 64, 64); if (++n > 15) { clearInterval(id); r.stop(); } }, 50);
  })`);
  const name = made.type === 'video/mp4' ? 'clip.mp4' : 'clip.webm';
  const data = Buffer.from(made.data, 'base64');
  const pad = Buffer.alloc(10e6); pad.writeUInt32BE(10e6, 0); pad.write('free', 4);
  wb.write(name, name.endsWith('.mp4') ? Buffer.concat([data, pad]) : data);
  const files = [name, 'song.mp3', 'tone.wav', 'fig.zip', 'really.txt'];
  const before = files.map(hash);
  for (const [f, tag] of [[name, 'video'], ['song.mp3', 'audio'], ['tone.wav', 'audio']]) {
    const page = await openFile(f);
    await page.waitFor(`!!document.querySelector('${shown} ${tag}')`);
    await page.clickAt(700, 700); // (a browser plays only after a click)
    assert.ok(await page.eval(`(async () => { const m = document.querySelector('${shown} ${tag}'); await m.play(); await new Promise((r) => setTimeout(r, 300)); return m.currentTime > 0 && !m.error; })()`), `${f} plays`);
    assert.equal(await page.eval(`document.querySelectorAll('${shown} .cm-editor').length`), 0);
  }
  for (const [f, size] of [['fig.zip', 5000], ['really.txt', 3002]]) {
    const page = await openFile(f);
    await page.waitFor(`document.querySelector('${shown} [data-no-text] [data-size]')?.dataset.size === '${size}'`);
    assert.ok(await page.eval(`(() => { const n = document.querySelector('${shown} [data-no-text]'); return n.textContent.includes('${f}') && n.textContent.includes('cannot be shown as text') && !!n.querySelector('[data-action=download-file]') && !document.querySelector('${shown} .cm-editor'); })()`));
  }
  assert.deepEqual(files.map(hash), before);
  // The server itself refuses: reading as text, writing text.
  const get = (rel) => fetch(`${wb.base}/api/repo/file?${new URLSearchParams({ repo: wb.repo, path: rel })}`);
  const put = (rel) => fetch(`${wb.base}/api/repo/file`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: wb.base }, body: JSON.stringify({ repo: wb.repo, path: rel, text: 'gone' }) });
  for (const f of files) { assert.equal((await get(f)).status, 415, f); assert.equal((await put(f)).status, 403, f); }
  assert.deepEqual(files.map(hash), before);
});

test('a paper\'s .log, .aux and a file it writes with \\openout open read-only with the note; .tex, .bib and GBK text edit as before', { skip: paperSkip }, async () => {
  await wb.build('p/main.tex');
  for (const f of ['p/main.log', 'p/main.aux', 'p/table.gen']) {
    const before = hash(f);
    const page = await openFile(f);
    await page.waitFor(`/Generated by the build; the next build overwrites it/.test(document.querySelector('${shown} .file-banner')?.textContent || '') && document.querySelectorAll('${shown} .cm-line').length > 0`);
    await page.click(`${shown} .cm-content`);
    await page.type('typed');
    await sleep(1300);
    assert.equal(await page.eval(`document.querySelector('${shown} .cm-content').textContent.includes('typed')`), false, f);
    assert.equal(hash(f), before, f);
    const r = await fetch(`${wb.base}/api/repo/file`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: wb.base }, body: JSON.stringify({ repo: wb.repo, path: f, text: 'x' }) });
    assert.equal(r.status, 403, f);
  }
  await wb.put('/api/repo/file', { repo: wb.repo, path: 'gbk.txt', text: '中文内容\n第二行\n', encoding: 'GBK' });
  assert.deepEqual(fs.readFileSync(path.join(wb.repo, 'gbk.txt')), encodeText('中文内容\n第二行\n', 'GBK').buffer);
  const page = await openFile('gbk.txt');
  await page.waitFor(`document.querySelector('${shown} .cm-line')?.textContent === '中文内容'`);
  await page.click(`${shown} .cm-line`);
  await page.type('加');
  await wb.until(() => fs.readFileSync(path.join(wb.repo, 'gbk.txt')).length === encodeText('中文内容\n第二行\n', 'GBK').buffer.length + 2, 5000, 'the GBK file to be saved');
  for (const f of ['p/main.tex', 'refs.bib']) { const r = await wb.get('/api/repo/file', { repo: wb.repo, path: f }); assert.deepEqual([r.kind, r.writable], ['source', true]); }
  assert.deepEqual(page.errors, []);
});
