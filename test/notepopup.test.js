// A Note popup is shown whole (update18 §1) and quick hints (§4): web/notepopup.js, web/hint.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { placeNotePopup, fitNotePopup } from '../web/notepopup.js';
import { hintLines } from '../web/hint.js';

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
