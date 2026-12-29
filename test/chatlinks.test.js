// Links in the agent panel (update40 §2, §3): they go to their place in the
// view the document has, and on a phone the chat gives way to the place in one
// movement, and Back returns to the message.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, paperSkip, skip, q, sleep } from './fixtures/workbench.mjs';

// A paper whose pages are full: page 1 One, 2 Two, 3 the included file, 4 Three with its theorems, 5 the bibliography.
const fill = (name, n = 34) => Array.from({ length: n }, (_, i) => `${name} filler sentence number ${i + 1} stands on a line of its own here.\\par`);
const MAIN = [
  '\\documentclass{article}', '\\usepackage{amsthm}', '\\newtheorem{theorem}{Theorem}[section]', '% nothing to see', '\\begin{document}',
  '\\section{One}', 'Opening words of the paper.\\par', ...fill('One'), '\\newpage',
  '\\section{Two}', ...fill('Two'), '\\newpage', '\\input{sections/deep}', '\\newpage',
  '\\section{Three}', ...fill('Three', 12), '\\begin{theorem}\\label{thm:first} The first claim holds. \\end{theorem}', ...fill('Later', 8),
  '\\begin{theorem}\\label{thm:main} The main claim holds. \\end{theorem}', 'Marked sentence after the theorem \\cite{k12}.\\par', ...fill('Last', 8), '\\newpage',
  '\\begin{thebibliography}{99}', ...Array.from({ length: 12 }, (_, i) => `\\bibitem{k${i + 1}} Author ${i + 1}, The book number ${i + 1}.`), '\\end{thebibliography}', '\\end{document}', '',
];
const NOPDF = ['\\documentclass{article}', '\\begin{document}', ...fill('Unbuilt', 60), '\\end{document}', ''];
const DEEP = [...fill('Deep', 20), 'Buried sentence of the included file.\\par', ...fill('Deeper', 12), ''];
const line = (list, s) => list.findIndex((x) => x.includes(s)) + 1;
const NOTES = ['# Notes', '', ...Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} of the notes. ${'Words of the notes. '.repeat(12)}\n`), '## The far heading', '', 'Words under the far heading.', '', ...Array.from({ length: 30 }, (_, i) => `Tail ${i + 1}. ${'More words. '.repeat(20)}\n`)].join('\n');
const noteLine = (s) => NOTES.split('\n').findIndex((x) => x.startsWith(s)) + 1;
const L = {
  line: `[main.tex:${line(MAIN, 'Marked sentence')}](main.tex:${line(MAIN, 'Marked sentence')})`,
  deep: `[deep.tex:${line(DEEP, 'Buried')}](sections/deep.tex:${line(DEEP, 'Buried')})`,
  pre: '[main.tex:2](main.tex:2)',
  page: '[main.pdf#page=4](main.pdf#page=4)',
  md: `[notes.md:${noteLine('Paragraph 30')}](notes.md:${noteLine('Paragraph 30')})`,
  head: '[the heading](notes.md#the-far-heading)',
  html: '[page.html:60](page.html:60)',
};
const REPLY = `Links: ${L.line}, ${L.deep}, ${L.pre}, Theorem \\ref{thm:main}, \\cite{k12}, ${L.page}, ${L.md}, ${L.head}, ${L.html}. ${'Some words of the reply. '.repeat(30)}`;
const HTML = `<!doctype html>\n<html><head><title>T</title></head><body>\n${Array.from({ length: 90 }, (_, i) => `<p>Html paragraph ${i + 1}. ${'Words. '.repeat(30)}</p>`).join('\n')}\n</body></html>\n`;

let wb = null;
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: { 'main.tex': MAIN.join('\n'), 'sections/deep.tex': DEEP.join('\n'), 'nopdf.tex': NOPDF.join('\n'), 'notes.md': NOTES, 'page.html': HTML, 'other.md': '# Other\n\nWords of the other file.\n' } });
  if (!paperSkip) await wb.build('main.tex');
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const P = '.agent-panel[data-agent=claude]';
const A = {
  line: `${P} .msg.assistant a.file-ref[data-file-ref^="main.tex:${line(MAIN, 'Marked sentence')}"]`,
  deep: `${P} .msg.assistant a.file-ref[data-file-ref^="sections/deep.tex"]`,
  pre: `${P} .msg.assistant a.file-ref[data-file-ref="main.tex:2"]`,
  thm: `${P} .msg.assistant a.tex-ref[data-ref-key="thm:main"]`,
  cite: `${P} .msg.assistant a.tex-ref[data-ref-key="k12"]`,
  page: `${P} .msg.assistant a.file-ref[data-file-ref="main.pdf#page=4"]`,
  md: `${P} .msg.assistant a.file-ref[data-file-ref^="notes.md:"]`,
  head: `${P} .msg.assistant a.file-ref[data-file-ref="notes.md#the-far-heading"]`,
  html: `${P} .msg.assistant a.file-ref[data-file-ref^="page.html"]`,
};
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
/** The views shown: 'source', 'rendered' or both. */
const views = (page) => page.eval(`[document.querySelector('.split-a:not(.split-prepared)') && 'source', document.querySelector('.split-b') && 'rendered'].filter(Boolean).join('+')`);
const setView = async (page, v) => { await page.click(`.toolbar [data-view=${v}]`); };
/** The words are on the screen, in the PDF or the preview. */
const inPdf = (words) => `(() => { const s = document.querySelector('.pdf-scroll'); if (!s) return false; const b = s.getBoundingClientRect(); return [...document.querySelectorAll('.pdf-page .textLayer span')].some((x) => { if (!x.textContent.includes(${q(words)})) return false; const r = x.getBoundingClientRect(); return r.top >= b.top && r.bottom <= b.bottom; }); })()`;
const inCode = (words) => `(() => { const s = document.querySelector('.split-a:not(.split-prepared) .cm-scroller'); if (!s) return false; const b = s.getBoundingClientRect(); return [...s.querySelectorAll('.cm-line')].some((x) => { if (!x.textContent.includes(${q(words)})) return false; const r = x.getBoundingClientRect(); return r.bottom > b.top && r.top < b.bottom; }); })()`;
const inMd = (words) => `(() => { const s = document.querySelector('.md-preview, .md-scroll'); if (!s) return false; const b = s.getBoundingClientRect(); return [...s.querySelectorAll('p, h1, h2')].some((x) => { if (!x.textContent.includes(${q(words)})) return false; const r = x.getBoundingClientRect(); return r.bottom > b.top && r.top < b.bottom; }); })()`;

async function replied(file, opts = {}) {
  const page = await wb.open(file, opts);
  if (opts.phone) {
    await page.eval(`document.querySelector('[data-action=open-agent]').click()`);
    if (!(await page.eval(`!!document.querySelector('${P}')`))) await page.click('.m-panes [data-pane=claude]');
  } else await wb.claude(page);
  wb.script({ blocks: [{ type: 'text', text: REPLY }], suggestion: opts.suggestion });
  await page.waitFor(`!!document.querySelector('${P} textarea.general-input')`);
  await page.eval(`document.querySelector('${P} textarea.general-input').focus()`);
  await page.type('go');
  await page.click(`${P} [data-action=send]`);
  await page.waitFor(`!!document.querySelector('${A.html}') && !!document.querySelector('${A.thm}') && !!document.querySelector('${A.cite}')`, 20000);
  await wb.idle(page);
  return page;
}


const flashed = `!!document.querySelector('.pdf-hl-sync')`;
const codeFlash = `!!document.querySelector('.split-a:not(.split-prepared) .cm-flash-line')`;
/** Each link into the paper: where it is, in the PDF and in the source. */
const PLACES = [
  ['a line of a later page', A.line, 'Marked sentence', 'Marked sentence'],
  ['a line of an included file', A.deep, 'Buried sentence', 'Buried sentence'],
  ['a theorem', A.thm, 'The main claim', 'thm:main'],
  ['a citation', A.cite, 'The book number 12', 'bibitem{k12}'],
];
/** The PDF and the source elsewhere, so that a link has somewhere to go. */
const away = (page) => page.eval(`(() => { for (const s of document.querySelectorAll('.pdf-scroll, .cm-scroller, .md-scroll, .html-scroll')) s.scrollTop = 0; })()`);
/** The paper in PDF at its first page, with the reply beside it. */
async function atStart(opts) {
  const page = await replied('main.tex', opts);
  await page.waitFor(`document.querySelectorAll('.pdf-page').length === 5`, 20000);
  await away(page);
  await page.waitFor(inPdf('Opening words'), 20000);
  return page;
}

test('a paper in PDF: a link goes to its place there and the PDF stays; TeX or Split then shows the same lines', { skip: paperSkip, timeout: 150000 }, async () => {
  const page = await atStart();
  for (const [what, a, words] of PLACES) {
    await away(page);
    await page.click(a);
    await page.waitFor(inPdf(words), 8000);
    await page.waitFor(flashed, 3000);
    assert.equal(await views(page), 'rendered', `${what}: still the PDF alone`);
  }
  await shot(page, 'link-pdf');
  // Switched afterwards: the source is at the same lines, in TeX and in Split.
  for (const v of ['tex', 'split']) {
    await setView(page, 'pdf');
    await sleep(300);
    await page.click(A.line);
    await page.waitFor(inPdf('Marked sentence'), 8000);
    await sleep(700);
    await setView(page, v);
    await page.waitFor(inCode('Marked sentence'), 5000);
    await sleep(600);
    assert.equal(await page.eval(inCode('Marked sentence')), true, `${v}: it stays there`);
  }
  assert.equal(await page.eval(inPdf('Marked sentence')), true);
  assert.deepEqual(page.errors, []);
});

test('a paper in Split: both sides go to the link\'s place', { skip: paperSkip, timeout: 120000 }, async () => {
  const page = await atStart();
  await setView(page, 'split');
  await page.waitFor(`!!document.querySelector('.split-a:not(.split-prepared) .cm-line')`, 8000);
  for (const [what, a, words, code] of PLACES) {
    await away(page);
    await page.click(a);
    await page.waitFor(inPdf(words), 8000);
    await page.waitFor(inCode(code), 8000);
    assert.equal(await views(page), 'source+rendered', what);
  }
  assert.deepEqual(page.errors, []);
});

test('a paper in TeX: the source goes there alone, Split afterwards has the PDF there too, also a while later; a page of the PDF shows the PDF', { skip: paperSkip, timeout: 120000 }, async () => {
  const page = await atStart();
  await setView(page, 'tex');
  await page.waitFor(`!!document.querySelector('.split-a:not(.split-prepared) .cm-line')`, 8000);
  for (const [what, a, words, code] of PLACES) {
    await away(page);
    await page.click(a);
    await page.waitFor(inCode(code), 8000);
    await page.waitFor(codeFlash, 3000);
    assert.equal(await views(page), 'source', what);
    if (a !== A.line && a !== A.cite) continue;
    await sleep(a === A.cite ? 5600 : 300);
    await setView(page, 'split');
    await page.waitFor(inPdf(words), 8000);
    await page.waitFor(inCode(code), 8000);
    await setView(page, 'tex');
  }
  // The one exception: a page of the PDF.
  await page.click(A.page);
  await page.waitFor(`document.querySelector('.split-b') && !document.querySelector('.split-a:not(.split-prepared)')`);
  await page.waitFor(inPdf('The first claim'), 8000);
  assert.deepEqual(page.errors, []);
});

test('a line of the preamble, or no PDF yet: the view stays and a message offers the place in Split', { skip: paperSkip, timeout: 120000 }, async () => {
  const page = await atStart();
  await page.click(A.pre);
  const said = await page.waitFor(`document.querySelector('.toast.has-action')?.textContent`, 8000);
  assert.match(said, /not in the PDF.*Show in Split/);
  assert.equal(await views(page), 'rendered');
  assert.equal(await page.eval(inPdf('Opening words')), true, 'the PDF did not move');
  await shot(page, 'link-preamble');
  await page.click('.toast [data-action=show-split]');
  await page.waitFor(inCode('amsthm'), 8000);
  assert.equal(await views(page), 'source+rendered');
  assert.equal(await page.eval(`!!document.querySelector('.toast.has-action')`), false);
  // In TeX the preamble is a line like any other.
  await setView(page, 'tex');
  await away(page);
  await page.click(A.pre);
  await page.waitFor(codeFlash, 5000);
  assert.equal(await page.eval(`!!document.querySelector('.toast')`), false);
  assert.deepEqual(page.errors, []);
});

test('Markdown and HTML in Preview, Source and Split: a line and a heading; the view stays', { skip, timeout: 150000 }, async () => {
  const page = await replied('notes.md');
  await setView(page, 'preview').catch(() => {});
  const mdFlash = `!!document.querySelector('.md-flash')`;
  for (const [v, shown] of [['preview', 'rendered'], ['source', 'source'], ['split', 'source+rendered']]) {
    await setView(page, v);
    await sleep(300);
    for (const [a, words] of [[A.md, 'Paragraph 30'], [A.head, 'The far heading']]) {
      await away(page);
      await sleep(250);
      await page.click(a);
      if (v !== 'source') { await page.waitFor(inMd(words), 5000); await page.waitFor(mdFlash, 2000); }
      if (v !== 'preview') { await page.waitFor(inCode(words), 5000); await page.waitFor(codeFlash, 2000); }
      assert.equal(await views(page), shown, `${v}: ${words}`);
    }
  }
  // Preview, then Source: the same lines; and the other way round.
  await setView(page, 'preview');
  await page.click(A.md);
  await page.waitFor(inMd('Paragraph 30'), 5000);
  await sleep(600);
  await setView(page, 'source');
  await page.waitFor(inCode('Paragraph 30'), 5000);
  await page.click(A.head);
  await page.waitFor(inCode('The far heading'), 5000);
  await sleep(600);
  await setView(page, 'preview');
  await page.waitFor(inMd('The far heading'), 5000);
  // Read on, and shown again: where it was read, not at the link's place once more.
  await page.eval(`document.querySelector('.md-scroll, .md-preview').scrollTop = 0`);
  await sleep(900);
  await setView(page, 'source');
  await sleep(200);
  await setView(page, 'preview');
  await sleep(600);
  assert.equal(await page.eval(inMd('Paragraph 1 of')), true, 'where it was read last');
  // HTML.
  await page.click(A.html);
  await page.waitFor(`document.querySelector('.tab.active')?.textContent.includes('page.html')`);
  const htmlSeen = (n) => `(() => { const f = document.querySelector('.html-tab iframe'); const s = f && f.closest('.html-scroll, .md-preview, .md-scroll') || (f && f.parentElement.parentElement); if (!f || !f.contentDocument) return false; const p = [...f.contentDocument.querySelectorAll('p')].find((x) => x.textContent.startsWith('Html paragraph ${n}.')); if (!p) return false; const r = p.getBoundingClientRect(); const o = f.getBoundingClientRect(); const b = s.getBoundingClientRect(); return o.top + r.bottom > b.top && o.top + r.top < b.bottom; })()`;
  await page.waitFor(htmlSeen(57), 8000);
  assert.equal(await views(page), 'rendered');
  await setView(page, 'source');
  await page.waitFor(inCode('Html paragraph 57.'), 5000);
  assert.deepEqual(page.errors, []);
});

test('documents not open yet open in the view of Settings → Reader defaults, at the place; Back returns to the message', { skip: paperSkip, timeout: 150000 }, async () => {
  const page = await replied('other.md');
  const close = async () => { await page.eval(`document.querySelector('.tab.active .tab-close').click()`); await page.waitFor(`document.querySelector('.tab.active')?.textContent.includes('other.md')`); await sleep(400); };
  try {
    for (const [paperView, docView, shown] of [['pdf', 'preview', 'rendered'], ['tex', 'source', 'source'], ['split', 'split', 'source+rendered']]) {
      await wb.put('/api/settings', { readerDefaults: { paperView, docView } });
      await page.reload();
      await page.waitFor(`!!document.querySelector('${A.line}')`, 20000);
      for (const [a, words, code] of [[A.line, 'Marked sentence', 'Marked sentence'], [A.deep, 'Buried sentence', 'Buried sentence'], [A.thm, 'The main claim', 'thm:main']]) {
        await page.click(a);
        await page.waitFor(`document.querySelector('.tab.active')?.textContent.includes('main')`, 8000);
        if (shown !== 'source') await page.waitFor(inPdf(words), 15000);
        if (shown !== 'rendered') await page.waitFor(inCode(code), 15000);
        assert.equal(await views(page), shown, `${paperView}: ${words}`);
        await close();
      }
      await page.click(A.head);
      if (shown !== 'source') await page.waitFor(inMd('The far heading'), 8000);
      if (shown !== 'rendered') await page.waitFor(inCode('The far heading'), 8000);
      assert.equal(await views(page), shown);
      await page.eval('history.back()');
      await page.waitFor(`document.querySelector('.tab.active')?.textContent.includes('other.md') && !!document.querySelector('${P} .msg.flash')`, 8000);
      await wb.tab(page, 'notes.md');
      await close();
    }
  } finally { await wb.put('/api/settings', { readerDefaults: { paperView: 'pdf', docView: 'preview' } }); }
  assert.deepEqual(page.errors, []);
});

test('no PDF yet: the view stays, a message says so, and its button shows the lines in Split; a file that is gone says so; in the background nothing moves', { skip, timeout: 90000 }, async () => {
  await wb.put('/api/settings', { autoBuild: false });
  try {
    const page = await wb.open('nopdf.tex');
    await setView(page, 'pdf');
    await wb.claude(page);
    wb.script({ blocks: [{ type: 'text', text: 'See [nopdf.tex:40](nopdf.tex:40), [gone.tex:3](gone.tex:3), [other.md:3](other.md:3).' }] });
    await wb.ask(page, 'where?');
    const link = (r) => `${P} .msg.assistant a.file-ref[data-file-ref="${r}"]`;
    await page.waitFor(`!!document.querySelector('${link('nopdf.tex:40')}')`, 15000);
    await wb.idle(page);
    await page.click(link('nopdf.tex:40'));
    assert.match(await page.waitFor(`document.querySelector('.toast.has-action')?.textContent`, 8000), /no PDF yet.*Show in Split/);
    assert.equal(await views(page), 'rendered');
    await page.click('.toast [data-action=show-split]');
    await page.waitFor(inCode('Unbuilt filler sentence number 38 '), 8000);
    assert.equal(await views(page), 'source+rendered');
    await page.click(link('gone.tex:3'));
    await page.waitFor(`/gone\\.tex does not exist/.test(document.querySelector('.toast')?.textContent || '')`, 5000);
    await page.click(link('other.md:3'), { modifiers: process.platform === 'darwin' ? 4 : 2 });
    await page.waitFor(`[...document.querySelectorAll('.tab')].some((x) => x.textContent.includes('other.md'))`, 5000);
    assert.equal(await page.eval(`document.querySelector('.tab.active').textContent.includes('nopdf.tex')`), true);
    // Its preview is at the line once it is shown.
    await wb.tab(page, 'other.md');
    await page.waitFor(inMd('Words of the other file'), 5000);
    assert.deepEqual(page.errors, []);
  } finally { await wb.put('/api/settings', { autoBuild: true }); }
});
