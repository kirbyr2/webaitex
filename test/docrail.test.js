// The document's navigation rail (update41 §1), on a compiled paper with
// included files and on a Markdown file.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startWorkbench, paperSkip as skip, sleep } from './fixtures/workbench.mjs';
import { OUTLINE, OUTLINE_ENTRIES } from './fixtures/outlinepaper.mjs';

const ROOT = 'paper/main.tex';
const BTN = '[data-action=doc-rail-toggle]';
const mod = process.platform === 'darwin' ? 4 : 2;
const para = 'Some words of a paragraph that is long enough to fill a line or two in the preview. '.repeat(6);
const MD = `# The *first* title\n\n${para}\n\n## With $\\int_0^1 f$ and \`code()\`\n\n${para}\n\n\`\`\`sh\n# not a heading\n## nor this\n\`\`\`\n\n${Array.from({ length: 12 }, (_, i) => `### Part ${i + 1}\n\n${para}\n\n${para}\n`).join('\n')}\n## The end\n\n${para}\n`;
let wb = null;
let built = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: { ...OUTLINE, 'long.md': MD, 'one.md': '# Only one\n\nText\n', 'b.md': MD.replace('first', 'second') } }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
async function openPaper(opts = {}) {
  built ||= wb.build(ROOT);
  await built;
  const page = await wb.open(ROOT, opts);
  await page.waitFor(`document.querySelectorAll('.pdf-page .textLayer span').length > 20 && !!document.querySelector('${BTN}')`, 20000);
  return page;
}
const expand = async (page, sel = BTN) => { if (!(await page.eval(`!!document.querySelector('[data-doc-rail]')`))) await page.click(sel); await page.waitFor(`!!document.querySelector('[data-doc-rail] .nav-rail-mark')`); };
const track = (page) => page.eval(`(() => { const r = document.querySelector('[data-doc-rail] .nav-rail').getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, h: r.height }; })()`);
const count = (page) => page.eval(`(() => { const m = [...document.querySelectorAll('[data-doc-rail] [data-rail-mark]')]; return m.length ? Math.round(document.querySelector('[data-doc-rail] .nav-rail').getBoundingClientRect().height / (m[1].getBoundingClientRect().top - m[0].getBoundingClientRect().top)) : 0; })()`);
const TXT = `(el) => { const c = el.cloneNode(true); c.querySelectorAll('.katex-mathml').forEach((x) => x.remove()); return c.textContent.replace(/[\\u200b\\u00a0\\s]+/g, ' ').trim(); }`;
/** Every entry by hovering it: { name, rest, kind, level }. */
async function entries(page) {
  const n = await page.eval(`document.querySelectorAll('[data-doc-rail] [data-rail-mark]').length`);
  const t = await track(page);
  const out = [];
  for (let i = 0; i < n; i += 1) {
    await page.mouseTo(t.x, t.top + (t.h * (i + 0.5)) / n);
    out.push(await page.waitFor(`(() => { const p = document.querySelector('[data-rail-preview="${i}"]'); if (!p) return null; const f = ${TXT}; const m = document.querySelector('[data-doc-rail] [data-rail-mark="${i}"]'); return { name: f(p.querySelector('.nav-rail-title') || p), rest: p.querySelector('.nav-rail-text') ? f(p.querySelector('.nav-rail-text')) : '', kind: /kind-(\\w+)/.exec(m.className)[1], level: +/level-(\\d)/.exec(m.className)[1] }; })()`));
  }
  await page.mouseTo(t.x - 500, t.top + 300);
  await page.waitFor(`!document.querySelector('[data-rail-preview]')`);
  return out;
}
/** Where a text of the PDF is, from the top of the view. */
const inPdf = (page, text) => page.eval(`(() => { const v = document.querySelector('.pdf-scroll').getBoundingClientRect(); for (const s of document.querySelectorAll('.pdf-page .textLayer span')) if (s.textContent.startsWith(${JSON.stringify(text)})) { const b = s.getBoundingClientRect(); return b.top - v.top; } return null; })()`);
const view = (page) => page.eval(`document.querySelector('.toolbar [data-view][aria-selected=true]').dataset.view`);
const setView = async (page, v) => { await page.click(`.toolbar [data-view=${v}]`); await page.waitFor(`document.querySelector('.toolbar [data-view=${v}]').getAttribute('aria-selected') === 'true'`); await sleep(300); };
const kind = async (page, k, on) => { if ((await page.eval(`document.querySelector('[data-rail-kind=${k}]').getAttribute('aria-pressed')`)) !== String(on)) await page.click(`[data-rail-kind=${k}]`); await page.waitFor(`document.querySelector('[data-rail-kind=${k}]').getAttribute('aria-pressed') === '${on}'`); };
const goTo = async (page, i, n) => { const t = await track(page); await page.clickAt(t.x, t.top + (t.h * (i + 0.5)) / n); };
/** The line at the middle of the source view, and its file. */
const source = (page) => page.eval(`(() => { const e = document.querySelector('.split-a:not(.split-prepared) .cm-editor'); const r = e.getBoundingClientRect(); const c = r.top + r.height / 2 + 3; const l = [...e.querySelectorAll('.cm-line')].find((x) => x.getBoundingClientRect().bottom >= c); return { text: l && l.textContent, file: document.querySelector('.file-select')?.value }; })()`);

