// Links in the chat on a phone (update40 §3): the document goes to its place
// behind the chat, the chat slides away to it, already drawn, and Back opens
// the chat again where it was read, over the document as it was before.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, paperSkip, q, sleep } from './fixtures/workbench.mjs';

const fill = (name, n = 34) => Array.from({ length: n }, (_, i) => `${name} filler sentence number ${i + 1} stands on a line of its own here.\\par`);
const MAIN = [
  '\\documentclass{article}', '\\usepackage{amsthm}', '\\newtheorem{theorem}{Theorem}[section]', '\\begin{document}',
  '\\section{One}', 'Opening words of the paper.\\par', ...fill('One'), '\\newpage', ...['Two', 'Three', 'Four', 'Five'].flatMap((s) => [`\\section{${s}}`, ...fill(s), '\\newpage']),
  '\\section{Six}', ...fill('Six', 12), '\\begin{theorem}\\label{thm:main} The main claim holds. \\end{theorem}', ...fill('Later', 8), 'Marked sentence near the end \\cite{k12}.\\par', ...fill('Last', 8), '\\newpage',
  '\\begin{thebibliography}{99}', ...Array.from({ length: 12 }, (_, i) => `\\bibitem{k${i + 1}} Author ${i + 1}, The book number ${i + 1}.`), '\\end{thebibliography}', '\\end{document}', '',
];
const lineOf = MAIN.findIndex((x) => x.includes('Marked sentence')) + 1;
const NOTES = ['# Notes', '', ...Array.from({ length: 60 }, (_, i) => `Paragraph ${i + 1} of the notes. ${'Words of the notes. '.repeat(12)}\n`)].join('\n');
const noteLine = NOTES.split('\n').findIndex((x) => x.startsWith('Paragraph 40 ')) + 1;
const LINKS = `[main.tex:${lineOf}](main.tex:${lineOf}), Theorem \\ref{thm:main}, \\cite{k12}, [notes.md:${noteLine}](notes.md:${noteLine}), [main.tex:2](main.tex:2), [gone.tex](gone.tex:3)`;
const words = (n, s) => Array.from({ length: n }, (_, i) => `${s} ${i + 1}. ${'Some words of the reply. '.repeat(8)}`).join('\n\n');
const REPLY = `${words(8, 'Before')}\n\nLinks: ${LINKS}.\n\n${words(14, 'After')}`;

