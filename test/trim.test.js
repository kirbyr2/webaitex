// Trimmed reading (web/pdf/trim.js) on the PDFs in test/fixtures/trim/ (each
// built from the .tex beside it): what is hidden and what stays. pdf.js
// renders the pages with @napi-rs/canvas (pdfjs-dist's optional dependency;
// the tests skip without it). The viewer itself: test/e2e.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { normalizeLine, isPageNumber, hasEdgeNumber, analyse, pageBox, modelBox, dragEdge, withMargins, measurePage } from '../web/pdf/trim.js';

const require = createRequire(import.meta.url);
let canvas = null;
try { canvas = require('@napi-rs/canvas'); } catch { /* optional */ }
const skip = canvas ? false : '@napi-rs/canvas is not installed';
const dir = new URL('./fixtures/trim/', import.meta.url);

/** Each page: its record, its box and its text lines ({ text, y0, y1, x0, x1 } in page coordinates). */
async function load(name) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(new URL(`${name}.pdf`, dir))), isEvalSupported: false }).promise;
  const recs = [];
  const lines = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    recs.push(await measurePage(page, (w, h) => canvas.createCanvas(w, h)));
    const H = page.view[3] - page.view[1];
    const items = (await page.getTextContent()).items.filter((it) => it.str.trim()).map((it) => {
      const h = it.height || 10;
      return { text: it.str, x0: it.transform[4], x1: it.transform[4] + it.width, y0: H - it.transform[5] - h * 0.8, y1: H - it.transform[5] + h * 0.2 };
    });
    lines.push(items);
  }
  const res = analyse(recs);
  const boxes = recs.map((r, i) => pageBox({ model: res.model, page: i + 1, body: res.bodies[i], full: res.full[i], size: { w: r.W, h: r.H } }));
  return { recs, res, boxes, lines, n: doc.numPages };
}
const inside = (b, it) => it.x0 >= b.x - 0.5 && it.x1 <= b.x + b.w + 0.5 && it.y0 >= b.y - 0.5 && it.y1 <= b.y + b.h + 0.5;
const outside = (b, it) => it.y1 <= b.y + 0.5 || it.y0 >= b.y + b.h - 0.5 || it.x1 <= b.x + 0.5 || it.x0 >= b.x + b.w - 0.5;
/** Every text item of every page is inside its box, except those matching hidden. */
function check(d, hidden, name) {
  d.lines.forEach((items, i) => {
    for (const it of items) {
      if (hidden(it, i + 1)) assert.ok(outside(d.boxes[i], it), `${name} p${i + 1}: "${it.text}" is hidden (${JSON.stringify(d.boxes[i])} ${JSON.stringify(it)})`);
      else assert.ok(inside(d.boxes[i], it), `${name} p${i + 1}: "${it.text}" is shown (${JSON.stringify(d.boxes[i])} ${JSON.stringify(it)})`);
    }
  });
}

test('page numbers and running heads, recognized by their text', () => {
  for (const [text, norm] of [['12', '#'], ['xii', '#'], ['Page 12', 'page #'], ['12 / 40', '# / #'], ['– 7 –', '– # –'], ['12 CHAPTER 1. MARGINS', '# chapter #. margins'], ['1.2. INNER AND OUTER 3', '#.#. inner and outer #']]) assert.equal(normalizeLine(text), norm, text);
  for (const s of ['#', 'page #', '# / #', '# of #', '– # –']) assert.ok(isPageNumber(s), s);
  for (const s of ['# chapter #. margins', '#.#. inner and outer #']) assert.ok(hasEdgeNumber(s), s);
  for (const s of ['preprint, do not distribute', 'see the footnote', '# introduction #. more']) assert.ok(!isPageNumber(s), s);
  assert.equal(normalizeLine('A civil mix'), 'a civil #', 'a Roman numeral only when it is one');
});

test('article: the page numbers go, the text stays; one box for all pages', { skip }, async () => {
  const d = await load('article');
  assert.equal(d.res.model.twoside, false);
  check(d, (it) => /^\d+$/.test(it.text) && it.y0 > 650, 'article');
  for (const b of d.boxes) assert.ok(b.trimmed);
  assert.equal(new Set(d.boxes.map((b) => `${b.x},${b.y},${b.w},${b.h}`)).size, 1, 'the same box on every page');
});

test('a running head with a rule, and a repeated running foot (fancyhdr)', { skip }, async () => {
  const d = await load('fancyhdr');
  check(d, (it) => /A Study of Trimmed Margins|Preprint|^\d+$/.test(it.text) && (it.y0 < 120 || it.y0 > 650), 'fancyhdr');
  // The rule under the head goes too: the box starts below it.
  for (const r of d.recs) assert.ok(r.top && r.top.cut > 100, JSON.stringify(r.top));
});