test('every entry of the paper, in order, named and numbered as in the PDF, in all three kinds; at first sections and theorems; the choice is kept, a reload starts collapsed', { skip, timeout: 90000 }, async () => {
  const page = await openPaper();
  assert.equal(await page.eval(`!!document.querySelector('[data-doc-rail]')`), false, 'collapsed at first');
  const before = await page.eval(`(() => { const p = document.querySelector('.pdf-page').getBoundingClientRect(); return [p.left, p.top, p.width].map(Math.round); })()`);
  await expand(page);
  await page.waitFor(`document.querySelectorAll('[data-doc-rail] [data-rail-mark]').length === 11`);
  assert.deepEqual(await page.eval(`(() => { const p = document.querySelector('.pdf-page').getBoundingClientRect(); return [p.left, p.top, p.width].map(Math.round); })()`), before, 'nothing moved');
  await sleep(1200); // the numbers without a label
  await kind(page, 'formula', true);
  await page.waitFor(`document.querySelectorAll('[data-doc-rail] [data-rail-mark]').length === ${OUTLINE_ENTRIES.length}`);
  await shot(page, 'doc-rail-pdf');
  let got;
  await wb.until(async () => { got = await entries(page); return /∥f∥=∥/.test(got[2].rest); }, 20000, 'the paper’s own macros'); // (they may come a moment after the rail)
  assert.deepEqual(got.map((e) => [e.level, e.kind, e.name]), OUTLINE_ENTRIES);
  assert.match(got[2].rest, /^For all f∈L2 we have ∥f∥=∥f\^?.*which is used below\.$/);
  assert.equal(got[4].rest, 'An unlabelled lemma about things and R.');
  assert.equal(got[11].rest, 'p=q');
  // Each kind on and off.
  await kind(page, 'section', false);
  await kind(page, 'theorem', false);
  assert.deepEqual((await entries(page)).map((e) => e.name), OUTLINE_ENTRIES.filter((e) => e[1] === 'formula').map((e) => e[2]));
  await kind(page, 'formula', false);
  assert.equal(await page.eval(`document.querySelectorAll('[data-doc-rail] [data-rail-mark]').length`), 0);
  await kind(page, 'theorem', true);
  await page.reload();
  await page.waitFor(`!!document.querySelector('${BTN}')`, 20000);
  await sleep(500);
  assert.equal(await page.eval(`!!document.querySelector('[data-doc-rail]')`), false);
  await expand(page);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-rail-kind]')].map((b) => b.getAttribute('aria-pressed'))`), ['false', 'true', 'false']);
  assert.deepEqual(page.errors, []);
});

