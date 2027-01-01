// Conversation tabs dragged into another order (update46): with a real mouse,
// also past the end of a row that scrolls; the order stays, and nothing else
// changes. A finger and the field for renaming don't drag.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';

const P = '.agent-panel[data-agent=claude]';
const T = { skip, timeout: 120000 };
const SHOTS = process.env.SHOTS || '';
const shot = async (page, name) => { if (SHOTS) fs.writeFileSync(path.join(SHOTS, `${name}.png`), await page.screenshot()); };
let wb = null;
let ids = [];
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: { 'a.md': '# A\n' } });
  const dir = path.join(wb.tmp, 'claude', 'projects', wb.repo.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  ids = Array.from({ length: 12 }, (_, i) => `dddddddd-0000-4000-8000-${String(i + 1).padStart(12, '0')}`);
  for (const [i, id] of ids.entries()) fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${JSON.stringify({ type: 'user', message: { role: 'user', content: `Talk ${i + 1}` }, uuid: `${id}-0`, parentUuid: null, sessionId: id, cwd: wb.repo, timestamp: new Date(Date.now() - 3600e3).toISOString() })}\n`);
});
after(async () => { if (wb) await wb.close(); });

const S = (v) => `document.querySelector(${q(v)})`;
const tab = (id) => `${P} [data-conv-tab=${q(id)}]`;
/** The tabs in order: the numbers of the conversations. */
const order = (page) => page.eval(`[...document.querySelectorAll(${q(`${P} .conv-tab[data-conv-tab]`)})].map((e) => e.dataset.convTab === 'new' ? 'new' : Number(e.dataset.convTab.slice(-12)))`);
const shown = (page) => page.eval(`${S(`${P} .conv-tab[aria-selected=true]`)}?.dataset.convTab`);
/** Where an element is, as far as the row shows it. */
const rect = (page, sel) => page.eval(`(() => { const r = ${S(sel)}.getBoundingClientRect(); const row = document.querySelector('.conv-tabs').getBoundingClientRect(); const left = Math.max(r.left, row.left); const right = Math.min(r.right, row.right); return { left, right, x: (left + right) / 2, y: r.top + r.height / 2 }; })()`);
const still = (page) => page.waitFor(`!document.getAnimations().some((a) => a.playState === 'running' && a.effect.target?.closest?.('.conv-tabs'))`);
async function start(list, selected, opts = {}) {
  await wb.reset(); // (an open page saves its own tabs)
  await wb.post('/api/repo/workspace/patch', { repo: wb.repo, patch: { conversations: { repo: { claude: selected }, tabs: { claude: list } }, activity: 'claude' } });
  const page = await wb.open(null, opts);
  if (opts.phone) { await page.click('[data-action=open-drawer]'); await page.waitFor(`!!document.querySelector('.m-drawer [data-pane=claude]')`); await page.click('.m-drawer [data-pane=claude]'); }
  await page.waitFor(`document.querySelectorAll(${q(`${P} .conv-tab`)}).length >= ${list.length}`);
  await still(page);
  return page;
}
/** A real browser tells where a dragged thing is held all the time, this one only when it moves. */
const hold = async (page, x, y, ms = 0) => { const end = Date.now() + ms; for (let i = 0; i < 4 || Date.now() < end; i += 1) { await page.mouseMove(x + (i % 2), y); await sleep(20); } };
/** Press on a tab, and move to a point in steps; it stays pressed. */
async function lift(page, id, x, y) {
  await page.eval(`${S(tab(id))}.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'instant' })`);
  const a = await rect(page, tab(id));
  await page.mouse('mouseMoved', a.x, a.y);
  await page.mouseDown(a.x, a.y);
  for (let i = 1; i <= 6; i += 1) await page.mouseMove(a.x + ((x - a.x) * i) / 6, a.y + ((y - a.y) * i) / 6);
  await hold(page, x, y);
}
/** Let go there. */
const drop = async (page, x, y) => { await hold(page, x, y, 200); await page.mouseUp(x, y); };

test('a tab moves where the gap shows; the shown one and a running one too; the order stays after a reload and after another repository', T, async () => {
  const page = await start(ids.slice(0, 4), ids[1]);
  assert.deepEqual(await order(page), [1, 2, 3, 4]);
  // The third before the first.
  let to = await rect(page, tab(ids[0]));
  await lift(page, ids[2], to.left + 8, to.y);
  await page.waitFor(`${S(tab(ids[0]))}.matches('.gap-before')`);
  await shot(page, 'conv-drag');
  await drop(page, to.left + 8, to.y);
  await page.waitFor(`!document.querySelector('.conv-tab.gap-before')`);
  assert.deepEqual([await order(page), await shown(page)], [[3, 1, 2, 4], ids[1]]);
  await still(page);
  // The shown one to the end.
  to = await rect(page, tab(ids[3]));
  await lift(page, ids[1], to.right - 6, to.y);
  await hold(page, to.right - 6, to.y, 600); // (the last one isn't quite in sight)
  await page.waitFor(`!!document.querySelector('.conv-tabs .draft-gap-end')`);
  await drop(page, to.right - 6, to.y);
  await page.waitFor(`!document.querySelector('.conv-tabs .draft-gap-end')`);
  assert.deepEqual([await order(page), await shown(page)], [[3, 1, 4, 2], ids[1]]);
  await still(page);
  // Previous tab and Next tab follow.
  await page.eval(`${S(`${P} .conv-tabs`)}.focus()`);
  await page.key('ArrowLeft', 'ArrowLeft', 37);
  await page.waitFor(`${S(tab(ids[3]))}.getAttribute('aria-selected') === 'true'`);
  // A running one.
  wb.script({ delay: 60000, text: 'late' });
  await wb.ask(page, 'Take your time');
  await page.waitFor(`!!document.querySelector(${q(`${P} [data-running]`)})`);
  to = await rect(page, tab(ids[2]));
  await lift(page, ids[3], to.left + 6, to.y);
  await drop(page, to.left + 6, to.y);
  await page.waitFor(`${S(`${P} .conv-tab`)}.dataset.convTab === ${q(ids[3])}`);
  assert.deepEqual([await order(page), await shown(page)], [[4, 3, 1, 2], ids[3]]);
  // Let go beside the row, and Esc-like: nothing changes.
  to = await rect(page, tab(ids[1]));
  await lift(page, ids[3], to.x, to.y + 300);
  assert.equal(await page.eval(`!!document.querySelector('.conv-tab.gap-before, .conv-tabs .draft-gap-end')`), false);
  await page.mouseUp(to.x, to.y + 300);
  assert.deepEqual(await order(page), [4, 3, 1, 2]);
  await sleep(700); // (saved)
  await page.reload();
  await page.waitFor(`document.querySelectorAll(${q(`${P} .conv-tab`)}).length === 4`);
  assert.deepEqual(await order(page), [4, 3, 1, 2]);
  // Another repository and back.
  const other = path.join(wb.tmp, 'other');
  fs.mkdirSync(other);
  execFileSync('git', ['init', '-q', other]);
  await page.goto(`${wb.base}/`);
  await page.waitFor(`!!document.querySelector('.home-browser .hb-row')`);
  await page.eval(`document.querySelector(${q(`.hb-row[data-path=${q(other)}] .open-repo-btn`)}).click()`);
  await page.waitFor(`!!document.querySelector('[data-activity=files]')`);
  await page.click('[data-activity=files]');
  await page.click('.back-link');
  await page.waitFor(`!!document.querySelector(${q(`.hb-recent-row[data-repo=${q(wb.repo)}]`)})`);
  await page.click(`.hb-recent-row[data-repo=${q(wb.repo)}] .hb-recent-open`);
  await wb.claude(page);
  await page.waitFor(`document.querySelectorAll(${q(`${P} .conv-tab`)}).length === 4`);
  assert.deepEqual(await order(page), [4, 3, 1, 2]);
  // A new one still goes to the end, and stays last when a tab is dragged past it.
  await page.click(`${P} .conv-new`);
  await page.waitFor(`!!document.querySelector(${q(tab('new'))})`);
  await still(page);
  to = await rect(page, tab('new'));
  await lift(page, ids[3], to.right - 5, to.y);
  await hold(page, to.right - 5, to.y, 800);
  await drop(page, to.right - 5, to.y);
  await page.waitFor(`${S(`${P} .conv-tab`)}.dataset.convTab === ${q(ids[2])}`);
  assert.deepEqual(await order(page), [3, 1, 2, 4, 'new']);
  assert.deepEqual(page.errors, []);
});

test('with more tabs than fit: held at an end the row scrolls; from the last place to the first, and one into the middle', T, async () => {
  const page = await start(ids, ids[11]);
  const strip = `${P} .conv-tabs`;
  const box = await page.eval(`(() => { const e = ${S(strip)}; const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, y: r.top + r.height / 2, over: e.scrollWidth - e.clientWidth }; })()`);
  assert.ok(box.over > 300, `${box.over}`);
  await page.eval(`${S(strip)}.scrollLeft = 1e6`);
  await lift(page, ids[11], box.left + 6, box.y);
  await hold(page, box.left + 6, box.y, 1500);
  await page.waitFor(`${S(strip)}.scrollLeft === 0 && ${S(tab(ids[0]))}.matches('.gap-before')`, 15000);
  await drop(page, box.left + 6, box.y);
  await page.waitFor(`${S(`${P} .conv-tab`)}.dataset.convTab === ${q(ids[11])}`);
  assert.deepEqual([await order(page), await shown(page)], [[12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], ids[11]]);
  await still(page);
  // The second to the right, past what is shown, and let go in the middle.
  await lift(page, ids[0], box.right - 4, box.y);
  await page.waitFor(`${S(strip)}.scrollLeft > 250`);
  await hold(page, (box.left + box.right) / 2, box.y); // (away from the end: it stands still)
  await sleep(150);
  const at = await page.eval(`${S(strip)}.scrollLeft`);
  await hold(page, (box.left + box.right) / 2, box.y);
  await sleep(200);
  assert.equal(await page.eval(`${S(strip)}.scrollLeft`), at);
  const before = await page.eval(`Number(document.querySelector('.conv-tab.gap-before').dataset.convTab.slice(-12))`);
  await drop(page, (box.left + box.right) / 2 + 1, box.y);
  await page.waitFor(`!document.querySelector('.conv-tab.gap-before')`);
  const now = await order(page);
  assert.ok(before > 3, `${before}`);
  assert.equal(now[now.indexOf(before) - 1], 1, `before ${before}: ${now}`);
  assert.equal(await shown(page), ids[11]);
  assert.deepEqual(page.errors, []);
});

test('a click, a double-click, a middle-click and a right-click do what they did; the field for renaming selects; a finger doesn’t drag', T, async () => {
  const page = await start(ids.slice(0, 4), ids[0]);
  await page.click(tab(ids[2]));
  await page.waitFor(`${S(tab(ids[2]))}.getAttribute('aria-selected') === 'true'`);
  await page.click(tab(ids[1]), { button: 'right' });
  await page.waitFor(`!!document.querySelector('.context-menu')`);
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.context-menu')`);
  await page.click(tab(ids[3]), { button: 'middle' });
  await page.waitFor(`document.querySelectorAll(${q(`${P} .conv-tab[data-conv-tab]`)}).length === 3`);
  await still(page);
  const c = await rect(page, tab(ids[1]));
  for (const k of [1, 2]) { await page.mouse('mousePressed', c.x, c.y, k); await page.mouse('mouseReleased', c.x, c.y, k); await sleep(80); }
  const input = `${tab(ids[1])} input`;
  await page.waitFor(`document.activeElement === ${S(input)}`);
  const r = await rect(page, input);
  await page.mouse('mousePressed', r.left + 4, r.y); await page.mouse('mouseReleased', r.left + 4, r.y); // (nothing selected to begin with)
  await sleep(600);
  await page.drag(r.left + 4, r.y, r.right - 4, r.y);
  assert.ok(await page.eval(`(() => { const e = ${S(input)}; return e.selectionEnd - e.selectionStart; })()`) > 2, 'selected');
  assert.deepEqual(await order(page), [1, 2, 3]);
  await page.key('Escape', 'Escape', 27);
  // A finger: no tab is draggable under it.
  const phone = await start(ids.slice(0, 4), ids[0], { phone: true });
  const f = await rect(phone, tab(ids[1]));
  await phone.touchDrag(f.x, f.y, f.x - 60, f.y, { hold: 700 });
  assert.equal(await phone.eval(`[...document.querySelectorAll('.conv-tab')].some((e) => e.draggable)`), false);
  assert.deepEqual(await order(phone), [1, 2, 3, 4]);
  assert.deepEqual([page.errors, phone.errors], [[], []]);
});
