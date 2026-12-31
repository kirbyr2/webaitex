// Two fingers zoom a Markdown or HTML preview on every touch screen (update44
// §11): as a whole, around the point between them, 100–300% on a phone, which
// keeps a zoom of its own, 50–300% elsewhere.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';
import { png } from './fixtures/png.mjs';
import { positionsFromPhone } from '../server/draftstore.js';

const words = (n, seed) => Array.from({ length: n }, (_, i) => `${seed}${i}${'abcdefghij'.slice(0, (i * 7) % 9)}`).join(' ');
const para = (i) => `${words(30, `p${i}w`)} target${i} ${words(20, `q${i}w`)}`;
const MD = `# Zoom\n\n[to the end](#the-end)\n\n${[0, 1, 2, 3].map(para).join('\n\n')}\n\n$$\\int_0^1 x^2\\,dx = \\frac13$$\n\n| a | b | c |\n|---|---|---|\n| one | ${words(6, 'cell')} | ${'wide'.repeat(20)} |\n\n![red](red.png)\n\n${Array.from({ length: 16 }, (_, i) => para(i + 4)).join('\n\n')}\n\n## The end\n\n${para(20)}\n\n${para(21)}\n\n${para(22)}\n`;
const HTML = `<!doctype html><html><head><title>x</title></head><body style="margin:24px;font:16px/1.5 sans-serif"><h1>Zoom</h1><p><a href="#the-end">to the end</a></p>${Array.from({ length: 20 }, (_, i) => `<p>${para(i)}</p>`).join('\n')}<h2 id="the-end">The end</h2>${[20, 21, 22].map((i) => `<p>${para(i)}</p>`).join('\n')}</body></html>`;

