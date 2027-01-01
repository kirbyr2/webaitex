// The places a reply talks about, marked in a paper's PDF (update46, item 7):
// from the fake Claude Code's reply to the underlines and bubbles, after
// builds, in slides, and while documents, conversations and views change.
// (In Markdown: notemarks.test.js's neighbour markdownmarks.test.js; in the
// chat: markchat.test.js; the search itself: markwords.test.js.)
import './fixtures/pageaddress.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, paperSkip, sleep, q } from './fixtures/workbench.mjs';
import { B, HIDE, MARK, P, above, box, bubbles, button, fill, left, lineOf, link, marked, press, reply, shot, until } from './fixtures/marks.mjs';

const MAIN = [
  '\\documentclass{article}', '\\usepackage{amsmath,amsthm}', '\\newcommand{\\eps}{\\varepsilon}', '\\newcommand{\\norm}[1]{\\lVert #1\\rVert}', '\\textwidth=300pt',
  '\\begin{document}', 'Words before everything.\\par', ...fill('One', 5),
  'Since the domain is bounded, the space is compactly embedded in the larger one, and a subsequence converges strongly to its limit.\\par',
  'By the weak lower semicontinuity of the energy and because every one of the functions of the minimizing sequence is admissible, the limit is a minimizer.\\par',
  ...fill('Two', 3),
  'We have $\\norm{u}^2\\le C_\\eps\\norm{f}^2+\\eps$ for all $u$ in the space, and the sum is orthogonal to it.\\par',
  'Here the word counterrevolutionary stands and then disproportionateness and then incomprehensibilities one after the other.\\par',
  ...fill('Three', 2),
  '\\[', '  \\int_\\Omega \\nabla u\\cdot\\nabla v\\,dx = \\int_\\Omega f v\\,dx', '\\]',
  ...fill('Four', 40), '\\input{sections/far}', '\\end{document}', '',
];
const FAR = ['\\newpage', 'The last page speaks of a distant statement about traces.\\par', ...fill('Far', 12), ''];
const SECOND = ['\\documentclass{article}', '\\begin{document}', 'The second paper has a remarkable estimate in its first line.\\par', ...fill('Second', 20), '\\end{document}', ''];
const THIRD = ['\\documentclass{article}', '\\begin{document}', ...fill('Third', 20), '\\end{document}', ''];
const L = {
  words: link('uses compactness: the domain is bounded', 'main.tex', lineOf(MAIN, 'compactly'), 'compactly embedded'),
  long: link('lower semicontinuity', 'main.tex', lineOf(MAIN, 'semicontinuity'), 'weak lower semicontinuity of the energy and because every one'),
  hyphen: link('a broken word', 'main.tex', lineOf(MAIN, 'counterrev'), 'disproportionateness'),
  term: link('the constant: depends on $\\eps$', 'main.tex', lineOf(MAIN, 'C_'), 'C_\\eps'),
  display: link('the equation', 'main.tex', lineOf(MAIN, 'nabla'), '\\nabla u\\cdot\\nabla v'),
  none: link('nowhere', 'main.tex', lineOf(MAIN, 'C_'), 'these words are not there'),
  far: link('traces', 'sections/far.tex', 2, 'distant statement'),
  second: link('the estimate', 'second.tex', 3, 'remarkable estimate'),
};
const list = (...links) => links.map((l, i) => `${i + 1}. ${l}`).join('\n');
const FIVE = list(L.words, L.long, L.hyphen, L.term, L.display, L.none);

let wb = null;
const papers = { 'main.tex': MAIN, 'sections/far.tex': FAR, 'second.tex': SECOND, 'third.tex': THIRD };
before(async () => {
  if (paperSkip) return;
  wb = await startWorkbench({ files: Object.fromEntries(Object.entries(papers).map(([k, v]) => [k, v.join('\n')])) });
  for (const f of ['main.tex', 'second.tex', 'third.tex']) await wb.build(f);
});
after(async () => { if (wb) await wb.close(); });
afterEach(async (t) => {
  if (!wb) return;
  if (!t.passed) for (const [i, p] of wb.pages.entries()) await shot(p, `failed-${t.name.slice(0, 16).replace(/\W/g, '')}-${i}`).catch(() => {});
  await wb.reset();
  for (const [k, v] of Object.entries(papers)) if (wb.read(k) !== v.join('\n')) wb.write(k, v.join('\n'));
});

