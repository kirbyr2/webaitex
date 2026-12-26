// Files dragged in from the computer (update39): the file tree's box and label
// say which folder receives them, and they go there, whole folders included,
// also after another repository is opened; the file browser before a
// repository is open takes them on a folder's row, in the list or the sidebar.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';

let wb = null; let from = null; let other = null;
const src = (rel) => path.join(from, rel);
before(async () => {
  if (skip) return;
  const long = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`z-long/${String(i).padStart(2, '0')}.txt`, `${i}\n`]));
  wb = await startWorkbench({ files: { 'a.md': '# A\n', 'chosen/one.txt': '1\n', 'figures/old.txt': 'old\n', 'figures/deep/x.txt': 'x\n', 'sections/intro.txt': 'intro\n', ...long } });
  from = path.join(wb.tmp, 'outside');
  const put = (rel, data) => { fs.mkdirSync(path.dirname(src(rel)), { recursive: true }); fs.writeFileSync(src(rel), data); };
  put('new one.txt', 'new one\n'); put('two.txt', 'two\n'); put('old.txt', 'another old\n');
  put('photos/p.txt', 'p\n'); put('photos/2026/q.txt', 'q\n'); put('photos/2026/raw/r.txt', 'r\n');
  for (const n of ['big1.bin', 'big2.bin', 'big3.bin']) put(n, Buffer.alloc(400000, n));
  other = path.join(wb.tmp, 'other');
  fs.mkdirSync(path.join(other, 'figures'), { recursive: true });
  execFileSync('git', ['init', '-q', other]);
  fs.writeFileSync(path.join(other, 'b.md'), '# B\n');
});
after(async () => { if (wb) await wb.close(); });
// (each test starts with the folders closed: while those open at the last visit are still being listed, the rows move)
afterEach(async () => { if (!wb) return; await wb.reset(); await wb.post('/api/repo/workspace/patch', { repo: wb.repo, patch: { expandedDirs: {} } }); });

const has = (rel) => fs.existsSync(path.join(wb.repo, rel));
const row = (p) => `.panel-body.tree .tree-row[data-path=${q(p)}]`;
const at = (page, sel) => page.eval(`(() => { const el = document.querySelector(${q(sel)}); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + Math.min(60, r.width / 2), y: r.top + r.height / 2 }; })()`);
/** The box: its folder, whether it encloses that folder's row, and its label. */
const box = (page) => page.eval(`(() => { const b = document.querySelector('[data-tree-drop-box]'); if (!b) return null; return { dir: b.dataset.treeDropBox, ok: b.dataset.dropOk, label: document.querySelector('[data-tree-drop-label]')?.textContent || null }; })()`);
/** Wait for the box (null: none) or the highlights to be exactly this. */
const until = async (read, want, what) => { for (let i = 0; ; i += 1) { const v = await read(); try { assert.deepEqual(v, want, what); return; } catch (e) { if (i > 30) throw e; } await sleep(50); } };
const over = async (page, files, p) => { await page.dragFiles('dragEnter', files, p); await page.dragFiles('dragOver', files, p); };
/** Esc: the browser tells the element under the pointer; lost: not even that (its row was drawn again), only the mouse moving again later. */
const esc = async (page, files, { lost = false } = {}) => {
  await page.dragFiles('dragCancel', files);
  if (lost) { await page.mouseTo(700, 300); await page.mouseTo(702, 302); } else await page.eval(`(() => { const d = new DataTransfer(); d.items.add(new File(['x'], 'x.txt')); const el = document.querySelector('.panel-body.tree .tree-row[data-path=sections]') || document.querySelector('.hb-row[data-path]'); el.dispatchEvent(new DragEvent('dragleave', { bubbles: true, dataTransfer: d, relatedTarget: null })); })()`);
};
const flashed = (page, paths) => page.waitFor(`(() => { const p = [...document.querySelectorAll('.panel-body.tree .tree-row.flash')].map((r) => r.dataset.path).sort(); return JSON.stringify(p) === ${q(JSON.stringify([...paths].sort()))}; })()`, 8000);
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };

