// A page break makes no difference to a Note (update40 §5): the same sentence
// quoted across a break and within one page gives the same marks, Code, PDF
// text, screenshot and copied text.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, paperSkip as skip, q, sleep } from './fixtures/workbench.mjs';
import { breakPaper, FIRST, LAST } from './fixtures/breakpaper.mjs';

const PAPERS = {
  across: { lines: 41 }, within: { lines: 47 }, figure: { lines: 41, figure: true }, hyphen: { lines: 41, hyphen: true },
  columns: { two: true, lines: 38 }, twopages: { two: true, lines: 84 }, long: { lines: 41, long: 14 },
};
let wb = null;
const built = new Map();
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: Object.fromEntries(Object.entries(PAPERS).map(([n, o]) => [`${n}/${n}.tex`, breakPaper(o)])) });
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
/** A paper open in PDF view, built once. */
async function open(name, opts = {}) {
  const root = `${name}/${name}.tex`;
  if (!built.has(root)) built.set(root, wb.build(root));
  await built.get(root);
  const page = await wb.open(root, opts);
  await page.waitFor(`document.querySelectorAll('.pdf-page .textLayer span').length > 40`, 20000);
  return page;
}
/** The client box of a piece of text inside one span of the text layer: { page, left, right, top, bottom, y }. */
const at = (page, text, n = null) => page.waitFor(`(() => {
  for (const p of document.querySelectorAll('.pdf-page')) { if (${n} && Number(p.dataset.page) !== ${n}) continue;
    for (const s of p.querySelectorAll('.textLayer span')) { const i = s.textContent.indexOf(${q(text)}); if (i < 0) continue;
      const r = document.createRange(); r.setStart(s.firstChild, i); r.setEnd(s.firstChild, i + ${text.length}); const b = r.getBoundingClientRect(), c = s.getBoundingClientRect();
      return { page: Number(p.dataset.page), left: b.left, right: b.right, top: c.top, bottom: c.bottom, y: (c.top + c.bottom) / 2 }; } }
  return null; })()`, 8000);
