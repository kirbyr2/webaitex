// A rectangle Note's content (update39), so that its box surrounds the same
// text and images after the lines of a rendered preview broke elsewhere
// (another text size, another width): the runs of characters inside the box
// when it was drawn, the images and formulas, and the margins it left around
// them. Positions are paths of child indexes from `root`; coordinates are the
// client's of root's window.
import { quoteInRect } from './rectquote.js';
import { DRAWN, drawnAt, drawingOf } from './diagramblock.js';

const MAX_RUNS = 80;
const MAX_MARGIN = 24;

export function nodePath(root, node) {
  const path = [];
  while (node && node !== root) {
    const parent = node.parentNode;
    if (!parent) return null;
    path.unshift(Array.prototype.indexOf.call(parent.childNodes, node));
    node = parent;
  }
  return node === root ? path : null;
}
export function resolvePath(root, path) {
  let node = root;
  for (const i of path || []) { node = node?.childNodes[i]; if (!node) return null; }
  return node;
}

const letters = (s) => s.replace(/\s+/g, '');
const mark = (s) => { const l = letters(s); return `${l.length}:${l.slice(0, 24)}…${l.slice(-24)}`; };

function rangeOf(root, run) {
  const a = resolvePath(root, run[0]);
  const b = run.length > 3 ? resolvePath(root, run[2]) : a;
  if (!a || !b || a.nodeType !== 3 || b.nodeType !== 3) return null;
  const from = run[1]; const to = run[run.length - 1];
  if (from > a.length || to > b.length) return null;
  const r = (root.ownerDocument || root).createRange();
  r.setStart(a, from); r.setEnd(b, to);
  return r;
}

/** The runs' and elements' own box, and their text; null when one is gone. */
function measure(root, { runs, els }) {
  let box = null;
  let text = '';
  const add = (b) => { if (!b || (!b.width && !b.height)) return; box = box ? { l: Math.min(box.l, b.left), t: Math.min(box.t, b.top), r: Math.max(box.r, b.right), b: Math.max(box.b, b.bottom) } : { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
  for (const run of runs) { const r = rangeOf(root, run); if (!r) return null; const d = drawnAt(r.startContainer); add((d ? drawingOf(d) : r).getBoundingClientRect()); text += r.toString(); }
  for (const p of els) { const el = resolvePath(root, p); if (!el || el.nodeType !== 1) return null; add((el.matches(DRAWN) ? drawingOf(el) : el).getBoundingClientRect()); }
  return box && { box, text };
}

/**
 * What a box { x, y, w, h } (client coordinates) holds; null for nothing.
 * scale: client pixels per unit of the margins; skip(el): not content.
 */
export function anchorContent(root, rect, { scale = 1, skip = () => false } = {}) {
  const top = root.body || root;
  const q = quoteInRect(top, rect, skip);
  const whole = new Set();
  let runs = [];
  for (const r of q.runs) {
    const math = r.node.parentElement.closest('.katex');
    if (math) whole.add(math); else runs.push([nodePath(root, r.node), r.from, r.to]);
  }
  for (const im of top.querySelectorAll(`img, svg, video, ${DRAWN}`)) {
    if (skip(im) || im.closest('.katex')) continue;
    const b = (im.matches(DRAWN) ? drawingOf(im) : im).getBoundingClientRect();
    const cx = b.left + b.width / 2; const cy = b.top + b.height / 2;
    if (b.width && cx >= rect.x && cx <= rect.x + rect.w && cy >= rect.y && cy <= rect.y + rect.h) whole.add(im);
  }
  if (runs.length > MAX_RUNS) { const a = runs[0]; const b = runs[runs.length - 1]; runs = [[a[0], a[1], b[0], b[2]]]; }
  const found = { runs, els: [...whole].slice(0, MAX_RUNS).map((el) => nodePath(root, el)) };
  if (!runs.length && !found.els.length) return null;
  const m = measure(root, found);
  if (!m) return null;
  const margin = (d) => Math.round(Math.min(MAX_MARGIN, Math.max(0, d / scale)) * 10) / 10;
  return { ...found, text: mark(m.text), pad: [margin(m.box.l - rect.x), margin(m.box.t - rect.y), margin(rect.x + rect.w - m.box.r), margin(rect.y + rect.h - m.box.b)] };
}

/** The box around that content now { x, y, w, h } (client coordinates), or null when it is no longer there. */
export function anchoredRect(root, anchor, { scale = 1 } = {}) {
  const m = anchor && measure(root, anchor);
  if (!m || mark(m.text) !== anchor.text) return null;
  const [l, t, r, b] = anchor.pad.map((n) => n * scale);
  return { x: m.box.l - l, y: m.box.t - t, w: m.box.r - m.box.l + l + r, h: m.box.b - m.box.t + t + b };
}

/** Whether two anchors hold the same content (wherever it is). */
export const sameContent = (a, b) => JSON.stringify(a && [a.runs, a.els, a.text]) === JSON.stringify(b && [b.runs, b.els, b.text]);