test('in the PDF: a click goes to the exact place and lights it up, the return control goes back; pressing lists the entries, dragging moves the document, one press from the button does it all; the view stays', { skip, timeout: 90000 }, async () => {
  const page = await openPaper();
  await expand(page);
  await kind(page, 'section', true);
  await kind(page, 'theorem', true);
  await kind(page, 'formula', true);
  const n = OUTLINE_ENTRIES.length;
  await page.waitFor(`document.querySelectorAll('[data-doc-rail] [data-rail-mark]').length === ${n}`);
  await sleep(1500);
  const top = () => page.eval(`Math.round(document.querySelector('.pdf-scroll').scrollTop)`);
  await page.eval(`document.querySelector('.pdf-scroll').scrollTop = 150`);
  await sleep(400);
  const from = await top();
  await goTo(page, 15, n);
  await page.waitFor(`!!document.querySelector('.pdf-hl-sync')`);
  await page.waitFor(`[...document.querySelectorAll('.pdf-page .textLayer span')].some((s) => s.textContent.startsWith('Theorem 2.2'))`);
  await sleep(300);
  let y = await inPdf(page, 'Theorem 2.2');
  assert.ok(y > 25 && y < 60, `near the top: ${y}`);
  assert.equal(await view(page), 'pdf');
  assert.equal(await page.eval(`document.querySelector('[data-doc-rail] [data-rail-pos]').dataset.railPos`), '15');
  await page.click('[data-action=return]');
  await sleep(300);
  assert.ok(Math.abs((await top()) - from) < 3, `${await top()} back at ${from}`);
  // A row of a display: the row itself.
  await goTo(page, 13, n);
  await sleep(600);
  const row = await page.eval(`(() => { const v = document.querySelector('.pdf-scroll').getBoundingClientRect(); const s = [...document.querySelectorAll('.pdf-page .textLayer span')].filter((x) => /\\(2\\.3\\)/.test(x.textContent)); return s.length ? s[0].getBoundingClientRect().top - v.top : null; })()`);
  assert.ok(row > 25 && row < 60, `(2.3) near the top: ${row}`);
  // Pressed: the list, indented; dragged: the document follows; released there.
  const t = await track(page);
  const at = (i) => t.top + (t.h * (i + 0.5)) / n;
  await page.mouseDown(t.x, at(0));
  await page.waitFor(`document.querySelectorAll('[data-rail-column] .nav-rail-line').length === ${n}`);
  await shot(page, 'doc-rail-list');
  const pads = await page.eval(`[...document.querySelectorAll('[data-rail-column] .nav-rail-line')].map((l) => parseFloat(getComputedStyle(l).paddingLeft))`);
  assert.deepEqual(pads, OUTLINE_ENTRIES.map((e) => e[0] * 12));
  await page.mouseMove(t.x, at(4));
  await page.mouseMove(t.x, at(8));
  await page.waitFor(`document.querySelector('[data-rail-column] .nav-rail-line.on').dataset.railLine === '8'`);
  await page.waitFor(`document.querySelector('[data-doc-rail] [data-rail-pos]').dataset.railPos === '8'`);
  await sleep(500);
  y = await inPdf(page, 'Main results');
  assert.ok(y > 25 && y < 60, `followed: ${y}`);
  await page.mouseUp(t.x, at(8));
  await page.waitFor(`!document.querySelector('[data-rail-column]')`);
  await sleep(300);
  assert.ok(Math.abs((await inPdf(page, 'Main results')) - y) < 2, 'stays there');
  await page.waitFor(`!!document.querySelector('[data-action=return]')`);
  // One press from the button.
  await page.click(BTN);
  await page.waitFor(`!document.querySelector('[data-doc-rail]')`);
  const c = await page.center(BTN);
  await page.mouseDown(c.x, c.y);
  await page.waitFor(`!!document.querySelector('[data-doc-rail]')`);
  await page.mouseMove(t.x, at(10));
  await page.mouseMove(t.x, at(16));
  await page.waitFor(`document.querySelector('[data-rail-column] .nav-rail-line.on')?.dataset.railLine === '16'`);
  await page.mouseUp(t.x, at(16));
  await sleep(500);
  y = await inPdf(page, 'Proof of Theorem');
  assert.ok(y > 25 && y < 60, `the appendix: ${y}`);
  assert.equal(await page.eval(`!!document.querySelector('[data-doc-rail]')`), false, 'closed as before the press');
  await expand(page);
  // By hand: the line follows.
  await page.eval(`document.querySelector('.pdf-scroll').scrollTop = 0`);
  await sleep(1200);
  await page.wheel(t.x - 500, at(8), 0, 60);
  await page.waitFor(`+document.querySelector('[data-doc-rail] [data-rail-pos]').dataset.railPos <= 0`);
  assert.deepEqual(page.errors, []);
});