test('twoside book: odd and even boxes of the same size, mirrored; heads and chapter-opening page numbers go', { skip }, async () => {
  const d = await load('book');
  assert.equal(d.res.model.twoside, true);
  const [odd, even] = [d.boxes[0], d.boxes[1]];
  assert.equal(odd.w, even.w);
  assert.equal(odd.h, even.h);
  assert.notEqual(odd.x, even.x);
  assert.ok(Math.abs(odd.x - (595.3 - even.x - even.w)) < 1.5, 'the inner margin of an odd page is the outer of an even one, mirrored');
  check(d, (it, p) => (it.y0 < 115) || (/^\d+$/.test(it.text) && it.y0 > 680), 'book');
});

test('footnotes, a margin note and a wide figure stay; a landscape page stays whole', { skip }, async () => {
  const d = await load('mixed');
  assert.equal(d.res.model.twoside, false, 'one margin note does not make a document twoside');
  check(d, (it, p) => p !== 3 && /^\d+$/.test(it.text) && it.y0 > 690, 'mixed');
  assert.ok(d.lines[0].some((it) => /footnote that stays/.test(it.text)), 'the footnote is text of page 1');
  // The margin note's page and the wide figure's page are wider than the others: nothing is cut.
  const usual = d.boxes[4];
  assert.ok(d.boxes[0].x + d.boxes[0].w > usual.x + usual.w + 30, 'the margin note widens its page');
  assert.ok(d.boxes[1].x < usual.x - 30 && d.boxes[1].x + d.boxes[1].w > usual.x + usual.w + 30, 'the wide figure widens its page');
  const fig = d.recs[1].runs.find((r) => r.y1 - r.y0 > 40 && r.x1 - r.x0 > 400);
  assert.ok(fig && inside(d.boxes[1], { x0: fig.x0, x1: fig.x1, y0: fig.y0, y1: fig.y1 }), 'the figure is inside');
  assert.equal(d.res.full[2], true, 'the landscape (rotated) page');
  assert.equal(d.boxes[2].trimmed, false);
});

test('a title page shows its title, author and date', { skip }, async () => {
  const d = await load('titlepage');
  check(d, (it, p) => p > 1 && /^\d+$/.test(it.text) && it.y0 > 690, 'titlepage');
  assert.ok(d.lines[0].some((it) => /Trimmed Margins/.test(it.text)));
});

test('slides stay whole', { skip }, async () => {
  const d = await load('beamer');
  assert.equal(d.res.model, null);
  for (const b of d.boxes) assert.equal(b.trimmed, false);
});

test('a scanned page (no text): only its white margins go', { skip }, async () => {
  const d = await load('scan');
  const r = d.recs[0];
  assert.equal(r.top, null); assert.equal(r.bottom, null);
  const b = d.boxes[0];
  assert.ok(b.trimmed);
  for (const run of r.runs) assert.ok(inside(b, { x0: run.x0, x1: run.x1, y0: run.y0, y1: run.y1 }), `ink ${JSON.stringify(run)} is inside`);
});

test('dragging an edge: oneside moves it on every page; twoside mirrors it on the other parity; snapping', () => {
  const one = { W: 600, H: 800, twoside: false, t: 100, b: 100, l: 100, r: 120 };
  const a = dragEdge(one, 2, 'left', 80);
  assert.equal(a.l, 80);
  assert.deepEqual(modelBox(a, 1), modelBox(a, 2));
  const two = { ...one, twoside: true };
  // An even page's left edge is the odd pages' right (outer) margin.
  const b = dragEdge(two, 2, 'left', 90);
  assert.equal(b.r, 90);
  assert.equal(b.l, 100);
  assert.equal(modelBox(b, 1).w, modelBox(b, 2).w);
  assert.equal(modelBox(b, 1).x + modelBox(b, 1).w, 600 - 90);
  assert.equal(modelBox(b, 2).x, 90);
  // Top and bottom are the same on both.
  const c = dragEdge(two, 3, 'bottom', 720);
  assert.equal(c.b, 80);
  assert.equal(modelBox(c, 2).h, modelBox(c, 3).h);
  // The dragged edge is set by hand; back at the page's automatic edge it is automatic again.
  assert.deepEqual(a.fixed, ['l']);
  assert.deepEqual(b.fixed, ['r']);
  assert.deepEqual(dragEdge(b, 1, 'top', 50).fixed, ['r', 't']);
  const back = dragEdge(a, 2, 'left', 96, { snaps: [0], tol: 5, auto: one, autoAt: 100 });
  assert.equal(back.l, 100);
  assert.deepEqual(back.fixed, []);
  assert.equal(withMargins(one, back), one, 'nothing set by hand: the automatic model');
  // Snapping to the page edge; never smaller than a fifth of the page.
  assert.equal(dragEdge(one, 1, 'top', 3, { snaps: [0], tol: 5, auto: one, autoAt: 100 }).t, 0);
  assert.ok(dragEdge(one, 1, 'top', 790).t <= 800 - 100 - 160);
  // Saved margins: the edges set by hand replace the automatic ones (a rebuild may move those).
  const rebuilt = { ...one, t: 90, r: 110 };
  const m = withMargins(rebuilt, a);
  assert.deepEqual([m.l, m.t, m.r], [80, 90, 110]);
  assert.equal(withMargins({ ...rebuilt, W: 500 }, a).l, 100, 'another page size: the automatic model');
});

