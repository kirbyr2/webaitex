// The Return button after following a link (update43 §2): 30 s fully visible,
// then an 8 s fade; once used, 8 s and 8 s. Its time runs only while the
// document is being looked at. In real time, so side by side, a browser each.
import './fixtures/pageaddress.mjs';
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { startWorkbench, paperSkip as skip, sleep, q } from './fixtures/workbench.mjs';
import { launchBrowser } from './fixtures/browser.mjs';
import { startSite } from './fixtures/site.mjs';

const RETURN = '[data-action=return]';
const TOP = '[data-action=back-to-top]';
const words = 'Some ordinary words of the running text stand here so that there are pages to read. ';
const TEX = String.raw`\documentclass{article}
\usepackage{amsthm,hyperref}
\newtheorem{thm}{Theorem}
\begin{document}
\section{Start}
See Theorem~\ref{far} for this.

${`${words.repeat(12)}\n\n`.repeat(24)}
\section{End}
\begin{thm}\label{far} The far theorem. \end{thm}
${`${words.repeat(12)}\n\n`.repeat(6)}
\end{document}
`;
const MD = `# Start\n\nA [link](#end) down.\n\n${`${words.repeat(6)}\n\n`.repeat(30)}## End\n\n${`${words.repeat(6)}\n\n`.repeat(8)}`;
const HTML = `<!doctype html><title>x</title><body><p><a href="#end">down</a></p>${`<p>${words.repeat(6)}</p>`.repeat(40)}<h2 id="end">End</h2>${`<p>${words.repeat(6)}</p>`.repeat(12)}</body>`;
let wb = null;
const browsers = [];
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: { 'paper/main.tex': TEX, 'rail/other.tex': TEX, 'long.md': MD, 'aside.md': MD, 'page.html': HTML } }); // (a file each: reading positions are kept)
  await wb.build('paper/main.tex');
  await wb.build('rail/other.tex');
});
after(async () => { for (const b of browsers) await b.close(); if (wb) await wb.close(); });

