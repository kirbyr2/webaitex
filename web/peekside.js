// What scrolls sideways by itself inside a hover preview (update44 §15): long
// code, long formulas, in an HTML page any scroll box. A preview's contents
// are inert, so neither the wheel nor a press ever reaches them: the block is
// found by its place, and its scroll bar is dragged from here.

/** Whether something of `el` may be at the point; only the root's clipping is trusted, what stands out of an element counts. */
function covers(el, x, y) {
  const r = el.getBoundingClientRect();
  if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) return true;
  if (!r.width && !r.height) return el.childElementCount > 0; // (display: contents)
  return x >= r.left && x < r.left + el.scrollWidth && y >= r.top && y < r.top + el.scrollHeight && styleOf(el).overflowX === 'visible';
}
const styleOf = (el) => el.ownerDocument.defaultView.getComputedStyle(el);
const scrolls = (el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(styleOf(el).overflowX);

/** The innermost block at a point of the view that scrolls sideways by itself, or null. */
export function sideBlock(view, x, y) {
  let hit = null;
  const look = (el) => {
    for (const c of el.children) {
      if (!covers(c, x, y)) continue;
      if (scrolls(c)) hit = c;
      look(c);
    }
  };
  look(view);
  return hit;
}

const OVERLAY = 12; // px at the bottom edge where a scroll bar that takes no room appears

/** Dragging the scroll bars of such blocks with the mouse. el: the preview; view(): what scrolls in it. */
export function dragSideBars(el, view) {
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.pointerType === 'touch') return;
    const block = sideBlock(view(), e.clientX, e.clientY);
    if (!block) return;
    const cs = styleOf(block); const r = block.getBoundingClientRect();
    const edge = r.bottom - parseFloat(cs.borderBottomWidth);
    const own = block.offsetHeight - block.clientHeight - parseFloat(cs.borderTopWidth) - parseFloat(cs.borderBottomWidth); // the room it takes
    const bar = own >= 1;
    if (e.clientY > edge || e.clientY < edge - (bar ? own : OVERLAY)) return;
    const track = block.clientWidth; const ratio = block.scrollWidth / track;
    const x = e.clientX - r.left - block.clientLeft; // on the track
    const thumb = Math.abs(block.scrollLeft) / ratio;
    const on = x >= thumb && x <= thumb + track / ratio;
    if (!on) { if (!bar) return; block.scrollLeft = (x - track / ratio / 2) * ratio; }
    const from = block.scrollLeft; const x0 = e.clientX;
    let moved = bar; // (a press on a bar that isn't there may be a click on the preview)
    el.setPointerCapture(e.pointerId);
    const move = (ev) => { if (Math.abs(ev.clientX - x0) > 2) moved = true; if (moved) block.scrollLeft = from + (ev.clientX - x0) * ratio; };
    const noClick = (ev) => { if (moved) { ev.preventDefault(); ev.stopImmediatePropagation(); } };
    const end = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('lostpointercapture', end);
      setTimeout(() => el.removeEventListener('click', noClick, true), 0);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('click', noClick, true);
    el.addEventListener('lostpointercapture', end);
  });
}
