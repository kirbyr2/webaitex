// The places a reply talks about, marked in the previews of Markdown notes
// (update46, item 7): what docmarks.test.js checks for papers.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';
import { HIDE, MARK, P, bubbles, button, left, lineOf, link, marked, press, reply, shot, until } from './fixtures/marks.mjs';

const para = (name, n) => Array.from({ length: n }, (_, i) => [`${name} paragraph number ${i + 1} only takes up room in this note.`, '']).flat();
const NOTE = ['# Title', '', ...para('First', 3),
  'We take a minimizing sequence in the space and **extract a subsequence** that converges.', '',
  'See [the compact embedding theorem](other.md) for why, and $C_\\varepsilon \\le 1$ for the constant.', '',
  'The energy is bounded from below by zero.', 'The energy is bounded from above by one.', 'The energy is bounded in the whole space.', '',
  'A norm here and a norm there.', '', '$$', '\\int_\\Omega |\\nabla u|^2\\,dx', '$$', '', ...para('Last', 30), 'The very end speaks of traces.', ''];
const OTHER = ['# Other', '', 'This note states a compactness result.', '', ...para('Other', 5), ''];
const THIRD = ['# Third', '', ...para('Third', 5), ''];
const at = (text, lines = NOTE) => lineOf(lines, text);
const L = {
  plain: link('the sequence: it exists by the definition of the infimum', 'note.md', at('minimizing'), 'minimizing sequence'),
  bold: link('the subsequence', 'note.md', at('minimizing'), 'extract a subsequence'),
  label: link('the theorem', 'note.md', at('theorem'), 'compact embedding'),
  formula: link('the constant', 'note.md', at('theorem'), 'C_\\varepsilon \\le 1'),
  display: link('the energy', 'note.md', at('nabla'), '\\int_\\Omega |\\nabla u|^2\\,dx'),
  none: link('nowhere', 'note.md', at('minimizing'), 'words that are not there'),
  other: link('compactness', 'other.md', 3, 'compactness result'),
  bold2: link('the subsequence', 'note.md', at('minimizing'), '**extract a subsequence** that'),
};
const list = (...links) => links.map((l, i) => `${i + 1}. ${l}`).join('\n');
const FILES = { 'note.md': NOTE, 'other.md': OTHER, 'third.md': THIRD };
let wb = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: Object.fromEntries(Object.entries(FILES).map(([k, v]) => [k, v.join('\n')])) }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async (t) => {
  if (!wb) return;
  if (!t.passed) for (const [i, p] of wb.pages.entries()) await shot(p, `failed-${t.name.slice(0, 16).replace(/\W/g, '')}-${i}`).catch(() => {});
  await wb.reset();
  for (const [k, v] of Object.entries(FILES)) wb.write(k, v.join('\n'));
});

