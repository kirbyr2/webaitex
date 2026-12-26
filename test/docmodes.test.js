// Each open document's own Automatic build and Review mode (update38): kept
// on the server while any page has the document open, shared by all devices,
// starting from the settings; and their switches in the toolbar's dropdowns.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { DocModes } from '../server/docmodes.js';
import { startWorkbench, paperSkip, sleep } from './fixtures/workbench.mjs';

test('modes start from the settings in effect when a document opens; they stay while a page has it open and start again after the last one closes it', async () => {
  const settings = { autoBuild: true, reviewMode: 'direct' };
  const log = [];
  const m = new DocModes(() => settings, { graceMs: 30, awayMs: 90, opened: (r) => log.push(`+${r}`), closed: (r, { reviewMode }) => log.push(`-${r} ${reviewMode}`) });
  m.open('a.tex');
  m.page('pc', ['a.tex', 'b.tex']);
  m.set('a.tex', { autoBuild: false });
  assert.deepEqual([m.of('a.tex').autoBuild, m.of('b.tex').autoBuild], [false, true]);
  // The default changes: open documents keep theirs, a closed one follows it.
  settings.autoBuild = false;
  assert.deepEqual([m.of('a.tex').autoBuild, m.of('b.tex').autoBuild, m.of('c.tex').autoBuild], [false, true, false]);
  settings.autoBuild = true;
  // A second device has it open too; the first closes it.
  m.page('phone', ['a.tex']);
  m.page('pc', ['b.tex']);
  assert.equal(m.of('a.tex').autoBuild, false);
  m.page('phone', []);
  assert.equal(m.isOpen('a.tex'), false, 'closed on every device');
  assert.equal(m.of('a.tex').autoBuild, true);
  // A reload: the page is back (as a new one) before the grace ends.
  m.set('b.tex', { reviewMode: 'review' });
  m.pageGone('pc', { closed: true });
  m.page('pc-reloaded', ['b.tex']);
  await sleep(60);
  assert.equal(m.of('b.tex').reviewMode, 'review');
  // The reloaded page took the old one's place: closing the document there closes it at once.
  m.page('x', ['e.tex'], 'browser 1');
  m.set('e.tex', { reviewMode: 'review' });
  m.pageGone('x', { closed: true });
  m.page('x2', ['e.tex'], 'browser 1');
  assert.equal(m.of('e.tex').reviewMode, 'review');
  m.page('x2', [], 'browser 1');
  assert.equal(m.isOpen('e.tex'), false);
  // A lost connection keeps it for longer; a page that never comes back lets go in the end.
  m.pageGone('pc-reloaded');
  await sleep(50);
  assert.equal(m.of('b.tex').reviewMode, 'review');
  await sleep(80);
  assert.equal(m.of('b.tex').reviewMode, 'direct');
  // Opened by a request whose page never names it.
  m.open('d.tex');
  assert.equal(m.isOpen('d.tex'), true);
  await sleep(60);
  assert.equal(m.isOpen('d.tex'), false);
  // Each opening and the last closing once, with the modes it had (update39).
  assert.deepEqual(log, ['+a.tex', '+b.tex', '-a.tex direct', '+e.tex', '-e.tex review', '-b.tex review', '+d.tex', '-d.tex direct']);
  assert.throws(() => m.set('a.tex', { autoBuild: 'no' }), /true or false/);
  assert.throws(() => m.set('a.tex', { reviewMode: 'maybe' }), /Invalid/);
  m.dispose();
});