test('the tree: the box follows the folder under the pointer and gets the files, whichever folder is selected; a file\'s row, empty space, a collapsed folder and a long tree; nothing left after leaving or Esc', { skip, timeout: 120000 }, async () => {
  const page = await wb.open('a.md');
  await page.click('[data-activity=files]');
  await page.waitFor(`!!document.querySelector(${q(row('chosen'))})`);
  await page.click(row('chosen'));
  await page.waitFor(`!!document.querySelector(${q(row('chosen/one.txt'))})`);
  const two = [src('new one.txt'), src('two.txt')];
  await over(page, two, await at(page, row('figures')));
  await until(() => box(page), { dir: 'figures', ok: 'yes', label: 'Upload to figures/' });
  await shot(page, 'drop-tree');
  await page.dragFiles('drop', two, await at(page, row('figures')));
  await wb.until(() => has('figures/new one.txt') && has('figures/two.txt'), 8000, 'the files in figures/');
  await until(() => box(page), null);
  await flashed(page, ['figures/new one.txt', 'figures/two.txt']);
  assert.equal(await page.eval(`document.querySelector('.target-dir code').textContent`), 'chosen', 'the selected folder stays');
  assert.ok(!has('chosen/two.txt'));
  // A file's row: the folder it is in; a file at the top level and empty space: the root.
  await over(page, two, await at(page, row('chosen/one.txt')));
  await until(() => box(page), { dir: 'chosen', ok: 'yes', label: 'Upload to chosen/' });
  await page.dragFiles('dragOver', two, await at(page, row('a.md')));
  await until(() => box(page), { dir: '.', ok: 'yes', label: 'Upload to project/' });
  // Out of the tree, and Esc: no box remains.
  await page.dragFiles('dragOver', two, { x: 900, y: 400 });
  await until(() => box(page), null, 'left the tree');
  await page.dragFiles('dragOver', two, await at(page, row('sections')));
  await until(async () => (await box(page))?.dir, 'sections');
  await esc(page, two);
  await until(() => box(page), null, 'Esc');
  await over(page, two, await at(page, row('sections')));
  await until(async () => (await box(page))?.dir, 'sections');
  await esc(page, two, { lost: true });
  await until(() => box(page), null, 'Esc without its event');
  await sleep(900);
  assert.ok(!(await page.eval(`!!document.querySelector(${q(row('sections/intro.txt'))})`)), 'a folder left does not open later');
  // Hovering opens a collapsed folder, so its subfolder can be reached.
  await page.click(row('figures')); // collapsed
  await page.waitFor(`!document.querySelector(${q(row('figures/deep'))})`);
  await over(page, two, await at(page, row('figures')));
  await page.waitFor(`!!document.querySelector(${q(row('figures/deep'))})`, 3000);
  await page.dragFiles('dragOver', two, await at(page, row('figures/deep')));
  await until(async () => (await box(page))?.label, 'Upload to deep/');
  await page.dragFiles('drop', two, await at(page, row('figures/deep')));
  await wb.until(() => has('figures/deep/two.txt'), 8000, 'the files in figures/deep/');
  await flashed(page, ['figures/deep/new one.txt', 'figures/deep/two.txt']);
  // A long tree scrolls near its edges.
  await page.click(row('z-long'));
  await page.waitFor(`!!document.querySelector(${q(row('z-long/59.txt'))})`);
  await page.eval(`document.querySelector('.panel-body.tree').scrollTop = 0`);
  const edge = await page.eval(`(() => { const r = document.querySelector('.panel-body.tree').getBoundingClientRect(); return { x: r.left + 60, y: r.bottom - 6 }; })()`);
  await over(page, two, edge);
  const end = Date.now() + 6000;
  while (Date.now() < end && !(await page.eval(`(() => { const t = document.querySelector('.panel-body.tree'); return t.scrollTop + t.clientHeight >= t.scrollHeight - 1; })()`))) { await page.dragFiles('dragOver', two, edge); await sleep(40); }
  assert.ok(Date.now() < end, 'it scrolled to its end');
  const last = await page.eval(`(() => { const t = document.querySelector('.panel-body.tree').getBoundingClientRect(); for (const r of document.querySelectorAll('.tree-row[data-path^="z-long/"]')) { const b = r.getBoundingClientRect(); if (b.top > t.top + 40 && b.bottom < t.bottom - 40) return { x: b.left + 60, y: b.top + b.height / 2 }; } return null; })()`);
  await page.dragFiles('dragOver', two, last);
  await until(async () => (await box(page))?.label, 'Upload to z-long/');
  await page.dragFiles('drop', [src('two.txt')], last);
  await wb.until(() => has('z-long/two.txt'), 8000, 'the file in z-long/');
  await flashed(page, ['z-long/two.txt']);
  assert.deepEqual(page.errors, []);
});

