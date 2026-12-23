// Many Prompt draft tabs in a narrow panel (update38 §19): they shrink
// together, and the strip scrolls only below their least width.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep } from './fixtures/workbench.mjs';

let wb = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'a.md': '# A\n' } }); });
after(async () => { if (wb) await wb.close(); });
const P = '.agent-panel[data-agent=claude]';
const look = (page) => page.eval(`(() => {
  const e = document.querySelector('${P} .draft-strip'); const b = e.getBoundingClientRect();
  const tabs = [...e.querySelectorAll(':scope > .draft-tab[data-draft-id]')].map((t) => {
    const r = t.getBoundingClientRect(); const c = t.querySelector('.draft-tab-close').getBoundingClientRect(); const n = t.querySelector('.draft-tab-title'); const nr = n.getBoundingClientRect();
    return { w: r.width, close: c.width, apart: c.left >= nr.right - 0.5 && c.right <= r.right, title: nr.width, cut: n.scrollWidth > n.clientWidth };
  });
  const p = e.querySelector('.draft-plus').getBoundingClientRect();
  return { width: b.width, over: e.scrollWidth - e.clientWidth, tabs, plus: p.width };
})()`);

test('4 and 5 drafts share the panel without scrolling, each with a few letters and its ×; in the narrowest panel, or with more, they stop at the least width and the strip scrolls, + and × still work', { skip }, async () => {
  const page = await wb.open('a.md');
  await wb.claude(page);
  const write = async (text) => { await page.eval(`document.querySelector('${P} textarea.general-input').focus()`); await page.type(text); };
  const still = () => page.waitFor(`!document.getAnimations().some((a) => /^tab-/.test(a.animationName || ''))`);
  const titles = ['Short', 'A long draft whose title runs far beyond its tab', 'Mid length title', 'x', 'Another quite long title of a draft', 'Six', 'Seven of them now', 'Eight', 'Nine', 'Ten is enough'];
  const add = async (n) => {
    for (;;) {
      const count = (await look(page)).tabs.length;
      if (count >= n) break;
      await page.eval(`document.querySelector('${P} .draft-plus').click()`);
      await page.waitFor(`document.querySelectorAll('${P} .draft-strip > .draft-tab[data-draft-id]').length === ${count + 1}`);
      await write(titles[count]);
    }
    await still(); await sleep(150);
  };
  const equal = (s) => Math.max(...s.tabs.map((x) => x.w)) - Math.min(...s.tabs.map((x) => x.w)) < 0.6;
  const usable = (s) => s.tabs.every((x) => x.apart && x.close >= 13 && x.title >= 20) && s.plus >= 16;
  await write(titles[0]);
  let last = Infinity;
  for (const n of [4, 5]) {
    await add(n);
    const s = await look(page);
    assert.ok(s.over <= 0 && equal(s) && usable(s) && s.tabs[0].w < last, `${n}: ${JSON.stringify(s)}`);
    last = s.tabs[0].w;
  }
  // The narrowest sidebar: never below the least width.
  const narrow = async (to) => {
    const c = await page.center('.main-split');
    await page.drag(Math.floor(c.x) - 2, c.y, to, c.y); // (its grab area is beside the line)
    await sleep(400);
  };
  const wide = (await look(page)).width;
  await narrow(120);
  const s = await look(page);
  if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/draft-tabs.png`, await page.screenshot());
  assert.ok(s.width < wide, `narrowed: ${wide} → ${s.width}`);
  assert.ok(equal(s) && usable(s) && s.tabs[0].w >= 59.9, JSON.stringify(s));
  // Until the least width: then it scrolls, the tabs keep it.
  await add(10);
  const many = await look(page);
  assert.ok(many.over > 0 && many.tabs.every((x) => Math.abs(x.w - 60) < 0.1) && usable(many), JSON.stringify(many));
  const w = many.tabs.map((x) => x.w);
  await write(' and more words typed into it'); assert.deepEqual((await look(page)).tabs.map((x) => x.w), w, 'typing changes no width');
  assert.ok(many.tabs.filter((x) => x.cut).length >= 5, 'long titles end in an ellipsis');
  await page.eval(`document.querySelector('${P} .draft-strip').scrollLeft = 0`); await sleep(400);
  const second = await page.eval(`(() => { const r = document.querySelectorAll('${P} .draft-strip > .draft-tab[data-draft-id]')[1].getBoundingClientRect(); return [r.left + 15, r.top + r.height / 2]; })()`);
  await page.mouseMove(second[0] - 1, second[1], { buttons: 0 }); await page.mouseMove(second[0], second[1], { buttons: 0 });
  await page.waitFor(`document.querySelector('.hint-tip:not([hidden])')?.textContent.includes('A long draft whose title runs far beyond its tab')`, 4000);
  await page.click(`${P} .draft-strip > .draft-tab[data-draft-id]:nth-child(1) .draft-tab-close`);
  await page.waitFor(`document.querySelectorAll('${P} .draft-strip > .draft-tab[data-draft-id]:not(.tab-closing)').length === 9`);
  await page.click(`${P} .draft-plus`);
  await page.waitFor(`document.querySelectorAll('${P} .draft-strip > .draft-tab[data-draft-id]:not(.tab-closing)').length === 10`);
  assert.deepEqual(page.errors, []);
});