const PDF = `!!document.querySelector('.pdf-canvas canvas')`;
const top = (page) => page.eval(`document.querySelector('.pdf-scroll').scrollTop`);
const version = async (root = 'main.tex') => (await wb.status(root)).version;
/** Wait for a build of the paper after the one with this PDF. */
const built = (was, root = 'main.tex') => wb.until(async () => { const s = await wb.status(root); return s.version !== was && s.state !== 'building' && !s.pending && s; }, 60000, `${root} to build again`);
async function open(file = 'main.tex') {
  const page = await wb.open(file);
  await page.waitFor(PDF);
  return page;
}
async function ask(page, script, text = 'the key steps') {
  wb.script(script);
  await wb.ask(page, text);
}
/** Every link's words stand above its underline. */
async function right(page, words) {
  for (const [k, re] of Object.entries(words)) {
    await page.eval(`(() => { const s = document.querySelector('.pdf-scroll'); const a = s.getBoundingClientRect(); const e = document.querySelector('.doc-mark[data-doc-mark="${k}"]').getBoundingClientRect(); s.scrollTop += e.top - a.top - a.height / 2; s.scrollLeft += e.left - a.left - 60; })()`);
    await sleep(150);
    await page.waitFor(`!!document.querySelector('.textLayer span')`);
    assert.match((await above(page, k)).join(' '), re, `link ${k}`);
  }
}

