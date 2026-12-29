// A Note popup is shown whole (update18 §1) and quick hints (§4): web/notepopup.js, web/hint.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { placeNotePopup, fitNotePopup, slideNotePopup, adjustNotePopup, MIN_WIDTH, MIN_HEIGHT, POPUP_WIDTH } from '../web/notepopup.js';
import { hintLines } from '../web/hint.js';
import { clickTip } from '../web/prefs.js';

const area = { left: 0, right: 1000, top: 0, bottom: 800 };
const sel = (top, bottom, left = 100, right = 300) => ({ left, right, top, bottom });

test('content that fits stays next to the selection', () => {
  const p = placeNotePopup(sel(100, 120), area); // more room below
  assert.equal(p.side, 'below');
  assert.equal(p.anchor, 130);
  assert.equal(p.maxHeight, 784, 'the visible area, not the room below');
  assert.deepEqual(fitNotePopup(p, area, 300), { dy: 0, maxHeight: 784 });
  const q = placeNotePopup(sel(600, 620), area);
  assert.equal(q.side, 'above');
  assert.deepEqual(fitNotePopup(q, area, 300), { dy: 0, maxHeight: 784 });
});

test('a selection in two parts with a page\u2019s margins between them (update40): the popup goes between them only when there is little room outside', () => {
  const two = (top, bottom, gap) => ({ ...sel(top, bottom, 200, 900), gap });
  const p = placeNotePopup(two(180, 650, { y: 40, h: 390 }), area); // 162 px above, 132 below
  assert.deepEqual([p.side, p.anchor], ['between', 230]);
  assert.equal(fitNotePopup(p, area, 300).dy, 0);
  assert.equal(placeNotePopup(two(180, 650, { y: 40, h: 200 }), area).side, 'above', 'too little room between them too');
  assert.equal(placeNotePopup(two(100, 500, { y: 40, h: 300 }), area).side, 'below', 'room below');
  assert.equal(placeNotePopup(two(-300, 750, { y: 40, h: 900 }), area).side, 'inside', 'the gap begins above the view');
});

test('a popup below taller than the room below rises over the selection, ending 8 px above the area’s bottom', () => {
  const p = placeNotePopup(sel(300, 320), area); // 470 px below, 290 above
  assert.equal(p.side, 'below');
  const f = fitNotePopup(p, area, 600);
  assert.equal(p.anchor + f.dy + 600, 792);
  assert.ok(p.anchor + f.dy < 300, 'over the selection');
});

test('a popup above taller than the room above drops over the selection, its top 8 px below the area’s top', () => {
  const p = placeNotePopup(sel(480, 500), area); // 470 above, 282 below
  assert.equal(p.side, 'above');
  const f = fitNotePopup(p, area, 600);
  assert.equal(p.anchor + f.dy - 600, 8, 'its bottom is lowered just enough');
  assert.ok(p.anchor + f.dy > 500, 'over the selection');
});

test('content taller than the whole area gets the area’s height (and scrolls inside)', () => {
  for (const s of [sel(300, 320), sel(480, 500)]) {
    const p = placeNotePopup(s, area);
    const f = fitNotePopup(p, area, 2000);
    assert.equal(f.maxHeight, 784);
    const top = p.side === 'below' ? p.anchor + f.dy : p.anchor + f.dy - f.maxHeight;
    assert.equal(top, 8, p.side);
  }
});

test('beside the selection without room above or below; inside it, at its bottom, when there is no room anywhere', () => {
  const short = { left: 0, right: 1400, top: 0, bottom: 380 };
  const b = placeNotePopup(sel(150, 170, 100, 200), short);
  assert.equal(b.side, 'right');
  assert.deepEqual(fitNotePopup(b, short, 1000), { dy: 0, maxHeight: b.maxHeight }, 'beside: unchanged');
  const big = sel(20, 790, 20, 980);
  const p = placeNotePopup(big, area);
  assert.equal(p.side, 'inside');
  assert.equal(p.anchor, 782, 'at the bottom of the selection, inside the area');
  assert.deepEqual(fitNotePopup(p, area, 300), { dy: 0, maxHeight: 784 });
  // A selection going past the area: the area's bottom.
  assert.equal(placeNotePopup(sel(-200, 1200, 20, 980), area).anchor, 792);
});