test('in TeX the source goes to the line, in an included file too, and the return control goes back; in Split both go; the arrows step when the rail is dense', { skip, timeout: 90000 }, async () => {
  const page = await openPaper();
  await setView(page, 'tex');
  await expand(page);
  await kind(page, 'section', true);
  await kind(page, 'theorem', true);
  await kind(page, 'formula', false);
  const names = OUTLINE_ENTRIES.filter((e) => e[1] !== 'formula');
  await page.waitFor(`document.querySelectorAll('[data-doc-rail] [data-rail-mark]').length === ${names.length}`);
  const i = names.findIndex((e) => e[2] === '2.1.1 Deeper still');
  const was = await source(page);
  await goTo(page, i, names.length);
  await page.waitFor(`document.querySelector('.file-select').value === 'paper/chapters/two.tex' && !!document.querySelector('.cm-line')`);
  await sleep(500);
  assert.deepEqual([(await source(page)).text, await view(page)], ['\\subsubsection{Deeper still}', 'tex']);
  assert.equal(await page.eval(`document.querySelector('[data-doc-rail] [data-rail-pos]').dataset.railPos`), String(i));
  await shot(page, 'doc-rail-tex');
  await page.click('.tex-pane [data-action=return]');
  await page.waitFor(`document.querySelector('.file-select').value === '${was.file}'`);
  await sleep(500);
  assert.equal((await source(page)).text, was.text);
  // Dragging in the same file moves it at once.
  const t = await track(page);
  const at = (k) => t.top + (t.h * (k + 0.5)) / names.length;
  await page.mouseDown(t.x, at(0));
  await page.mouseMove(t.x, at(1));
  await page.mouseMove(t.x, at(2));
  await sleep(300);
  assert.equal((await source(page)).text, '\\section*{Notation}');
  await page.mouseUp(t.x, at(2));
  await setView(page, 'split');
  await goTo(page, i, names.length);
  await page.waitFor(`document.querySelector('.file-select').value === 'paper/chapters/two.tex'`);
  await sleep(800);
  assert.equal((await source(page)).text, '\\subsubsection{Deeper still}');
  const y = await inPdf(page, 'Deeper still');
  assert.ok(y > 20 && y < 60, `the PDF too: ${y}`);
  await shot(page, 'doc-rail-split');
  await page.click('.pdf-pane [data-action=return]');
  await page.waitFor(`document.querySelector('.file-select').value === 'paper/main.tex'`);
  // A low window: dense marks, step arrows.
  await page.eval(`document.querySelectorAll('[data-rail-step]').length`).then((x) => assert.equal(x, 0));
  const low = await openPaper({ height: 330 });
  await expand(low);
  await kind(low, 'formula', true);
  await low.waitFor(`document.querySelectorAll('[data-doc-rail] [data-rail-step]').length === 2`);
  const pos = () => low.eval(`+document.querySelector('[data-doc-rail] [data-rail-pos]').dataset.railPos`);
  const step = async (d, to) => { await low.click(`[data-doc-rail] [data-rail-step=${d}]`); await low.waitFor(`+document.querySelector('[data-doc-rail] [data-rail-pos]').dataset.railPos === ${to}`); };
  await low.eval(`document.querySelector('.pdf-scroll').scrollTop = 0`);
  await low.waitFor(`+document.querySelector('[data-doc-rail] [data-rail-pos]').dataset.railPos <= 0`);
  const p = await pos();
  await step('down', p + 1);
  await step('down', p + 2);
  await step('up', p + 1);
  assert.deepEqual([page.errors, low.errors], [[], []]);
});