test('the tree: a folder goes in whole and is asked about name by name; the Upload button still uses the selected folder', { skip, timeout: 60000 }, async () => {
  wb.write('chosen/photos', 'a file\n');
  const page = await wb.open('a.md');
  await page.click('[data-activity=files]');
  await page.waitFor(`!!document.querySelector(${q(row('sections'))})`);
  const drop = async (files, dir) => {
    // (The rows still move while what was dropped before comes in.)
    let p = await at(page, row(dir));
    for (let still = 0; still < 5; await sleep(60)) { const n = await at(page, row(dir)); still = n.y === p.y ? still + 1 : 0; p = n; }
    await over(page, files, p);
    await until(async () => (await box(page))?.dir, dir);
    await page.dragFiles('drop', files, p);
  };
  await drop([src('photos'), src('two.txt')], 'sections');
  await wb.until(() => ['photos/p.txt', 'photos/2026/q.txt', 'photos/2026/raw/r.txt', 'two.txt'].every((f) => has(`sections/${f}`)), 8000, 'the whole folder');
  await flashed(page, ['sections/photos', 'sections/two.txt']);
  // A name already taken is asked about.
  await drop([src('old.txt')], 'figures');
  await page.waitFor(`document.querySelector('.modal')?.textContent.includes('“old.txt” already exists')`);
  assert.match(await page.eval(`document.querySelector('.modal').textContent`), /already exists in figures\./);
  await page.eval(`[...document.querySelectorAll('.modal button')].find((b) => b.textContent.trim() === 'Rename').click()`);
  await wb.until(() => fs.readdirSync(path.join(wb.repo, 'figures')).filter((f) => /^old/.test(f)).length === 2, 8000, 'both kept');
  assert.equal(wb.read('figures/old.txt'), 'old\n', 'the first one is untouched');
  // A file where a folder should go: said once, nothing lost.
  await page.waitFor(`document.querySelectorAll('.tree-row[data-path^="figures/old"]').length === 2`);
  await drop([src('photos')], 'chosen');
  await page.waitFor(`[...document.querySelectorAll('.toast')].some((e) => e.textContent.includes('The folder photos cannot be uploaded'))`);
  await sleep(300);
  assert.equal(await page.eval(`[...document.querySelectorAll('.toast')].filter((e) => e.textContent.includes('cannot be uploaded')).length`), 1);
  assert.equal(wb.read('chosen/photos'), 'a file\n');
  // The button: the selected folder.
  await page.click(row('chosen'));
  await page.waitFor(`document.querySelector('.target-dir code').textContent === 'chosen'`);
  await page.chooseFile([src('two.txt')], () => page.click('.tree-actions .btn.small'));
  await wb.until(() => has('chosen/two.txt'), 8000, 'the chosen folder');
  assert.deepEqual(page.errors, []);
});

test('the rest still goes to the folder it was dropped on after another repository is opened, and its question names that repository', { skip, timeout: 90000 }, async () => {
  wb.write('figures/big3.bin', 'there already\n');
  const page = await wb.open('a.md');
  await page.click('[data-activity=files]');
  await page.waitFor(`!!document.querySelector(${q(row('figures'))})`);
  await page.network({ up: 250000 });
  const files = ['big1.bin', 'big2.bin', 'big3.bin'].map(src);
  const p = await at(page, row('figures'));
  await over(page, files, p); await page.dragFiles('drop', files, p);
  await sleep(300);
  assert.ok(!has('figures/big1.bin'), 'still on its way');
  await page.click('.back-link');
  await page.waitFor(`!!document.querySelector('.hb-row[data-path=${q(other)}] [data-open-repo]')`);
  await page.click(`.hb-row[data-path=${q(other)}] [data-open-repo]`);
  await page.waitFor(`document.querySelector('[data-action=repo-name]')?.textContent.trim() === 'other'`);
  await page.waitFor(`document.querySelector('.modal')?.textContent.includes('“big3.bin” already exists')`, 30000);
  assert.match(await page.eval(`document.querySelector('.modal').textContent`), /already exists in project\/figures\./);
  await page.eval(`[...document.querySelectorAll('.modal button')].find((b) => b.textContent.trim() === 'Replace').click()`);
  await wb.until(() => has('figures/big1.bin') && has('figures/big2.bin') && fs.statSync(path.join(wb.repo, 'figures/big3.bin')).size === 400000, 30000, 'all three in the first repository');
  assert.deepEqual(fs.readdirSync(path.join(other, 'figures')), []);
  assert.deepEqual(page.errors, []);
});