test('hint text: one line per \\n, the part up to the first colon is the label', () => {
  assert.deepEqual(hintLines('Left-click: build this paper\nRight-click: open the build menu'), [
    { label: 'Left-click:', text: ' build this paper' }, { label: 'Right-click:', text: ' open the build menu' }]);
  assert.deepEqual(hintLines('Margins and page headers are hidden here\nDrag up or down: adjust the margins: every page'), [
    { label: '', text: 'Margins and page headers are hidden here' }, { label: 'Drag up or down:', text: ' adjust the margins: every page' }]);
  assert.deepEqual(hintLines('左键单击：编译这篇论文'), [{ label: '左键单击：', text: '编译这篇论文' }]);
  assert.deepEqual(hintLines('Clic gauche : compiler'), [{ label: 'Clic gauche :', text: ' compiler' }]);
  assert.deepEqual(hintLines('Ends with a colon:'), [{ label: '', text: 'Ends with a colon:' }]);
  assert.deepEqual(hintLines(''), []);
});

// update19 §3: one Note's popup moved by its header or resized by its edges.
test('a popup moves inside the visible area, 8 px from its edges', () => {
  const r = { left: 100, top: 100, right: 500, bottom: 400 };
  assert.deepEqual(adjustNotePopup(r, 50, -20, 'move', area), { left: 150, top: 80, width: 400, height: 300 });
  assert.deepEqual(adjustNotePopup(r, -500, 2000, 'move', area), { left: 8, top: 492, width: 400, height: 300 });
});

test('a popup resizes by an edge or a corner, at least 280 × 160 and inside the area', () => {
  const r = { left: 100, top: 100, right: 500, bottom: 400 };
  assert.deepEqual(adjustNotePopup(r, 80, 60, 'se', area), { left: 100, top: 100, width: 480, height: 360 });
  assert.deepEqual(adjustNotePopup(r, -1000, -1000, 'se', area), { left: 100, top: 100, width: MIN_WIDTH, height: MIN_HEIGHT });
  assert.deepEqual(adjustNotePopup(r, 2000, 2000, 'se', area), { left: 100, top: 100, width: 892, height: 692 }, 'up to the area');
  assert.deepEqual(adjustNotePopup(r, -50, 0, 'w', area), { left: 50, top: 100, width: 450, height: 300 });
  assert.deepEqual(adjustNotePopup(r, 0, 500, 'n', area), { left: 100, top: 400 - MIN_HEIGHT, width: 400, height: MIN_HEIGHT });
  assert.equal(MIN_WIDTH, 280);
  assert.equal(MIN_HEIGHT, 160);
});

// update19 §4: hints name the middle click.
test('clickTip adds a Middle-click line only when given a third action', () => {
  assert.equal(clickTip('show this tab', 'open the menu'), 'Left-click: show this tab\nRight-click: open the menu');
  assert.equal(clickTip('show this tab', 'open the menu', 'close this tab'), 'Left-click: show this tab\nRight-click: open the menu\nMiddle-click: close this tab');
  assert.deepEqual(hintLines(clickTip('a', 'b', 'c')).map((l) => l.label), ['Left-click:', 'Right-click:', 'Middle-click:']);
});