/** A page of its own browser, always in front there. */
async function own(file) {
  const browser = await launchBrowser();
  browsers.push(browser);
  const page = await browser.newPage(wb.url(file));
  await page.waitFor(`document.querySelector('[role=tab][data-tab-id][aria-selected=true]')?.textContent.includes(${q(file.split('/').pop())})`);
  return { browser, page };
}
const top = (page, sel) => page.eval(`Math.round(document.querySelector('${sel}').scrollTop)`);
/** What is seen of the button: its opacity, null when it is gone. */
const seen = (page, sel = RETURN) => page.eval(`(() => { const b = document.querySelector('${sel}'); return b && b.offsetParent ? +getComputedStyle(b).opacity : null; })()`);
/** The seconds since t0 until the button is no longer fully visible (or, gone: true, is no longer there), looked at all along. */
async function until(page, t0, { gone = false, sel = RETURN, ms = 45000 } = {}) {
  for (;;) {
    const v = await seen(page, sel);
    const s = (Date.now() - t0) / 1000;
    if (gone ? v === null : v !== 1) return s;
    assert.ok(s * 1000 < ms, `still there after ${s} s`);
    await sleep(100);
  }
}
const near = (s, want, name) => assert.ok(s > want - 0.5 && s < want + 1.6, `${name}: ${s} s, not ${want}`);
const pdfReady = async (page) => { await page.waitFor(`document.querySelectorAll('.pdf-page .pdf-link').length > 0 && document.querySelectorAll('.pdf-page .textLayer span').length > 10`, 20000); await sleep(500); };
/** The link in the first PDF page, clicked: away from it, the pointer elsewhere. */
async function followPdf(page) {
  const l = await page.eval(`(() => { const r = document.querySelector('.pdf-page .pdf-link').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await page.clickAt(l.x, l.y);
  await page.waitFor(`!!document.querySelector('${RETURN}') && document.querySelector('.pdf-scroll').scrollTop > 1000`);
  await page.mouseTo(600, 600);
}
/** 30 s, a click in the fade goes back; then 8 s and 8 s. */
async function wholeLife(page, scroller, follow) {
  const from = await top(page, scroller);
  await follow();
  const t0 = Date.now();
  assert.ok((await top(page, scroller)) > from + 500);
  near(await until(page, t0), 30, 'fully visible');
  await sleep(3000);
  const v = await seen(page);
  assert.ok(v > 0.35 && v < 0.85, `fading: ${v}`);
  await page.click(RETURN);
  await page.waitFor(`Math.abs(document.querySelector('${scroller}').scrollTop - ${from}) < 40`);
  await page.waitFor(`!!document.querySelector('${RETURN}')`);
  await page.mouseTo(600, 600);
  const t1 = Date.now();
  near(await until(page, t1), 8, 'after Return');
  near(await until(page, t1, { gone: true }), 16, 'gone after Return');
}

describe('the Return button', { concurrency: true, skip, timeout: 120000 }, () => {
  test('a reference in a PDF: 30 s, then the fade, in which a click returns; after that 8 s and 8 s; meanwhile a Markdown preview in another browser tab keeps its own', async () => {
    const { browser, page: md } = await own('long.md');
    await md.waitFor(`!!document.querySelector('.md-doc a[href="#end"]')`);
    await md.click('.md-doc a[href="#end"]');
    await md.waitFor(`!!document.querySelector('${RETURN}')`);
    await md.mouseTo(600, 600);
    const t0 = Date.now();
    await sleep(4000);
    // Another tab, really in front of it, for three quarters of a minute.
    const pdf = await browser.newPage(wb.url('paper/main.tex'));
    const used = (Date.now() - t0) / 1000;
    await pdfReady(pdf);
    assert.equal(await md.eval('document.visibilityState'), 'hidden');
    await wholeLife(pdf, '.pdf-scroll', () => followPdf(pdf));
    assert.equal(await seen(pdf), null);
    // Gone, the shortcut still returns.
    const at = await top(pdf, '.pdf-scroll');
    await pdf.clickAt(700, 600);
    await pdf.key('Z', 'KeyZ', 90, process.platform === 'darwin' ? 6 : 9);
    await pdf.waitFor(`Math.abs(document.querySelector('.pdf-scroll').scrollTop - ${at}) > 1000`);
    await md.front();
    const t1 = Date.now();
    assert.ok(t1 - t0 > 45000);
    assert.equal(await seen(md), 1, 'there, as it was');
    const rest = await until(md, t1);
    assert.ok(Math.abs(rest + used - 30) < 2.5, `the time went on: ${used} + ${rest}`);
    assert.deepEqual([md.errors, pdf.errors], [[], []]);
  });

  test('after a jump from the navigation rail: time in another document and in another app does not count; the pointer on it keeps it and starts the time again', async () => {
    const { page } = await own('rail/other.tex');
    await page.waitFor(`document.querySelectorAll('.pdf-page .textLayer span').length > 10 && !!document.querySelector('[data-action=doc-rail-toggle]')`, 20000);
    await page.click('[data-action=doc-rail-toggle]');
    await page.waitFor(`!!document.querySelector('[data-doc-rail] .nav-rail-mark')`);
    const r = await page.eval(`(() => { const t = document.querySelector('[data-doc-rail] .nav-rail').getBoundingClientRect(); const m = [...document.querySelectorAll('[data-doc-rail] .nav-rail-mark')].pop().getBoundingClientRect(); return { x: t.left + t.width / 2, y: m.top + m.height / 2 }; })()`);
    await page.clickAt(r.x, r.y);
    await page.waitFor(`!!document.querySelector('${RETURN}')`);
    await page.mouseTo(600, 600);
    // The pointer on it: the time begins when it leaves.
    await sleep(3000);
    const b = await page.center(RETURN);
    await page.mouseTo(b.x, b.y);
    await sleep(2000);
    await page.mouseTo(600, 600);
    const t0 = Date.now();
    await sleep(2000);
    // Another document in this window; the paper is not on screen.
    await wb.file(page, 'aside.md');
    const a1 = Date.now();
    assert.equal(await seen(page), null);
    await sleep(6000);
    await page.eval(`[...document.querySelectorAll('[role=tab][data-tab-id]')].find((e) => e.textContent.includes('other.tex')).click()`);
    await page.waitFor(`!!document.querySelector('${RETURN}')`);
    let away = Date.now() - a1;
    assert.equal(await seen(page), 1);
    await sleep(1500);
    // Another app in front: the window still visible, without the focus.
    const a2 = Date.now();
    await page.eval(`document.hasFocus = () => false; window.dispatchEvent(new Event('blur'))`);
    await sleep(6000);
    await page.eval(`delete document.hasFocus; window.dispatchEvent(new Event('focus'))`);
    away += Date.now() - a2;
    near((await until(page, t0, { ms: 60000 })) - away / 1000, 30, 'looked at');
    // In the fade too: it stands still.
    await sleep(2000);
    await page.eval(`document.hasFocus = () => false; window.dispatchEvent(new Event('blur'))`);
    await sleep(300);
    const v = await seen(page);
    await sleep(3000);
    assert.ok(v > 0.4 && v < 0.95 && Math.abs((await seen(page)) - v) < 0.02, `${v} ${await seen(page)}`);
    await page.eval(`delete document.hasFocus; window.dispatchEvent(new Event('focus'))`);
    await page.waitFor(`!document.querySelector('${RETURN}')`, 9000);
    assert.deepEqual(page.errors, []);
  });

  test('the button goes just as the window gets the focus: no error', async () => {
    const { page } = await own('aside.md');
    await page.waitFor(`!!document.querySelector('.md-doc a[href="#end"]')`);
    await page.click('.md-doc a[href="#end"]');
    await page.waitFor(`!!document.querySelector('${RETURN}')`);
    // The event comes when the button has left the page and nothing has been painted since.
    await page.eval(`window.__gone = 0; new MutationObserver((l) => { if (l.some((m) => [...m.removedNodes].some((n) => n.nodeType === 1 && (n.matches('${RETURN}') || n.querySelector('${RETURN}'))))) { window.__gone += 1; window.dispatchEvent(new Event('focus')); } }).observe(document.body, { childList: true, subtree: true })`);
    await page.click(RETURN);
    await page.waitFor('window.__gone > 0');
    await sleep(300);
    assert.deepEqual(page.errors, []);
  });

  test('an HTML page: the same times', async () => {
    const { page } = await own('page.html');
    const F = `document.querySelector('.html-frame')`;
    await page.waitFor(`!!${F}?.contentDocument?.querySelector('a[href="#end"]')`);
    await sleep(500);
    await wholeLife(page, '.html-preview .md-scroll', async () => {
      const l = await page.eval(`(() => { const f = ${F}.getBoundingClientRect(); const r = ${F}.contentDocument.querySelector('a').getBoundingClientRect(); return { x: f.left + r.left + r.width / 2, y: f.top + r.top + r.height / 2 }; })()`);
      await page.clickAt(l.x, l.y);
      await page.waitFor(`!!document.querySelector('${RETURN}')`);
      await page.mouseTo(600, 600);
    });
    assert.deepEqual(page.errors, []);
  });

  test('a shared PDF: the same times', async () => {
    const site = await startSite();
    try {
      const repo = `${site.root}/project`;
      fs.mkdirSync(repo);
      execFileSync('git', ['init', '-q', repo]);
      fs.copyFileSync(`${wb.repo}/paper/main.pdf`, `${repo}/paper.pdf`);
      const user = await site.browser.newPage(`${site.base}/#/project//paper.pdf`);
      await site.signIn(user);
      const { id } = await user.eval(`fetch('/api/shares', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repo: ${q(repo)}, path: 'paper.pdf' }) }).then((r) => r.json())`);
      const page = await site.browser.newPage(`${site.base}/s/${id}`);
      await page.click('[data-action=view-online]');
      await pdfReady(page);
      await wholeLife(page, '.pdf-scroll', () => followPdf(page));
      assert.deepEqual(page.errors, []);
    } finally { await site.close(); }
  });

  test('Back to top as before: 8 s and 8 s, whether looked at or not', async () => {
    const alone = await startWorkbench({ files: { 'back.md': MD } }); // (the other pages would write over the place it was left at)
    try {
      const page = await alone.open('back.md');
      await page.waitFor(`!!document.querySelector('.md-doc h2')`);
      await sleep(1500);
      await page.eval(`document.querySelector('.md-scroll').scrollTop = 1500`);
      await sleep(1500);
      await page.reload();
      await page.mouseTo(600, 600);
      await page.waitFor(`!!document.querySelector('${TOP}')`);
      const t0 = Date.now();
      await sleep(2000);
      await page.eval(`document.hasFocus = () => false; window.dispatchEvent(new Event('blur'))`);
      near(await until(page, t0, { sel: TOP }), 8, 'fully visible');
      near(await until(page, t0, { sel: TOP, gone: true }), 16, 'gone');
      assert.deepEqual(page.errors, []);
    } finally { await alone.close(); }
  });
});