test('Find leaves the rail alone: closed or expanded it stays as it was, and as the reader sets it meanwhile, and so does the place', { skip, timeout: 90000 }, async () => {
  const page = await openPaper();
  const rail = () => page.eval(`!!document.querySelector('[data-doc-rail]')`);
  const open = async () => { await page.click('.pdf-scroll'); await page.key('f', 'KeyF', 70, mod); await page.waitFor(`document.activeElement === document.querySelector('.findbar input')`); await sleep(300); };
  const close = async () => { await page.eval(`document.querySelector('.findbar input').focus()`); await page.key('Escape', 'Escape', 27); await page.waitFor(`!document.querySelector('.findbar')`); await sleep(300); };
  await open();
  assert.equal(await rail(), false);
  await page.type('Deeper');
  await page.waitFor(`document.querySelector('.pdf-scroll').scrollTop > 800`);
  const kept = await page.eval(`document.querySelector('.pdf-scroll').scrollTop`);
  await close();
  assert.ok(Math.abs((await page.eval(`document.querySelector('.pdf-scroll').scrollTop`)) - kept) < 2, 'the place stays');
  assert.equal(await rail(), false);
  // Expanded there; Enter with the pointer on the rail is Find's.
  await open();
  await page.click(BTN);
  await page.waitFor(`!!document.querySelector('[data-doc-rail]')`);
  assert.equal(await page.eval(`document.activeElement === document.querySelector('.findbar input')`), true);
  const t = await track(page);
  await page.mouseTo(t.x, t.top + 20);
  await page.waitFor(`!!document.querySelector('[data-rail-preview]')`);
  const top = await page.eval(`document.querySelector('.pdf-scroll').scrollTop`);
  await page.key('Enter', 'Enter', 13);
  await sleep(500);
  assert.ok(Math.abs((await page.eval(`document.querySelector('.pdf-scroll').scrollTop`)) - top) < 400, 'not the entry under the pointer');
  await page.mouseTo(t.x - 400, t.top + 300);
  await close();
  assert.equal(await rail(), true, 'expanded there: it stays');
  await open();
  assert.equal(await rail(), true);
  await page.click(BTN);
  await page.waitFor(`!document.querySelector('[data-doc-rail]')`);
  await close();
  assert.equal(await rail(), false, 'collapsed there: it stays');
  assert.deepEqual(page.errors, []);
});

/** The first line of text in a view's pane, and where it stands; what is at its top in a source. */
const PLACE = {
  '.pdf-scroll': `(() => { const b = document.querySelector('.pdf-scroll').getBoundingClientRect(); const e = [...document.querySelectorAll('.pdf-page .textLayer span')].map((x) => [x, x.getBoundingClientRect()]).filter(([x, r]) => r.top > b.top + 4 && x.textContent.trim().length > 3).sort((p, q) => p[1].top - q[1].top)[0]; return [e[0].textContent, Math.round(e[1].top - b.top)]; })()`,
  '.md-scroll': `(() => { const b = document.querySelector('.md-scroll').getBoundingClientRect(); const e = [...document.querySelectorAll('.md-doc :is(h1, h2, h3, p)')].find((x) => x.getBoundingClientRect().top > b.top); return [e.textContent.slice(0, 30), Math.round(e.getBoundingClientRect().top - b.top)]; })()`,
  '.cm-scroller': `(() => { const b = document.querySelector('.cm-scroller').getBoundingClientRect(); const e = [...document.querySelectorAll('.cm-line')].find((x) => x.getBoundingClientRect().top > b.top + b.height / 2 - 30 && x.textContent.trim()); return [e.textContent.slice(0, 30), Math.round(e.getBoundingClientRect().top - b.top)]; })()`,
};
/** What a view shows once it has come to rest. */
async function rest(page, scrollers) {
  let was = null;
  for (let i = 0; i < 40; i += 1) {
    const now = JSON.stringify(await Promise.all(scrollers.map((s) => page.eval(`(() => { try { return ${PLACE[s]}; } catch { return null; } })()`)))); // (null: another file is opening)
    if (now === was && !now.includes('null')) return JSON.parse(now);
    was = now;
    await sleep(150);
  }
  return JSON.parse(was);
}
const LONGMD = `# Title\n\n${Array.from({ length: 24 }, (_, i) => `## Part ${i + 1}\n\n${'Some words of a paragraph that is long enough to fill a line or two in the preview. '.repeat(5)}\n`).join('\n')}`;
for (const [kind, views] of [['paper', { pdf: ['.pdf-scroll'], tex: ['.cm-scroller'], split: ['.pdf-scroll', '.cm-scroller'] }], ['Markdown file', { preview: ['.md-scroll'], source: ['.cm-scroller'], split: ['.md-scroll', '.cm-scroller'] }]]) {
  test(`one press from the button of a closed rail over several entries, in each view of a ${kind}: the last one is reached, the rail is closed again and nothing shifts; let go beside the rail, nothing happens; an open rail stays open`, { skip, timeout: 120000 }, async () => {
    if (kind !== 'paper') wb.write('parts.md', LONGMD);
    const page = kind === 'paper' ? await openPaper() : await wb.open('parts.md');
    for (const [view, scrollers] of Object.entries(views)) {
      await page.click(`.toolbar [data-view=${view}]`);
      await page.waitFor(`document.querySelector('.toolbar [data-view=${view}]').getAttribute('aria-selected') === 'true'`);
      await page.waitFor(`!!document.querySelector('${BTN}') && ${scrollers.map((s) => `!!document.querySelector('${s}')`).join(' && ')}`);
      await sleep(700);
      const open = () => page.eval(`!!document.querySelector('[data-doc-rail]')`);
      const press = async (from) => { const c = await page.center(BTN); await page.mouseDown(c.x, c.y); await page.waitFor(`document.querySelectorAll('[data-doc-rail] [data-rail-mark]').length > 3`); await sleep(from ? 250 : 0); return { c, t: await track(page) }; };
      // Beside the rail: nothing.
      const before = await rest(page, scrollers);
      const { c } = await press(true);
      await page.mouseUp(c.x - 160, c.y + 200);
      await page.waitFor(`!document.querySelector('[data-doc-rail]')`);
      assert.deepEqual(await rest(page, scrollers), before, `${view}: let go beside it`);
      // Onto it, over several entries.
      for (const at of [0.3, 0.72, 0.5]) {
        const { t } = await press(true);
        await page.mouseMove(t.x, t.top + 3);
        for (const f of [0.2, at + 0.05, at]) { await page.mouseMove(t.x, t.top + t.h * f); await sleep(120); }
        const name = await page.waitFor(`document.querySelector('[data-rail-column] .nav-rail-line.on')?.textContent.trim()`);
        const there = await rest(page, scrollers);
        await page.mouseUp(t.x, t.top + t.h * at);
        await page.waitFor(`!document.querySelector('[data-doc-rail]')`);
        await sleep(900);
        const after = await rest(page, scrollers);
        if (process.env.SHOW) console.log(kind, view, at, name, JSON.stringify([there, after]));
        for (const [i, [words, y]] of there.entries()) { assert.equal(after[i][0], words, `${view} ${at} ${name}: ${JSON.stringify([there, after])}`); assert.ok(Math.abs(after[i][1] - y) <= 2, `${view} ${at} ${name}: ${JSON.stringify([there, after])}`); }
        assert.notDeepEqual(after, before);
      }
      // Open before: open afterwards, at the entry.
      await page.click(BTN);
      const { t } = await press(true);
      await page.mouseMove(t.x, t.top + 3);
      await page.mouseMove(t.x, t.top + t.h * 0.2);
      await sleep(200);
      const there = await rest(page, scrollers);
      await page.mouseUp(t.x, t.top + t.h * 0.2);
      await sleep(600);
      assert.deepEqual([await open(), await rest(page, scrollers)], [true, there], view);
      await page.click(BTN);
      await page.waitFor(`!document.querySelector('[data-doc-rail]')`);
    }
    assert.deepEqual(page.errors, []);
  });
}