/** Scroll so that the break below page n (or a text) is in the middle of the view. */
async function show(page, sel) {
  let last = null;
  for (let k = 0; k < 20; k += 1) {
    const y = await page.eval(`(() => { const sc = document.querySelector('.pdf-scroll'), b = sc.getBoundingClientRect(); const e = ${typeof sel === 'number' ? `document.querySelector('.pdf-page[data-page="${sel}"]')` : `[...document.querySelectorAll('.textLayer span')].find((s) => s.textContent.includes(${q(sel)}))`}; if (!e) { sc.scrollTop += 500; return null; } const r = e.getBoundingClientRect(); sc.scrollTop += ${typeof sel === 'number' ? 'r.bottom' : 'r.top'} - (b.top + b.height / 2); return Math.round(${typeof sel === 'number' ? 'e.getBoundingClientRect().bottom' : 'e.getBoundingClientRect().top'}); })()`);
    if (y != null && y === last) return;
    last = y;
    await sleep(150);
  }
}
const tool = async (page, name) => { await page.waitFor(`(() => { const b = document.querySelector('.toolbar [data-tool=${name}]'); if (b && !b.classList.contains('on')) b.click(); return !!b; })()`, 5000); };
const notes = async () => { const st = (await wb.get('/api/repo/workspace', { repo: wb.repo })).workspace.draftStore; return st ? Object.values(st.elements || {}).filter((n) => n.type === 'note') : []; };
/** The one Note of the draft, once its source is found (or not looked for). */
const settled = (doc) => wb.until(async () => { const l = (await notes()).filter((n) => n.doc && n.doc.includes(doc)); const n = l[l.length - 1]; return n && !n.mapping ? n : null; }, 6000, 'the Note');
/** Drag slowly over the points ({ x, y }), selecting text. */
async function drag(page, pts, { steps = 10, each = null } = {}) {
  await page.mouseDown(pts[0].x, pts[0].y);
  for (let k = 1; k < pts.length; k += 1) for (let i = 1; i <= steps; i += 1) {
    await page.mouseMove(pts[k - 1].x + ((pts[k].x - pts[k - 1].x) * i) / steps, pts[k - 1].y + ((pts[k].y - pts[k - 1].y) * i) / steps);
    if (each) await each(pts[k - 1].y + ((pts[k].y - pts[k - 1].y) * i) / steps);
  }
  const e = pts[pts.length - 1];
  await page.mouseUp(e.x, e.y);
}
/** Quote the marked sentence with the text tool: its Note. */
async function quote(page, name, { from = FIRST, to = LAST } = {}) {
  await show(page, from);
  await tool(page, 'text');
  let a = await at(page, from); let b = await at(page, to);
  if (b.y > 860 && a.y < b.y) { await page.eval(`document.querySelector('.pdf-scroll').scrollTop += ${Math.round(Math.min(a.y - 130, b.y - 800))}`); await sleep(400); a = await at(page, from); b = await at(page, to); }
  await drag(page, [{ x: a.left + 1, y: a.y }, { x: b.right - 1, y: b.y }]);
  await page.waitFor(`!!document.querySelector('.note-popup')`, 5000);
  return settled(name);
}
const code = (n) => n.texSource && n.texSource.text.slice(n.texSource.qs, n.texSource.qe);
const lines = (n) => n.texSource.text.slice(n.texSource.qs, n.texSource.qe).split('\n').length;
/** The words the marks of a Note's rectangles cover on the screen, by page: { 1: 'Marked sentences …' }. */
const marked = (page) => page.eval(`(() => { const out = {}; for (const p of document.querySelectorAll('.pdf-page')) { const m = [...p.querySelectorAll('.pdf-note-anchor')].map((e) => e.getBoundingClientRect()); let s = ''; for (const span of p.querySelectorAll('.textLayer span')) { const t = span.firstChild; if (!t || t.nodeType !== 3) continue; const r = document.createRange(); for (let i = 0; i < t.length; i += 1) { r.setStart(t, i); r.setEnd(t, i + 1); const c = r.getBoundingClientRect(); const x = (c.left + c.right) / 2, sb = span.getBoundingClientRect(), y = (sb.top + sb.bottom) / 2; if (c.width && m.some((b) => x > b.left && x < b.right && y > b.top && y < b.bottom)) s += t.data[i]; } s += ' '; } if (s.trim()) out[p.dataset.page] = s.replace(/\\s+/g, ' ').trim(); } return out; })()`);
/** The Note's picture as its popup shows it: { w, h, url }. */
async function picture(page) {
  await page.click('.note-popup [data-quote-as=screenshot]');
  await page.waitFor(`(() => { const i = document.querySelector('.note-popup img.note-shot'); return !!i && i.complete && i.naturalWidth > 0; })()`, 10000);
  return page.eval(`(async () => { const i = document.querySelector('.note-popup img.note-shot'); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext('2d').drawImage(i, 0, 0); return { w: c.width, h: c.height, url: c.toDataURL() }; })()`);
}
const keep = (name, p) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, Buffer.from(p.url.split(',')[1], 'base64')); };
/** How many pixels of two pictures differ clearly, as a share of the dark ones. */
const differs = (page, a, b) => page.eval(`(async () => { const px = async (u) => { const i = new Image(); i.src = u; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return g.getImageData(0, 0, c.width, c.height); };
  const [p, r] = [await px(${q(a.url)}), await px(${q(b.url)})]; const w = Math.min(p.width, r.width), h = Math.min(p.height, r.height); let dark = 0, off = 0;
  const lum = (d, x, y) => d.data[(y * d.width + x) * 4];
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) { if (lum(p, x, y) < 90) { dark += 1; let near = false; for (let j = -1; j <= 1 && !near; j += 1) for (let i = -1; i <= 1; i += 1) if (lum(r, x + i, y + j) < 170) { near = true; break; } if (!near) off += 1; } } return dark ? off / dark : 1; })()`);
const TEXT = 'Marked sentences begin here with a formula a2 + b2 = c2 and it goes on for a while, so that it needs several lines1 to be written down in full, because we want it to run over the end of a page with xi ≤ f (t) and then to continue on the following page until it stops with the final word';
const margins = (name, sides) => wb.put('/api/pdf/margins', { repo: wb.repo, path: `${name}/${name}.pdf`, margins: sides ? { sides, fixed: [] } : null });
/** The popup lies on no mark of its Note. */
const clear = (page) => page.eval(`(() => { const p = document.querySelector('.note-popup').getBoundingClientRect(); return [...document.querySelectorAll('.pdf-note-anchor')].every((e) => { const b = e.getBoundingClientRect(); return b.right <= p.left + 1 || b.left >= p.right - 1 || b.bottom <= p.top + 1 || b.top >= p.bottom - 1; }); })()`);