let wb = null;
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: { 'doc.md': MD, 'page.html': HTML, 'other.md': '# Other\n', 'red.png': png(300, 120, [220, 30, 40]) } });
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const HELP = `window.H = {
  html: () => document.querySelector('.html-frame'),
  root: () => (H.html() ? H.html().contentDocument.body : document.querySelector('.md-preview .md-doc')),
  lines: () => JSON.stringify([...H.root().querySelectorAll('p')].map((p) => { const r = p.ownerDocument.createRange(); r.selectNodeContents(p); return new Set([...r.getClientRects()].map((b) => Math.round(b.top / b.height * 2))).size; })),
  at: (text) => {
    const doc = H.root().ownerDocument; const w = doc.createTreeWalker(H.root(), 4);
    for (let n = w.nextNode(); n; n = w.nextNode()) { const i = n.data.indexOf(text); if (i < 0) continue; const r = doc.createRange(); r.setStart(n, i); r.setEnd(n, i + text.length); return H.onScreen(r.getBoundingClientRect()); }
    return null;
  },
  onScreen: (b) => { const f = H.html(); if (!f) return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; const o = f.getBoundingClientRect(); const k = o.width / f.offsetWidth; return { left: o.left + b.left * k, top: o.top + b.top * k, right: o.left + b.right * k, bottom: o.top + b.bottom * k }; },
  el: (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; },
  page: () => H.el(H.html() ? '.html-page' : '.md-page'),
  view: () => H.el('.md-scroll'),
  scroll: () => { const e = document.querySelector('.md-scroll'); return { left: e.scrollLeft, top: e.scrollTop }; },
  fixed: () => JSON.stringify([...document.querySelectorAll('.m-topbar, .toolbar, .agent-panel, .sidebar, .tabrow')].filter((e) => e.offsetParent).map((e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map(Math.round); }).concat([[visualViewport.scale]])),
}; true`;
const near = (a, b, d = 3) => Math.abs(a - b) <= d;
const get = (page, x) => page.eval(`H.${x}`);
const width = async (page) => { const r = await get(page, 'page()'); return r.right - r.left; };
const mid = (r) => [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
const center = async (page, text) => { await page.eval(`(() => { const e = document.querySelector('.md-scroll'); const b = H.at(${q(text)}); const v = e.getBoundingClientRect(); e.scrollTop += (b.top + b.bottom) / 2 - (v.top + v.bottom) / 2; e.scrollLeft += (b.left + b.right) / 2 - (v.left + v.right) / 2; })()`); await sleep(200); };
const ready = async (page, file) => {
  await page.waitFor(file.endsWith('.html') ? `document.querySelector('.html-frame')?.contentDocument?.querySelectorAll('p').length === 24 && document.querySelector('.html-page').offsetHeight > 900` : `document.querySelectorAll('.md-doc p').length > 20 && [...document.querySelectorAll('.md-doc img')].every((i) => i.naturalWidth) && !!document.querySelector('.md-doc .katex')`, 15000);
  await page.eval(HELP);
  await sleep(300);
};
const TABLET = { touch: true, width: 1180, height: 820 };
async function open(file, opts = { phone: true }) { const page = await wb.open(file, opts); await ready(page, file); return page; }
/** Two fingers side by side around a point, from `from` to `to` pixels apart, moving by (dx, dy). */
const two = async (page, [x, y], from, to, { dx = 0, dy = 0, during = null } = {}) => { await page.pinch([x - from / 2, y, x + from / 2, y], [x + dx - to / 2, y + dy, x + dx + to / 2, y + dy], 10, during); await sleep(350); };
const drawn = (page) => page.eval('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
const saved = async (file) => (await wb.get('/api/repo/workspace', { repo: wb.repo })).workspace.readingPositions?.[`${file.endsWith('.md') ? 'markdown' : 'html'}:${file}`] || {};
const menu = async (page, id) => { await page.eval(`document.querySelector('.menu-toggle').click()`); await page.waitFor(`!!document.querySelector('[data-action=${id}]')`); await page.eval(`document.querySelector('[data-action=${id}]').click()`); await sleep(200); };
const turn = async (page, w, h) => { await page.screen(w, h); await page.waitFor(`innerWidth === ${w}`); await sleep(900); };

for (const file of ['doc.md', 'page.html']) {
  test(`${file} on a phone, upright and sideways: the word between the fingers stays there, no line breaks elsewhere, nothing else gets larger; 100% to 300%`, { skip, timeout: 120000 }, async () => {
    const page = await open(file);
    for (const [w0, h0] of [[390, 844], [844, 390]]) {
      await turn(page, w0, h0);
      const w = await width(page);
      const [lines, fixed] = [await get(page, 'lines()'), await get(page, 'fixed()')];
      await center(page, 'target8');
      const at = mid(await get(page, `at('target8')`));
      let was = null;
      await two(page, at, 80, 168, { during: async () => {
        await drawn(page);
        was = { word: mid(await get(page, `at('target8')`)), percent: await page.eval(`document.querySelector('[data-page-zoom]')?.textContent`), k: (await width(page)) / w };
      } });
      assert.ok(near(was.word[0], at[0]) && near(was.word[1], at[1]), `between the fingers: ${was.word} for ${at}`);
      assert.ok(near(was.k, 2.1, 0.05) && /210\s?%/.test(was.percent), `${was.k} ${was.percent}`);
      const now = mid(await get(page, `at('target8')`));
      assert.ok(near(now[0], at[0]) && near(now[1], at[1]), `and after them: ${now} for ${at}`);
      assert.ok(near((await width(page)) / w, 2.1, 0.02));
      assert.deepEqual([await get(page, 'lines()'), await get(page, 'fixed()')], [lines, fixed]);
      assert.deepEqual(await page.eval(`(() => { const s = document.querySelector('.md-frame, .html-page').style; return [s.transform, s.willChange]; })()`), ['', ''], 'drawn anew at its size');
      await shot(page, `finger-${file}-${w0}`);
      await page.waitFor(`!document.querySelector('[data-page-zoom]')`, 3000);
      // One finger moves it in every direction, to its ends.
      const v = mid(await get(page, 'view()'));
      const s = await get(page, 'scroll()');
      await page.touchDrag(v[0] + 60, v[1] + 60, v[0] - 60, v[1] - 40);
      await sleep(500);
      const s1 = await get(page, 'scroll()');
      assert.ok(s1.left > s.left + 20 || s1.top > s.top + 20, `${q(s)} ${q(s1)}`);
      for (let i = 0; i < 4; i += 1) { await page.touchDrag(v[0] - 100, v[1], v[0] + 100, v[1]); await sleep(150); }
      await sleep(400);
      assert.equal((await get(page, 'scroll()')).left, 0, 'the left end');
      // The page can't leave the screen under two fingers either.
      await two(page, v, 100, 100, { dx: 140 });
      assert.equal((await get(page, 'scroll()')).left, 0);
      // Two fingers moving together scroll.
      const y = (await get(page, 'scroll()')).top;
      await two(page, v, 100, 100, { dy: -90 });
      assert.ok(near((await get(page, 'scroll()')).top, y + 90, 12), 'scrolled');
      assert.ok(near((await width(page)) / w, 2.1, 0.02), 'at the same zoom');
      // Its ends.
      for (let i = 0; i < 2; i += 1) await two(page, v, 60, 300);
      assert.ok(near((await width(page)) / w, 3, 0.01));
      for (let i = 0; i < 2; i += 1) await two(page, v, 300, 60);
      assert.ok(near(await width(page), w, 1), 'no smaller than the screen');
      assert.deepEqual([await get(page, 'lines()'), await get(page, 'fixed()')], [lines, fixed]);
    }
    assert.deepEqual(page.errors, []);
  });

  test(`${file} on a phone: at 100% a new inward pinch is the browser's; the header and the chat zoom nothing`, { skip, timeout: 90000 }, async () => {
    const page = await open(file);
    const w = await width(page);
    // Which finger moves and which of Safari's gesture events are taken from the browser.
    await page.eval(`(() => { window.M = []; const doc = H.html() ? H.html().contentDocument : document; const V = window; for (const d of new Set([doc, document])) d.defaultView.addEventListener('touchmove', (e) => { if (e.touches.length === 2) M.push(e.defaultPrevented); });
      window.G = (sel, scale) => { const t = sel ? document.querySelector(sel) : H.root().querySelector('p'); const e = new t.ownerDocument.defaultView.Event('gesturechange', { bubbles: true, cancelable: true }); e.scale = scale; t.dispatchEvent(e); return e.defaultPrevented; }; })()`);
    const v = mid(await get(page, 'view()'));
    const taken = async () => { const m = await page.eval('JSON.stringify(M.splice(0))'); return JSON.parse(m); };
    let g = null;
    const events = async () => { g = [await page.eval('G(null, 0.8)'), await page.eval('G(null, 1.3)')]; };
    await two(page, v, 260, 120, { during: events });
    assert.deepEqual([[...new Set(await taken())], g], [[false], [false, true]], 'inward: left to the browser');
    assert.ok(near(await width(page), w, 1));
    await two(page, v, 120, 200, { during: events });
    assert.deepEqual([(await taken()).at(-1), g], [true, [true, true]], 'outward: the page\'s');
    assert.ok(near((await width(page)) / w, 200 / 120, 0.03));
    // Back to 100% in one pinch: it stops there, and is the page's to its end.
    await two(page, v, 280, 80, { during: events });
    assert.deepEqual([[...new Set(await taken())], g], [[true], [true, true]]);
    assert.ok(near(await width(page), w, 1));
    // The header, and the chat over the document.
    await two(page, [195, 24], 60, 200);
    assert.ok(near(await width(page), w, 1));
    assert.equal(await page.eval(`G('.m-topbar', 0.8)`), true);
    await page.click('[data-action=open-agent]');
    await page.waitFor(`!!document.querySelector('.m-drawer .agent-panel')`);
    await sleep(400);
    await two(page, [195, 400], 60, 200);
    assert.deepEqual([await page.eval(`G('.m-drawer .agent-panel', 1.5)`), await page.eval('visualViewport.scale')], [true, 1]);
    assert.ok(near(await width(page), w, 1));
    assert.deepEqual(page.errors, []);
  });

  test(`${file}: the phone and the computer each keep their own zoom, over a reload, and reset only that`, { skip, timeout: 120000 }, async () => {
    const page = await open(file);
    const w = await width(page);
    const v = mid(await get(page, 'view()'));
    await two(page, v, 100, 200);
    await sleep(900);
    const desk = await open(file, {});
    const wide = await width(desk);
    assert.ok(near(wide, await desk.eval(`document.querySelector('.md-width, .html-width').getBoundingClientRect().width`), 1), 'the computer\'s as it was');
    // The computer's: 150%, while the phone goes on reading with what it had loaded before.
    const c = mid(await get(desk, 'view()'));
    for (let i = 0; i < 80 && (await width(desk)) / wide < 1.5; i += 1) { await desk.wheel(...c, 0, -6, 2); await drawn(desk); }
    await wb.until(async () => near((await saved(file)).pageZoom || 0, 1.5, 0.1), 8000, 'the computer\'s zoom');
    await sleep(1200);
    const { at } = await saved(file);
    await page.touchDrag(v[0], v[1] + 150, v[0], v[1] - 150);
    await wb.until(async () => (await saved(file)).at > at, 8000, 'the phone\'s place');
    await sleep(600);
    assert.ok(near((await saved(file)).pageZoom, 1.5, 0.1), 'not touched by the phone');
    // Reloaded, both as they were.
    for (const [p, url, w1, k] of [[page, wb.url(), w, 2], [desk, wb.url(), wide, 1.5]]) {
      await p.goto(url);
      await ready(p, file);
      assert.ok(near((await width(p)) / w1, k, 0.1), `${k}: ${(await width(p)) / w1}`);
    }
    // Another document and back.
    await page.click('[data-action=open-drawer]');
    await page.waitFor(`!!document.querySelector('.m-row[data-rel="other.md"]')`);
    await page.click('.m-row[data-rel="other.md"] .m-main');
    await page.waitFor(`document.querySelector('.m-title').textContent === 'other.md' && !!document.querySelector('.md-page')`);
    assert.ok(near(await width(page), 390, 1), 'the other one has its own');
    await page.click('[data-action=open-drawer]');
    await page.waitFor(`!!document.querySelector('.m-row[data-rel=${q(file)}]')`);
    await page.click(`.m-row[data-rel=${q(file)}] .m-main`);
    await ready(page, file);
    assert.ok(near((await width(page)) / w, 2, 0.03));
    await menu(page, 'reset-page-zoom');
    assert.ok(near(await width(page), w, 1), 'reset');
    await sleep(900);
    await desk.goto(wb.url());
    await ready(desk, file);
    assert.ok(near((await width(desk)) / wide, 1.5, 0.1), 'only the phone\'s');
    await menu(desk, 'reset-page-zoom');
    assert.ok(near(await width(desk), wide, 1));
    assert.deepEqual([page.errors, desk.errors], [[], []]);
  });

  test(`${file} at 200% on a phone: a rectangle Note is where one finger drew it and two only zoom; a link and back, Find, turning the phone`, { skip, timeout: 120000 }, async () => {
    const page = await open(file);
    const w = await width(page);
    await center(page, 'target6');
    await two(page, mid(await get(page, `at('target6')`)), 100, 200);
    await page.eval(`document.querySelector('.m-tools [data-tool=rect]').click()`);
    await sleep(200);
    // Two fingers in the Rectangle Note: a zoom, no Note.
    const notes = () => page.eval(`document.querySelectorAll('.md-note-rect').length`);
    await two(page, mid(await get(page, `at('target6')`)), 100, 125);
    assert.ok(near((await width(page)) / w, 2.5, 0.05));
    assert.deepEqual([await notes(), await page.eval(`document.querySelectorAll('.pdf-rubber').length`)], [0, 0]);
    await two(page, mid(await get(page, `at('target6')`)), 125, 100);
    const r = await get(page, `at('target6')`);
    const s0 = await get(page, 'scroll()');
    await page.touchDrag(r.left - 6, r.top - 4, r.right + 6, r.bottom + 4);
    await page.waitFor(`!!document.querySelector('.md-note-rect')`);
    assert.deepEqual(await get(page, 'scroll()'), s0, 'drawing moves nothing');
    const box = await get(page, `el('.md-note-rect')`);
    assert.ok(near(box.left, r.left - 6) && near(box.right, r.right + 6) && near(box.top, r.top - 4) && near(box.bottom, r.bottom + 4), `${q(box)} ${q(r)}`);
    assert.match(await page.eval(`document.querySelector('.note-popup .note-quote').textContent`), /^\s*“?target6”?\s*$/);
    await sleep(400);
    await shot(page, `finger-note-${file}`);
    await page.eval(`document.querySelector('.note-popup [data-action=close-note], .note-popup .icon-btn[aria-label=Close]')?.click()`);
    // Its mark at another zoom.
    await center(page, 'target6');
    await two(page, mid(await get(page, `at('target6')`)), 100, 140);
    const [b1, t1] = [await get(page, `el('.md-note-rect')`), await get(page, `at('target6')`)];
    assert.ok(b1.left <= t1.left && b1.right >= t1.right && b1.top <= t1.top + 2 && b1.bottom >= t1.bottom - 2, `${q(b1)} ${q(t1)}`);
    await two(page, mid(t1), 140, 100);
    if (await page.eval(`document.querySelector('.m-tools [data-tool=rect]').getAttribute('aria-pressed') === 'true'`)) await page.eval(`document.querySelector('.m-tools [data-tool=rect]').click()`);
    // A link, seen where it goes, and back to the same place, also when the zoom has changed meanwhile.
    await center(page, 'to the end');
    const l = await get(page, `at('to the end')`);
    const from = await get(page, 'scroll()');
    await page.tap(...mid(l));
    const END = `(() => { const b = H.at('The end'); const v = H.view(); return !!b && b.top > v.top && b.bottom < v.bottom && b.left >= v.left && b.right <= v.right + 1; })()`;
    await page.waitFor(END, 5000);
    await sleep(500);
    assert.equal(await page.eval(`(H.html() ? H.html().contentDocument : document).querySelectorAll('.md-anchor-preview, [data-webaitex-anchor-preview]').length`), 0, 'no preview of where it already is');
    await page.waitFor(`!!document.querySelector('.return-corner button')`);
    await page.eval(`document.querySelector('.return-corner button').click()`);
    await sleep(500);
    const back = await get(page, 'scroll()');
    assert.ok(near(back.left, from.left) && near(back.top, from.top), `${q(back)} ${q(from)}`);
    await page.waitFor(`!!document.querySelector('.return-corner button')`);
    await page.eval(`document.querySelector('.return-corner button').click()`);
    await page.waitFor(END, 5000);
    await two(page, mid(await get(page, 'view()')), 100, 135);
    await page.waitFor(`!!document.querySelector('.return-corner button')`);
    await page.eval(`document.querySelector('.return-corner button').click()`);
    await sleep(500);
    const l2 = await get(page, `at('to the end')`); const view = await get(page, 'view()');
    assert.ok(l2.top >= view.top - 2 && l2.bottom <= view.bottom && l2.right > view.left && l2.left < view.right, `at another zoom: ${q(l2)}`);
    // Find: the match is on screen.
    await page.eval(`document.querySelector('.menu-toggle').click()`);
    await page.waitFor(`!!document.querySelector('[data-action=find]')`);
    await page.eval(`document.querySelector('[data-action=find]').click()`);
    await page.waitFor(`!!document.activeElement?.closest('.findbar, .doc-find')`);
    await page.type('q12w9');
    await page.waitFor(`document.activeElement.value === 'q12w9'`);
    await page.key('Enter', 'Enter', 13);
    await page.waitFor(`(() => { const b = H.at('q12w9'); const v = H.view(); return b.top > v.top && b.bottom < v.bottom && b.left >= v.left - 1 && b.right <= v.right + 1; })()`, 6000).catch(async (e) => { await shot(page, `finger-find-${file}`); throw e; });
    await page.key('Escape', 'Escape', 27);
    await sleep(300);
    // Turned and back: the zoom, and what is in the middle.
    await center(page, 'target9');
    const k = (await width(page)) / w;
    for (const [w1, h1] of [[844, 390], [390, 844]]) {
      await turn(page, w1, h1);
      const own = await page.eval(`document.querySelector('.md-width, .html-width').getBoundingClientRect().width`);
      assert.ok(near((await width(page)) / own, k, 0.02), 'the same zoom');
      const [x, y] = mid(await get(page, `at('target9')`)); const m = await get(page, 'view()');
      assert.ok(y > m.top && y < m.bottom, `${w1}: in view: ${y} of ${q(m)}`);
      await shot(page, `finger-turned-${file}-${w1}`);
      if (w1 === 390) assert.ok(near(y, mid(m)[1], 40) && x > m.left && x < m.right, `where it was: ${x}, ${y}`);
    }
    assert.deepEqual(page.errors, []);
  });

  test(`${file} on a tablet, in Preview and in Split: 50% to 300%, turned, with a trackpad in turn; the toolbar and the chat keep their size`, { skip, timeout: 120000 }, async () => {
    const page = await open(file, TABLET);
    const own = () => page.eval(`document.querySelector('.md-width, .html-width').getBoundingClientRect().width`);
    for (const view of ['Preview', 'Split']) {
      await page.eval(`[...document.querySelectorAll('.toolbar button')].find((b) => b.textContent.trim() === ${q(view)}).click()`);
      await sleep(500);
      if (view === 'Split') await menu(page, 'reset-page-zoom');
      const fixed = await get(page, 'fixed()');
      await center(page, 'target8');
      const w = await own();
      await two(page, mid(await get(page, `at('target8')`)), 100, 160);
      const v = await get(page, 'view()');
      const at = mid(await get(page, `at('target8')`));
      assert.ok(at[0] > v.left && at[0] < v.right && at[1] > v.top && at[1] < v.bottom);
      const k = (await width(page)) / w;
      assert.ok(near(k, 1.6, 0.03), String(k));
      // The trackpad goes on from there, and the fingers from that.
      await page.wheel(...at, 0, -20, 2);
      await sleep(500);
      const k1 = (await width(page)) / w;
      assert.ok(k1 > k * 1.1);
      await two(page, mid(v), 200, 100);
      assert.ok(near((await width(page)) / w, k1 / 2, 0.03));
      for (let i = 0; i < 2; i += 1) await two(page, mid(v), 240, 60);
      assert.ok(near((await width(page)) / w, 0.5, 0.01));
      const p = await get(page, 'page()');
      assert.ok(near(mid(p)[0] - (file.endsWith('.html') ? 8 : 0), mid(v)[0], 12), 'centered');
      await shot(page, `finger-tablet-${view}-${file}`);
      for (let i = 0; i < 3; i += 1) await two(page, mid(v), 60, 240);
      assert.ok(near((await width(page)) / w, 3, 0.01));
      assert.equal(await get(page, 'fixed()'), fixed);
    }
    // Turned: the zoom and the middle; the computers have the same zoom.
    await page.eval(`[...document.querySelectorAll('.toolbar button')].find((b) => b.textContent.trim() === 'Preview').click()`);
    await sleep(500);
    await two(page, mid(await get(page, 'view()')), 200, 120);
    await center(page, 'target9');
    const k = (await width(page)) / (await own());
    for (const [w1, h1] of [[820, 1180], [1180, 820]]) {
      await turn(page, w1, h1);
      assert.ok(near((await width(page)) / (await own()), k, 0.02));
      const [x, y] = mid(await get(page, `at('target9')`)); const m = await get(page, 'view()');
      assert.ok(near(y, mid(m)[1], 60) && x > m.left && x < m.right, `${w1}: ${x}, ${y} of ${q(m)}`);
    }
    await wb.until(async () => near((await saved(file)).pageZoom || 0, k, 0.02), 8000, 'kept for the computers');
    assert.deepEqual(page.errors, []);
  });
}

test('a phone\'s reading positions keep the page zoom the computers have saved, and the later place of each document', () => {
  const was = { 'markdown:a.md': { readPos: { i: 1 }, pageZoom: 1.5, at: 10 }, 'markdown:b.md': { readPos: { i: 5 }, at: 50 }, 'pdf:c.pdf': { page: 3, at: 5 } };
  const out = positionsFromPhone(was, { 'markdown:a.md': { readPos: { i: 2 }, pageZoom: 1.2, at: 20 }, 'markdown:b.md': { readPos: { i: 1 }, at: 40 }, 'markdown:d.md': { readPos: { i: 0 }, at: 60 } });
  assert.deepEqual(out, { 'markdown:a.md': { readPos: { i: 2 }, pageZoom: 1.5, at: 20 }, 'markdown:b.md': { readPos: { i: 5 }, at: 50 }, 'pdf:c.pdf': { page: 3, at: 5 }, 'markdown:d.md': { readPos: { i: 0 }, at: 60 } });
});