test('a finished reply marks its places: words, over two lines, a word broken by a hyphen, a term, a displayed formula; what isn\'t there is counted', { skip: paperSkip, timeout: 120000 }, async () => {
  const page = await open();
  await page.eval(`document.querySelector('.pdf-scroll').scrollTop = 30`);
  await sleep(400);
  const was = [await top(page), await page.eval(`document.querySelectorAll('[role=tab][data-tab-id]').length`)];
  await ask(page, { blocks: [{ type: 'text', pieces: [FIVE.slice(0, 300), FIVE.slice(300, 700), FIVE.slice(700)], every: 500 }, { type: 'sleep', ms: 1200 }] });
  await page.waitFor(`document.querySelectorAll('${P} .msg.assistant a[data-words]').length === 6`);
  assert.deepEqual(await bubbles(page), [], 'not before the reply is finished');
  await wb.idle(page);
  await until(page, [0, 1, 2, 3, 4]);
  assert.deepEqual(await marked(page), { 0: 1, 1: 2, 2: 2, 3: 1, 4: 1 });
  await page.waitFor(`document.querySelectorAll('.marks-left').length === 1`);
  assert.deepEqual([await left(page), await button(page)], [1, 'hide']);
  assert.deepEqual([await top(page), await page.eval(`document.querySelectorAll('[role=tab][data-tab-id]').length`)], was, 'nothing scrolled or opened');
  await shot(page, 'five');
  const words = { 0: /actly embed/, 1: /eak lower semicontin.*/, 2: /isprop/, 3: /C/, 4: /∇u/ };
  await right(page, words);
  // A click on a link marks its words for a moment, not the whole block; the marks stay.
  for (const k of [0, 1]) {
    await page.click(`${P} .msg.assistant a[data-mark="${k}"]`);
    await page.waitFor(`document.querySelectorAll('.pdf-hl-sync').length === ${k + 1}`);
    const at = (sel) => page.eval(`[...document.querySelectorAll('${sel}')].map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.right, r.bottom])`);
    const [a, b] = [await at('.pdf-hl-sync'), await at(`[data-doc-mark="${k}"]`)];
    a.forEach((r, i) => r.forEach((v, j) => assert.ok(Math.abs(v - b[i][j]) < 6, `link ${k}: ${JSON.stringify([a, b])}`)));
    await page.waitFor(`!document.querySelector('.pdf-hl-sync')`, 8000);
  }
  assert.deepEqual(await bubbles(page), [0, 1, 2, 3, 4]);
  // Zoomed, in Split, scrolled, with another source file of the paper: still in place.
  for (let i = 0; i < 2; i += 1) { await page.click('[aria-label="Zoom in PDF"]'); await sleep(200); }
  await right(page, words);
  await page.click('[data-view=split]');
  await page.waitFor(`!!document.querySelector('.cm-editor') && ${PDF}`);
  await until(page, [0, 1, 2, 3, 4]);
  await right(page, words);
  await page.eval(`(() => { const e = document.querySelector('.file-select'); e.value = 'sections/far.tex'; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.waitFor(`document.querySelector('.cm-content')?.textContent.includes('distant statement')`);
  await until(page, [0, 1, 2, 3, 4]);
  await right(page, words);
  assert.equal(await button(page), 'hide');
  await shot(page, 'five-split');
  assert.deepEqual(page.errors, []);
});

test('the same on a phone: a tap opens an explanation, and a link in the chat goes to its words', { skip: paperSkip, timeout: 120000 }, async () => {
  const page = await wb.open('main.tex', { phone: true });
  await page.waitFor(PDF);
  const chat = async () => { await page.click('[data-action=open-drawer]'); await page.waitFor(`!!document.querySelector('.m-drawer [data-pane=claude]')`); await page.click('.m-drawer [data-pane=claude]'); await page.waitFor(`!!document.querySelector('${P} textarea.general-input')`); };
  await chat();
  wb.script(reply(FIVE));
  await page.click(`${P} textarea.general-input`);
  await page.type('the key steps');
  await page.click(`${P} [data-action=send]`);
  await wb.idle(page);
  await until(page, [0, 1, 2, 3, 4]);
  await page.waitFor(`!!document.querySelector('.marks-left')`);
  assert.equal(await left(page), 1);
  await page.click(`${P} .msg.assistant a[data-mark="1"]`);
  await page.waitFor(`!document.querySelector('.m-drawer') && document.querySelectorAll('.pdf-hl-sync').length === 2`);
  await sleep(400);
  const tap = async (sel) => { const r = await box(page, sel); await page.tap(r.left + r.width / 2, r.top + r.height / 2); };
  await tap(B(0));
  await page.waitFor(`document.querySelector('.mark-popup')?.textContent.startsWith('uses compactness: the domain is bounded')`);
  await shot(page, 'phone-open');
  const [line, pop] = [await box(page, '[data-doc-mark="0"]'), await box(page, '.mark-popup')];
  assert.ok(pop.top >= line.bottom || pop.bottom <= line.top, 'beside its line');
  assert.ok(pop.left >= 0 && pop.right <= 390);
  await tap(B(0));
  await page.waitFor(`!document.querySelector('.mark-popup')`);
  assert.deepEqual(await bubbles(page), [0, 1, 2, 3, 4], 'only the explanation closes');
  await right(page, { 0: /actly embed/, 1: /eak lower semicontin.*/, 4: /∇u/ });
  assert.deepEqual(page.errors, []);
});

test('after a build the marks are found again: moved, and the one whose words are gone is counted', { skip: paperSkip, timeout: 180000 }, async () => {
  const page = await open();
  await ask(page, reply(FIVE));
  await until(page, [0, 1, 2, 3, 4]);
  const y = (k) => page.eval(`document.querySelector('.doc-mark[data-doc-mark="${k}"]').getBoundingClientRect().top + document.querySelector('.pdf-scroll').scrollTop`);
  const before = [await y(0), await y(4), await top(page)];
  // Lines before: everything moves down.
  let was = await version();
  const more = [...MAIN]; more.splice(7, 0, ...fill('New', 4));
  wb.write('main.tex', more.join('\n'));
  await built(was);
  await page.waitFor(`document.querySelector('.doc-mark[data-doc-mark="0"]')?.getBoundingClientRect().top + document.querySelector('.pdf-scroll').scrollTop > ${before[0] + 20}`, 20000);
  await until(page, [0, 1, 2, 3, 4]);
  assert.ok(await y(4) > before[1] + 20);
  assert.equal(await left(page), 1);
  await right(page, { 0: /actly embed/, 1: /eak lower semicontin.*/, 4: /∇u/ });
  // The words of one place are gone.
  was = await version();
  wb.write('main.tex', more.join('\n').replace('compactly embedded in', 'a part of'));
  await built(was);
  await until(page, [1, 2, 3, 4]);
  await page.waitFor(`document.querySelector('.marks-left')?.textContent === '2'`);
  assert.equal(await button(page), 'hide');
  assert.deepEqual(page.errors, []);
});

test('a reply that changes the paper marks the PDF of the build that follows; without automatic builds, or when it fails, the one there is', { skip: paperSkip, timeout: 240000 }, async () => {
  const page = await open();
  const grown = [...MAIN]; grown.splice(7, 0, ...fill('Grown', 6));
  const words = { 0: /actly embed/, 4: /∇u/ };
  // The marks are seen only where they stand in the new PDF.
  await page.eval(`window.seen = new Set(); new MutationObserver(() => { const e = document.querySelector('.doc-mark[data-doc-mark="0"]'); if (e) window.seen.add(e.style.cssText); }).observe(document.body, { childList: true, subtree: true })`);
  const was = await version();
  const at = (text) => text.replace(/main\.tex:(\d+)/g, (_, n) => `main.tex:${Number(n) + 6}`);
  await ask(page, { blocks: [{ type: 'edit', files: { 'main.tex': grown.join('\n') } }, { type: 'text', text: at(FIVE) }] });
  await wb.idle(page);
  await built(was);
  await until(page, [0, 1, 2, 3, 4], 30000);
  await sleep(1200);
  assert.deepEqual(await bubbles(page), [0, 1, 2, 3, 4], 'they stay');
  assert.equal(await page.eval(`window.seen.size`), 1, 'none in the PDF before the build');
  await right(page, words);
  // No automatic builds: the PDF there is, at once.
  const mode = (autoBuild) => wb.post('/api/paper/mode', { repo: wb.repo, root: 'main.tex', reviewMode: 'direct', autoBuild });
  await mode(false);
  try {
    const old = await version();
    await ask(page, { blocks: [{ type: 'edit', files: { 'main.tex': [...grown.slice(0, 7), ...fill('More', 3), ...grown.slice(7)].join('\n') } }, { type: 'text', text: list(L.display, L.words, link('new words', 'main.tex', 9, 'More filler sentence number 2')) }] }, 'again');
    await wb.idle(page);
    await until(page, [0, 1]);
    await page.waitFor(`document.querySelector('.marks-left')?.textContent === '1'`);
    assert.equal(await version(), old, 'not built');
    await right(page, { 0: /∇u/, 1: /actly embed/ });
  } finally { await mode(true); }
  await wb.post('/api/paper/build', { repo: wb.repo, root: 'main.tex' });
  await until(page, [0, 1, 2], 30000);
  // A build that fails: the PDF before it.
  const good = await version();
  await ask(page, { blocks: [{ type: 'edit', files: { 'main.tex': MAIN.join('\n').replace('Words before everything', '\\undefinedcommand{x') } }, { type: 'text', text: list(L.display, L.none, L.words) }] }, 'break it');
  await wb.idle(page);
  await page.waitFor(`!!document.querySelector('.file-banner.warn')`, 60000);
  await until(page, [0, 2], 30000);
  await right(page, { 0: /∇u/, 2: /actly embed/ });
  assert.equal(await left(page), 1);
  assert.ok(good);
  wb.write('main.tex', MAIN.join('\n'));
  await wb.until(async () => { const s = await wb.status('main.tex'); return s.ok && s.state === 'idle' && !s.pending; }, 60000, 'it to build again');
  await until(page, [0, 2], 20000);
  assert.deepEqual(page.errors, []);
});

test('the same words in neighbouring lines: the one in the link\'s line, also after an earlier one is gone; twice in one line: neither', { skip: paperSkip, timeout: 180000 }, async () => {
  const near = ['\\documentclass{article}', '\\begin{document}', ...fill('Top', 3),
    'First, the energy is bounded by a constant.\\par', 'Second, the energy is bounded by another one.\\par', 'Third, the energy is bounded by both of them.\\par',
    'Here the trace is small and there the trace is small as well.\\par', ...fill('End', 5), '\\end{document}', ''];
  wb.write('near.tex', near.join('\n'));
  await wb.build('near.tex');
  const page = await open('near.tex');
  const row = (k) => page.eval(`(() => { const e = document.querySelector('.doc-mark[data-doc-mark="${k}"]').getBoundingClientRect(); const c = document.caretRangeFromPoint(e.left + 2, e.top + e.height * 0.6); const y = c.startContainer.parentElement.getBoundingClientRect(); return [...document.querySelectorAll('.textLayer span')].filter((s) => { const r = s.getBoundingClientRect(); return Math.abs(r.top - y.top) < 4; }).map((s) => s.textContent).join(''); })()`);
  await ask(page, reply(list(link('the bound', 'near.tex', lineOf(near, 'Second,'), 'the energy is bounded'), link('which one', 'near.tex', lineOf(near, 'Here the'), 'the trace is small'))));
  await until(page, [0]);
  await page.waitFor(`document.querySelector('.marks-left')?.textContent === '1'`);
  assert.match(await row(0), /^Second/);
  const was = await version('near.tex');
  wb.write('near.tex', [...near.slice(0, 2), ...fill('New', 3), ...near.slice(2).filter((x) => !x.startsWith('First'))].join('\n'));
  await built(was, 'near.tex');
  await page.waitFor(`document.querySelector('.textLayer')?.textContent.includes('New filler')`);
  await until(page, [0]);
  assert.match(await row(0), /^Second/);
  assert.equal(await left(page), 1);
  assert.deepEqual(page.errors, []);
});

const inFront = (page) => page.eval(`document.querySelector('[role=tab][data-tab-id][aria-selected=true]')?.textContent.trim()`);
test('two papers: each is marked when it is shown, Hide marks clears both; with a third in front nothing opens by itself, the button opens the first quoted one; from the source into Split', { skip: paperSkip, timeout: 240000 }, async () => {
  const page = await open();
  const both = list(L.words, L.second, L.far);
  await ask(page, reply(both));
  await wb.idle(page);
  await until(page, [0, 2]);
  assert.deepEqual([await button(page), await left(page)], ['hide', 0]);
  await wb.file(page, 'second.tex');
  await page.waitFor(PDF);
  await until(page, [1]);
  await right(page, { 1: /remarkable estim/ });
  await wb.tab(page, 'main.tex');
  await until(page, [0, 2]);
  await wb.claude(page);
  assert.equal(await button(page), 'hide');
  await press(page, HIDE);
  await until(page, []);
  assert.equal(await button(page), 'mark');
  await wb.tab(page, 'second.tex');
  await page.waitFor(PDF);
  await sleep(1000);
  assert.deepEqual([await bubbles(page), await button(page)], [[], 'mark']);
  // A third paper in front.
  await wb.file(page, 'third.tex');
  await page.waitFor(PDF);
  await ask(page, reply(both), 'and again');
  await wb.idle(page);
  await sleep(1500);
  assert.deepEqual([await inFront(page), await bubbles(page), await button(page)], ['third.tex', [], 'mark']);
  await press(page, MARK);
  await page.waitFor(`document.querySelector('[role=tab][data-tab-id][aria-selected=true]')?.textContent.includes('main.tex')`);
  await until(page, [0, 2]);
  assert.equal(await button(page), 'hide');
  // Its first place is in view.
  await page.waitFor(`(() => { const a = document.querySelector('.pdf-scroll').getBoundingClientRect(), r = document.querySelector('[data-doc-mark="0"]').getBoundingClientRect(); return r.top > a.top && r.bottom < a.bottom; })()`);
  // Only the source is showing: the button reads Mark, and a click goes to Split.
  await page.click('[data-view=tex]');
  await page.waitFor(`!document.querySelector('.pdf-canvas')`);
  await sleep(300);
  assert.equal(await button(page), 'mark');
  await press(page, MARK);
  await page.waitFor(`!!document.querySelector('.cm-editor') && ${PDF}`);
  await until(page, [0, 2]);
  assert.equal(await button(page), 'hide');
  assert.deepEqual(page.errors, []);
});

test('the marks stay when a message is sent and after a reply without any; new ones replace them all; an old reply\'s again; gone in another conversation and after a reload', { skip: paperSkip, timeout: 240000 }, async () => {
  const page = await open();
  await ask(page, reply(list(L.words, L.long)));
  await until(page, [0, 1]);
  await right(page, { 0: /actly embed/ });
  await ask(page, { blocks: [{ type: 'sleep', ms: 1500 }, { type: 'text', text: 'Nothing to mark here.' }] }, 'thanks');
  await sleep(700);
  assert.deepEqual(await bubbles(page), [0, 1], 'while the next one is written');
  await wb.idle(page);
  await sleep(1800);
  assert.deepEqual([await bubbles(page), await button(page)], [[0, 1], null], 'after a reply without marks');
  assert.equal(await page.eval(`document.querySelectorAll('${P} ${HIDE}').length`), 1, 'its own button still hides them');
  await ask(page, reply(list(L.display, L.term, L.hyphen)), 'more');
  await until(page, [0, 1, 2]);
  await right(page, { 0: /∇u/, 2: /isprop/ });
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('${P} [data-action=mark-in-document], ${P} [data-action=hide-marks]')].map((e) => e.dataset.action)`), ['mark-in-document', 'hide-marks']);
  // The first reply's again.
  await press(page, MARK, 3);
  await until(page, [0, 1]);
  await right(page, { 0: /actly embed/, 1: /eak lower/ });
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('${P} [data-action=mark-in-document], ${P} [data-action=hide-marks]')].map((e) => e.dataset.action)`), ['hide-marks', 'mark-in-document']);
  // Another conversation, and back: only the button brings them back.
  const first = await page.eval(`document.querySelector('${P} .conv-tab.active, ${P} [role=tab][aria-selected=true]').textContent.trim()`);
  await page.click(`${P} .conv-new`);
  await until(page, []);
  await page.eval(`[...document.querySelectorAll('${P} [role=tab]')].find((e) => e.textContent.trim() === ${q(first)}).click()`);
  await page.waitFor(`document.querySelectorAll('${P} .msg.assistant').length === 3`);
  await sleep(1500);
  assert.deepEqual([await bubbles(page), await button(page)], [[], 'mark']);
  await press(page, MARK);
  await until(page, [0, 1, 2]);
  await page.reload();
  await page.waitFor(`document.querySelectorAll('${P} .msg.assistant').length === 3 && ${PDF}`);
  await sleep(1500);
  assert.deepEqual([await bubbles(page), await button(page)], [[], 'mark']);
  await press(page, MARK, 3);
  await until(page, [0, 1]);
  assert.deepEqual(page.errors, []);
});

const BEAMER = (() => { try { return !execFileSync('kpsewhich', ['beamer.cls'], { encoding: 'utf8' }).trim(); } catch { return true; } })();
test('slides: words that stand once are marked, in every step that shows them; the same words twice on a slide aren\'t', { skip: paperSkip || (BEAMER && 'beamer is not installed'), timeout: 240000 }, async () => {
  const deck = ['\\documentclass{beamer}', '\\begin{document}',
    '\\begin{frame}{One}', 'The opening claim of the talk.', '\\end{frame}',
    '\\begin{frame}{Two}', 'The estimate comes at once.', '', '\\pause', 'Then the compactness argument.', '', '\\pause', 'And the limit.', '\\end{frame}',
    '\\begin{frame}{Three}', 'A small term here and a small term there.', '\\end{frame}', '\\end{document}', ''];
  wb.write('slides.tex', deck.join('\n'));
  await wb.build('slides.tex');
  const page = await open('slides.tex');
  await ask(page, reply(list(link('the claim', 'slides.tex', 4, 'opening claim'), link('the estimate: in all three steps', 'slides.tex', 7, 'estimate comes'), link('compactness', 'slides.tex', 10, 'compactness argument'), link('which', 'slides.tex', 16, 'small term'))));
  const steps = (k) => page.eval(`[...new Set([...document.querySelectorAll('.doc-mark[data-doc-mark="${k}"]')].map((e) => Number(e.closest('.pdf-page').dataset.page)))]`);
  await until(page, [0, 1, 2]);
  await page.waitFor(`document.querySelector('.marks-left')?.textContent === '1'`);
  assert.deepEqual([await steps(0), await steps(1), await steps(2)], [[1], [2, 3, 4], [3, 4]]);
  assert.equal(await page.eval(`document.querySelectorAll('${B(1)}').length`), 3, 'a bubble in each step');
  await shot(page, 'slides');
  const was = await version('slides.tex');
  wb.write('slides.tex', [...deck.slice(0, 2), '\\begin{frame}{New}', 'A new first slide.', '\\end{frame}', ...deck.slice(2)].join('\n'));
  await built(was, 'slides.tex');
  await page.waitFor(`document.querySelectorAll('.pdf-page').length === 6`);
  await page.waitFor(`document.querySelectorAll('${B(1)}').length === 3`);
  assert.deepEqual([await steps(0), await steps(1), await steps(2)], [[2], [3, 4, 5], [4, 5]]);
  assert.deepEqual(page.errors, []);
});
