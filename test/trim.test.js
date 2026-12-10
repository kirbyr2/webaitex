// Trimmed reading (web/pdf/trim.js) on the PDFs in test/fixtures/trim/ (each
// built from the .tex beside it): what is hidden and what stays. pdf.js
// renders the pages with @napi-rs/canvas (pdfjs-dist's optional dependency;
// the tests skip without it). The viewer itself: test/e2e.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { normalizeLine, isPageNumber, hasEdgeNumber, analyse, pageBox, modelBox, dragEdge, withMargins, measurePage, sideGroups, trimCommand, trimKindOf, trimmed, shouldAutoAlign, marginsRecord } from '../web/pdf/trim.js';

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
  const group = (i) => (res.groups ? res.groups[i] : 0);
  // The automatic model trims the sides to the body (Auto Trim All Sides).
  const boxes = recs.map((r, i) => pageBox({ model: res.model, group: group(i), body: res.bodies[i], full: res.full[i], size: { w: r.W, h: r.H } }));
  return { recs, res, boxes, lines, n: doc.numPages, group };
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

test('twoside book: the two groups\' boxes have the same size, mirrored; heads and chapter-opening page numbers go', { skip }, async () => {
  const d = await load('book');
  assert.equal(d.res.model.twoside, true);
  assert.deepEqual(d.res.groups, [0, 1, 0, 1, 0, 1, 0]);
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

test('dragging an edge: oneside moves it on every page; a side edge is set for its group and mirrored on the other; snapping', () => {
  const one = { W: 600, H: 800, twoside: false, t: 100, b: 100, l: 100, r: 120 };
  const a = dragEdge(one, 0, 'left', 80);
  assert.equal(a.l, 80);
  assert.deepEqual(modelBox(a, 0), modelBox(a, 1), 'one-sided: no group is mirrored');
  const two = { ...one, twoside: true };
  // A group 1 page's left edge is group 0's right (outer) margin.
  const b = dragEdge(two, 1, 'left', 90);
  assert.equal(b.r, 90);
  assert.equal(b.l, 100);
  assert.equal(modelBox(b, 0).w, modelBox(b, 1).w);
  assert.equal(modelBox(b, 0).x + modelBox(b, 0).w, 600 - 90);
  assert.equal(modelBox(b, 1).x, 90);
  // Top and bottom are the same on both.
  const c = dragEdge(two, 0, 'bottom', 720);
  assert.equal(c.b, 80);
  assert.equal(modelBox(c, 0).h, modelBox(c, 1).h);
  // The dragged edge is set by hand; back at the page's automatic edge it is automatic again.
  assert.deepEqual(a.fixed, ['l']);
  assert.deepEqual(b.fixed, ['r']);
  assert.deepEqual(dragEdge(b, 0, 'top', 50).fixed, ['r', 't']);
  const back = dragEdge(a, 0, 'left', 96, { snaps: [0], tol: 5, auto: one, autoAt: 100 });
  assert.equal(back.l, 100);
  assert.deepEqual(back.fixed, []);
  assert.equal(marginsRecord(back, null), null, 'nothing set by hand, sides not decided: nothing saved');
  // Snapping to the page edge; never smaller than a fifth of the page.
  assert.equal(dragEdge(one, 0, 'top', 3, { snaps: [0], tol: 5, auto: one, autoAt: 100 }).t, 0);
  assert.ok(dragEdge(one, 0, 'top', 790).t <= 800 - 100 - 160);
  // Saved margins: the edges set by hand replace the automatic ones (a rebuild may move those).
  const rebuilt = { ...one, t: 90, r: 110 };
  const saved = marginsRecord(a, 'auto');
  assert.deepEqual(saved, { sides: 'auto', fixed: ['l'], W: 600, H: 800, t: 100, b: 100, l: 80, r: 120 });
  const m = withMargins(rebuilt, saved);
  assert.deepEqual([m.l, m.t, m.r], [80, 90, 110]);
  assert.equal(withMargins({ ...rebuilt, W: 500 }, saved).l, 110 - 10, 'another page size: the automatic sides');
});

test('an edge dragged inwards cuts into the body (line numbers, a watermark); automatic trimming never does', () => {
  const model = { W: 600, H: 800, twoside: false, t: 100, b: 100, l: 100, r: 100 };
  const size = { w: 600, h: 800 };
  // Line numbers at x 60–70, left of the text at 100.
  const body = { x: 60, y: 100, w: 440, h: 600 };
  assert.equal(pageBox({ model, body, full: false, size }).x, 58, 'automatic: shown');
  const cut = dragEdge(model, 0, 'left', 95);
  const b = pageBox({ model: cut, body, full: false, size });
  assert.equal(b.x, 95, 'by hand: cut where the edge was put');
  assert.equal(b.x + b.w, 502, 'the other edges still show the body');
  // Past the text, too.
  assert.equal(pageBox({ model: dragEdge(model, 0, 'left', 150), body, full: false, size }).x, 150);
  // Twoside: a group 1 page's left edge is group 0's right; set by hand on both.
  const two = dragEdge({ ...model, twoside: true }, 1, 'left', 150);
  assert.equal(pageBox({ model: two, group: 1, body, full: false, size }).x, 150);
  const other = pageBox({ model: two, group: 0, body: { x: 100, y: 100, w: 480, h: 600 }, full: false, size });
  assert.equal(other.x + other.w, 450);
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
  const b = pageBox({ model, body: { x: 50, y: 120, w: 400, h: 500 }, full: false, size });
  assert.equal(b.x, 48);
  assert.equal(b.y, 100);
  assert.equal(pageBox({ model, body: null, full: false, size, reveal: { top: true } }).y, 0);
  assert.equal(pageBox({ model, body: null, full: true, size }).trimmed, false);
  assert.equal(pageBox({ model, body: null, full: false, size, reveal: { full: true } }).trimmed, false, 'a target in a hidden part');
  assert.equal(pageBox({ model, body: null, full: false, size: { w: 800, h: 600 } }).trimmed, false, 'another page size');
});

// ---------------------------------------------------------------------------
// update18 §2: sides whole by default, two one-time commands, two-sided layout by page.

const AUTO = { W: 600, H: 800, twoside: false, t: 100, b: 100, l: 100, r: 120, align: { l: 0, r: 20 } };
const SIZE = { w: 600, h: 800 };

test('sides: whole keeps the full width and trims the top and bottom; auto trims them to the body', () => {
  const body = { x: 106, y: 106, w: 368, h: 588 };
  const whole = pageBox({ model: withMargins(AUTO, null), body, full: false, size: SIZE });
  assert.deepEqual([whole.x, whole.w, whole.y, whole.h, whole.trimmed], [0, 600, 100, 600, true]);
  assert.deepEqual(pageBox({ model: withMargins(AUTO, { sides: 'whole', fixed: [] }), body, full: false, size: SIZE }), whole);
  const auto = pageBox({ model: withMargins(AUTO, { sides: 'auto', fixed: [] }), body, full: false, size: SIZE });
  assert.deepEqual([auto.x, auto.x + auto.w], [100, 480]);
});

test('each Trim button sets the sides and clears the edges set by hand', () => {
  assert.deepEqual(trimCommand('top-bottom'), { sides: 'whole', fixed: [] });
  assert.deepEqual(trimCommand('all-sides'), { sides: 'auto', fixed: [] });
  assert.deepEqual(trimCommand('none'), { sides: 'none', fixed: [] });
  const dragged = marginsRecord(dragEdge(withMargins(AUTO, { sides: 'auto', fixed: [] }), 0, 'top', 60), 'auto');
  assert.deepEqual(dragged.fixed, ['t']);
  for (const k of ['top-bottom', 'all-sides']) assert.equal(withMargins(AUTO, trimCommand(k)).t, 100, `${k}: the automatic top again`);
});

test('a model saved in the earlier shape is ignored', () => {
  const old = { t: 10, b: 10, l: 20, r: 20, twoside: false, W: 600, H: 800, fixed: ['l', 't'] };
  const m = withMargins(AUTO, old);
  assert.deepEqual([m.t, m.l, m.r, m.sides, m.fixed], [100, 0, 0, 'whole', []]);
});

test('two-sided by group, not by parity: a page inserted in the middle still mirrors every page; a blank page takes the opposite group of the one before', { skip }, async () => {
  const d = await load('inserted');
  assert.equal(d.res.model.twoside, true);
  assert.equal(d.res.bodies[3], null, 'page 4 is blank');
  assert.deepEqual(d.res.groups, [0, 1, 0, 1, 1, 0, 1], 'page 5 starts again with the inner margin on the right');
  // Every page's text is inside its box (Auto Trim All Sides), mirrored by group.
  // (Page 1's number, the only chapter opening, recurs nowhere: it stays.)
  check(d, (it, p) => it.y0 < 115 || (p > 1 && /^\d+$/.test(it.text) && it.y0 > 680), 'inserted');
  for (const i of [0, 1, 2, 4, 5, 6]) assert.equal(Math.round(d.boxes[i].w), Math.round(d.boxes[0].w), `page ${i + 1}: the same width`);
  // By parity, pages 5–7 would be mirrored the wrong way: their text would be cut.
  const byParity = d.recs.map((r, i) => pageBox({ model: d.res.model, group: i % 2, body: null, full: d.res.full[i], size: { w: r.W, h: r.H } }));
  assert.ok(d.lines[4].some((it) => it.x0 < byParity[4].x - 1 || it.x1 > byParity[4].x + byParity[4].w + 1), 'parity would cut page 5');
});

test('a one-sided document, and one with fewer than 4 pages, give the same sides on every page', { skip }, async () => {
  for (const name of ['article', 'mixed', 'fancyhdr']) {
    const d = await load(name);
    assert.equal(d.res.groups, null, name);
    const xs = new Set(d.boxes.filter((b, i) => b.trimmed && d.res.bodies[i] && d.res.bodies[i].w < 360).map((b) => `${b.x},${b.w}`));
    assert.equal(xs.size, 1, `${name}: ${[...xs]}`);
  }
  // Fewer than 4 pages: one-sided even when the positions alternate.
  const b = (x) => ({ x, y: 100, w: 340, h: 600 });
  assert.equal(sideGroups([b(100), b(150), b(100)]), null);
  assert.deepEqual(sideGroups([b(100), b(150), b(100), b(150), b(100), b(150)]), [0, 1, 0, 1, 0, 1]);
  assert.equal(sideGroups([b(100), b(105), b(100), b(105), b(100), b(105)]), null, 'positions 5 pt apart: one-sided');
  assert.equal(sideGroups([b(100), b(150), b(100), b(100), b(100), b(100), b(100), b(100), b(100), b(100), b(100), b(100), b(100), b(100), b(100), b(100)]), null, 'one page apart: one-sided');
  // A page with no body, at the start: the opposite of the page after it.
  assert.deepEqual(sideGroups([null, b(150), b(100), b(150), b(100), b(150), b(100)]), [0, 1, 0, 1, 0, 1, 0]);
});

test('align: the same side margins on both groups (the bodies line up); a one-sided document is never aligned by itself', { skip }, async () => {
  const d = await load('book');
  const m = withMargins(d.res.model, { sides: 'align', fixed: [] });
  const boxes = d.recs.map((r, i) => pageBox({ model: m, group: d.group(i), body: d.res.bodies[i], full: d.res.full[i], size: { w: r.W, h: r.H } }));
  const left = (i) => d.res.bodies[i].x - boxes[i].x;
  const right = (i) => boxes[i].x + boxes[i].w - (d.res.bodies[i].x + d.res.bodies[i].w);
  assert.equal(Math.round(boxes[0].w), Math.round(boxes[1].w), 'the same width');
  assert.ok(Math.abs(left(0) - left(1)) < 1.5, `the text columns line up: ${left(0)} ${left(1)}`);
  assert.ok(Math.abs(left(0) - right(0)) < 20, `about centred: ${left(0)} ${right(0)}`);
  assert.ok(boxes[0].w > 595 - 60, 'only the excess goes: the whitespace stays');
  // A perfect mirror: equal side margins.
  const mirror = { W: 600, H: 800, twoside: true, t: 100, b: 100, l: 94, r: 54, align: null };
  const recs = [0, 1, 0, 1, 0, 1].map((g) => ({ body: g ? { x: 140, y: 100, w: 360, h: 600 } : { x: 100, y: 100, w: 360, h: 600 } }));
  const res = analyse(recs.map((r) => ({ W: 600, H: 800, full: false, runs: [{ y0: r.body.y, y1: r.body.y + r.body.h, x0: r.body.x, x1: r.body.x + r.body.w }], top: null, bottom: null })));
  assert.deepEqual(res.groups, [0, 1, 0, 1, 0, 1]);
  assert.deepEqual(res.model.align, { l: 0, r: 40 });
  const mm = withMargins({ ...mirror, align: res.model.align }, { sides: 'align', fixed: [] });
  for (const g of [0, 1]) {
    const bx = pageBox({ model: mm, group: g, body: recs[g].body, full: false, size: SIZE });
    assert.equal(recs[g].body.x - bx.x, bx.x + bx.w - recs[g].body.x - recs[g].body.w, `group ${g}: equal side margins`);
  }
  // By itself: only a two-sided document whose sides were never set.
  assert.equal(shouldAutoAlign(d.res, null), true);
  assert.equal(shouldAutoAlign(d.res, { sides: null, fixed: ['t'] }), true, 'a top edge dragged: still not decided');
  assert.equal(shouldAutoAlign(d.res, { sides: 'whole', fixed: [] }), false, 'Undo, or a command');
  assert.equal(shouldAutoAlign(d.res, { sides: 'align', fixed: [] }), false, 'once');
  assert.equal(shouldAutoAlign((await load('article')).res, null), false, 'one-sided');
});

// update21 §2: three Trim buttons, the one in use lit; No trim shows the whole page.
test('the lit Trim button is computed from the margins: nothing saved is Trim top and bottom; an edge set by hand lights none', () => {
  assert.equal(trimKindOf(null), 'top-bottom');
  assert.equal(trimKindOf(trimCommand('top-bottom')), 'top-bottom');
  assert.equal(trimKindOf(trimCommand('all-sides')), 'all-sides');
  assert.equal(trimKindOf(trimCommand('none')), 'none');
  assert.equal(trimKindOf({ sides: 'align', fixed: [] }), null, 'the automatic alignment is none of them');
  const dragged = marginsRecord(dragEdge(withMargins(AUTO, trimCommand('all-sides')), 0, 'top', 60), 'auto');
  assert.equal(trimKindOf(dragged), null);
  assert.equal(trimmed(trimCommand('none')), false);
  assert.equal(trimmed(null), true);
  assert.equal(trimmed(trimCommand('all-sides')), true);
  const m = withMargins(AUTO, trimCommand('none'));
  assert.deepEqual([m.t, m.b, m.l, m.r], [0, 0, 0, 0], 'the whole page');
});