test('the marked sentence across a page break and within one page: the same Code, lines, PDF text, marks and picture', { skip, timeout: 120000 }, async () => {
  const got = {};
  let page;
  for (const name of ['across', 'within']) {
    page = await open(name);
    const n = await quote(page, name);
    assert.equal(await page.eval(`document.querySelectorAll('.pdf-note-num, .pdf-marker').length >= 0 && document.querySelectorAll('.note-popup').length`), 1);
    assert.ok(await clear(page), 'the popup covers no marked word');
    got[name] = { note: n, marked: await marked(page) };
    await shot(page, `break-${name}`);
    got[name].shot = await picture(page);
    keep(`shot-${name}`, got[name].shot);
  }
  const { across, within } = got;
  assert.equal(across.note.quote, TEXT);
  assert.equal(within.note.quote, TEXT);
  assert.equal(code(across.note), code(within.note));
  assert.match(code(across.note), /^Marked sentences begin[\s\S]*the final word$/);
  assert.equal(across.note.source.endLine - across.note.source.startLine, within.note.source.endLine - within.note.source.startLine);
  // Only the words are colored, on both pages.
  assert.deepEqual(Object.keys(across.marked), ['1', '2']);
  assert.deepEqual(Object.keys(within.marked), ['2']);
  const plain = (m) => Object.values(m).join(' ').replace(/\s+/g, '');
  assert.equal(plain(across.marked), plain(within.marked));
  assert.equal(plain(across.marked), TEXT.replace(/\s+/g, ''));
  // One picture, line by line the same.
  assert.ok(Math.abs(across.shot.w - within.shot.w) <= 3 && Math.abs(across.shot.h - within.shot.h) <= 5, q([across.shot.w, across.shot.h, within.shot.w, within.shot.h]));
  const off = await differs(page, across.shot, within.shot);
  assert.ok(off < 0.02, `pixels that differ: ${off}`);
  assert.deepEqual(page.errors, []);
});

test('the same text whatever Trim hides', { skip, timeout: 120000 }, async () => {
  for (const sides of ['none', 'auto']) {
    await margins('across', sides);
    const page = await open('across');
    const n = await quote(page, 'across');
    assert.equal(n.quote, TEXT, sides);
    assert.match(code(n), /^Marked sentences begin[\s\S]*the final word$/);
    assert.equal(Object.values(await marked(page)).join(' ').replace(/\s+/g, ''), TEXT.replace(/\s+/g, ''), sides);
    assert.ok(await clear(page), 'the popup covers neither part');
    await shot(page, `trim-${sides}`);
    await page.eval('0');
    await wb.reset();
  }
  await margins('across', null);
});

