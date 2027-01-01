// The bubbles beside the places a reply talks about, and the explanations
// they open (update46, item 7), in a paper's PDF and in a Markdown preview.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, paperSkip, skip, sleep, q } from './fixtures/workbench.mjs';
import { B, P, POPUP, bubbles, box, fill, lineOf, link, reply, shot, until } from './fixtures/marks.mjs';

const LONG = `a long explanation: ${Array.from({ length: 40 }, (_, i) => `sentence ${i + 1} says what this step is for and why it holds here`).join('; ')}; the end.`;
const PAPER = ['\\documentclass{article}', '\\usepackage{amsmath}', '\\newcommand{\\eps}{\\varepsilon}', '\\begin{document}', 'The top of it all has a first statement.\\par',
  ...fill('One', 12),
  'Here the remarkable claim meets the plain words and then a curious claim in one line.\\par',
  ...fill('Two', 12), 'A later place to look at stands here.\\par', ...fill('Three', 12), 'The bottom line has a last statement.\\par', ...fill('Four', 120), '\\end{document}', ''];
const NOTE = ['# Title', '', 'The top of it all has a first statement.', '', ...Array.from({ length: 14 }, (_, i) => [`Filler paragraph number ${i + 1} takes up room.`, '']).flat(),
  'Here the remarkable claim meets the plain words and a curious claim.', '', ...Array.from({ length: 14 }, (_, i) => [`More filler, paragraph ${i + 1}, takes up room.`, '']).flat(), 'The bottom line has a last statement.', '', ...Array.from({ length: 30 }, (_, i) => [`End filler, paragraph ${i + 1}.`, '']).flat()];
const files = { 'main.tex': PAPER, 'note.md': NOTE };
let wb = null;
before(async () => { if (skip) return; wb = await startWorkbench({ files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.join('\n')])) }); if (!paperSkip) await wb.build('main.tex'); });
after(async () => { if (wb) await wb.close(); });
afterEach(async (t) => {
  if (!wb) return;
  if (!t.passed) for (const [i, p] of wb.pages.entries()) await shot(p, `failed-${t.name.slice(0, 16).replace(/\W/g, '')}-${i}`).catch(() => {});
  await wb.reset();
});

const list = (...links) => links.map((l, i) => `${i + 1}. ${l}`).join('\n');
const KINDS = [['main.tex', 'PDF', PAPER, '.pdf-scroll', '.pdf-canvas canvas'], ['note.md', 'Markdown', NOTE, '.md-scroll', '.md-doc p']];
async function open(file, ready, opts) { const page = await wb.open(file, opts); await page.waitFor(`!!document.querySelector('${ready}')`); return page; }
async function ask(page, script, text = 'the key steps') { wb.script(script); await wb.ask(page, text); await wb.idle(page); }
/** Scroll so that a link's underline stands `at` of the document's height from its top. */
const bring = async (page, area, k, at = 0.5) => { await page.eval(`(() => { const s = document.querySelector('${area}'), a = s.getBoundingClientRect(), r = document.querySelector('.doc-mark[data-doc-mark="${k}"]').getBoundingClientRect(); s.scrollTop += r.top - a.top - s.clientHeight * ${at}; })()`); await sleep(250); };
const middle = async (page, sel) => { const r = await box(page, sel); return [r.left + r.width / 2, r.top + r.height / 2]; };
const click = async (page, k) => { await page.clickAt(...await middle(page, B(k))); await sleep(120); };
const on = (page) => page.eval(`[...new Set([...document.querySelectorAll('.doc-mark.on')].map((e) => Number(e.dataset.docMark)))].sort()`);
const text = (page) => page.eval(`(() => { const e = document.querySelector('.mark-popup .mark-explanation'); if (!e) return null; const c = e.cloneNode(true); for (const x of c.querySelectorAll('.katex-mathml, .mark-ask')) x.remove(); return c.textContent.replace(/\\s+/g, ' ').trim(); })()`);
const apart = (a, b) => a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5;
/** Select the words `from` … `to` in the document with the Text tool. */
async function select(page, root, from, to) {
  await page.click('.toolbar [data-tool=text]');
  const p = await page.waitFor(`(() => {
    const find = (words, end) => { for (const host of document.querySelectorAll('${root}')) { const w = document.createTreeWalker(host, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const i = n.data.indexOf(words); if (i < 0) continue; const r = document.createRange(); r.setStart(n, end ? i + words.length - 1 : i); r.setEnd(n, end ? i + words.length : i + 1); const b = r.getBoundingClientRect(); return { x: end ? b.right - 0.5 : b.left + 0.5, y: b.top + b.height / 2 }; } } return null; };
    const a = find(${q(from)}, false), b = find(${q(to)}, true); return a && b && [a, b];
  })()`);
  await page.drag(p[0].x, p[0].y, p[1].x, p[1].y);
  await page.waitFor(`!!document.querySelector('.note-popup')`);
}