let wb = null;
before(async () => {
  if (paperSkip) return;
  wb = await startWorkbench({ files: { 'main.tex': MAIN.join('\n'), 'notes.md': NOTES } });
  await wb.build('main.tex');
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const P = '.agent-panel[data-agent=claude]';
const M = `${P} .msg.assistant`;
const linkOf = (at) => ({ line: `${at} a.file-ref[data-file-ref="main.tex:${lineOf}"]`, thm: `${at} a.tex-ref[data-ref-key="thm:main"]`, cite: `${at} a.tex-ref[data-ref-key="k12"]`, md: `${at} a.file-ref[data-file-ref^="notes.md"]`, pre: `${at} a.file-ref[data-file-ref="main.tex:2"]`, gone: `${at} a.file-ref[data-file-ref="gone.tex:3"]` });
const A = linkOf(M);
const BOX = `${P} textarea.general-input`;
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
const openChat = async (page) => {
  await page.eval(`document.querySelector('[data-action=open-agent]').click()`);
  if (!(await page.eval(`!!document.querySelector('${P}')`))) await page.click('.m-panes [data-pane=claude]');
  await page.waitFor(`!!document.querySelector('${BOX}')`);
};
/** A phone with a document in front and the reply in the chat over it. */
async function replied(file, { suggestion } = {}) {
  const page = await wb.open(file, { phone: true });
  await page.waitFor(`!!document.querySelector('.pdf-page .textLayer span, .md-doc p')`, 20000); // (a document that comes to the front closes the chat)
  await openChat(page);
  wb.script({ blocks: [{ type: 'text', text: REPLY }], suggestion });
  await page.eval(`document.querySelector('${BOX}').focus()`);
  await page.type('go');
  await page.click(`${P} [data-action=send]`);
  await page.waitFor(`!!document.querySelector('${A.md}') && !!document.querySelector('${A.thm}') && !!document.querySelector('${A.cite}')`, 20000);
  await wb.idle(page);
  await page.eval(`document.activeElement.blur()`);
  return page;
}
/** Scroll the chat, as a reader does, until the link stands this far below the top. */
async function bring(page, a, px = 200) {
  for (let i = 0; i < 8; i += 1) { await page.eval(`(() => { const l = document.querySelector('${P} .messages'); l.dispatchEvent(new Event('touchmove', { bubbles: true })); l.scrollTop += document.querySelector('${a}').getBoundingClientRect().top - l.getBoundingClientRect().top - ${px}; })()`); await sleep(100); }
}
const top = (page, sel) => page.eval(`Math.round(document.querySelector('${sel}').getBoundingClientRect().top)`);
/** (Where it is: page.center would scroll the chat.) */
const tap = async (page, a) => { const c = await page.eval(`(() => { const r = document.querySelector('${a}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`); await page.tap(c.x, c.y); };
/** From now on, note in every frame what can be seen of the document: its pages (n! : not drawn), 'loading', 'none', with its scroll offset. */
const watch = (page) => page.eval(`(() => {
  window.seen = []; window.viewer = document.querySelector('.pdf-viewer'); const run = window.run = {};
  const step = () => {
    if (window.run !== run) return;
    const d = document.querySelector('.m-drawer'); const r = d && d.getBoundingClientRect();
    if (!d || r.left > 1 || r.right < innerWidth - 1) {
      const s = document.querySelector('.m-doc .pdf-scroll, .m-doc .md-scroll'); const cover = document.querySelector('.m-doc .m-loading');
      let now = 'none';
      if (cover) now = 'loading';
      else if (s && s.matches('.md-scroll')) now = 'md@' + Math.round(s.scrollTop);
      else if (s) { const b = s.getBoundingClientRect(); now = [...s.querySelectorAll('.pdf-page')].filter((p) => { const x = p.getBoundingClientRect(); return x.bottom > b.top + 1 && x.top < b.bottom - 1; }).map((p) => p.dataset.page + (p.querySelector('canvas') ? '' : '!')).join('+') + '@' + Math.round(s.scrollTop); }
      if (seen[seen.length - 1] !== now) seen.push(now);
    }
    requestAnimationFrame(step);
  };
  step();
})()`);
const seen = (page) => page.eval('window.seen');
const closed = `!document.querySelector('.m-drawer')`;
const opened = `!!document.querySelector('${P}') && !document.querySelector('.m-drawer-back.leaving')`;
const inPdf = (w) => `(() => { const s = document.querySelector('.pdf-scroll'); if (!s) return false; const b = s.getBoundingClientRect(); return [...document.querySelectorAll('.pdf-page .textLayer span')].some((x) => { if (!x.textContent.includes(${q(w)})) return false; const r = x.getBoundingClientRect(); return r.top >= b.top && r.bottom <= b.bottom; }); })()`;
const inMd = (w) => `(() => { const s = document.querySelector('.m-doc .md-scroll'); if (!s) return false; const b = s.getBoundingClientRect(); return [...s.querySelectorAll('p')].some((x) => { if (!x.textContent.includes(${q(w)})) return false; const r = x.getBoundingClientRect(); return r.bottom > b.top && r.top < b.bottom; }); })()`;
const scrolled = (page) => page.eval(`Math.round(document.querySelector('.m-doc .pdf-scroll, .m-doc .md-scroll').scrollTop)`);
/** The first page read a little way down: where Back has to lead in the end. */
async function read(page) {
  await page.waitFor(`document.querySelectorAll('.pdf-page').length === 7 && !!document.querySelector('.pdf-page[data-page="1"] canvas')`, 20000);
  await page.eval(`document.querySelector('.pdf-scroll').scrollTop = 60`);
  await sleep(600);
  return scrolled(page);
}
const PLACES = [['line', inPdf('Marked sentence')], ['thm', inPdf('The main claim')], ['cite', inPdf('The book number 12')], ['md', inMd('Paragraph 40 ')]];

/** Tap a link and check everything the reader sees; then Back to the chat, and Back to the document. */
async function follow(page, a, there, { what, back = true, mark = true }) {
  const from = await scrolled(page);
  const at = await top(page, a);
  await watch(page);
  await tap(page, a);
  await page.waitFor(closed, 6000);
  await page.waitFor(there, 100).catch(() => { throw new Error(`${what}: not there once the chat is closed`); });
  if (mark) assert.equal(await page.eval(`!!document.querySelector('.m-doc .pdf-hl-sync, .m-doc .md-flash')`), true, `${what}: marked`);
  await sleep(900);
  const frames = await seen(page);
  assert.equal(frames.length, 1, `${what}: one picture and no other: ${JSON.stringify(frames)}`);
  assert.doesNotMatch(frames[0], /!|none|loading/, what);
  assert.equal(await page.eval(there), true, what);
  if (!back) return;
  await page.eval('history.back()');
  await page.waitFor(opened, 4000).catch(() => { throw new Error(`${what}: Back did not open the chat`); });
  await page.waitFor(`!!document.querySelector('${a}')`, 5000);
  await sleep(900);
  assert.ok(Math.abs(await top(page, a) - at) <= 3, `${what}: the chat is at ${await top(page, a)}, it was at ${at}`);
  await page.waitFor(`!!document.querySelector('.m-doc .pdf-scroll')`, 5000);
  await page.waitFor(`Math.abs(document.querySelector('.m-doc .pdf-scroll').scrollTop - ${from}) <= 2`, 5000).catch(async () => { throw new Error(`${what}: behind the chat at ${await scrolled(page)}, not ${from}`); });
}

test('a tap on a line, a theorem, a citation and a Markdown line: one movement, the same PDF, drawn and marked; Back to the message, and Back to the paper where it was', { skip: paperSkip, timeout: 150000 }, async () => {
  const page = await replied('main.tex');
  await page.click('[data-action=close-drawer]');
  const at = await read(page);
  await openChat(page);
  await page.eval(`(() => { const e = document.querySelector('${BOX}'); e.focus(); })()`);
  await page.type('not sent yet');
  await page.eval(`document.activeElement.blur()`);
  await bring(page, A.line);
  for (const [k, there] of PLACES) {
    await follow(page, A[k], there, { what: k });
    if (k !== 'md') assert.equal(await page.eval(`window.viewer.isConnected`), true, `${k}: the PDF was not loaded again`);
    assert.equal(await page.eval(`document.querySelector('${BOX}').value`), 'not sent yet');
  }
  await shot(page, 'phone-back');
  await page.eval('history.back()');
  await page.waitFor(closed, 4000);
  await sleep(600);
  assert.ok(Math.abs(await scrolled(page) - at) <= 2, `the paper is at ${await scrolled(page)}, it was at ${at}`);
  assert.match(await page.eval(`document.querySelector('.m-title').textContent`), /main\.tex/);
  assert.deepEqual(page.errors, []);
});

test('the suggested next message and the first line of a sent Note; the suggestion is there again', { skip: paperSkip, timeout: 120000 }, async () => {
  await wb.put('/api/settings', { predictNext: { claude: true } });
  const page = await replied('main.tex', { suggestion: `Compare [main.tex:${lineOf}](main.tex:${lineOf}) with \\cite{k12}.` });
  const S = linkOf(`${P} .suggestion .suggestion-text`);
  await page.waitFor(`!!document.querySelector('${S.line}') && !!document.querySelector('${S.cite}')`, 15000);
  await page.eval(`(() => { const l = document.querySelector('${P} .messages'); l.scrollTop = l.scrollHeight; })()`);
  await sleep(300);
  for (const [k, there] of [PLACES[0], PLACES[2]]) await follow(page, S[k], there, { what: `suggestion: ${k}` });
  assert.equal(await page.eval(`!!document.querySelector('${S.cite}')`), true, 'the suggestion is there again');
  await page.waitFor(`!document.querySelector('${BOX}').disabled`);
  // A sent Note's first line (typed here as the agent gets it).
  wb.script({ blocks: [{ type: 'text', text: 'Yes.' }] });
  await page.eval(`document.querySelector('${BOX}').focus()`);
  await page.type(`[main.tex:${lineOf}](<main.tex:${lineOf}>)`);
  await page.click(`${P} [data-action=send]`);
  const N = `${P} .msg.user a.file-ref`;
  await page.waitFor(`!!document.querySelector('${N}')`, 10000);
  await wb.idle(page);
  await page.eval(`document.activeElement.blur()`);
  await sleep(500);
  await follow(page, N, PLACES[0][1], { what: 'a sent Note' });
  assert.deepEqual(page.errors, []);
});

test('with the keyboard open: it closes, and the document does not move afterwards; in landscape too', { skip: paperSkip, timeout: 120000 }, async () => {
  const page = await replied('main.tex');
  await bring(page, A.line);
  await page.eval(`document.querySelector('${BOX}').focus()`);
  await page.screen(390, 480); // (the keyboard)
  await sleep(500);
  await bring(page, A.line, 60);
  const at = await top(page, A.line);
  await watch(page);
  await tap(page, A.line);
  await page.waitFor(`document.activeElement === document.body`, 300);
  await sleep(150);
  await page.screen(390, 844); // it goes
  await page.waitFor(closed, 6000);
  await sleep(900);
  const frames = await seen(page);
  assert.equal(frames.length, 1, JSON.stringify(frames));
  assert.equal(await page.eval(PLACES[0][1]), true);
  await page.eval('history.back()');
  await page.waitFor(opened, 4000);
  await sleep(900);
  assert.ok(Math.abs(await top(page, A.line) - at) <= 3, 'the message is where it was');
  assert.equal(await page.eval(`document.activeElement === document.querySelector('${BOX}')`), false, 'without the keyboard');
  await page.screen(844, 390);
  await sleep(500);
  await bring(page, A.thm, 60);
  await follow(page, A.thm, PLACES[1][1], { what: 'landscape' });
  assert.deepEqual(page.errors, []);
});

/** Answers to these requests come later. */
const slow = (page, url, ms) => page.eval(`(() => { const f = window.fetch; window.fetch = async (u, ...a) => { if (String(u && u.url || u).includes(${q(url)})) await new Promise((r) => setTimeout(r, ${ms})); return f(u, ...a); }; })()`);

test('a slow connection: the tap shows at once, the chat goes after a second, and the document says it is loading, shows no other page, then the place', { skip: paperSkip, timeout: 120000 }, async () => {
  const page = await replied('main.tex');
  await bring(page, A.line);
  const was = await scrolled(page);
  await slow(page, '/api/paper/line-preview', 2200);
  await watch(page);
  const t0 = Date.now();
  await tap(page, A.line);
  await page.waitFor(`!!document.querySelector('${A.line}.going')`, 200);
  await page.waitFor(closed, 6000);
  const took = Date.now() - t0;
  assert.ok(took > 900 && took < 2000, `${took} ms`);
  assert.equal(await page.eval(`/Loading/.test(document.querySelector('.m-loading')?.textContent || '')`), true);
  await shot(page, 'phone-loading');
  await page.waitFor(`!document.querySelector('.m-loading')`, 6000);
  await page.waitFor(PLACES[0][1], 300);
  await sleep(600);
  const frames = await seen(page);
  assert.deepEqual([frames.length, frames[0]], [2, 'loading'], JSON.stringify(frames));
  // Back while it is still on its way: the paper where it was, and nothing moves later.
  await page.eval('history.back()');
  await page.waitFor(opened, 4000);
  await sleep(700);
  await tap(page, A.line);
  await sleep(300);
  await page.eval('history.back()');
  await page.waitFor(closed, 1500);
  await sleep(2600);
  assert.ok(Math.abs(await scrolled(page) - was) <= 2, `${await scrolled(page)}, it was at ${was}`);
  assert.equal(await page.eval(`!!document.querySelector('.m-drawer, .m-loading')`), false);
  // The same with the loading document in front: the chat again.
  await openChat(page);
  await bring(page, A.line);
  await tap(page, A.line);
  await page.waitFor(`!!document.querySelector('.m-loading')`, 3000);
  await page.eval('history.back()');
  await page.waitFor(opened, 3000);
  await sleep(2600);
  assert.equal(await page.eval(opened), true, 'nothing closes it later');
  assert.ok(Math.abs(await scrolled(page) - was) <= 2);
  assert.deepEqual(page.errors, []);
});

test('a file that is gone and a line without a place: said so, and the chat stays; with no document open Back leads to the chat; Forward and a reload keep both', { skip: paperSkip, timeout: 120000 }, async () => {
  let page = await replied('main.tex');
  await bring(page, A.line);
  await tap(page, A.gone);
  await page.waitFor(`/gone\\.tex does not exist/.test(document.querySelector('.toast')?.textContent || '')`, 5000);
  await tap(page, A.pre);
  await page.waitFor(`[...document.querySelectorAll('.toast')].some((x) => /not in the PDF/.test(x.textContent) && !x.querySelector('[data-action=show-split]'))`, 5000);
  await sleep(1300);
  assert.equal(await page.eval(opened), true, 'the chat stays');
  assert.equal(await page.eval(`!!document.querySelector('.going')`), false);
  assert.equal(await page.eval(`history.state.webaitex.over`), 1);
  // There, back, forward: the same place again.
  const from = await scrolled(page);
  await tap(page, A.cite);
  await page.waitFor(closed, 6000);
  await sleep(500);
  const there = await scrolled(page);
  await page.eval('history.back()');
  await page.waitFor(opened, 4000);
  await sleep(700);
  await page.eval('history.forward()');
  await page.waitFor(closed, 4000);
  await page.waitFor(`Math.abs(document.querySelector('.m-doc .pdf-scroll').scrollTop - ${there}) <= 2`, 4000);
  // Reloaded there: Back still opens the chat at the message.
  await sleep(700);
  await page.reload();
  await page.waitFor(`!!document.querySelector('.m-workbench .pdf-page canvas')`, 20000);
  await page.eval('history.back()');
  await page.waitFor(opened, 6000);
  await page.waitFor(`(() => { const e = document.querySelector('${A.cite}'); if (!e) return false; const y = e.getBoundingClientRect().top; return y > 60 && y < 700; })()`, 8000);
  await page.waitFor(`Math.abs((document.querySelector('.m-doc .pdf-scroll') || {}).scrollTop - ${from}) <= 2`, 6000);
  assert.deepEqual(page.errors, []);
  // Nothing open: the chat is all there is.
  await page.click('.m-panes [data-pane=files]');
  await page.click('.m-open-docs .m-row button[aria-label^="Close"]');
  await page.click('.m-panes [data-pane=claude]');
  await page.waitFor(`!!document.querySelector('${A.md}')`, 8000);
  await sleep(500);
  await bring(page, A.md);
  await watch(page);
  await tap(page, A.md);
  await page.waitFor(closed, 6000);
  await page.waitFor(PLACES[3][1], 200);
  await sleep(700);
  assert.equal((await seen(page)).length, 1, JSON.stringify(await seen(page)));
  await page.eval('history.back()');
  await page.waitFor(opened, 4000);
  await page.waitFor(`!!document.querySelector('.m-empty') && !!document.querySelector('${A.md}')`, 4000);
  assert.deepEqual(page.errors, []);
});
