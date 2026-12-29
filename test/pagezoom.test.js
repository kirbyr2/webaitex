// The page zoom of Markdown and HTML previews, apart from their text size
// (update39): the lines stay as they are, the word under the pointer stays
// there, Notes, screenshots and Find stay right, and both are kept.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';
import { png } from './fixtures/png.mjs';

const words = (n, seed) => Array.from({ length: n }, (_, i) => `${seed}${i}${'abcdefghij'.slice(0, (i * 7) % 9)}`).join(' ');
const para = (i) => `${words(60, `p${i}w`)}${i === 3 ? ' target word here ' : ' '}${words(40, `q${i}w`)}`;
const MD = `# Zoom\n\n${Array.from({ length: 5 }, (_, i) => para(i)).join('\n\n')}\n\n$$\\int_0^1 x^2\\,dx = \\frac13$$\n\n| a | b |\n|---|---|\n| one | ${words(12, 'cell')} |\n\n![red](red.png)\n\n${Array.from({ length: 12 }, (_, i) => para(i + 10)).join('\n\n')}\n`;
const HTML = `<!doctype html><html><head><title>x</title></head><body style="margin:24px;font:16px/1.5 sans-serif"><h1>Zoom</h1>${Array.from({ length: 16 }, (_, i) => `<p>${para(i)}</p>`).join('\n')}</body></html>`;

let wb = null;
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: { 'doc.md': MD, 'page.html': HTML, 'other.md': '# Other\n', 'red.png': png(300, 120, [220, 30, 40]) } });
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

