// The view buttons in a document's toolbar (update46, item 8): Source and
// Preview (a paper's TeX and PDF), and between them the lower button for
// both, which lights up with the two.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, paperSkip, skip, sleep, q } from './fixtures/workbench.mjs';

const FILES = {
  'a.tex': ['\\documentclass{article}', '\\begin{document}', 'Some words of a paper.', '\\end{document}', ''].join('\n'),
  'b.md': '# Head\n\nSome words of a note.\n',
  'c.html': '<!doctype html><title>c</title><p>Some words of a page.</p>\n',
  'live.html': '<!doctype html><title>l</title><p>Hi</p><script>document.title = "x"</script>\n',
};
const SIDES = { 'a.tex': ['tex', 'pdf'], 'b.md': ['source', 'preview'], 'c.html': ['source', 'preview'] };
let wb = null;
before(async () => { if (skip) return; wb = await startWorkbench({ files: FILES }); if (!paperSkip) await wb.build('a.tex'); });
after(async () => { if (wb) await wb.close(); });
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
afterEach(async (t) => { if (!wb) return; if (!t.passed) for (const [i, p] of wb.pages.entries()) await shot(p, `failed-views-${i}`).catch(() => {}); await wb.reset(); });

const V = (v) => `.toolbar .views [data-view=${v}]`;
/** The buttons: in order, which is the view (for screen readers), which are lit, and how each half stands. */
const look = (page) => page.eval(`(() => {
  const b = [...document.querySelectorAll('.toolbar .views > button')];
  const at = (sel) => [...document.querySelectorAll(sel)].map((e) => [e, e.getBoundingClientRect()]).filter(([e, r]) => r.width > 20 && r.height > 20 && e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 60))?.closest(sel)).map(([, r]) => r.left)[0] ?? null;
  const [source, rendered] = [at('.cm-editor'), at('.pdf-scroll, .md-scroll, .html-tab iframe')];
  return { order: b.map((e) => e.dataset.view).join(' '), view: b.filter((e) => e.getAttribute('aria-selected') === 'true').map((e) => e.dataset.view).join(' '), lit: b.filter((e) => e.classList.contains('on')).length,
    arrows: !!document.querySelector('.views .split-arrows'), arrowLeft: !!document.querySelector('.views .split-arrows path:first-child.arrow-source'),
    source: source != null, rendered: rendered != null, sourceFirst: source != null && rendered != null ? source < rendered : null };
})()`);
const until = async (page, want) => { let now = null; for (let i = 0; i < 60; i += 1) { now = await look(page); if (Object.entries(want).every(([k, v]) => now[k] === v)) return now; await sleep(100); } assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, now[k]])), want); return now; };
const press = async (page, code) => page.key(code.slice(3).toLowerCase(), code, code.charCodeAt(3), 1 + 8); // Alt+Shift

for (const [file, [src, out]] of Object.entries(SIDES)) test(`${file}: one side, the other, both; swapped, left again, with the keys, after a reload`, { skip: file === 'a.tex' ? paperSkip : skip, timeout: 90000 }, async () => {
  const page = await wb.open(file);
  const order = `${src} split ${out}`;
  const only = (v) => until(page, { order, view: v, lit: 1, arrows: false, source: v === src, rendered: v === out });
  const both = (sourceFirst) => until(page, { order, view: 'split', lit: 3, arrows: true, arrowLeft: sourceFirst, source: true, rendered: true, sourceFirst });
  await page.click(V(src)); await only(src);
  await page.click(V(out)); await only(out);
  await page.click(V('split')); await both(true);
  await shot(page, `views-${file.split('.')[1]}`);
  // Every further click swaps the sides; the buttons stay as they are.
  await page.click(V('split')); await both(false);
  await page.reload();
  await page.waitFor(`!!document.querySelector('${V('split')}')`);
  await both(false);
  await page.click(V('split')); await both(true);
  await page.click(V(src)); await only(src);
  await page.reload();
  await page.waitFor(`!!document.querySelector('${V('split')}')`);
  await only(src);
  // The keys.
  await page.eval('document.activeElement?.blur()');
  await press(page, 'KeyC'); await only(out);
  await press(page, 'KeyV'); await both(true);
  await press(page, 'KeyV'); await both(true); // (the key only shows both)
  await press(page, 'KeyX'); await only(src);
  // The one in the middle looks lower, but takes the click as high up and as far down as the others.
  const box = (sel) => page.eval(`(() => { const r = document.querySelector(${q(sel)}).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`);
  const [side, mid, shown] = [await box(V(src)), await box(V('split')), await box(`${V('split')} > span`)];
  assert.ok(mid.top <= side.top + 0.5 && mid.bottom >= side.bottom - 0.5 && shown.top > side.top + 3 && shown.bottom < side.bottom - 3, JSON.stringify([side, mid, shown]));
  for (const y of [mid.top + 1, mid.bottom - 1]) { await page.clickAt((mid.left + mid.right) / 2, y); await until(page, { view: 'split' }); await page.click(V(out)); await only(out); }
  assert.deepEqual(page.errors, []);
});