test('an edge dragged inwards cuts into the body (line numbers, a watermark); automatic trimming never does', () => {
  const model = { W: 600, H: 800, twoside: false, t: 100, b: 100, l: 100, r: 100 };
  const size = { w: 600, h: 800 };
  // Line numbers at x 60–70, left of the text at 100.
  const body = { x: 60, y: 100, w: 440, h: 600 };
  assert.equal(pageBox({ model, page: 1, body, full: false, size }).x, 58, 'automatic: shown');
  const cut = dragEdge(model, 1, 'left', 95);
  const b = pageBox({ model: cut, page: 1, body, full: false, size });
  assert.equal(b.x, 95, 'by hand: cut where the edge was put');
  assert.equal(b.x + b.w, 502, 'the other edges still show the body');
  // Past the text, too.
  assert.equal(pageBox({ model: dragEdge(model, 1, 'left', 150), page: 1, body, full: false, size }).x, 150);
  // Twoside: an even page's left edge is the odd pages' right; set by hand on both.
  const two = dragEdge({ ...model, twoside: true }, 2, 'left', 150);
  assert.equal(pageBox({ model: two, page: 2, body, full: false, size }).x, 150);
  assert.equal(pageBox({ model: two, page: 1, body: { x: 100, y: 100, w: 480, h: 600 }, full: false, size }).x + pageBox({ model: two, page: 1, body: { x: 100, y: 100, w: 480, h: 600 }, full: false, size }).w, 450);
});

test('arXiv: the identifier rotated in page 1\'s margin is not body; every page gets the same box', { skip }, async () => {
  const d = await load('arxiv');
  assert.equal(d.recs[0].stamp, 'arxiv:#.#v# [cs.cl] # dec #');
  assert.ok(d.res.model.l > 100, `the text's margin, not the stamp's: ${d.res.model.l}`);
  assert.deepEqual([d.boxes[0].x, d.boxes[0].w], [d.boxes[1].x, d.boxes[1].w], 'page 1 is not wider');
  assert.ok(d.boxes[0].x > 50, 'the stamp (x 31–45) is hidden');
  check({ ...d, lines: d.lines.map((items) => items.filter((it) => !it.text.startsWith('arXiv'))) }, (it) => /^\d+$/.test(it.text) && it.y0 > 650, 'arxiv');
  // On most pages the same rotated text is a page design: it stays.
  const recs = d.recs.map((r) => ({ ...r, stamp: d.recs[0].stamp, bare: r.bare || r.runs }));
  const many = [...recs, ...recs, ...recs];
  assert.ok(analyse(many).bodies[0].x < 50, 'shown when it is on every page');
  assert.ok(analyse(recs).bodies[0].x > 100, 'hidden when it is on one page or a few');
});

test('a page whose body goes further than the margins shows it; revealing shows an edge in full', () => {
  const model = { W: 600, H: 800, twoside: false, t: 100, b: 100, l: 100, r: 100 };
  const size = { w: 600, h: 800 };
  const b = pageBox({ model, page: 1, body: { x: 50, y: 120, w: 400, h: 500 }, full: false, size });
  assert.equal(b.x, 48);
  assert.equal(b.y, 100);
  assert.equal(pageBox({ model, page: 1, body: null, full: false, size, reveal: { top: true } }).y, 0);
  assert.equal(pageBox({ model, page: 1, body: null, full: true, size }).trimmed, false);
  assert.equal(pageBox({ model, page: 1, body: null, full: false, size, reveal: { full: true } }).trimmed, false, 'a target in a hidden part');
  assert.equal(pageBox({ model, page: 1, body: null, full: false, size: { w: 800, h: 600 } }).trimmed, false, 'another page size');
});