test('the same text with a figure at the top of the page, a word divided at the break, two columns and three pages', { skip, timeout: 120000 }, async () => {
  for (const [name, text, to] of [['figure', TEXT], ['hyphen', TEXT.replace('because we want', 'as demonstrations want')], ['columns', TEXT], ['twopages', TEXT], ['long', null, 'Middle paragraph 14']]) {
    const page = await open(name, { height: name === 'columns' || name === 'twopages' || to ? 1500 : 900 });
    const n = await quote(page, name, to ? { to } : {});
    await shot(page, `case-${name}`);
    const p = await picture(page); keep(`shot-${name}`, p);
    if (text) assert.equal(n.quote.replace(/\s/g, ''), text.replace(/\s/g, ''), name);
    else {
      assert.match(n.quote, /^Marked sentences begin[\s\S]*Middle paragraph 14$/);
      assert.doesNotMatch(n.quote, /Running Head|A\. Author|footnote about/);
      for (let i = 1; i <= 14; i += 1) assert.equal(n.quote.split(`Middle paragraph ${i}.`).length, i === 14 ? 1 : 2, `paragraph ${i} once`);
      assert.deepEqual([...new Set(n.rects.map((r) => r.page))], [1, 2, 3]);
      assert.ok(lines(n) > 20, 'the code of all three pages');
    }
    assert.match(code(n), /^Marked sentences begin[\s\S]*(the final word|Middle paragraph 14)$/, name);
    assert.deepEqual(page.errors, []);
    await wb.reset();
  }
});

const selection = (page) => page.eval(`(() => { const s = getSelection(); return s.isCollapsed ? '' : [...document.querySelectorAll('.textLayer span')].filter((e) => e.firstChild && e.firstChild.nodeType === 3 && s.getRangeAt(0).intersectsNode(e.firstChild) && !e.classList.contains('between')).map((e) => { const r = s.getRangeAt(0), t = e.firstChild; return t.data.slice(t === r.startContainer ? r.startOffset : 0, t === r.endContainer ? r.endOffset : undefined); }).join(''); })()`);
const squeeze = (s) => s.replace(/\s+/g, '');
const opened = (page) => page.eval(`document.querySelectorAll('.pdf-break.open').length`);
const copied = (page) => page.eval(`(() => { const dt = new DataTransfer(); const e = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: dt }); document.querySelector('.pdf-scroll').dispatchEvent(e); return dt.getData('text/plain'); })()`);

