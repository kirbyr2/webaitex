// A tablet without a mouse (update44 §10): a finger drags the dividers, also a
// few pixels beside them, and adds a photo; with a mouse they are as they look.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startWorkbench, skip, paperSkip, sleep } from './fixtures/workbench.mjs';
import { pick, chips } from './fixtures/images.mjs';

const paper = (word) => `\\documentclass{article}\n\\begin{document}\n${word} text of the paper.\n\\end{document}\n`;
let wb = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'a.md': '# A\n\nWords of the document.\n', 'p.tex': paper('Alpha') } }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
const box = (page, sel) => page.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height, x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
const near = (a, b, tol = 3) => Math.abs(a - b) <= tol;
const IPAD = { landscape: { touch: true, width: 1180, height: 820 }, portrait: { touch: true, width: 820, height: 1180 } };

for (const [name, opts] of Object.entries(IPAD)) test(`a tablet, ${name}: the sidebar's width and Split's halves follow a finger, also 8 px beside the line`, { skip, timeout: 90000 }, async () => {
  const page = await wb.open('a.md', opts);
  for (const off of [0, -8, 8]) {
    const was = await box(page, '.sidebar');
    const d = await box(page, '.main-split');
    const by = off < 0 ? -40 : 30;
    await page.touchDrag(d.x + off, 400, d.x + off + by, 420);
    const now = await box(page, '.sidebar');
    assert.ok(near(now.w - was.w, by + off, 4), `${off}: ${was.w} → ${now.w}`);
  }
  assert.equal(await page.eval(`document.body.classList.contains('dragging')`), false);
  await page.eval(`[...document.querySelectorAll('.toolbar .seg button')].find((b) => b.textContent.trim() === 'Split').click()`);
  await page.waitFor(`!!document.querySelector('.split .splitter')`);
  const was = await box(page, '.split-a');
  const d = await box(page, '.split .splitter');
  await page.touchDrag(d.x + 6, d.y, d.x + 6 - 50, d.y + 30);
  assert.ok(near((await box(page, '.split-a')).w - was.w, -44, 5), `${was.w} → ${(await box(page, '.split-a')).w}`);
  await shot(page, `dividers-${name}`);
  assert.deepEqual(page.errors, []);
});

test('a mouse on a touch screen finds the line only where it looks', { skip, timeout: 90000 }, async () => {
  const page = await wb.open('a.md', IPAD.landscape);
  await page.tap(700, 500);
  const d = await box(page, '.main-split');
  const hit = (dx) => page.eval(`document.elementFromPoint(${d.l + dx}, 400).classList.contains('main-split')`);
  assert.deepEqual([await hit(0), await hit(7), await hit(-7)], [true, true, true]);
  await page.mouseTo(600, 300);
  await page.waitFor(`!document.documentElement.classList.contains('finger')`);
  assert.deepEqual([await hit(0), await hit(7), await hit(-7)], [true, false, false]);
  const was = await box(page, '.sidebar');
  await page.drag(d.l, 400, d.l + 60, 410);
  assert.ok(near((await box(page, '.sidebar')).w - was.w, 60));
  // Its place is kept.
  await sleep(1500);
  const w = (await box(page, '.sidebar')).w;
  await page.reload();
  await page.waitFor(`!!document.querySelector('.sidebar')`);
  await page.waitFor(`Math.abs(document.querySelector('.sidebar').getBoundingClientRect().width - ${w}) < 2`);
  // Without a touch screen: no wider place at all.
  const plain = await wb.open('a.md');
  const e = await box(plain, '.main-split');
  assert.equal(await plain.eval(`document.elementFromPoint(${e.x + 7}, 400).classList.contains('main-split')`), false);
  assert.deepEqual([...page.errors, ...plain.errors], []);
});

test('the picture button: in the chat and in a Note on a tablet without a mouse, not on a computer', { skip, timeout: 90000 }, async () => {
  const page = await wb.open('a.md', IPAD.landscape);
  await wb.claude(page);
  await page.waitFor(`!!document.querySelector('.composer-row [data-action=attach-images]')`);
  const b = await box(page, '.composer-row [data-action=attach-images]');
  assert.ok(b.w >= 24 && b.h >= 24, JSON.stringify(b));
  await pick(page, '.composer-row', [['photo.png', 20]]);
  await page.waitFor(`document.querySelectorAll('.agent-panel .general .attach-chip:not([data-phase])').length === 1`, 20000);
  assert.equal((await chips(page, '.agent-panel .general'))[0][0], 'photo.png');
  // A Note's question field.
  await page.click('.toolbar [data-tool=text]');
  const p = await page.eval(`(() => { const n = document.querySelector('.md-doc p').firstChild; const r = document.createRange(); r.setStart(n, 0); r.setEnd(n, 5); const q = r.getBoundingClientRect(); return [q.left + 1, q.top + q.height / 2, q.right - 1]; })()`);
  await page.drag(p[0], p[1], p[2], p[1]);
  await page.waitFor(`!!document.querySelector('.note-popup .note-input-box [data-action=attach-images]')`);
  await pick(page, '.note-popup', [['note.png', 20]]);
  await page.waitFor(`document.querySelectorAll('.note-popup .attach-chip:not([data-phase])').length === 1`, 20000);
  await shot(page, 'tablet-pictures');
  const plain = await wb.open('a.md');
  await wb.claude(plain);
  assert.equal(await plain.eval(`!!document.querySelector('[data-action=attach-images]')`), false);
  assert.deepEqual([...page.errors, ...plain.errors], []);
});

test('the edges of the review panel and of Build Diagnostics', { skip: paperSkip, timeout: 110000 }, async () => {
  await wb.build('p.tex');
  const page = await wb.open('p.tex', IPAD.landscape);
  await page.waitFor(`!!document.querySelector('.changes-btn')`);
  wb.script({ write: { 'p.tex': paper('Changed') }, blocks: [{ type: 'text', text: 'Edited.' }] });
  await wb.ask(page, 'Edit it.');
  await wb.idle(page);
  await wb.until(async () => (await wb.get('/api/review/rounds', { repo: wb.repo })).rounds['p.tex']?.status === 'ready', 40000, 'the round');
  if (!(await page.eval(`!!document.querySelector('.dock-resizer')`))) await page.click('.changes-btn');
  await page.waitFor(`!!document.querySelector('.dock-resizer')`);
  await page.tap(700, 200);
  const was = await box(page, '.changes-dock');
  await page.touchDrag(was.x, was.t - 8, was.x + 10, was.t - 58);
  const now = await box(page, '.changes-dock');
  assert.ok(near(now.h - was.h, 50, 5), `${was.h} → ${now.h}`);
  await shot(page, 'dock-touch');
  // Closed and opened again: as high as it was left.
  await page.click('.changes-btn');
  await page.waitFor(`!document.querySelector('.changes-dock')`);
  await page.click('.changes-btn');
  await page.waitFor(`!!document.querySelector('.changes-dock')`);
  assert.ok(near((await box(page, '.changes-dock')).h, now.h, 1));
  assert.deepEqual(page.errors, []);
});