for (const [file, name, lines, area, ready] of KINDS) {
  const NUMBER = file === 'main.tex' ? '.pdf-marker' : '.md-marker';
  test(`${name}: two marks and a Note on one line stand apart; hovering only emphasizes, a click opens and switches; the Note opens its own`, { skip: file === 'main.tex' ? paperSkip : skip, timeout: 120000 }, async () => {
    const page = await open(file, ready);
    const line = lineOf(lines, 'remarkable');
    await ask(page, reply(list(link('the first: what it claims', file, line, 'remarkable claim'), link('the second: what the other claims', file, line, 'curious claim'))));
    await until(page, [0, 1]);
    await bring(page, area, 0);
    await select(page, file === 'main.tex' ? '.textLayer' : '.md-doc', 'meets', 'plain');
    await page.eval(`document.querySelector('.note-popup textarea').focus()`);
    await page.type('my question');
    await page.key('Escape', 'Escape', 27);
    await page.waitFor(`!document.querySelector('.note-popup')`);
    const number = `${NUMBER}[data-note-id]`;
    await page.waitFor(`!!document.querySelector('${number}')`);
    const all = [B(0), B(1), number];
    const places = await Promise.all(all.map((s) => box(page, s)));
    for (let i = 0; i < 3; i += 1) for (let j = 0; j < i; j += 1) assert.ok(apart(places[i], places[j]), `${all[i]} over ${all[j]}: ${JSON.stringify(places)}`);
    for (const s of all) { const [x, y] = await middle(page, s); assert.ok(await page.eval(`!!document.elementFromPoint(${x}, ${y})?.closest(${q(s)})`), `${s} is in front`); }
    assert.equal(await page.eval(`document.querySelector(${q(B(0))}).innerText.trim()`), '', 'only the logo');
    // Hovering.
    await page.mouseTo(...await middle(page, B(0)));
    await page.waitFor(`document.querySelectorAll('.doc-mark.on').length === 1`);
    assert.deepEqual([await on(page), await text(page)], [[0], null]);
    await page.mouseTo(...await middle(page, B(1)));
    await sleep(600);
    assert.deepEqual([await on(page), await text(page)], [[1], null]);
    await shot(page, `bubbles-${name}`);
    await page.scheme('dark'); await sleep(200); await shot(page, `bubbles-${name}-dark`); await page.scheme('light');
    await page.mouseTo(20, 500);
    await page.waitFor(`!document.querySelector('.doc-mark.on')`);
    // A click opens; hovering another leaves it; a click on that one switches.
    await click(page, 0);
    assert.equal(await text(page), 'the first: what it claims');
    await page.mouseTo(...await middle(page, B(1)));
    await sleep(600);
    assert.deepEqual([await text(page), await on(page)], ['the first: what it claims', [0, 1]]);
    await page.mouseTo(20, 500);
    await sleep(100);
    assert.deepEqual(await on(page), [0], 'the open one stays emphasized');
    await click(page, 1);
    await page.mouseTo(20, 500);
    await sleep(100);
    assert.deepEqual([await text(page), await on(page), await page.eval(`document.querySelectorAll('${POPUP}').length`)], ['the second: what the other claims', [1], 1]);
    // The same bubble, a click elsewhere, Esc (twice): only the explanation closes.
    await click(page, 1);
    assert.equal(await text(page), null);
    await click(page, 0);
    const a = await box(page, area);
    await page.clickAt(a.left + 30, a.top + 60);
    await sleep(120);
    assert.equal(await text(page), null);
    await click(page, 0);
    for (let i = 0; i < 2; i += 1) { await page.key('Escape', 'Escape', 27); await sleep(100); assert.equal(await text(page), null); }
    assert.deepEqual(await bubbles(page), [0, 1]);
    // The Note's own number opens the Note.
    await page.clickAt(...await middle(page, number));
    await page.waitFor(`document.querySelector('.note-popup textarea')?.value === 'my question'`);
    assert.equal(await text(page), null);
    assert.deepEqual(page.errors, []);
  });

  test(`${name}: an open explanation leaves its lines in view, near the top and the bottom, with wide margins, in Split and on a phone; a long one scrolls to its end; formulas are set`, { skip: file === 'main.tex' ? paperSkip : skip, timeout: 240000 }, async () => {
    const at = (words) => lineOf(lines, words);
    const text1 = list(
      link('the first statement', file, at('first statement'), 'first statement'),
      link('the bound: $\\int_0^1 f^2\\,dx \\le C_\\eps$', file, at('remarkable'), 'remarkable claim'),
      link('near zero: it holds on $[0,\\varepsilon)$ and on $\\{x : |x| < 1\\}$, and $$\\sum_{k=1}^n k = \\frac{n(n+1)}{2}$$ too', file, at('curious'), 'curious claim'),
      link(LONG, file, at('last statement'), 'last statement'));
    const check = async (page, k, where, click1) => {
      await bring(page, area, k, where);
      await click1(k);
      await page.waitFor(`!!document.querySelector('${POPUP}')`);
      await sleep(150);
      const [pop, line, a, view] = [await box(page, POPUP), await box(page, `.doc-mark[data-doc-mark="${k}"]`), await box(page, area), await page.eval('[innerWidth, innerHeight]')];
      const why = `${k} at ${where}: ${JSON.stringify({ pop, line, a })}`;
      assert.ok(line.top >= a.top - 1 && line.bottom <= a.bottom + 1, `its line is in view: ${why}`);
      assert.ok(pop.top >= line.bottom - 1 || pop.bottom <= line.top + 1, `the line isn't covered: ${why}`);
      assert.ok(pop.left >= a.left - 1 && pop.right <= Math.min(view[0], a.right) + 1 && pop.top >= a.top - 1 && pop.bottom <= a.bottom + 1, `in the document: ${why}`);
      const end = await page.eval(`(() => { const e = document.querySelector('${POPUP}'); e.scrollTop = 1e6; const b = e.querySelector('.mark-ask').getBoundingClientRect(), r = e.getBoundingClientRect(); return [e.scrollHeight - e.clientHeight, b.bottom <= r.bottom + 1]; })()`);
      assert.ok(end[1], `scrolls to its end: ${why}`);
      const now = await page.eval(`(() => { const e = document.querySelector('.mark-popup .mark-explanation'); return { set: e.querySelectorAll('.katex').length, display: e.querySelectorAll('.katex-display').length, bad: e.querySelectorAll('.katex-error').length, raw: e.innerText.includes('$') }; })()`);
      await click1(k);
      await page.waitFor(`!document.querySelector('${POPUP}')`);
      return { ...now, scrolls: end[0] > 0 };
    };
    const SET = { 0: { set: 0, display: 0 }, 1: { set: 1, display: 0 }, 2: { set: 3, display: 1 }, 3: { set: 0, display: 0 } };
    const run = async (page, click1, label) => {
      for (const k of [0, 1, 2, 3]) for (const where of [0.04, 0.5, 0.9]) {
        if (k === 0 && where > 0.1) continue; // (the document begins there)
        const r = await check(page, k, where, click1);
        // (the paper's own macro is known in its PDF)
        const want = file === 'note.md' && k === 1 ? null : SET[k];
        if (want) assert.deepEqual([r.set, r.display, r.bad, r.raw], [want.set, want.display, 0, false], `${label} ${k}`);
        if (k === 3) assert.ok(r.scrolls, 'the long one scrolls');
      }
    };
    const page = await open(file, ready);
    await ask(page, reply(text1));
    await until(page, [0, 1, 2, 3]);
    const mouse = async (k) => { await click(page, k); };
    await run(page, mouse, 'wide');
    await bring(page, area, 2, 0.5); await click(page, 2); await shot(page, `open-${name}`); await click(page, 2);
    await page.click('[data-view=split]');
    await page.waitFor(`!!document.querySelector('.cm-editor')`);
    await until(page, [0, 1, 2, 3]);
    await sleep(600);
    await run(page, mouse, 'Split');
    await bring(page, area, 3, 0.9); await click(page, 3); await shot(page, `open-${name}-split`); await click(page, 3);
    assert.deepEqual(page.errors, []);
    await page.close();
    wb.pages.splice(wb.pages.indexOf(page), 1);
    const phone = await open(file, ready, { phone: true });
    await phone.click('[data-action=open-drawer]'); await phone.waitFor(`!!document.querySelector('.m-drawer [data-pane=claude]')`); await phone.click('.m-drawer [data-pane=claude]');
    await phone.waitFor(`!!document.querySelector('${P} .msg.assistant .reply-tools [data-action=mark-in-document]')`);
    await phone.eval(`document.querySelector('${P} .msg.assistant .reply-tools [data-action=mark-in-document]').click()`);
    await phone.waitFor(`!document.querySelector('.m-drawer')`);
    await until(phone, [0, 1, 2, 3]);
    await sleep(600);
    const finger = async (k) => { const [x, y] = await middle(phone, B(k)); await phone.tap(x, y); await sleep(200); };
    await run(phone, finger, 'phone');
    await bring(phone, area, 2, 0.5); await finger(2); await shot(phone, `open-${name}-phone`);
    assert.deepEqual(phone.errors, []);
  });
}