test('a slow drag across the break, down and up: the selection grows line by line and shows no foot or footnote; the blue line stays closed, a click opens it; copying gives the text', { skip, timeout: 60000 }, async () => {
  const page = await open('across');
  await show(page, FIRST);
  const a = await at(page, 'Marked'); const b = await at(page, LAST);
  const foot = await at(page, 'The footnote about'); // (near the footnote its words are the last ones selected)
  const whole = squeeze(TEXT);
  for (const [from, to] of [[{ x: a.left + 1, y: a.y }, { x: b.right - 1, y: b.y }], [{ x: b.right - 1, y: b.y }, { x: a.left + 1, y: a.y }]]) {
    // Straight down (or up) first, along the lines' left, then to the word.
    const x = a.left + 30; const seen = [];
    await page.eval('getSelection().removeAllRanges()');
    await drag(page, [from, { x, y: from.y + (to.y > from.y ? 6 : -6) }, { x, y: to.y }, to], { steps: 26, each: async (y) => { seen.push({ t: squeeze(await selection(page)), foot: y > foot.top - 12 && y < foot.bottom + 20 }); assert.equal(await opened(page), 0); } });
    let last = 0; let step = 0;
    for (const { t, foot: on } of seen) { if (on) continue; assert.ok(whole.includes(t), `only the sentence: ${t.slice(0, 60)} … ${t.slice(-60)}`); step = Math.max(step, Math.abs(t.length - last)); last = t.length; }
    assert.ok(step < 130, `never more than about a line at once: ${step}`);
    assert.equal(seen[seen.length - 1].t, whole);
    assert.equal(await copied(page), TEXT);
    await sleep(100);
    assert.equal(await opened(page), 0, 'the drag opened nothing');
  }
  await shot(page, 'selected');
  // A click clears it; two select a word, and dragged on word by word; three the line.
  const w = await at(page, 'several'); const v = await at(page, 'continue on');
  const click = async (n) => { for (let i = 1; i <= n; i += 1) { await page.mouse('mousePressed', w.left + 12, w.y, i); if (i < n) await page.mouse('mouseReleased', w.left + 12, w.y, i); } };
  await click(1); await page.mouseUp(w.left + 12, w.y);
  assert.equal(await copied(page), '');
  await sleep(600); await click(2);
  assert.equal(await copied(page), 'several');
  for (let i = 1; i <= 12; i += 1) await page.mouseMove(w.left + 12 + ((v.left + 12 - w.left - 12) * i) / 12, w.y + ((v.y - w.y) * i) / 12);
  assert.equal(await copied(page), TEXT.slice(TEXT.indexOf('several'), TEXT.indexOf('continue') + 8));
  await page.mouseUp(v.left + 12, v.y);
  await sleep(600); await page.eval('getSelection().removeAllRanges()'); await click(3); await page.mouseUp(w.left + 12, w.y);
  assert.match(await copied(page), /^a while, so that it needs several lines/);
  // On into the footnote: its own words.
  await page.eval('getSelection().removeAllRanges()');
  const f = await at(page, 'The footnote about'); const g = await at(page, 'bottom of its page');
  await drag(page, [{ x: f.left + 1, y: f.y }, { x: g.right - 1, y: g.y }]);
  assert.equal(await copied(page), 'The footnote about the sentence stands at the bottom of its page');
  // A click on the line opens the break, another closes it.
  await page.eval('getSelection().removeAllRanges()');
  const line = await page.eval(`(() => { const r = document.querySelector('.pdf-break[data-break="1"]').getBoundingClientRect(); return { x: r.left + 200, y: (r.top + r.bottom) / 2 }; })()`);
  await page.clickAt(line.x, line.y);
  await page.waitFor(`document.querySelectorAll('.pdf-break.open').length === 1`, 3000);
  assert.deepEqual(page.errors, []);
});

test('the footnote quoted by itself; a PDF without source: the same text and marks, and its place names both pages', { skip, timeout: 60000 }, async () => {
  let page = await open('across');
  const n = await quote(page, 'across', { from: 'The footnote about', to: 'bottom of its page' });
  assert.equal(n.quote, 'The footnote about the sentence stands at the bottom of its page');
  assert.equal(code(n), '\\footnote{The footnote about the sentence stands at the bottom of its page.}');
  assert.ok(!n.pieces, 'one part');
  await wb.reset();
  // The PDF alone.
  fs.mkdirSync(`${wb.repo}/plain`, { recursive: true });
  fs.copyFileSync(`${wb.repo}/across/across.pdf`, `${wb.repo}/plain/plain.pdf`);
  page = await wb.open('plain/plain.pdf');
  await page.waitFor(`document.querySelectorAll('.pdf-page .textLayer span').length > 40`, 20000);
  const p = await quote(page, 'plain.pdf');
  assert.equal(p.quote, TEXT);
  assert.deepEqual(Object.keys(await marked(page)), ['1', '2']);
  assert.equal(squeeze(Object.values(await marked(page)).join('')), squeeze(TEXT));
  assert.match(await page.eval(`document.querySelector('.note-popup').innerText`), /Pages 1–2/);
  await shot(page, 'plain');
  // What is sent: the link goes to the first page.
  await wb.claude(page);
  await page.click('.agent-panel[data-agent=claude] .split-btn .arrow');
  await page.waitFor(`[...document.querySelectorAll('.send-menu .pop-item')].some((b) => /Preview & edit message/.test(b.textContent))`);
  await page.eval(`[...document.querySelectorAll('.send-menu .pop-item')].find((b) => /Preview & edit message/.test(b.textContent)).click()`);
  await page.waitFor(`!!document.querySelector('.preview-dialog')`);
  await page.eval(`[...document.querySelectorAll('.preview-dialog [role=tab]')].find((b) => /Send preview/.test(b.textContent)).click()`);
  const links = await page.waitFor(`(() => { const l = [...document.querySelectorAll('.preview-dialog a.file-ref')].map((a) => [a.textContent, a.dataset.fileRef]); return l.length ? l : null; })()`, 5000);
  assert.deepEqual(links, [['plain.pdf', 'plain/plain.pdf#page=1']]);
  assert.deepEqual(page.errors, []);
});

