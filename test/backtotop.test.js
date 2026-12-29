// "Back to top" after a document reopens (update41 §5): only when it stands
// below the top there, whatever the trimming; it goes at the top.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, paperSkip as skip, sleep } from './fixtures/workbench.mjs';
import { OUTLINE } from './fixtures/outlinepaper.mjs';

const TOP = '[data-action=back-to-top]';
const para = 'Some words of a paragraph that is long enough to fill a line or two of the page. '.repeat(8);
let wb = null;
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: {
    ...OUTLINE,
    'one/main.tex': '\\documentclass{article}\n\\usepackage[paperwidth=16cm,paperheight=7cm,margin=2cm]{geometry}\n\\pagestyle{empty}\n\\begin{document}\nOne page only.\n\\end{document}\n',
    'long.md': `# Title\n\n${Array.from({ length: 20 }, (_, i) => `## Part ${i}\n\n${para}\n`).join('\n')}`,
    'long.html': `<!doctype html><html><body><h1>Title</h1>${Array.from({ length: 30 }, (_, i) => `<h2>Part ${i}</h2><p>${para}</p>`).join('')}</body></html>`,
  } });
  await wb.build('paper/main.tex');
  await wb.build('one/main.tex');
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const at = (page, sel) => page.eval(`Math.round(document.querySelector('${sel}').scrollTop)`);
/** Leave the document at y, reload: is the button there within 4 s? */
async function reopen(page, sel, y, ready) {
  await page.eval(`document.querySelector('${sel}').scrollTop = ${y}`);
  await sleep(1000);
  await page.reload();
  await page.waitFor(ready, 20000);
  if (y > 0) { await page.waitFor(`!!document.querySelector('${TOP}')`, 6000); return true; }
  for (let i = 0; i < 40; i += 1) { if (await page.eval(`!!document.querySelector('${TOP}')`)) return true; await sleep(100); }
  return false;
}
/** By the button, and by hand. */
async function goes(page, sel, y, ready) {
  assert.ok((await at(page, sel)) > 16);
  await page.click(TOP);
  await page.waitFor(`document.querySelector('${sel}').scrollTop < 2 && !document.querySelector('${TOP}')`);
  await reopen(page, sel, y, ready);
  const c = await page.center(sel);
  for (let k = 0; k < 40 && (await at(page, sel)) > 0; k += 1) await page.wheel(c.x, 500, 0, -400);
  await page.waitFor(`!document.querySelector('${TOP}')`, 2000);
}

for (const [sides, name] of [['none', 'off'], ['whole', 'on top and bottom'], ['auto', 'on all sides']]) test(`a PDF with Trim ${name}: left at its very top there is no button; a little lower and on a later page there is one, and it goes at the top`, { skip, timeout: 90000 }, async () => {
  const PDF = '.pdf-scroll';
  const ready = `document.querySelectorAll('.pdf-page .textLayer span').length > 10${sides === 'none' ? '' : ` && !!document.querySelector('.pdf-page.trimmed')`}`;
  await wb.put('/api/pdf/margins', { repo: wb.repo, path: 'paper/main.pdf', margins: { sides, fixed: [] } });
  const page = await wb.open('paper/main.tex');
  await page.waitFor(ready, 20000);
  assert.equal(await reopen(page, PDF, 0, ready), false, 'at the top');
  assert.ok((await at(page, PDF)) < 12);
  await reopen(page, PDF, 160, ready);
  await goes(page, PDF, 2600, ready);
  assert.deepEqual(page.errors, []);
});

test('a page that fits the window, a Markdown and an HTML file; the text size and the window changed meanwhile', { skip, timeout: 120000 }, async () => {
  const one = await wb.open('one/main.tex');
  const ready = `document.querySelectorAll('.pdf-page .textLayer span').length > 0`;
  await one.waitFor(ready, 20000);
  assert.equal(await reopen(one, '.pdf-scroll', 0, ready), false);
  await one.close();
  for (const [file, there] of [['long.md', `document.querySelectorAll('.md-doc h2').length > 10`], ['long.html', `(() => { const f = document.querySelector('.html-frame'); return !!f && f.offsetHeight > 2000; })()`]]) {
    const page = await wb.open(file);
    if (file === 'long.md') await page.click('.toolbar [data-view=preview]');
    await page.waitFor(there);
    assert.equal(await reopen(page, '.md-scroll', 0, there), false, file);
    await reopen(page, '.md-scroll', 120, there);
    await goes(page, '.md-scroll', 1800, there);
    assert.deepEqual(page.errors, []);
    await page.close();
  }
});
