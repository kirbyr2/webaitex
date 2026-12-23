// The suggested next message shows formulas, references and file links as a
// reply does; its links open inside the input and accept on the strip; what
// is inserted is its source (update38 §13).
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startWorkbench, paperSkip, sleep, q } from './fixtures/workbench.mjs';

const DEEP = 'chapters/appendix/with/a/long/path/estimates.md';
const TEXT = `Check that $\\Rbig_{\\alpha}$ in \\eqref{eq:main} matches [${DEEP}:7](${DEEP}#L7) and \\cite{Knu84}`;
const PAPER = '\\documentclass{article}\n\\usepackage{amsmath}\n\\newcommand{\\Rbig}{\\mathbb{R}}\n\\usepackage{amssymb}\n\\begin{document}\nText before.\n\\begin{equation}\\label{eq:main}\n  a = b\n\\end{equation}\nSee \\cite{Knu84}.\n\\begin{thebibliography}{9}\\bibitem{Knu84} D. Knuth, The book.\\end{thebibliography}\n\\end{document}\n';
let wb = null;
before(async () => { if (!paperSkip) { wb = await startWorkbench({ files: { 'paper.tex': PAPER, [DEEP]: Array.from({ length: 20 }, (_, i) => `Estimate number ${i + 1}.`).join('\n\n') } }); await wb.put('/api/settings', { predictNext: { claude: true } }); await wb.build('paper.tex'); } });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const P = '.agent-panel[data-agent=claude]';
const BOX = `${P} .general-input`;
const OVER = `${P} .suggestion .suggestion-text`;
const STRIP = `${P} [data-suggestion-preview] .suggestion-text`;
const val = (page) => page.eval(`document.querySelector('${BOX}').value`);
const drafts = (page) => page.eval(`document.querySelectorAll('.draft-strip .draft-tab[data-draft-id]').length`);
const tabs = (page) => page.eval(`[...document.querySelectorAll('[data-tab-id]')].map((x) => x.textContent).join('|')`);
/** What a rendered suggestion shows: no TeX source, compact link, both references as links. */
const rendered = (page, sel) => page.waitFor(`(() => { const e = document.querySelector('${sel}'); return !!e && !!e.querySelector('.katex .mathbb') && !/Rbig|eqref|cite/.test([...e.childNodes].map((n) => { const c = n.cloneNode(true); if (c.querySelectorAll) c.querySelectorAll('annotation, .katex-mathml').forEach((x) => x.remove()); return c.textContent; }).join('')) && /\\(1\\)/.test(e.textContent) && !e.textContent.includes('${DEEP}') && e.querySelector('a.file-ref').textContent.includes('estimates.md') && e.querySelectorAll('a.tex-ref').length === 2; })()`, 15000);
async function suggested({ phone = false } = {}) {
  const page = await wb.open('paper.tex', phone ? { phone: true } : {});
  if (phone) {
    await page.waitFor('!!document.querySelector("[data-action=open-agent]")'); await page.click('[data-action=open-agent]');
    if (!(await page.eval(`!!document.querySelector('${P}')`))) await page.click('[data-pane=claude]');
  } else await wb.claude(page);
  await page.waitFor(`!!document.querySelector('${BOX}')`);
  wb.script({ blocks: [{ type: 'text', text: 'Done.' }], suggestion: TEXT });
  await page.eval(`document.querySelector('${BOX}').focus()`); await page.type('go'); await page.click(`${P} [data-action=send]`);
  await page.waitFor(`!!document.querySelector('${OVER}')`, 20000);
  return page;
}
const hover = async (page, sel, want) => {
  await page.hover(sel);
  await page.waitFor(`document.querySelector('.file-ref-preview')?.textContent.includes(${q(want)}) && !!document.querySelector('.file-ref-preview .frp-body')`, 15000);
  await page.mouseTo(5, 5);
  await page.waitFor(`!document.querySelector('.file-ref-preview')`);
};

