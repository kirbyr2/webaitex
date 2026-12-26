// What the server builds and what a page hears of (update39): only papers open
// on some page are watched, built by themselves and reported on, also when
// their main or an included file is a link to one outside the repository; the
// same error is reported once.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, paperSkip, sleep, q } from './fixtures/workbench.mjs';

const paper = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`;
let wb = null; let notes = null;
const outside = (name, text) => { fs.writeFileSync(path.join(notes, name), text); };
before(async () => {
  if (paperSkip) return;
  wb = await startWorkbench({ files: { 'a.tex': paper('Alpha \\input{shared}'), 'b.tex': paper('Bravo \\input{shared}'), 'c.tex': paper('Charlie.') } });
  notes = path.join(wb.tmp, 'notes');
  fs.mkdirSync(notes);
  outside('linked.tex', paper('In the notes folder.'));
  outside('shared.tex', 'Shared text.\n');
  fs.symlinkSync(path.join(notes, 'linked.tex'), path.join(wb.repo, 'linked.tex'));
  fs.symlinkSync(path.join(notes, 'shared.tex'), path.join(wb.repo, 'shared.tex'));
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const count = async (root) => (await wb.status(root)).buildCount;
const errorToasts = (page) => page.eval(`[...document.querySelectorAll('.toast.error')].map((e) => e.textContent)`);
const panel = (page) => page.eval(`[...document.querySelectorAll('.build-panel')].find((e) => e.offsetParent)?.dataset.buildPanel || null`);
const badge = (page) => page.eval(`document.querySelector('.build-split .badge')?.textContent || null`);
const closeTab = async (page, name) => {
  await page.eval(`[...document.querySelectorAll('[role=tab][data-tab-id]')].find((e) => e.textContent.includes(${q(name)})).querySelector('.tab-close').click()`);
  await page.waitFor(`![...document.querySelectorAll('[role=tab][data-tab-id]')].some((e) => e.textContent.includes(${q(name)}))`);
};
/** The next build of a paper after n ended, as failed or not. */
const built = (root, n, ok) => wb.until(async () => { const s = await wb.status(root); return s.buildCount > n && s.state !== 'building' && !s.pending && s.ok === ok && s; }, 30000, `${root} to build (${ok})`);

test('a main file linked from outside: built and reported on while its tab is open, neither once it is closed; opened again, it is built afresh', { skip: paperSkip, timeout: 120000 }, async () => {
  const page = await wb.open('c.tex');
  await wb.file(page, 'linked.tex');
  await wb.until(async () => (await wb.status('linked.tex')).pdf, 30000, 'its PDF');
  let n = await count('linked.tex');
  outside('linked.tex', paper('In the notes folder. \\brokenone'));
  await built('linked.tex', n, false);
  await page.waitFor(`[...document.querySelectorAll('.build-panel')].find((e) => e.offsetParent)?.dataset.buildPanel === 'linked.tex'`, 8000);
  await closeTab(page, 'linked.tex');
  await page.waitFor(`document.querySelector('[role=tab][data-tab-id][aria-selected=true]').textContent.includes('c.tex')`);
  await sleep(300);
  n = await count('linked.tex');
  for (const w of ['two', 'three', 'four']) { outside('linked.tex', paper(`In the notes folder. \\broken${w}`)); await sleep(2200); }
  await sleep(3500);
  assert.equal(await count('linked.tex'), n, 'not built');
  assert.equal(await panel(page), null);
  assert.deepEqual(await errorToasts(page), []);
  // Opened again: what changed meanwhile is built, and its error is news.
  await wb.file(page, 'linked.tex');
  await built('linked.tex', n, false);
  await page.waitFor(`[...document.querySelectorAll('.build-panel')].find((e) => e.offsetParent)?.textContent.includes('brokenfour')`, 8000);
  n = await count('linked.tex');
  // The link's target is replaced the way sync programs do: away for a moment.
  fs.rmSync(path.join(notes, 'linked.tex'));
  await sleep(2500);
  outside('linked.tex', paper('Whole again.'));
  await built('linked.tex', n, true);
  await page.waitFor(`!document.querySelector('.build-split .badge')`);
  assert.deepEqual(page.errors, []);
});

test('two open papers include one outside file: closing one leaves it watched for the other; the closed one is not built', { skip: paperSkip, timeout: 120000 }, async () => {
  const page = await wb.open('a.tex');
  await wb.until(async () => (await wb.status('a.tex')).pdf, 30000, 'A');
  await wb.file(page, 'b.tex');
  await wb.until(async () => (await wb.status('b.tex')).pdf, 30000, 'B');
  const n = { a: await count('a.tex'), b: await count('b.tex') };
  outside('shared.tex', 'Shared text, changed.\n');
  await built('a.tex', n.a, true); await built('b.tex', n.b, true);
  await closeTab(page, 'b.tex');
  await sleep(300);
  n.a = await count('a.tex'); n.b = await count('b.tex');
  outside('shared.tex', 'Shared text, changed again.\n');
  await built('a.tex', n.a, true);
  await sleep(1500);
  assert.equal(await count('b.tex'), n.b, 'B is closed');
  // A paper only looked at (a hover, its status) is not built by itself either.
  await wb.status('c.tex');
  const c = await count('c.tex');
  wb.write('c.tex', paper('Charlie, changed.'));
  await sleep(1500);
  assert.equal(await count('c.tex'), c);
  assert.deepEqual(page.errors, []);
});

test('a paper under review closed while the agent changes it: the changes are built and ready to review when it is opened again, with no notification', { skip: paperSkip, timeout: 120000 }, async () => {
  await wb.build('a.tex');
  await wb.build('c.tex');
  const page = await wb.open('a.tex');
  await wb.file(page, 'c.tex');
  await wb.post('/api/paper/mode', { repo: wb.repo, root: 'c.tex', reviewMode: 'review' });
  wb.script({ pause: 100, blocks: [{ type: 'text', text: 'Starting.' }, { type: 'sleep', ms: 2500 }, { type: 'write', files: { 'c.tex': paper('Charlie by the agent.') } }, { type: 'text', text: 'Done.' }] });
  await wb.ask(page, 'Change C.');
  await page.waitFor(`!!document.querySelector('.agent-panel .running-line')`);
  await sleep(800);
  await closeTab(page, 'c.tex');
  await wb.idle(page);
  const r = await wb.until(async () => { const x = (await wb.get('/api/review/rounds', { repo: wb.repo })).rounds['c.tex']; return x?.status === 'ready' && x; }, 30000, 'the review');
  assert.equal(r.reviewMode, 'review', 'as it was when closed');
  assert.ok(r.after, 'with its PDF');
  assert.deepEqual(await errorToasts(page), []);
  await wb.file(page, 'c.tex');
  await page.waitFor(`!!document.querySelector('.changes-btn.active')`, 10000);
  assert.deepEqual(page.errors, []);
});

test('the same error once: a paper in the background gets one notification, another for a different error, and again after it was fixed; the panel of the one in front stays collapsed', { skip: paperSkip, timeout: 180000 }, async () => {
  outside('shared.tex', 'Shared text.\n');
  const page = await wb.open('b.tex');
  await wb.until(async () => (await wb.status('b.tex')).ok, 30000, 'B');
  await wb.file(page, 'a.tex');
  await wb.until(async () => (await wb.status('a.tex')).ok, 30000, 'A');
  await page.eval(`window.__seen = []; new MutationObserver((l) => { for (const m of l) for (const e of m.addedNodes) if (e.nodeType === 1) for (const x of [e, ...e.querySelectorAll('.toast.error')]) if (x.matches('.toast.error')) window.__seen.push(x.textContent); }).observe(document.body, { childList: true, subtree: true })`);
  const seen = () => page.eval('window.__seen.length');
  const write = async (rel, body, ok = false) => { const n = await count(rel); wb.write(rel, paper(body)); await built(rel, n, ok); };
  await write('b.tex', 'Bravo \\brokenone');
  await page.waitFor(`window.__seen.length === 1`, 8000);
  assert.match((await errorToasts(page))[0], /^b\.tex: the build failed with 1 error/);
  for (const t of ['Bravo.\n\nMore \\brokenone', 'Bravo.\n\nMore and\nmore \\brokenone here']) { await write('b.tex', t); await sleep(3600); }
  assert.equal(await seen(), 1, 'the same error');
  await write('b.tex', 'Bravo \\brokentwo');
  await page.waitFor(`window.__seen.length === 2`, 8000);
  await write('b.tex', 'Bravo.', true);
  await write('b.tex', 'Bravo \\brokentwo');
  await page.waitFor(`window.__seen.length === 3`, 8000);
  // In front: the panel, once collapsed, stays so for the same error; the badge follows the count.
  await write('a.tex', 'Alpha \\brokenone');
  await page.waitFor(`[...document.querySelectorAll('.build-panel')].some((e) => e.offsetParent)`, 8000);
  await page.click('[data-action=collapse-build-panel]');
  await write('a.tex', 'Alpha.\n\nMore \\brokenone\n\nand \\brokenone');
  await sleep(3600);
  assert.equal(await panel(page), null, 'the same error');
  assert.equal(await badge(page), '2');
  await write('a.tex', 'Alpha \\brokenthree');
  await page.waitFor(`[...document.querySelectorAll('.build-panel')].some((e) => e.offsetParent)`, 8000);
  assert.equal(await seen(), 3);
  assert.deepEqual(page.errors, []);
});