// In the page: the rendered document, its scale on screen, and where a text of it is.
const HELP = `window.H = {
  html: () => document.querySelector('.html-frame'),
  root: () => (H.html() ? H.html().contentDocument.body : document.querySelector('.md-preview .md-doc')),
  /** Every line of the document: how many characters into its paragraph each begins. */
  lines: () => [...H.root().querySelectorAll('p')].map((p) => {
    const w = p.ownerDocument.createTreeWalker(p, 4); const out = []; let at = 0; let last = null;
    for (let n = w.nextNode(); n; n = w.nextNode()) { for (const m of n.data.matchAll(/\\S+/g)) { const r = p.ownerDocument.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length); const b = r.getClientRects()[0]; if (!b) continue; if (last == null || b.top > last + b.height / 2) out.push(at + m.index); last = b.top; } at += n.data.length; }
    return out;
  }),
  /** Where a text is on screen (first to last character). */
  at: (text) => {
    const doc = H.root().ownerDocument; const w = doc.createTreeWalker(H.root(), 4);
    for (let n = w.nextNode(); n; n = w.nextNode()) { const i = n.data.indexOf(text); if (i < 0) continue; const r = doc.createRange(); r.setStart(n, i); r.setEnd(n, i + text.length); return H.onScreen(r.getBoundingClientRect()); }
    return null;
  },
  onScreen: (b) => { const f = H.html(); if (!f) return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; const o = f.getBoundingClientRect(); const k = o.width / f.offsetWidth; return { left: o.left + b.left * k, top: o.top + b.top * k, right: o.left + b.right * k, bottom: o.top + b.bottom * k }; },
  el: (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; },
  page: () => H.el(H.html() ? '.html-page' : '.md-page'),
  scroller: () => { const e = document.querySelector('.md-scroll'); return { left: e.scrollLeft, top: e.scrollTop, w: e.clientWidth, sw: e.scrollWidth }; },
}; true`;
const near = (a, b, d = 2) => Math.abs(a - b) <= d;
const get = (page, x) => page.eval(`H.${x}`);
const zoomNow = async (page) => { const w = (r) => r.right - r.left; return w(await get(page, 'page()')); };
/** Pinch over a point, a little at a time, until the page is about `k` times as wide as `w`. */
async function pinchTo(page, x, y, w, k) {
  const drawn = () => page.eval('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
  const off = async () => (await zoomNow(page)) / w / k;
  for (let round = 0; round < 10; round += 1) {
    for (let i = 0; i < 90; i += 1) {
      const d = await off();
      if (Math.abs(d - 1) < 0.006) break;
      await page.wheel(x, y, 0, Math.max(-12, Math.min(12, Math.log(d) * 100)), 2);
      await drawn();
    }
    await sleep(450);
    if (k < 0.5 || k > 3 || Math.abs((await off()) - 1) < 0.02) break; // (events may come late on a busy machine)
  }
  return (await zoomNow(page)) / w;
}
/** Scroll a text to the middle of the preview. */
const center = async (page, text) => { await page.eval(`(() => { const e = document.querySelector('.md-scroll'); const b = H.at(${q(text)}); const v = e.getBoundingClientRect(); e.scrollTop += (b.top + b.bottom) / 2 - (v.top + v.bottom) / 2; e.scrollLeft += (b.left + b.right) / 2 - (v.left + v.right) / 2; })()`); await sleep(150); };
const middle = (r) => [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
const around = (box, r, d = 3) => box.left <= r.left + d && box.top <= r.top + d && box.right >= r.right - d && box.bottom >= r.bottom - d;
const draft = async () => (await wb.get('/api/repo/workspace', { repo: wb.repo })).workspace || {};
const savedTab = async (file) => ((await draft()).tabs || []).find((x) => x.path === file) || {};
const press = async (page, label, n = 1) => { for (let i = 0; i < n; i += 1) { await page.eval(`[...document.querySelectorAll('.zoom-step')].find((b) => b.title === ${q(label)}).click()`); await sleep(60); } };

async function open(file) {
  const page = await wb.open(file);
  await page.waitFor(file.endsWith('.html') ? `document.querySelector('.html-frame')?.contentDocument?.querySelectorAll('p').length === 16 && document.querySelector('.html-page').offsetHeight > 900` : `document.querySelectorAll('.md-doc p').length > 10 && [...document.querySelectorAll('.md-doc img')].every((i) => i.naturalWidth)`);
  await page.eval(HELP);
  await sleep(300);
  return page;
}

for (const file of ['doc.md', 'page.html']) {
  test(`${file}: a pinch zooms the page around the pointer without breaking a line anew; A− and A+ change the text only; both are kept`, { skip, timeout: 120000 }, async () => {
    const page = await open(file);
    const lines = JSON.stringify(await get(page, 'lines()'));
    const w = await zoomNow(page);
    const bars = () => page.eval(`JSON.stringify(['.toolbar', '.side-panel, .panel', '.tabbar'].map((s) => { const e = document.querySelector(s); const b = e && e.getBoundingClientRect(); return b && [b.left, b.top, b.width, b.height]; }))`);
    const bars0 = await bars();
    await center(page, 'target word');
    const word = await get(page, `at('target word')`);
    const [x, y] = middle(word);
    // In, slowly: the word stays under the pointer.
    await page.wheel(x, y, 0, -10, 2);
    await page.waitFor(`!!document.querySelector('[data-page-zoom]')`);
    let k = await pinchTo(page, x, y, w, 2);
    assert.ok(near(k, 2, 0.05), `about 200%: ${k}`);
    let at = middle(await get(page, `at('target word')`));
    assert.ok(near(at[0], x, 3) && near(at[1], y, 3), `under the pointer: ${at} for ${[x, y]}`);
    assert.equal(JSON.stringify(await get(page, 'lines()')), lines, 'no line breaks elsewhere');
    assert.equal(await bars(), bars0, 'the interface as it was');
    await page.waitFor(`!document.querySelector('[data-page-zoom]')`, 3000);
    // Wider than the view: it scrolls sideways.
    const s = await get(page, 'scroller()');
    assert.ok(s.sw > s.w + 100);
    await page.wheel(x, y, 120, 0);
    await page.waitFor(`document.querySelector('.md-scroll').scrollLeft > ${s.left + 60}`);
    // Its ends: 300% and 50%, narrower than the view and in its middle.
    k = await pinchTo(page, x, y, w, 9); assert.ok(near(k, 3, 0.02), String(k));
    k = await pinchTo(page, x, y, w, 0.1); assert.ok(near(k, 0.5, 0.01), String(k));
    assert.equal(JSON.stringify(await get(page, 'lines()')), lines);
    const p = await get(page, 'page()'); const v = await get(page, `el('.md-scroll')`);
    const off = file.endsWith('.html') ? 8 : 0; // (its margins: 44 px for the Note numbers, 28 on the right)
    assert.ok(near((p.left + p.right) / 2 - off, (v.left + v.right) / 2, 12), 'centered');
    // The text size: the lines break elsewhere, the page keeps its width.
    k = await pinchTo(page, ...middle(v), w, 1.5);
    const w1 = await zoomNow(page);
    await press(page, 'Larger text', 2);
    await page.waitFor(`JSON.stringify(H.lines()) !== ${q(lines)}`);
    assert.ok(near(await zoomNow(page), w1, 1), 'the same page zoom');
    await wb.until(async () => { const x1 = await savedTab(file); return x1.mdZoom === 1.2 && near(x1.pageZoom || 0, k, 0.02); }, 8000, 'both saved');
    // Another tab and back, a reload, closed and opened again.
    const bigger = JSON.stringify(await get(page, 'lines()'));
    const same = async (what) => { await page.waitFor(`!!document.querySelector('.md-preview')`); await page.eval(HELP); await page.waitFor(`JSON.stringify(H.lines()) === ${q(bigger)} && Math.abs(H.page().right - H.page().left - ${w1}) < 2`, 8000).catch(() => assert.fail(`${what}: not as it was`)); };
    await wb.file(page, 'other.md'); await wb.tab(page, file); await same('another tab');
    await page.goto(wb.url()); await same('a reload');
    await page.eval(`[...document.querySelectorAll('[role=tab][data-tab-id]')].find((e) => e.textContent.includes(${q(file)})).querySelector('.tab-close').click()`);
    await wb.file(page, file); await same('opened again');
    // Reset, each by itself.
    const menu = async (id) => { await page.click('.toolbar .menu-toggle'); await page.click(`[data-action=${id}]`); };
    await menu('reset-page-zoom');
    await page.waitFor(`Math.abs(H.page().right - H.page().left - ${w}) < 2`);
    assert.equal(JSON.stringify(await get(page, 'lines()')), bigger);
    await menu('reset-text-size');
    await page.waitFor(`JSON.stringify(H.lines()) === ${q(lines)}`);
    assert.deepEqual(page.errors, []);
  });

  test(`${file}: a rectangle Note drawn at 200% is around its words at every page zoom and text size; Find shows a match there`, { skip, timeout: 120000 }, async () => {
    const page = await open(file);
    const w = await zoomNow(page);
    await center(page, 'target word');
    const pinch = async (k) => { await center(page, 'target word'); return pinchTo(page, ...middle(await get(page, `at('target word')`)), w, k); };
    await pinch(2);
    await page.eval(`document.querySelector('.toolbar [data-tool=rect]').click()`);
    const r = await get(page, `at('target word')`);
    await page.drag(r.left - 6, r.top - 4, r.right + 6, r.bottom + 4);
    const BOX = `el('.md-note-rect')`;
    await page.waitFor(`!!document.querySelector('.md-note-rect')`);
    const note = await wb.until(async () => Object.values((await draft()).draftStore?.elements || {}).find((e) => e.type === 'note' && e.quote), 8000, 'the Note');
    assert.equal(note.quote, 'target word');
    const drawn = await get(page, BOX);
    assert.ok(near(drawn.left, r.left - 6) && near(drawn.right, r.right + 6) && near(drawn.top, r.top - 4) && near(drawn.bottom, r.bottom + 4), 'where it was drawn');
    await page.eval(`document.querySelector('.md-scroll').focus()`);
    await page.key('Escape', 'Escape', 27);
    const holds = async (what) => { await sleep(150); const [b, t] = [await get(page, BOX), await get(page, `at('target word')`)]; assert.ok(b && around(b, t) && b.right - b.left < (t.right - t.left) * 1.6 + 60, `${what}: ${JSON.stringify([b, t])}`); };
    await pinch(1); await holds('at 100%');
    const kept = await get(page, BOX);
    await press(page, 'Larger text', 2); await holds('larger text');
    await pinch(1.6); await holds('larger text, 160%');
    await press(page, 'Smaller text', 2); await pinch(1); await holds('back');
    const again = await get(page, BOX);
    assert.ok(near(again.right - again.left, kept.right - kept.left, 3), `the box as drawn: ${JSON.stringify([again, kept])}`);
    // Find: the match is in view, also sideways.
    await pinch(3);
    await page.eval(`(() => { const s = document.querySelector('.md-scroll'); s.scrollLeft = 0; s.scrollTop = 0; })()`);
    await page.eval(`window.dispatchEvent(new CustomEvent('webaitex:find', { detail: document.querySelector('[data-tab-pane]').dataset.tabPane }))`);
    await page.waitFor(`document.activeElement === document.querySelector('.doc-find input')`);
    const last = file === 'doc.md' ? 'q15w38' : 'q12w38';
    await page.type(last);
    await page.waitFor(`document.querySelector('.find-count').textContent.startsWith('1 /')`);
    await sleep(200);
    const m = await get(page, `at(${q(last)})`); const v = await get(page, `el('.md-scroll')`);
    assert.ok(m.top >= v.top && m.bottom <= v.bottom && m.left >= v.left - 1 && m.right <= v.right + 1, JSON.stringify([m, v]));
    assert.deepEqual(page.errors, []);
  });
}

test('the screenshot of a box over an image is of that image at its own size, whatever the page zoom; a Note at a point keeps its place when the text grows', { skip, timeout: 90000 }, async () => {
  const page = await open('doc.md');
  // (The document remembers the zoom of the tests before.)
  await page.click('.toolbar button[aria-label="More options"]');
  if (await page.eval(`(() => { const b = document.querySelector('[data-action=reset-page-zoom]'); if (b.disabled) return false; b.click(); return true; })()`)) await sleep(300); else await page.key('Escape', 'Escape', 27);
  const w = await zoomNow(page);
  await page.eval(`document.querySelector('.md-doc img').scrollIntoView({ block: 'center' })`);
  await sleep(200);
  await pinchTo(page, ...middle(await get(page, `el('.md-doc img')`)), w, 2);
  await page.eval(`document.querySelector('.md-doc img').scrollIntoView({ block: 'center', inline: 'center' })`);
  await sleep(200);
  await page.eval(`document.querySelector('.toolbar [data-tool=rect]').click()`);
  const [cx, cy] = middle(await get(page, `el('.md-doc img')`));
  await page.drag(cx - 80, cy - 40, cx + 80, cy + 40);
  await page.waitFor(`!!document.querySelector('.md-note-rect')`);
  await page.eval(`[...document.querySelectorAll('.note-popup [data-quote-as=screenshot], .note-popup button')].find((b) => b.dataset.quoteAs === 'screenshot' || b.textContent.trim() === 'Screenshot').click()`);
  const cap = await wb.until(async () => Object.values((await draft()).draftStore?.elements || {}).find((e) => e.type === 'note' && e.capture?.uuid)?.capture, 15000, 'its screenshot');
  const shot = await page.eval(`(async () => { const i = new Image(); i.src = '/api/drafts/attachment?' + new URLSearchParams({ repo: ${q(wb.repo)}, id: ${q(cap.uuid)} }); await i.decode(); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d'); g.drawImage(i, 0, 0); const px = (x, y) => [...g.getImageData(x, y, 1, 1).data].slice(0, 3); return { w: c.width, h: c.height, a: px(4, 4), b: px(c.width - 5, c.height - 5) }; })()`);
  assert.ok(near(shot.w, 160, 3) && near(shot.h, 80, 3), JSON.stringify(shot));
  for (const c of [shot.a, shot.b]) assert.ok(near(c[0], 220, 6) && near(c[1], 30, 6), JSON.stringify(shot));
  // A click with the box tool: a Note at that point, before "word".
  await page.eval(`document.querySelector('.md-scroll').focus()`);
  await page.key('Escape', 'Escape', 27);
  await center(page, 'target word');
  await page.eval(`document.querySelector('.toolbar [data-tool=rect]').click()`);
  const before = async () => { const t = await get(page, `at('word here')`); const c = await get(page, `el('.md-note-caret:not(.dim)')`); return c && near(c.left, t.left, 4) && near(c.top, t.top, 6); };
  const t0 = await get(page, `at('word here')`);
  await page.clickAt(t0.left + 1, (t0.top + t0.bottom) / 2);
  await page.waitFor(`!!document.querySelector('.md-note-caret:not(.dim)')`);
  assert.ok(await before(), 'at the point');
  await press(page, 'Larger text', 3);
  await sleep(200);
  assert.ok(await before(), 'also with larger text');
  assert.deepEqual(page.errors, []);
});

test('in Split a pinch over the source changes its text size only; a phone shows the page at its own size', { skip, timeout: 90000 }, async () => {
  const page = await open('doc.md');
  await pinchTo(page, 900, 500, await zoomNow(page), 1.5);
  await page.eval(`[...document.querySelectorAll('.toolbar button')].find((b) => b.textContent.trim() === 'Split').click()`);
  await page.waitFor(`!!document.querySelector('.md-source .cm-content')`);
  await sleep(400);
  const size = () => page.eval(`parseFloat(getComputedStyle(document.querySelector('.md-source .cm-content')).fontSize)`);
  const [f, w] = [await size(), await zoomNow(page)];
  const src = middle(await get(page, `el('.md-source .cm-scroller')`));
  await page.wheel(...src, 0, -100, 2);
  await page.waitFor(`parseFloat(getComputedStyle(document.querySelector('.md-source .cm-content')).fontSize) > ${f}`);
  assert.ok(near(await zoomNow(page), w, 1));
  await wb.until(async () => (await savedTab('doc.md')).pageZoom, 8000, 'saved');
  const phone = await wb.open('doc.md', { phone: true });
  await phone.waitFor(`document.querySelectorAll('.md-doc p').length > 10`);
  await phone.eval(HELP);
  await sleep(300);
  const p = await phone.eval('H.page()');
  assert.ok(p.left >= 0 && p.right <= 390, JSON.stringify(p));
  assert.deepEqual([...page.errors, ...phone.errors], []);
});