test('in the input: rendered, links preview and open without touching the suggestion; Tab inserts the source', { skip: paperSkip }, async () => {
  const page = await suggested();
  await rendered(page, OVER);
  await shot(page, 'over');
  assert.ok(await page.eval(`(() => { const a = document.querySelector('${OVER}').getBoundingClientRect(); const b = document.querySelector('${BOX}').getBoundingClientRect(); return a.top >= b.top && a.bottom <= b.bottom + 1; })()`), 'inside the input');
  await hover(page, `${OVER} a.file-ref`, 'Estimate number 4');
  await hover(page, `${OVER} a.tex-ref[data-ref-kind=ref], ${OVER} a.tex-ref`, 'eq:main');
  // The file opens; the suggestion and the draft stay.
  await page.click(`${OVER} a.file-ref`);
  await page.waitFor(`[...document.querySelectorAll('[data-tab-id]')].some((x) => x.textContent.includes('estimates.md'))`, 10000);
  await sleep(300);
  await rendered(page, OVER);
  assert.equal(await val(page), '');
  // The keyboard opens a link too, and Tab goes on from it.
  await page.eval(`document.querySelector('${OVER} a.tex-ref').focus()`);
  await page.key('Enter', 'Enter', 13, 0).catch(() => {});
  await sleep(200);
  assert.equal(await val(page), '');
  assert.equal(await page.eval(`document.querySelectorAll('${P} .msg.user').length`), 1, 'nothing sent');
  // Elsewhere: the input.
  const at = await page.eval(`(() => { const r = document.querySelector('${BOX}').getBoundingClientRect(); return [r.left + 6, r.bottom - 8]; })()`);
  await page.clickAt(...at);
  assert.ok(await page.eval(`document.activeElement === document.querySelector('${BOX}')`));
  // Text in the input: the strip; cleared: back inside, unchanged.
  await page.type('mine');
  await rendered(page, STRIP);
  const tabsBefore = await tabs(page);
  await page.eval(`(() => { const e = document.querySelector('${BOX}'); e.value = ''; e.dispatchEvent(new InputEvent('input', { bubbles: true })); })()`);
  await rendered(page, OVER);
  assert.equal(await tabs(page), tabsBefore);
  await page.eval(`document.querySelector('${BOX}').focus()`);
  await page.key('Tab', 'Tab', 9);
  await page.waitFor(`document.querySelector('${BOX}').value === ${q(TEXT)}`);
  assert.equal(await drafts(page), 1);
  assert.deepEqual(page.errors, []);
});

const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
test('on the strip: one line, links preview, a click on a link accepts into a new draft and opens nothing; × dismisses', { skip: paperSkip }, async () => {
  let page = await suggested();
  await page.eval(`document.querySelector('${BOX}').focus()`);
  await page.type('my text');
  await rendered(page, STRIP);
  await page.mouseTo(5, 5);
  await shot(page, 'strip');
  assert.ok(await page.eval(`document.querySelector('${STRIP}').getBoundingClientRect().height < 34`), 'one line');
  await hover(page, `${STRIP} a.file-ref`, 'Estimate number 4');
  const before = await tabs(page);
  await page.click(`${STRIP} a.file-ref`);
  await page.waitFor(`document.querySelector('${BOX}').value === ${q(TEXT)}`);
  assert.equal(await drafts(page), 2);
  assert.equal(await tabs(page), before, 'nothing opened');
  assert.ok(await page.eval(`[...document.querySelectorAll('.draft-strip .draft-tab-title')].some((x) => x.textContent === 'my text')`));
  assert.deepEqual(page.errors, []);
  await wb.reset();
  page = await suggested();
  await page.eval(`document.querySelector('${BOX}').focus()`);
  await page.type('other');
  await rendered(page, STRIP);
  await page.hover(STRIP);
  await page.click(`${P} .suggestion-dismiss`);
  await page.waitFor(`!document.querySelector('${STRIP}')`);
  assert.equal(await val(page), 'other');
  assert.deepEqual(page.errors, []);
});

test('an attachment-only draft stays; on a phone a tap on a link opens it, Space accepts in the empty input only', { skip: paperSkip }, async () => {
  let page = await suggested();
  await page.eval(`(async () => { const c = document.createElement('canvas'); c.width = c.height = 8; const b = await new Promise((r) => c.toBlob(r)); const d = new DataTransfer(); d.items.add(new File([b], 'a.png', { type: 'image/png' })); document.querySelector('${BOX}').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
  await page.waitFor(`!!document.querySelector('${P} .general-images')`, 10000);
  await rendered(page, OVER);
  await page.eval(`document.querySelector('${BOX}').focus()`);
  await page.key('Tab', 'Tab', 9);
  await page.waitFor(`document.querySelector('${BOX}').value === ${q(TEXT)}`);
  assert.equal(await drafts(page), 2);
  await wb.reset();
  page = await suggested({ phone: true });
  await rendered(page, OVER);
  await page.eval(`document.querySelector('${BOX}').focus()`);
  await page.type('two');
  await rendered(page, STRIP);
  await page.type(' ');
  assert.equal(await val(page), 'two ');
  await page.eval(`(() => { const e = document.querySelector('${BOX}'); e.value = ''; e.dispatchEvent(new InputEvent('input', { bubbles: true })); })()`);
  await rendered(page, OVER);
  const at = await page.center(`${OVER} a.file-ref`);
  await page.tap(at.x, at.y);
  await page.waitFor(`document.body.textContent.includes('Estimate number 7') && !document.querySelector('.mobile-drawer.open')`, 10000);
  await page.click('[data-action=open-agent]');
  await rendered(page, OVER);
  await page.eval(`document.querySelector('${BOX}').focus()`);
  await page.type(' ');
  await page.waitFor(`document.querySelector('${BOX}').value === ${q(TEXT)}`);
  assert.deepEqual(page.errors, []);
});