const frames = (page) => page.eval(`[...document.querySelectorAll('.pdf-note-frame')].map((e) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; })`);
const pagesAt = (page) => page.eval(`Object.fromEntries([...document.querySelectorAll('.pdf-page')].map((e) => { const b = e.getBoundingClientRect(); return [e.dataset.page, { top: b.top, bottom: b.bottom }]; }))`);
/** The one Note once it changed. */
const changed = (doc, was) => wb.until(async () => { const l = (await notes()).filter((n) => n.doc && n.doc.includes(doc)); assert.ok(l.length <= 1, `one Note: ${l.length}`); const n = l[0]; return n && !n.mapping && n.quote !== was ? n : null; }, 6000, 'the changed Note');

test('a box over the break is one frame and quotes the same text and code; moved to the next page and back and resized by its edges it stays one Note; its picture has no gap', { skip, timeout: 60000 }, async () => {
  const page = await open('across');
  await show(page, FIRST);
  await tool(page, 'rect');
  const a = await at(page, 'Marked'); const b = await at(page, LAST);
  const right = (await at(page, 'and it goes on')).right;
  const x0 = (await at(page, 'a while,')).left - 4;
  await page.mouseDown(x0, a.top - 1);
  let rubber = null;
  for (let i = 1; i <= 24; i += 1) {
    await page.mouseMove(x0 + ((right + 60 - x0) * i) / 24, a.top - 1 + ((b.bottom + 1 - a.top) * i) / 24);
    const r = await page.eval(`(() => { const l = [...document.querySelectorAll('.pdf-rubber')].map((e) => e.getBoundingClientRect()); return l.length ? l.map((c) => [c.top, c.height]) : null; })()`);
    if (r) { assert.equal(r.length, 1, 'one frame'); if (rubber) assert.ok(r[0][1] >= rubber[0][1] && Math.abs(r[0][0] - rubber[0][0]) < 1.5, 'it only grows'); rubber = r; }
    assert.equal(await opened(page), 0);
  }
  await shot(page, 'box-drawing');
  await page.mouseUp(right + 60, b.bottom + 1);
  let n = await settled('across.tex');
  await sleep(300);
  await shot(page, 'box');
  assert.equal(squeeze(n.quote), squeeze(`${TEXT}.`));
  assert.match(code(n), /^Marked sentences begin[\s\S]*the final word\.?$/);
  assert.doesNotMatch(code(n), /Later paragraph|Short line/);
  assert.deepEqual(n.parts.map((p) => p.page), [1, 2]);
  let [f, more] = await frames(page);
  assert.ok(f && !more, 'one frame');
  // Colored on both pages; not over the footnote's page foot or head.
  assert.equal(await page.eval(`document.querySelectorAll('.pdf-note-anchor.part').length`), 2);
  // Moved down whole onto page 2, and back to where it was.
  await tool(page, 'rect');
  const mid = { x: f.x + f.w / 2, y: f.y + 12 };
  let was = n.quote;
  await drag(page, [mid, { x: mid.x, y: mid.y + 130 }]);
  n = await changed('across.tex', was);
  assert.equal(n.page, 2); assert.ok(!n.parts, 'on page 2 alone');
  assert.match(n.quote, /Later paragraph/); assert.doesNotMatch(n.quote, /Marked/);
  was = n.quote;
  const r = await page.eval(`(() => { const b = document.querySelector('.pdf-note-anchor.rect').getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; })()`);
  assert.ok(Math.abs(r.h - f.h) < 2, `the same height: ${r.h} ${f.h}`);
  await tool(page, 'rect');
  await drag(page, [{ x: r.x + r.w / 2, y: r.y + 12 }, { x: r.x + r.w / 2, y: r.y + 12 - (r.y - f.y) }]);
  n = await changed('across.tex', was);
  assert.equal(squeeze(n.quote), squeeze(`${TEXT}.`), 'back: the same text');
  // Its bottom edge up onto page 1 and down again, its bottom right corner.
  [f] = await frames(page);
  const { 1: p1 } = await pagesAt(page);
  was = n.quote;
  await tool(page, 'normal');
  await drag(page, [{ x: f.x + 80, y: f.y + f.h }, { x: f.x + 80, y: p1.bottom - 34 }]);
  n = await changed('across.tex', was);
  assert.ok(!n.parts && n.page === 1);
  assert.match(n.quote, /^Marked sentences[\s\S]*because we$/);
  was = n.quote;
  const s = await page.eval(`(() => { const b = document.querySelector('.pdf-note-anchor.rect').getBoundingClientRect(); return { x: b.right, y: b.bottom }; })()`);
  await drag(page, [{ x: s.x - 1, y: s.y - 1 }, { x: s.x - 1, y: b.bottom }]);
  n = await changed('across.tex', was);
  assert.equal(squeeze(n.quote), squeeze(`${TEXT}.`), 'resized onto page 2');
  assert.equal((await frames(page)).length, 1);
  const p = await picture(page); keep('shot-box', p);
  assert.ok(p.h < 4.8 * 12 * 2.5 + 30, `four lines: ${p.h}`);
  assert.deepEqual(page.errors, []);
});