const paper = (word) => `\\documentclass{article}\n\\begin{document}\n${word} text of the paper.\n\\end{document}\n`;
let wb = null;
before(async () => { if (!paperSkip) wb = await startWorkbench({ files: { 'a.tex': paper('Alpha'), 'b.tex': paper('Bravo') } }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const openMenu = async (page, button) => { await page.click(button); await page.waitFor(`!!document.querySelector('.context-menu')`); };
const closeMenu = async (page) => { await page.key('Escape', 'Escape', 27); await page.waitFor(`!document.querySelector('.context-menu')`); };
const switchOn = (page, action) => page.waitFor(`(() => { const e = document.querySelector('.menu [data-action=${action}] input'); return e && (e.checked ? 'on' : 'off'); })()`);

test('Automatic build: switched off for A only, on every device; the default and B stay; "Go to default settings" focuses Build mode; closed everywhere, A follows the default again', { skip: paperSkip }, async () => {
  await wb.build('a.tex');
  await wb.build('b.tex');
  const page = await wb.open('b.tex');
  await wb.file(page, 'a.tex');
  await openMenu(page, '.build-chevron');
  // The switch is the first row, with the mode in effect.
  assert.equal(await page.eval(`!!document.querySelector('.context-menu > :first-child [data-action=auto-build]')`), true);
  assert.equal(await switchOn(page, 'auto-build'), 'on');
  await page.click('.context-menu [data-action=auto-build]');
  await page.waitFor(`document.querySelector('.context-menu [data-action=auto-build] input')?.checked === false`);
  await wb.until(async () => (await wb.status('a.tex')).autoBuild === false);
  await closeMenu(page);
  // A waits for a manual build, B builds.
  const [a0, b0] = [await wb.status('a.tex'), await wb.status('b.tex')];
  wb.write('a.tex', paper('Alpha edited'));
  wb.write('b.tex', paper('Bravo edited'));
  await wb.until(async () => (await wb.status('b.tex')).buildCount > b0.buildCount, 30000);
  await page.waitFor(`document.querySelector('.build-pending')?.textContent === 'Build pending'`);
  await sleep(1200);
  assert.equal((await wb.status('a.tex')).buildCount, a0.buildCount);
  // Another tab and back; another device: still off there. The default is unchanged.
  await wb.tab(page, 'b.tex');
  await openMenu(page, '.build-chevron');
  assert.equal(await switchOn(page, 'auto-build'), 'on');
  await closeMenu(page);
  await wb.tab(page, 'a.tex');
  const other = await wb.open('a.tex');
  await openMenu(other, '.build-chevron');
  assert.equal(await switchOn(other, 'auto-build'), 'off');
  const phone = await wb.open('a.tex', { phone: true });
  await phone.click('.m-toolbar .menu-toggle');
  assert.equal(await switchOn(phone, 'auto-build'), 'off');
  // (Another window in front closed the menu.)
  await openMenu(other, '.build-chevron');
  await other.click('.context-menu [data-action=default-autoBuild]');
  await other.waitFor(`document.activeElement?.matches('[data-setting=autoBuild]')`);
  assert.equal(await other.eval(`document.activeElement.value`), 'auto', 'Settings: still Automatic');
  assert.equal(await other.eval(`!!document.querySelector('[data-scope-bar]')`), true, 'at the repository scope');
  assert.equal((await wb.status('a.tex')).autoBuild, false, 'looking at the default changes nothing');
  // A reload keeps it; changing the default leaves open documents alone.
  await page.goto(wb.url());
  await page.waitFor(`!!document.querySelector('.build-chevron')`);
  await wb.put('/api/repo/settings', { repo: wb.repo, set: { autoBuild: false } });
  assert.deepEqual([(await wb.status('a.tex')).autoBuild, (await wb.status('b.tex')).autoBuild], [false, true]);
  await wb.put('/api/repo/settings', { repo: wb.repo, unset: ['autoBuild'] });
  // Closed on every device, A opens with the default again, and builds.
  for (const p of [page, other]) {
    await p.eval(`[...document.querySelectorAll('[role=tab][data-tab-id]')].find((e) => e.textContent.includes('a.tex')).querySelector('.tab-close').click()`);
  }
  await sleep(300);
  assert.equal((await wb.status('a.tex')).autoBuild, false, 'the phone still has it open');
  await phone.key('Escape', 'Escape', 27);
  await phone.click('[data-action=open-drawer]');
  await phone.waitFor(`!!document.querySelector('.m-open-docs')`);
  await phone.eval(`(() => { const row = [...document.querySelectorAll('.m-open-docs .m-row')].find((e) => e.textContent.includes('a.tex')); row.querySelector('[aria-label^=Close]').click(); })()`);
  await wb.until(async () => (await wb.status('a.tex')).autoBuild === true, 5000, 'the default');
  await wb.file(page, 'a.tex');
  await wb.until(async () => (await wb.status('a.tex')).buildCount > a0.buildCount, 30000, 'an automatic build');
  for (const p of [page, other, phone]) assert.deepEqual(p.errors, []);
});

test('Review each change: on for A only, from the Review button\'s menu; one turn that edits both: A\'s changes wait for review, B\'s count as direct edits; on another device too, back to the default once closed', { skip: paperSkip }, async () => {
  await wb.build('a.tex');
  await wb.build('b.tex');
  const page = await wb.open('b.tex');
  await wb.file(page, 'a.tex');
  await openMenu(page, '.changes-chevron');
  assert.equal(await page.eval(`!!document.querySelector('.context-menu > :first-child [data-action=review-each-change]')`), true);
  assert.equal(await switchOn(page, 'review-each-change'), 'off');
  await page.click('.context-menu [data-action=review-each-change]');
  await wb.until(async () => (await wb.status('a.tex')).reviewMode === 'review');
  assert.equal((await wb.status('b.tex')).reviewMode, 'direct');
  await closeMenu(page);
  // The button itself opens the comparison, as before.
  await page.click('.changes-btn');
  await page.waitFor(`document.querySelector('.changes-btn').classList.contains('active')`);
  await page.click('.changes-btn');
  await page.waitFor(`!document.querySelector('.changes-btn').classList.contains('active')`);
  // The turn is asked from B and edits both.
  await wb.tab(page, 'b.tex');
  wb.script({ write: { 'a.tex': paper('Alpha by the agent'), 'b.tex': paper('Bravo by the agent') }, blocks: [{ type: 'text', text: 'Edited both.' }] });
  await wb.ask(page, 'Edit both papers.');
  await wb.idle(page);
  const rounds = await wb.until(async () => { const r = (await wb.get('/api/review/rounds', { repo: wb.repo })).rounds; return r['a.tex']?.status === 'ready' && r['b.tex']?.status === 'ready' && r; }, 40000, 'both rounds');
  assert.deepEqual([rounds['a.tex'].reviewMode, rounds['b.tex'].reviewMode], ['review', 'direct']);
  assert.deepEqual([rounds['a.tex'].items.map((i) => i.file), rounds['b.tex'].items.map((i) => i.file)], [['a.tex'], ['b.tex']]);
  assert.equal(await page.eval(`!!document.querySelector('.changes-btn.active')`), false, 'B: no review opened');
  await wb.tab(page, 'a.tex');
  await page.waitFor(`!!document.querySelector('.changes-btn.active')`, 10000);
  // Another device; Settings still says Direct edits.
  const other = await wb.open('a.tex');
  await openMenu(other, '.changes-chevron');
  assert.equal(await switchOn(other, 'review-each-change'), 'on');
  await other.click('.context-menu [data-action=default-reviewMode]');
  await other.waitFor(`document.activeElement?.matches('[data-setting=reviewMode]')`);
  assert.equal(await other.eval(`document.activeElement.value`), 'direct');
  // Narrow: the Review button goes into "…", and its switch with it.
  await other.eval(`(document.querySelector('.main').style.maxWidth = '330px')`);
  await other.waitFor(`document.querySelector('.toolbar').dataset.level >= 4`);
  assert.equal(await other.eval(`!!document.querySelector('.toolbar .changes-split')`), false);
  await other.click('.toolbar .menu-toggle');
  assert.equal(await switchOn(other, 'review-each-change'), 'on');
  assert.equal(await other.eval(`!!document.querySelector('.toolbar .menu .changes-btn')`), true);
  for (const p of [page, other]) await p.eval(`[...document.querySelectorAll('[role=tab][data-tab-id]')].find((e) => e.textContent.includes('a.tex')).querySelector('.tab-close').click()`);
  await wb.until(async () => (await wb.status('a.tex')).reviewMode === 'direct', 5000, 'the default');
  for (const p of [page, other]) assert.deepEqual(p.errors, []);
});
