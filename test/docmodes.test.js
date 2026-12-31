// Each open document's own Automatic build and Review mode (update38): kept
// on the server while any page has the document open, shared by all devices,
// starting from the settings; and their switches in the toolbar's dropdowns.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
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
before(async () => { if (!paperSkip) wb = await startWorkbench({ files: { 'a.tex': paper('Alpha'), 'b.tex': paper('Bravo'), 'c.tex': paper('Charlie'), 'd.tex': paper('Delta') } }); });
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

const SWITCH = '.changes-dock [data-action=review-each-change] input';
const reviewOn = (page) => page.waitFor(`(() => { const e = document.querySelector('${SWITCH}'); return e && (e.checked ? 'on' : 'off'); })()`);
const waiting = (page) => page.eval(`document.querySelectorAll('.change-card .btn.icon.accept').length`);
const roundOf = async (root, id = null) => wb.until(async () => { const r = (await wb.get('/api/review/rounds', { repo: wb.repo })).rounds[root]; return r && r.id !== id && ['ready', 'reviewed', 'applied', 'done'].includes(r.status) && r; }, 40000, `the round of ${root}`);

test('Review each change stands in the review panel (update44): there before any change; on for A only, one turn that edits both: A\'s changes wait, B\'s are applied; switched off, those still wait and the panel stays; the next edits are applied; another device follows, back to the default once closed', { skip: paperSkip }, async () => {
  await wb.build('a.tex');
  await wb.build('b.tex');
  const page = await wb.open('b.tex');
  await wb.file(page, 'a.tex');
  assert.equal(await page.eval(`!!document.querySelector('.changes-chevron') || document.querySelectorAll('.toolbar .changes-btn').length !== 1`), false, 'one button, no arrow');
  await page.click('.changes-btn');
  await page.waitFor(`!!document.querySelector('.changes-dock.empty')`);
  assert.equal(await page.eval(`document.querySelector('.review-switch').previousElementSibling.classList.contains('review-first')`), true, 'right after the order');
  assert.equal(await reviewOn(page), 'off');
  await page.click('.changes-dock [data-action=review-each-change]');
  await wb.until(async () => (await wb.status('a.tex')).reviewMode === 'review');
  assert.equal((await wb.status('b.tex')).reviewMode, 'direct');
  assert.equal(await reviewOn(page), 'on');
  assert.ok(await page.eval(`!!document.querySelector('.changes-dock.empty')`), 'the panel stays');
  // The button closes and opens it; a right-click opens it with the source first.
  await page.click('.changes-btn');
  await page.waitFor(`!document.querySelector('.changes-dock')`);
  await page.eval(`document.querySelector('.changes-btn').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
  await page.waitFor(`document.querySelector('.review-first [aria-checked=true]')?.textContent === 'Source first'`);
  assert.equal(await page.eval(`!!document.querySelector('.context-menu')`), false);
  await page.click('.changes-btn');
  await page.waitFor(`!document.querySelector('.changes-dock')`);
  // Another device has it open.
  const other = await wb.open('a.tex');
  await other.click('.changes-btn');
  assert.equal(await reviewOn(other), 'on');
  // The turn is asked from B and edits both.
  await wb.tab(page, 'b.tex');
  wb.script({ write: { 'a.tex': paper('Alpha by the agent'), 'b.tex': paper('Bravo by the agent') }, blocks: [{ type: 'text', text: 'Edited both.' }] });
  await wb.ask(page, 'Edit both papers.');
  await wb.idle(page);
  const rounds = await wb.until(async () => { const r = (await wb.get('/api/review/rounds', { repo: wb.repo })).rounds; return r['a.tex']?.status === 'ready' && r['b.tex']?.status === 'ready' && r; }, 40000, 'both rounds');
  assert.deepEqual([rounds['a.tex'].reviewMode, rounds['b.tex'].reviewMode], ['review', 'direct']);
  assert.deepEqual([rounds['a.tex'].items.map((i) => i.file), rounds['b.tex'].items.map((i) => i.file)], [['a.tex'], ['b.tex']]);
  assert.equal(await page.eval(`!!document.querySelector('.changes-btn.active')`), false, 'B: no review opened');
  // B's switch is its own.
  await page.click('.changes-btn');
  assert.equal(await reviewOn(page), 'off');
  await page.click('.changes-btn');
  await wb.tab(page, 'a.tex');
  await page.waitFor(`!!document.querySelector('.changes-btn.active')`, 10000);
  await page.waitFor(`document.querySelectorAll('.change-card .btn.icon.accept').length > 0`, 10000);
  // Off with changes waiting: they wait, the panel stays, the other device follows.
  const n = await waiting(page);
  await page.click('.changes-dock [data-action=review-each-change]');
  await other.waitFor(`document.querySelector('${SWITCH}')?.checked === false`);
  await sleep(600);
  assert.equal(await waiting(page), n);
  assert.ok((await wb.get('/api/review/rounds', { repo: wb.repo })).rounds['a.tex'].items.every((i) => i.status === 'pending'));
  // The next edits are applied at once.
  wb.script({ write: { 'a.tex': paper('Alpha once more') }, blocks: [{ type: 'text', text: 'Again.' }] });
  await wb.ask(page, 'And A again.');
  await wb.idle(page);
  const next = await roundOf('a.tex', rounds['a.tex'].id);
  assert.equal(next.reviewMode, 'direct');
  // The small button: the default in Settings, still Direct edits.
  assert.equal(await other.eval(`document.querySelector('.changes-dock [data-action=default-reviewMode]').title`), 'Go to default settings');
  await other.click('.changes-dock [data-action=default-reviewMode]');
  await other.waitFor(`document.activeElement?.matches('[data-setting=reviewMode]')`);
  assert.equal(await other.eval(`document.activeElement.value`), 'direct');
  await page.click('.changes-dock [data-action=review-each-change]');
  await wb.until(async () => (await wb.status('a.tex')).reviewMode === 'review');
  for (const p of [page, other]) await p.eval(`[...document.querySelectorAll('[role=tab][data-tab-id]')].find((e) => e.textContent.includes('a.tex')).querySelector('.tab-close').click()`);
  await wb.until(async () => (await wb.status('a.tex')).reviewMode === 'direct', 5000, 'the default');
  for (const p of [page, other]) assert.deepEqual(p.errors, []);
});

test('Review each change switched on while a reply runs counts for all its changes; a phone has the switch in "…"', { skip: paperSkip }, async () => {
  await wb.build('a.tex');
  const page = await wb.open('a.tex');
  const go = path.join(wb.tmp, 'go');
  fs.rmSync(go, { force: true });
  wb.script({ write: { 'a.tex': paper('Alpha while it runs') }, waitFile: go, blocks: [{ type: 'text', text: 'Done.' }] });
  await wb.ask(page, 'Edit A.');
  const phone = await wb.open('a.tex', { phone: true });
  await phone.click('.menu-toggle');
  assert.equal(await switchOn(phone, 'review-each-change'), 'off');
  await phone.click('.menu [data-action=review-each-change]');
  await wb.until(async () => (await wb.status('a.tex')).reviewMode === 'review');
  fs.writeFileSync(go, '');
  await wb.idle(page);
  const r = await wb.until(async () => { const x = (await wb.get('/api/review/rounds', { repo: wb.repo })).rounds['a.tex']; return x?.status === 'ready' && x; }, 40000, 'the round');
  assert.deepEqual([r.reviewMode, r.items.every((i) => i.status === 'pending')], ['review', true]);
  for (const p of [page, phone]) assert.deepEqual(p.errors, []);
});

for (const [locale, scheme] of [['en', 'light'], ['zh', 'dark']]) test(`the review panel's bar at every width, ${locale}, ${scheme}: the switch keeps its label, Accept all and Reject all stay whole, nothing is cut off; the toolbar has no arrow beside Changes, and "…" no switch`, { skip: paperSkip }, async () => {
  const file = locale === 'en' ? 'c.tex' : 'd.tex'; // (no round of changes yet)
  await wb.build(file);
  const page = await wb.open(file, { width: 1600, languages: locale === 'zh' ? ['zh-CN', 'zh'] : ['en'] });
  if (scheme === 'dark') await page.scheme('dark');
  await page.eval(`[...document.querySelectorAll('.toolbar .seg button')].at(-1).click()`);
  await page.waitFor(`!!document.querySelector('.splitter.h')`);
  const look = async (name) => {
    for (const w of [1000, 760, 560, 430, 330]) {
      await page.eval(`(document.querySelector('.toolbar').closest('.main').style.maxWidth = '${w}px')`);
      await sleep(350);
      const bar = await page.eval(`(() => {
        const head = document.querySelector('.dock-head'); const h = head.getBoundingClientRect();
        const whole = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.left >= h.left - 1 && r.right <= h.right + 1 && e.scrollWidth <= e.clientWidth + 1 && r.height < 40; };
        const label = document.querySelector('.review-switch label span'); const seg = document.querySelector('.review-first');
        return { over: head.scrollWidth - head.clientWidth, all: [label, seg, ...document.querySelectorAll('.dock-decide .btn')].filter((e) => !whole(e)).map((e) => e.outerHTML.slice(0, 80)),
          besides: Math.abs(label.getBoundingClientRect().top - seg.getBoundingClientRect().top) < 12, lines: Math.round(h.height), label: label.textContent, arrow: !!document.querySelector('.changes-chevron') };
      })()`);
      if (process.env.SHOTS) fs.writeFileSync(path.join(process.env.SHOTS, `dock-${locale}-${name}-${w}.png`), await page.screenshot());
      assert.deepEqual([bar.over > 0, bar.all, bar.arrow], [false, [], false], `${name} ${w}: ${JSON.stringify(bar)}`);
      assert.equal(bar.label, locale === 'zh' ? '逐条审阅改动' : 'Review each change');
      if (w >= 760) assert.ok(bar.besides, `${name} ${w}: beside the order`);
    }
    await page.eval(`(document.querySelector('.toolbar').closest('.main').style.maxWidth = '280px')`);
    await page.waitFor(`document.querySelector('.toolbar').dataset.level >= 4`);
    await page.click('.toolbar .menu-toggle');
    await page.waitFor(`!!document.querySelector('.toolbar .menu .changes-btn')`);
    assert.equal(await page.eval(`!!document.querySelector('.toolbar .menu [data-action=review-each-change]')`), false);
    await page.key('Escape', 'Escape', 27);
  };
  await page.click('.changes-btn');
  await page.waitFor(`!!document.querySelector('.changes-dock.empty')`);
  await page.click('.changes-dock [data-action=review-each-change]');
  await look('empty');
  await page.eval(`(document.querySelector('.toolbar').closest('.main').style.maxWidth = '')`);
  wb.script({ write: { [file]: paper('Words by the agent') }, blocks: [{ type: 'text', text: 'Edited.' }] });
  await wb.ask(page, 'Edit A.');
  await page.waitFor(`document.querySelectorAll('.change-card').length > 0`, 40000);
  await look('changes');
  assert.deepEqual(page.errors, []);
});