test('zooming, another Trim, an opened break, a reload and a rebuild: the same words stay marked, a head shown again is not colored', { skip, timeout: 90000 }, async () => {
  await margins('across', null);
  const page = await open('across');
  await quote(page, 'across');
  const right = async (what) => {
    await sleep(500);
    assert.equal(squeeze(Object.values(await marked(page)).join('')), squeeze(TEXT), what);
    assert.equal(await page.eval(`document.querySelectorAll('.pdf-page:not([data-page="1"]) .pdf-note-marker').length`), 0, `one number: ${what}`);
  };
  await right('at first');
  for (const k of ['Zoom in', 'Zoom in', 'Zoom out', 'Zoom out', 'Zoom out']) { await page.eval(`[...document.querySelectorAll('.toolbar button')].find((b) => (b.getAttribute('aria-label') || b.dataset.hint || b.title || '').startsWith(${q(k)})).click()`); await sleep(150); }
  await show(page, 1);
  await right('zoomed');
  const line = await page.eval(`(() => { const r = document.querySelector('.pdf-break[data-break="1"]').getBoundingClientRect(); return { x: r.left + 40, y: (r.top + r.bottom) / 2 }; })()`);
  await page.clickAt(line.x, line.y);
  await page.waitFor(`document.querySelectorAll('.pdf-break.open').length === 1`, 3000);
  await right('the break opened');
  await shot(page, 'break-open');
  await page.reload();
  await page.click('[data-action=locate-note]');
  await page.waitFor(`document.querySelectorAll('.pdf-note-anchor').length > 0`, 20000);
  await show(page, FIRST);
  await right('reloaded');
  await wb.build('across/across.tex');
  await right('built again');
  for (const kind of ['trim-none', 'trim-all-sides']) {
    if (!(await page.eval(`!!document.querySelector('[data-action=${kind}]')`))) await page.click('.toolbar .menu-toggle');
    await page.click(`[data-action=${kind}]`);
    await page.key('Escape', 'Escape', 27);
    await sleep(500); await show(page, FIRST);
    await right(kind);
  }
});