test('the bubble has the logo of the reply: Claude, Codex, Antigravity, and an icon of one\'s own', { skip, timeout: 150000 }, async () => {
  const page = await open('note.md', '.md-doc p');
  const text1 = list(link('the claim', 'note.md', lineOf(NOTE, 'remarkable'), 'remarkable claim'));
  const logo = (sel) => page.eval(`(() => { const e = document.querySelector(${q(sel)}); const i = e.querySelector('img:not(.mark-dark)'); return i ? i.getAttribute('src') : e.querySelector('svg').outerHTML.replace(/id="[^"]*"|url\\([^)]*\\)/g, ''); })()`);
  const seen = {};
  for (const agent of ['claude', 'codex', 'antigravity']) {
    const own = `.agent-panel[data-agent=${agent}]`;
    if (agent === 'claude') wb.script(reply(text1));
    if (agent === 'codex') fs.writeFileSync(path.join(wb.tmp, 'codex-script.json'), JSON.stringify([{ text: text1, pause: 0 }]));
    if (agent === 'antigravity') fs.writeFileSync(path.join(wb.tmp, 'agy-script.json'), JSON.stringify([{ text: text1 }]));
    await page.click(`[data-activity=${agent}]`);
    await page.waitFor(`!!document.querySelector('${own} textarea.general-input')`);
    assert.deepEqual(await bubbles(page), [], 'another agent\'s conversation');
    await page.eval(`document.querySelector('${own} textarea.general-input').focus()`);
    await page.type('the key steps');
    await page.click(`${own} [data-action=send]`);
    await until(page, [0]);
    await bring(page, '.md-scroll', 0);
    seen[agent] = await logo(B(0));
    assert.equal(seen[agent], await logo(`${own} .msg.assistant .reply-mark`), agent);
  }
  assert.equal(new Set(Object.values(seen)).size, 3);
  // An icon of one's own.
  const svg = path.join(wb.tmp, 'own.svg');
  fs.writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#1e5ac8"/></svg>');
  const settings = await wb.open('note.md');
  await settings.eval(`document.querySelector('button.act.settings').click()`);
  await settings.waitFor(`!!document.querySelector('.settings-cat[data-page="agents"]')`);
  await settings.click('.settings-cat[data-page="agents"]');
  await settings.waitFor(`!!document.querySelector('.settings-cat.agent-entry[data-agent=antigravity]')`);
  await settings.click('.settings-cat.agent-entry[data-agent=antigravity]');
  await settings.waitFor(`!!document.querySelector('#agent-appearance input[type=checkbox]') && !!document.querySelector('#sign-in')`, 30000);
  await sleep(800); // (the panel is drawn again once the CLI has answered)
  await settings.click('#agent-appearance input[type=checkbox]');
  await settings.waitFor(`!!document.querySelector('[data-setting=agent-icon] [data-action=upload-icon]')`, 30000);
  await settings.chooseFile([svg], () => settings.click('[data-setting=agent-icon] [data-action=upload-icon]'));
  await page.waitFor(`!!document.querySelector('${B(0)} .reply-mark.custom img')`, 15000);
  assert.equal(await logo(B(0)), await logo('.agent-panel[data-agent=antigravity] .msg.assistant .reply-mark'));
  await shot(page, 'own-icon');
  assert.deepEqual(page.errors, []);
});