test('the file browser: a folder\'s row in the list and in the sidebar, or the list itself: highlighted, named, and the destination of the upload window; the list stays', { skip, timeout: 90000 }, async () => {
  const page = await wb.browser.newPage(`${wb.base}/`);
  const listRow = (p) => `.hb-row[data-path=${q(p)}]`;
  await page.waitFor(`!!document.querySelector('.home-browser')`);
  if ((await page.eval(`document.querySelector('.home-browser').dataset.browserPath`)) !== wb.repo) { await page.waitFor(`!!document.querySelector(${q(listRow(wb.repo))})`); await page.click(`${listRow(wb.repo)} .hb-name-btn`); }
  await page.waitFor(`document.querySelector('.home-browser').dataset.browserPath === ${q(wb.repo)}`);
  const marks = () => page.eval(`({ row: [...document.querySelectorAll('.drop-ok')].map((e) => [e.dataset.path || e.dataset.dirPath, e.dataset.dropLabel]), list: document.querySelector('.hb-body').classList.contains('drop-over') ? document.querySelector('[data-list-drop-label]').textContent : null })`);
  const none = { row: [], list: null };
  const files = [src('two.txt')];
  const figures = path.join(wb.repo, 'figures');
  const upload = async (dir) => {
    await page.waitFor(`!!document.querySelector('.upload-panel')`);
    assert.equal(await page.eval(`document.querySelector('[data-upload-dest]').textContent`), dir);
    await page.click('.upload-panel [data-action=upload]');
    await page.waitFor(`document.querySelector('[data-upload-status]')?.dataset.uploadStatus === 'complete'`);
    await page.click('.upload-panel [data-action=upload-close]');
    assert.equal(await page.eval(`document.querySelector('.home-browser').dataset.browserPath`), wb.repo, 'the list stays');
  };
  fs.rmSync(path.join(figures, 'two.txt'), { force: true });
  await over(page, files, await at(page, listRow(figures)));
  await until(marks, { row: [[figures, 'Upload to figures/']], list: null });
  await shot(page, 'drop-row');
  // A file's row and the empty space: the shown folder, with its name.
  await page.dragFiles('dragOver', files, await at(page, listRow(path.join(wb.repo, 'a.md'))));
  await until(marks, { row: [], list: 'Upload to project/' });
  await shot(page, 'drop-list');
  await esc(page, files);
  await until(marks, none, 'Esc');
  await over(page, files, await at(page, listRow(figures)));
  await until(marks, { row: [[figures, 'Upload to figures/']], list: null });
  await esc(page, files, { lost: true });
  await until(marks, none, 'Esc without its event');
  await over(page, files, await at(page, listRow(figures)));
  await page.dragFiles('drop', files, await at(page, listRow(figures)));
  await until(marks, none);
  await upload(figures);
  assert.ok(has('figures/two.txt') && !has('two.txt'));
  // The sidebar's folder.
  const side = `.dir-row[data-dir-path=${q(path.join(wb.repo, 'sections'))}]`;
  await page.waitFor(`!!document.querySelector(${q(side)})`);
  await over(page, [src('new one.txt')], await at(page, side));
  await until(marks, { row: [[path.join(wb.repo, 'sections'), 'Upload to sections/']], list: null });
  await page.dragFiles('drop', [src('new one.txt')], await at(page, side));
  await until(marks, none);
  await upload(path.join(wb.repo, 'sections'));
  assert.ok(has('sections/new one.txt'));
  // Empty space: the shown folder, a folder whole.
  const p = await at(page, listRow(path.join(wb.repo, 'a.md')));
  await over(page, [src('photos')], p); await page.dragFiles('drop', [src('photos')], p);
  await upload(wb.repo);
  assert.ok(has('photos/2026/raw/r.txt'));
  await page.waitFor(`!!document.querySelector(${q(listRow(path.join(wb.repo, 'photos')))})`, 5000);
  assert.deepEqual(page.errors, []);
  await page.close();
});