test('on a phone: a box over the break, one frame, the same text, also beside a trimmed edge', { skip, timeout: 90000 }, async () => {
  for (const sides of [null, 'auto']) {
    await margins('across', sides);
    const page = await open('across', { phone: true });
    await show(page, FIRST);
    await page.click('.m-tools [data-tool=rect]');
    const a = await at(page, 'Marked'); const b = await at(page, LAST);
    const x0 = (await at(page, 'a while,')).left - 2; const x1 = (await at(page, 'and it goes on')).right + 3;
    await page.touchDrag(x0, a.top, x1 + 12, b.bottom + 1, { steps: 16 });
    const n = await settled('across.tex');
    assert.equal(squeeze(n.quote), squeeze(`${TEXT}.`));
    assert.match(code(n), /^Marked sentences begin[\s\S]*the final word\.?$/);
    await sleep(400); await shot(page, `phone-box-${sides || 'none'}`);
    assert.equal((await frames(page)).length, 1);
    assert.deepEqual(page.errors, []);
    await wb.reset();
  }
  await margins('across', null);
});

test('sent as Code, PDF and Screenshot; the shortcut for the source goes to the first selected line', { skip, timeout: 60000 }, async () => {
  await margins('across', null);
  const page = await open('across');
  await wb.claude(page);
  const heard = () => fs.readFileSync(`${wb.tmp}/claude.log`, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((x) => x.in && x.in.type === 'user').map((x) => x.in.message.content).map((c) => (typeof c === 'string' ? [{ type: 'text', text: c }] : c));
  for (const [as, right] of [
    ['code', (c) => /Marked sentences begin here with a formula \$a\^2\+b\^2=c\^2\$[\s\S]*the final word/.test(c[0].text) && !/Later paragraph/.test(c[0].text)],
    ['pdf', (c) => c[0].text.includes(TEXT)],
    ['screenshot', (c) => c.some((x) => x.type === 'image') || /\.png/.test(c[0].text)],
  ]) {
    wb.script({ blocks: [{ type: 'text', text: `answer to ${as}` }] });
    await quote(page, 'across');
    await page.click(`.note-popup [data-quote-as=${as}]`);
    if (as === 'screenshot') await page.waitFor(`!!document.querySelector('.note-popup img.note-shot')`, 10000);
    await page.eval(`document.querySelector('.note-popup textarea').focus()`);
    await page.type(`about ${as}`);
    await page.click('.note-popup [data-action=note-send]');
    const got = await wb.until(() => (fs.existsSync(`${wb.tmp}/claude.log`) ? heard().find((c) => c.some((x) => x.text && x.text.includes(`about ${as}`))) : null), 8000, `the message as ${as}`);
    assert.ok(right(got), `${as}: ${q(got).slice(0, 1500)}`);
    assert.match(got.map((x) => x.text || '').join(''), /across\.tex:89-93/);
    await page.waitFor(`document.querySelector('.agent-panel[data-agent=claude]').textContent.includes('answer to ${as}')`, 8000);
    await wb.idle(page);
  }
  // Selected (without a Note), then the shortcut: the first of its lines.
  await tool(page, 'normal');
  await show(page, FIRST);
  const a = await at(page, 'Marked'); const b = await at(page, LAST);
  await drag(page, [{ x: b.right - 1, y: b.y }, { x: a.left + 1, y: a.y }]);
  await page.key('j', 'KeyJ', 74, 3);
  await page.waitFor(`(document.querySelector('.tex-pane .cm-activeLineGutter') || {}).textContent === '89'`, 8000);
  assert.deepEqual(page.errors, []);
});
