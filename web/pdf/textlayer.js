// The text layers of the PDF viewer's pages: what is selected in them, and how
// a drag selects.
//
// Selecting between lines (as pdf.js's TextLayerBuilder). The text
// layer holds only the text spans: pressed or dragged over the space between
// lines, the browser would take the nearest selectable position, often the
// start or end of the layer, and select half a page. Each layer gets an
// .endOfContent element: while selecting, the layer has the class `selecting`
// and the element covers it (styles.css), not selectable; during the drag it
// sits right after the span holding the moving end of the selection, so the
// space between lines extends the selection no further than the text reached.
const textLayers = new Map(); // text layer → { end: its endOfContent, divs: pdf.js's elements, one per text item }
let selectionListening = false;
let pressedLayer = null; // the text layer the pointer was pressed in, until its release
const onRelease = new Set(); // what waits for that release
/** Resolves when the pointer pressed in this layer is released (at once when it isn't). */
export const released = (layer) => (pressedLayer === layer ? new Promise((r) => { onRelease.add(r); }) : null);
let modernSelection = null;
function resetTextLayer(end, layer) {
  layer.append(end);
  end.style.width = '';
  end.style.height = '';
  end.style.userSelect = '';
  layer.classList.remove('selecting');
}
function listenToSelection() {
  if (selectionListening) return;
  selectionListening = true;
  let pointerDown = false;
  let prevRange = null;
  let left = null; // the selection as the pointer left it: its event can come after the release
  const ends = (r) => [r.startContainer, r.startOffset, r.endContainer, r.endOffset];
  // (After the handlers of the release, which read the selection.)
  const letGo = () => { pointerDown = false; pressedLayer = null; const go = [...onRelease]; onRelease.clear(); if (go.length) setTimeout(() => go.forEach((f) => f()), 0); };
  const resetAll = () => { textLayers.forEach((l, layer) => resetTextLayer(l.end, layer)); prevRange = null; };
  document.addEventListener('pointerdown', (e) => { pointerDown = true; left = null; pressedLayer = (e.target.closest && e.target.closest('.textLayer')) || null; }, true);
  // Captured, so the selection is settled before a Note reads it on release.
  window.addEventListener('pointerup', () => {
    letGo();
    resetAll();
    const sel = document.getSelection();
    left = sel.rangeCount ? ends(sel.getRangeAt(0)) : null;
  }, true);
  window.addEventListener('pointercancel', () => { letGo(); resetAll(); }, true);
  window.addEventListener('blur', () => { letGo(); resetAll(); });
  document.addEventListener('keyup', () => { if (!pointerDown) resetAll(); });
  document.addEventListener('selectionchange', () => {
    if (!textLayers.size) return;
    const sel = document.getSelection();
    if (!sel.rangeCount) { resetAll(); return; }
    if (!pointerDown && left) { const now = ends(sel.getRangeAt(0)); if (left.every((x, i) => x === now[i])) return; }
    const active = new Set();
    for (let i = 0; i < sel.rangeCount; i += 1) {
      const range = sel.getRangeAt(i);
      if (range.collapsed && !pointerDown) continue;
      for (const layer of textLayers.keys()) if (!active.has(layer) && range.intersectsNode(layer)) active.add(layer);
    }
    for (const [layer, { end }] of textLayers) {
      if (active.has(layer)) layer.classList.add('selecting');
      else resetTextLayer(end, layer);
    }
    // Firefox and Chromium 148+ keep the selection on the text by themselves
    // once the layer is covered; moving the element there would break the drag.
    if (modernSelection == null) {
      const v = navigator.userAgentData ? navigator.userAgentData.brands.find((x) => x.brand === 'Chromium')?.version : /\bChrome\/(\d+)\b/.exec(navigator.userAgent)?.[1];
      modernSelection = /\bFirefox\//.test(navigator.userAgent) || (!!v && parseInt(v, 10) >= 148);
    }
    if (modernSelection) return;
    // The moving end: the start when it changed, else the end.
    const range = sel.getRangeAt(0);
    const modifyStart = !!prevRange && (range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 || range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0);
    let anchor = modifyStart ? range.startContainer : range.endContainer;
    if (anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
    if (!modifyStart && range.endOffset === 0) {
      // At the very start of a span: the text reached is the span before.
      do {
        while (anchor && !anchor.previousSibling) anchor = anchor.parentNode;
        anchor = anchor && anchor.previousSibling;
      } while (anchor && !anchor.childNodes.length);
    }
    const layer = anchor && anchor.parentElement?.closest('.textLayer');
    const end = layer && textLayers.get(layer)?.end;
    if (end) {
      end.style.userSelect = 'text';
      anchor.parentElement.insertBefore(end, modifyStart ? anchor : anchor.nextSibling);
    }
    prevRange = range.cloneRange();
  });
}
/** Register a rendered text layer (once per render): its elements, one per text item, and its endOfContent. */
export function bindTextLayer(layer, divs) {
  const end = document.createElement('div');
  end.className = 'endOfContent';
  layer.append(end);
  if (!layer.dataset.selectBound) {
    layer.dataset.selectBound = '1';
    layer.addEventListener('mousedown', () => layer.classList.add('selecting'));
  }
  textLayers.set(layer, { end, divs });
  listenToSelection();
}

/**
 * The caret for a client point in a text layer: on text, that character; in
 * the space between lines, the nearest line at the point's x; below the last
 * line shown of the last page (or above the first of the first), that line's
 * end (or start). Text hidden by trimmed reading doesn't count.
 */
function layerCaret(layer, x, y, { first = false, last = false } = {}) {
  const hit = document.caretPositionFromPoint ? document.caretPositionFromPoint(x, y) : null;
  // On the text only: caretPositionFromPoint also snaps a point between lines to the nearest text.
  const onSpan = (n) => { const sp = n.parentElement.closest('.textLayer span'); if (!sp) return false; const b = sp.getBoundingClientRect(); return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom; };
  if (hit && hit.offsetNode && hit.offsetNode.nodeType === 3 && layer.contains(hit.offsetNode) && onSpan(hit.offsetNode)) return { node: hit.offsetNode, offset: hit.offset };
  const page = layer.closest('.pdf-page');
  const shown = page ? page.getBoundingClientRect() : null;
  const r = document.createRange();
  const boxes = [];
  for (const span of layer.querySelectorAll('span')) {
    const n = span.firstChild;
    if (!n || n.nodeType !== 3 || !n.nodeValue.trim()) continue;
    r.selectNodeContents(n);
    const t = r.getBoundingClientRect();
    // The text's height is the span's (its glyph box reaches into the space between lines).
    const sb = span.getBoundingClientRect();
    const b = { left: t.left, right: t.right, width: t.width, top: Math.max(t.top, sb.top), bottom: Math.min(t.bottom, sb.bottom) };
    b.height = b.bottom - b.top;
    if (!b.width || b.height <= 0) continue;
    const cy = (b.top + b.bottom) / 2;
    if (shown && (cy < shown.top || cy > shown.bottom)) continue;
    boxes.push({ n, b });
  }
  let best = null;
  for (const it of boxes) {
    const { b } = it;
    const dy = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0;
    const dx = x < b.left ? b.left - x : x > b.right ? x - b.right : 0;
    const d = dy * 4 + dx;
    if (!best || d < best.d) best = { ...it, d };
  }
  if (!best) return null;
  const sameLine = boxes.filter((it) => Math.abs(it.b.top - best.b.top) < 2 || Math.abs(it.b.bottom - best.b.bottom) < 2);
  if (last && y > best.b.bottom && !boxes.some((it) => it.b.top > y)) {
    const end = sameLine.reduce((a, c) => (c.b.right > a.b.right ? c : a));
    return { node: end.n, offset: end.n.nodeValue.length };
  }
  if (first && y < best.b.top && !boxes.some((it) => it.b.bottom < y)) {
    const start = sameLine.reduce((a, c) => (c.b.left < a.b.left ? c : a));
    return { node: start.n, offset: 0 };
  }
  const len = best.n.nodeValue.length;
  const off = x <= best.b.left ? 0 : x >= best.b.right ? len : Math.round(((x - best.b.left) / Math.max(1, best.b.width)) * len);
  return { node: best.n, offset: Math.max(0, Math.min(len, off)) };
}

/** Forget a text layer (its page is drawn again, or gone). */
export const dropTextLayer = (layer) => textLayers.delete(layer);
/** pdf.js's elements of page p in a viewer, one per text item, or null while it has none. */
export const pageDivs = (root, p) => textLayers.get(root.querySelector(`.pdf-page[data-page="${p}"] .textLayer`))?.divs || null;

/**
 * The caret for a client point over the pages: the gap between two pages (and
 * the blue line in it) is the space between two lines, each half of it with
 * its page. null over a page without text.
 */
export function caretOver(root, x, y) {
  const pages = [...root.querySelectorAll('.pdf-page')];
  let best = -1;
  let d = Infinity;
  pages.forEach((p, i) => { const r = p.getBoundingClientRect(); const k = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0; if (k < d) { d = k; best = i; } });
  const layer = best >= 0 && pages[best].querySelector('.textLayer');
  return layer ? layerCaret(layer, x, y, { first: best === 0, last: best === pages.length - 1 }) : null;
}

/** The first and the last selected character in a viewer's text ({ page, item, offset }), or null. */
export function selectedEnds(root) {
  const sel = window.getSelection();
  if (!root || !sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  let from = null;
  let to = null;
  for (const layer of root.querySelectorAll('.textLayer')) {
    const known = textLayers.get(layer);
    if (!known || !range.intersectsNode(layer)) continue;
    const page = Number(layer.closest('.pdf-page').dataset.page);
    known.divs.forEach((div, item) => {
      const n = div.firstChild;
      if (!n || n.nodeType !== 3 || !div.isConnected || !range.intersectsNode(n)) return;
      const a = n === range.startContainer ? range.startOffset : 0;
      const text = n.nodeValue.slice(a, n === range.endContainer ? range.endOffset : undefined);
      if (!text.trim()) return;
      from ??= { page, item, offset: a + text.search(/\S/) };
      to = { page, item, offset: a + text.trimEnd().length };
    });
  }
  return from && { from, to };
}

let unmarked = [];
/** Show the text that only stands between the selected words (ends) unselected: takes(page, item) says what is taken. */
export function markBetween(root, ends, takes) {
  const next = [];
  if (ends) for (let p = ends.from.page; p <= ends.to.page; p += 1) {
    const divs = pageDivs(root, p);
    if (divs) for (let i = p === ends.from.page ? ends.from.item : 0; i <= (p === ends.to.page ? ends.to.item : divs.length - 1); i += 1) if (!takes(p, i)) next.push(divs[i]);
  }
  const keep = new Set(next);
  for (const d of unmarked) if (!keep.has(d)) d.classList.remove('between');
  for (const d of next) d.classList.add('between');
  unmarked = next;
}

/** The edge of the word at a caret: its start (dir < 0) or its end. */
function wordEdge({ node, offset }, dir) {
  const s = node.nodeValue;
  const w = /[\p{L}\p{N}_]/u;
  let o = offset;
  if (dir < 0) while (o > 0 && w.test(s[o - 1])) o -= 1; else while (o < s.length && w.test(s[o])) o += 1;
  return { node, offset: o };
}

/**
 * Select from a press of the mouse until its release, line by line over the
 * gaps between pages too: the browser would jump to a whole page there. On
 * text the press itself stays the browser's (a double press selects a word,
 * and the drag then goes word by word); between lines, where browsers start
 * at the start or the end of the page, it starts at the nearest line.
 */
export function selectFromPress(root, e) {
  const layer = e.target.closest?.('.textLayer');
  if (!layer) return;
  const onText = e.target !== layer && !e.target.classList.contains('endOfContent');
  const anchor = caretOver(root, e.clientX, e.clientY);
  if (!anchor) return;
  const sel = window.getSelection();
  // On the selection, the browser drags it.
  if (onText && !sel.isCollapsed && sel.rangeCount && sel.getRangeAt(0).isPointInRange(anchor.node, anchor.offset)) return;
  if (!onText) { e.preventDefault(); root.focus({ preventScroll: true }); sel.removeAllRanges(); }
  let at = { x: e.clientX, y: e.clientY };
  let moved = false;
  let clicks = 1;
  let word = null; // what a double press selected
  let frame = 0;
  const extend = () => {
    const c = caretOver(root, at.x, at.y);
    if (!c) return;
    let [a, b] = [anchor, c];
    if (word) {
      const side = word.comparePoint(c.node, c.offset);
      a = side < 0 ? { node: word.endContainer, offset: word.endOffset } : { node: word.startContainer, offset: word.startOffset };
      b = side < 0 ? wordEdge(c, -1) : side > 0 ? wordEdge(c, 1) : { node: word.endContainer, offset: word.endOffset };
    }
    set = [a.node, a.offset, b.node, b.offset];
    keep();
  };
  // The selection this drag made, also when the browser changes it by itself
  // (it goes on selecting when what is under the pointer changes).
  let set = null;
  const keep = () => {
    if (!set || (sel.anchorNode === set[0] && sel.anchorOffset === set[1] && sel.focusNode === set[2] && sel.focusOffset === set[3])) return;
    try { sel.setBaseAndExtent(...set); } catch { set = null; /* detached */ }
  };
  // Near or past the top or the bottom of the view the pages scroll, faster the further.
  const scroll = () => {
    frame = 0;
    const box = root.getBoundingClientRect();
    const by = at.y > box.bottom - 16 ? Math.min(40, at.y - box.bottom + 16) : at.y < box.top + 16 ? -Math.min(40, box.top + 16 - at.y) : 0;
    if (!by) return;
    root.scrollTop += by / 3;
    extend();
    frame = requestAnimationFrame(scroll);
  };
  const move = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    // A Note gesture (a key held during the drag) takes over.
    if (root.classList.contains('gesture-text') || root.classList.contains('gesture-rect')) { stop(); return; }
    at = { x: ev.clientX, y: ev.clientY };
    if (!moved && Math.hypot(at.x - e.clientX, at.y - e.clientY) < 3) return;
    if (!moved && clicks > 1 && sel.rangeCount && !sel.isCollapsed) word = sel.getRangeAt(0).cloneRange();
    moved = true;
    extend();
    if (!frame) frame = requestAnimationFrame(scroll);
  };
  const press = (ev) => {
    clicks = ev.detail;
    if (onText && clicks < 2) sel.collapse(anchor.node, anchor.offset);
  };
  // A plain press selects nothing in the browser itself; a double one a word.
  const start = (ev) => { if (clicks < 2 || moved) ev.preventDefault(); };
  const native = (ev) => ev.preventDefault(); // (nor does a drag, of the words selected so far either)
  const listeners = [['pointermove', move], ['mousedown', press], ['selectstart', start], ['selectionchange', keep], ['mousemove', native], ['dragstart', native], ['pointerup', () => stop()], ['pointercancel', () => stop()]];
  const stop = () => { cancelAnimationFrame(frame); for (const [type, f] of listeners) document.removeEventListener(type, f, true); };
  for (const [type, f] of listeners) document.addEventListener(type, f, true);
}