test('what is written, renamed or removed shows at once; numbers and places follow the next build; an entry not in the PDF says so', { skip, timeout: 120000 }, async (t) => {
  // (An open paper keeps its mode: before it is opened.)
  await wb.put('/api/settings', { autoBuild: false });
  t.after(() => wb.put('/api/settings', { autoBuild: true }));
  const page = await openPaper();
  await expand(page);
  await kind(page, 'section', true);
  await kind(page, 'theorem', true);
  await kind(page, 'formula', false);
  await sleep(1500);
  const text = wb.read('paper/chapters/two.tex');
  wb.write('paper/chapters/two.tex', text.replace('\\section{Main results}', '\\section{Principal results}').replace('\\subsection{A subsection', '\\begin{lem} A fresh lemma. \\end{lem}\n\\subsection{A subsection').replace(/\\begin\{thm\} Another[^\n]*\n/, ''));
  await page.waitFor(`document.querySelectorAll('[data-doc-rail] [data-rail-mark]').length === 11`);
  await sleep(700);
  const l = (await entries(page)).map((e) => e.name);
  assert.ok(l.includes('2 Principal results') && !l.includes('Theorem 2.2'), l.join(' | '));
  assert.equal(l.indexOf('Lemma'), l.indexOf('2 Principal results') + 1, 'without a number yet');
  const at = await page.eval(`document.querySelector('.pdf-scroll').scrollTop`);
  await goTo(page, l.indexOf('Lemma'), 11);
  await page.waitFor(`/This place is not in the PDF/.test(document.body.innerText)`);
  assert.equal(await page.eval(`document.querySelector('.pdf-scroll').scrollTop`), at);
  await page.eval(`document.querySelectorAll('.toasts .toast button:last-child').forEach((b) => b.click())`);
  await page.waitFor(`!document.querySelector('.toasts .toast')`, 12000);
  await wb.build(ROOT);
  await page.waitFor(`(() => { const s = [...document.querySelectorAll('.pdf-page .textLayer span')]; return s.length > 0; })()`);
  await wb.until(async () => (await wb.post('/api/paper/outline', { repo: wb.repo, root: ROOT, places: true })).entries.some((e) => e.text === 'A fresh lemma.' && e.pdf), 8000, 'the new lemma to have a place');
  await sleep(2500);
  assert.ok((await entries(page)).map((e) => e.name).includes('Lemma 2.1'));
  wb.write('paper/chapters/two.tex', text);
  await wb.build(ROOT);
  // Typed in the source view: there as soon as it is saved, by itself.
  await setView(page, 'tex');
  await page.waitFor(`document.querySelectorAll('[data-doc-rail] [data-rail-mark]').length === 11`);
  await goTo(page, 2, 11);
  await sleep(500);
  const c = await page.eval(`(() => { const l = [...document.querySelectorAll('.cm-line')].find((x) => x.textContent === '\\\\section*{Notation}').getBoundingClientRect(); return { x: l.right - 4, y: l.top + l.height / 2 }; })()`);
  await page.clickAt(c.x, c.y);
  await page.type('\\section{Typed}');
  await page.waitFor(`document.querySelectorAll('[data-doc-rail] [data-rail-mark]').length === 12`, 5000);
  assert.ok((await entries(page)).map((e) => e.name).includes('Typed'));
  assert.deepEqual(page.errors, []);
});