// 0.4.0 (update23 §2): a popup over its selection slides off it as the document scrolls, never further over it.
test('a popup covering its selection uncovers it as the selection scrolls toward room, and never covers more again', () => {
  const area = { left: 0, right: 1000, top: 0, bottom: 800 };
  const H = 300;
  // Below: the popup (300 high) fits only with its top at 792 - 300 = 492, covering the selection by 120 px.
  const overlap = (side, sel, dy) => {
    if (side === 'below') { const top = sel.bottom + 10 + dy; return Math.max(0, sel.bottom - top); }
    const bottom = sel.top - 10 + dy; return Math.max(0, bottom - sel.top);
  };
  const below = (bottom) => ({ side: 'below', anchor: bottom + 10, maxHeight: 784 });
  let sel = { top: bottom0() - 20, bottom: bottom0() };
  function bottom0() { return 792 - H + 120; } // covered by 120 px
  let f = fitNotePopup(below(sel.bottom), area, H);
  assert.equal(overlap('below', sel, f.dy), 120);
  sel = { top: sel.top - 100, bottom: sel.bottom - 100 };
  f = slideNotePopup(below(sel.bottom), area, H, f.dy);
  assert.equal(overlap('below', sel, f.dy), 20);
  const at20 = f.dy;
  // Back down 50: the cover stays at 20 (the popup goes with the page).
  const back = { top: sel.top + 50, bottom: sel.bottom + 50 };
  const g = slideNotePopup(below(back.bottom), area, H, f.dy);
  assert.equal(g.dy, at20);
  assert.equal(overlap('below', back, g.dy), 20);
  sel = { top: sel.top - 100, bottom: sel.bottom - 100 };
  f = slideNotePopup(below(sel.bottom), area, H, f.dy);
  assert.equal(overlap('below', sel, f.dy), 0);
  assert.equal(f.dy, 0, 'at its place, 10 px below');
  sel = { top: sel.top + 300, bottom: sel.bottom + 300 };
  assert.equal(slideNotePopup(below(sel.bottom), area, H, f.dy).dy, 0, 'not back over the selection');
  // Above, mirrored: the popup fits only with its bottom at 8 + 300, covering the selection by 120 px.
  const above = (top) => ({ side: 'above', anchor: top - 10, maxHeight: 784 });
  let s2 = { top: 8 + H - 120, bottom: 8 + H - 100 };
  let f2 = fitNotePopup(above(s2.top), area, H);
  assert.equal(overlap('above', s2, f2.dy), 120);
  s2 = { top: s2.top + 100, bottom: s2.bottom + 100 };
  f2 = slideNotePopup(above(s2.top), area, H, f2.dy);
  assert.equal(overlap('above', s2, f2.dy), 20);
  const up = { top: s2.top - 50, bottom: s2.bottom - 50 };
  assert.equal(overlap('above', up, slideNotePopup(above(up.top), area, H, f2.dy).dy), 20, 'not more');
  s2 = { top: s2.top + 100, bottom: s2.bottom + 100 };
  f2 = slideNotePopup(above(s2.top), area, H, f2.dy);
  assert.equal(overlap('above', s2, f2.dy), 0);
  assert.equal(f2.dy, 0);
  // Beside or inside: unchanged.
  assert.equal(slideNotePopup({ side: 'inside', anchor: 500, maxHeight: 784 }, area, H, 7).dy, 7);
  assert.equal(slideNotePopup({ side: 'right', anchor: 500, maxHeight: 300 }, area, H, 0).dy, 0);
});

test('update24: a popup is wider by default, and never wider than the document pane less its margins', () => {
  const wide = placeNotePopup({ left: 100, right: 200, top: 100, bottom: 120 }, { left: 0, right: 1200, top: 0, bottom: 800 });
  assert.equal(wide.width, POPUP_WIDTH);
  assert.ok(POPUP_WIDTH > 440);
  const narrow = placeNotePopup({ left: 40, right: 120, top: 100, bottom: 120 }, { left: 0, right: 360, top: 0, bottom: 800 });
  assert.equal(narrow.width, 360 - 16);
  assert.ok(narrow.shiftX + 40 >= 8 && 40 + narrow.shiftX + narrow.width <= 360 - 8, 'inside the pane: its title bar buttons stay visible');
});