const DOC = `!!document.querySelector('.md-doc p')`;
async function open(file = 'note.md') {
  const page = await wb.open(file);
  await page.waitFor(DOC);
  return page;
}
async function ask(page, script, text = 'the key steps') { wb.script(script); await wb.ask(page, text); await wb.idle(page); }
/** What stands above a link's underline: the characters whose middle is over it; a formula counts as its TeX. */
const over = (page, k) => page.eval(`(() => {
  const rows = [...document.querySelectorAll('.doc-mark[data-doc-mark="${k}"]')].map((e) => e.getBoundingClientRect());
  const inside = (r) => rows.some((m) => { const x = r.left + r.width / 2, y = r.top + r.height / 2; return r.width && x > m.left - 1 && x < m.right + 1 && y > m.top && y < m.bottom + 1; });
  let s = '';
  for (const t of document.querySelectorAll('.md-doc [data-tex]')) if (!t.parentElement.closest('[data-tex]') && inside(t.getBoundingClientRect())) s += '{' + t.dataset.tex + '}';
  const w = document.createTreeWalker(document.querySelector('.md-doc'), NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) { if (n.parentElement.closest('.katex')) continue; for (let i = 0; i < n.length; i += 1) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getClientRects()[0]; if (b && inside(b)) s += n.data[i]; } }
  return s;
})()`);
const WORDS = { 0: 'minimizing sequence', 1: 'extract a subsequence', 2: 'compact embedding', 3: /^\{\$?C_\\varepsilon \\le 1/, 4: /^\{\$*\n?\\int_/ };
async function right(page, words = WORDS) {
  await until(page, Object.keys(words).map(Number));
  await sleep(250);
  for (const [k, want] of Object.entries(words)) { const s = (await over(page, k)).trim(); if (want instanceof RegExp) assert.match(s, want, `link ${k}`); else assert.equal(s, want, `link ${k}`); }
}
const inFront = (page) => page.eval(`document.querySelector('[role=tab][data-tab-id][aria-selected=true]')?.textContent.trim()`);
const scrollTop = (page) => page.eval(`document.querySelector('.md-scroll').scrollTop`);

test('words, bold words, words in a link\'s label, formulas; what isn\'t there is counted; in place with larger text, zoomed, in Split and after changes of the file', { skip, timeout: 150000 }, async () => {
  const page = await open();
  await page.eval(`document.querySelector('.md-scroll').scrollTop = 12`);
  await ask(page, reply(list(L.plain, L.bold, L.label, L.formula, L.display, L.none)));
  await right(page);
  await page.waitFor(`!!document.querySelector('.marks-left')`);
  assert.deepEqual([await left(page), await button(page), await scrollTop(page)], [1, 'hide', 12]);
  await shot(page, 'note');
  // A click on a link marks its words for a moment, not the whole block; the marks stay.
  for (const k of [1, 3]) {
    await page.click(`${P} .msg.assistant a[data-mark="${k}"]`);
    await page.waitFor(`!!document.querySelector('.md-flash.words')`);
    const at = (sel) => page.eval(`[...document.querySelectorAll('${sel}')].map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.right, r.bottom])`);
    const [a, b] = [await at('.md-flash.words'), await at(`[data-doc-mark="${k}"]`)];
    assert.equal(a.length, b.length);
    a.forEach((r, i) => r.forEach((v, j) => assert.ok(Math.abs(v - b[i][j]) < 6, `link ${k}: ${JSON.stringify([a, b])}`)));
    await page.waitFor(`!document.querySelector('.md-flash')`, 8000);
  }
  await page.eval(`document.querySelector('.md-scroll').scrollTop = 12`);
  await page.click('.toolbar button[aria-label="Larger text"]');
  await right(page);
  const p = await page.eval(`(() => { const r = document.querySelector('.md-scroll').getBoundingClientRect(); return { x: r.left + 200, y: r.top + 150 }; })()`);
  for (let i = 0; i < 3; i += 1) await page.wheel(p.x, p.y, 0, -8, 2);
  await sleep(500);
  await right(page);
  await page.click('[data-view=split]');
  await page.waitFor(`!!document.querySelector('.cm-editor')`);
  await right(page);
  await shot(page, 'note-split');
  await page.click('[data-view=preview]');
  await page.waitFor(`!document.querySelector('.cm-editor')`);
  // Lines before, and other words in the same paragraph: the marks move by themselves, nothing scrolls.
  const was = await scrollTop(page);
  wb.write('note.md', [NOTE[0], '', ...para('New', 2), ...NOTE.slice(1)].join('\n').replace('We take a', 'Now we take, as always, a'));
  await page.waitFor(`document.querySelector('.md-doc').textContent.includes('New paragraph')`);
  await right(page);
  assert.ok(Math.abs(await scrollTop(page) - was) < 3 || was > 0, 'not scrolled');
  // One place is gone.
  wb.write('note.md', NOTE.join('\n').replace('compact embedding', 'well-known'));
  await until(page, [0, 1, 3, 4]);
  await page.waitFor(`document.querySelector('.marks-left')?.textContent === '2'`);
  assert.deepEqual(page.errors, []);
});

test('the same words in neighbouring lines: the one in the link\'s line, also after an earlier one is gone; twice in one line: neither; Markdown\'s own marks in the quotation', { skip, timeout: 90000 }, async () => {
  const page = await open();
  await ask(page, reply(list(link('the bound', 'note.md', at('from above'), 'The energy is bounded'), link('which', 'note.md', at('A norm'), 'norm'), L.bold2)));
  const after = () => page.eval(`(() => { const m = document.querySelector('.doc-mark[data-doc-mark="0"]').getBoundingClientRect(); const c = document.caretRangeFromPoint(m.right + 4, m.top + m.height / 2); return c.startContainer.data.slice(c.startOffset - 2, c.startOffset + 12).trim(); })()`);
  await until(page, [0, 2]);
  await page.waitFor(`document.querySelector('.marks-left')?.textContent === '1'`);
  assert.match(await after(), /from above/);
  assert.equal((await over(page, 2)).trim(), 'extract a subsequence that');
  wb.write('note.md', [NOTE[0], '', ...para('New', 2), ...NOTE.slice(1).filter((x) => !x.includes('from below'))].join('\n'));
  await page.waitFor(`document.querySelector('.md-doc').textContent.includes('New paragraph')`);
  await until(page, [0, 2]);
  await sleep(300);
  assert.match(await after(), /from above/);
  assert.equal(await left(page), 1);
  assert.deepEqual(page.errors, []);
});

test('two notes: each is marked when it is shown, Hide marks clears both; with a third in front the button opens the first quoted one and goes to its place', { skip, timeout: 150000 }, async () => {
  const page = await open();
  const both = list(link('the end', 'note.md', at('traces'), 'speaks of traces'), L.other, L.plain);
  await sleep(300);
  const was = await scrollTop(page);
  await ask(page, reply(both));
  await until(page, [0, 2]);
  assert.equal(await scrollTop(page), was);
  await wb.file(page, 'other.md');
  await until(page, [1]);
  assert.equal((await over(page, 1)).trim(), 'compactness result');
  await wb.tab(page, 'note.md');
  await until(page, [0, 2]);
  await wb.claude(page);
  await press(page, HIDE);
  await until(page, []);
  await wb.tab(page, 'other.md');
  await sleep(600);
  assert.deepEqual([await bubbles(page), await button(page)], [[], 'mark']);
  await wb.file(page, 'third.md');
  await ask(page, reply(both), 'and again');
  await sleep(1200);
  assert.deepEqual([await inFront(page), await bubbles(page), await button(page)], ['third.md', [], 'mark']);
  await press(page, MARK);
  await page.waitFor(`document.querySelector('[role=tab][data-tab-id][aria-selected=true]')?.textContent.includes('note.md')`);
  await until(page, [0, 2]);
  const seen = (k) => `(() => { const a = document.querySelector('.md-scroll').getBoundingClientRect(), r = document.querySelector('[data-doc-mark="${k}"]').getBoundingClientRect(); return r.top > a.top && r.bottom < a.bottom; })()`;
  await page.waitFor(seen(2)); // (the uppermost)
  // Already in the document quoted: the click scrolls to the first place there.
  await press(page, HIDE);
  await page.eval(`document.querySelector('.md-scroll').scrollTop = 1e6`);
  await sleep(300);
  await press(page, MARK);
  await page.waitFor(seen(2));
  // Only the source is showing.
  await page.click('[data-view=source]');
  await page.waitFor(`!document.querySelector('.md-doc')`);
  await sleep(300);
  assert.equal(await button(page), 'mark');
  await press(page, MARK);
  await page.waitFor(`!!document.querySelector('.cm-editor') && ${DOC}`);
  await until(page, [0, 2]);
  assert.equal(await button(page), 'hide');
  assert.deepEqual(page.errors, []);
});

test('the marks stay when a message is sent and after a reply without any; new ones replace them all; an old reply\'s again; gone in another conversation and after a reload', { skip, timeout: 150000 }, async () => {
  const page = await open();
  await ask(page, reply(list(L.plain, L.bold)));
  await until(page, [0, 1]);
  await ask(page, reply('Nothing to mark here.'), 'thanks');
  await sleep(1800);
  assert.deepEqual([await bubbles(page), await button(page)], [[0, 1], null]);
  await ask(page, reply(list(L.formula, L.label, L.display)), 'more');
  await right(page, { 0: WORDS[3], 1: WORDS[2], 2: WORDS[4] });
  await press(page, MARK, 3);
  await right(page, { 0: WORDS[0], 1: WORDS[1] });
  const first = await page.eval(`document.querySelector('${P} [role=tab][aria-selected=true]').textContent.trim()`);
  await page.click(`${P} .conv-new`);
  await until(page, []);
  await page.eval(`[...document.querySelectorAll('${P} [role=tab]')].find((e) => e.textContent.trim() === ${q(first)}).click()`);
  await page.waitFor(`document.querySelectorAll('${P} .msg.assistant').length === 3`);
  await sleep(1200);
  assert.deepEqual([await bubbles(page), await button(page)], [[], 'mark']);
  await page.reload();
  await page.waitFor(`document.querySelectorAll('${P} .msg.assistant').length === 3 && ${DOC}`);
  await sleep(1200);
  assert.deepEqual([await bubbles(page), await button(page)], [[], 'mark']);
  await press(page, MARK, 3);
  await right(page, { 0: WORDS[0], 1: WORDS[1] });
  assert.deepEqual(page.errors, []);
});