test('a Markdown file: its headings only, formulas and code typeset, # lines of code blocks are none; jumps in the preview, the source and Split; one heading has no button', { skip, timeout: 90000 }, async () => {
  const page = await wb.open('long.md');
  await page.waitFor(`!!document.querySelector('${BTN}')`);
  await setView(page, 'preview');
  const width = await page.eval(`document.querySelector('.md-page').getBoundingClientRect().left`);
  await expand(page);
  assert.equal(await page.eval(`document.querySelector('.md-page').getBoundingClientRect().left`), width);
  assert.equal(await page.eval(`document.querySelectorAll('[data-rail-kind]').length`), 0);
  const l = await entries(page);
  assert.equal(l.length, 15);
  assert.deepEqual(l.slice(0, 3).map((e) => [e.level, e.name]), [[0, 'The first title'], [1, 'With ∫01 f and code()'], [2, 'Part 1']]);
  await goTo(page, 9, 15);
  await sleep(500);
  const y = await page.eval(`(() => { const h = [...document.querySelectorAll('.md-doc h3')].find((x) => x.textContent === 'Part 8'); return h.getBoundingClientRect().top - document.querySelector('.md-scroll').getBoundingClientRect().top; })()`);
  assert.ok(Math.abs(y - 40) < 4, `near the top: ${y}`);
  await shot(page, 'doc-rail-md');
  await page.click('.md-preview [data-action=return]');
  await page.waitFor(`document.querySelector('.md-scroll').scrollTop < 5`);
  await setView(page, 'source');
  await goTo(page, 9, 15);
  await sleep(500);
  assert.equal(await page.eval(`(() => { const e = document.querySelector('.cm-editor').getBoundingClientRect(); const c = e.top + e.height / 2 + 3; return [...document.querySelectorAll('.cm-line')].find((x) => x.getBoundingClientRect().bottom >= c).textContent; })()`), '### Part 8');
  await setView(page, 'split');
  await goTo(page, 14, 15);
  await sleep(600);
  // Edited: it follows without a save.
  wb.write('long.md', MD.replace('## The end', '## The very end\n\n## And more'));
  await page.waitFor(`document.querySelectorAll('[data-doc-rail] [data-rail-mark]').length === 16`);
  wb.write('long.md', MD);
  const one = await wb.open('one.md');
  await sleep(800);
  assert.equal(await one.eval(`!!document.querySelector('${BTN}')`), false);
  assert.deepEqual([page.errors, one.errors], [[], []]);
});