test('the names and the keys are in the tooltips, in every language; a running page has no button in the middle', { skip, timeout: 90000 }, async () => {
  for (const [languages, names] of [[['en'], ['Source', 'Split', 'Preview']], [['de'], ['Quelltext', 'Geteilt', 'Vorschau']], [['zh-CN', 'zh'], ['源码', '分栏', '预览']]]) {
    const page = await wb.open('b.md', { languages });
    const keys = ['Alt+Shift+X', 'Alt+Shift+V', 'Alt+Shift+C'];
    for (const [i, v] of ['source', 'split', 'preview'].entries()) {
      const el = await page.eval(`(() => { const e = document.querySelector('${V(v)}'); const r = e.getBoundingClientRect(); return { label: e.getAttribute('aria-label'), x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await page.mouseTo(el.x, el.y);
      const tip = await page.waitFor(`(() => { const h = document.querySelector('.hint-tip'); return h && !h.hidden && h.innerText.includes(${q(keys[i])}) && h.innerText; })()`, 4000);
      assert.deepEqual([el.label, tip.split('\n')[0]], [names[i], `${names[i]} (${keys[i]})`]);
      assert.equal(tip.split('\n').length, 2, tip);
    }
    await shot(page, `views-tip-${languages[0]}`);
    assert.deepEqual(page.errors, []);
  }
  const page = await wb.open('live.html');
  await page.click('[data-action=run-page]');
  await page.waitFor(`document.querySelectorAll('.toolbar .views > button').length === 2`);
  await until(page, { order: 'source preview', view: 'preview', lit: 1 });
  await shot(page, 'views-live');
});

test('in dark colours and in a very narrow toolbar', { skip: paperSkip, timeout: 90000 }, async () => {
  for (const file of ['a.tex', 'b.md']) {
    const page = await wb.open(file);
    for (const scheme of ['light', 'dark']) {
      await page.scheme(scheme);
      for (const w of [900, 300]) for (const v of [SIDES[file][0], 'split', SIDES[file][1]]) {
        await page.eval(`void (document.querySelector('.toolbar').closest('.main').style.maxWidth = '${w}px')`);
        await sleep(300);
        await page.click(V(v));
        await until(page, { view: v });
        await page.mouseTo(700, 890);
        const fits = await page.eval(`(() => { const t = document.querySelector('.toolbar').getBoundingClientRect(), g = document.querySelector('.views').getBoundingClientRect(), m = document.querySelector('.toolbar .menu-toggle').getBoundingClientRect(); return [g.left >= t.left, m.right <= t.right + 1, m.left >= g.right]; })()`);
        assert.deepEqual(fits, [true, true, true], `${file} ${scheme} ${w} ${v}`);
        await shot(page, `views-${file[0]}-${scheme}-${w}-${v}`);
      }
    }
    assert.deepEqual(page.errors, []);
  }
});
