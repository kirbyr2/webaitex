// Scrolling in a hover preview of a PDF (peekread.js): its pages around the
// excerpt, without the empty margins between them, at the excerpt's scale.
// Pages are drawn on the way; far ones give their pictures back.
import { itemBox, regionCanvas } from './pdf.js';
import { inkRows, isPageNumber, normalizeLine, pageRecord, textLines } from './trim.js';
import { strip } from '../peekread.js';

const PAD = 5; // points of white kept above and below a page's content, and beside it
const FAR = 3000; // px from the view: a page's picture goes, and comes back at half of it

/** The part of a drawn page with something on it, in points; a page number by itself at its top or bottom isn't (the corner has it). */
function inkOf(canvas, W, H, items = []) {
  const k = Math.min(1, 700 / canvas.width);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(canvas.width * k)); c.height = Math.max(1, Math.round(canvas.height * k));
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, c.width, c.height);
  const rec = pageRecord({ W, H, rows: inkRows(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height), k: c.width / W, lines: textLines(items) });
  const number = (side) => rec[side] && isPageNumber(normalizeLine(rec[side].text));
  const runs = rec.runs.filter((r) => !(number('top') && r.y1 <= rec.top.cut) && !(number('bottom') && r.y0 >= rec.bottom.cut));
  if (!runs.length) return { y0: 0, y1: 40, x0: W / 2, x1: W / 2 };
  return { y0: Math.max(0, runs[0].y0 - PAD), y1: Math.min(H, runs[runs.length - 1].y1 + PAD), x0: Math.min(...runs.map((r) => r.x0)), x1: Math.max(...runs.map((r) => r.x1)) };
}
const boxesOf = async (p, H) => (await p.getTextContent()).items.filter((i) => i.str && i.str.trim()).map((i) => ({ str: i.str, ...itemBox(i, H) }));

/**
 * The passage a link's destination names: the lines from there to the next
 * gap (a heading, a formula, a theorem, an entry of the bibliography), in the
 * destination's column.
 */
export async function passageAt(doc, { page, x, y }) {
  const p = await doc.getPage(page);
  const H = p.getViewport({ scale: 1 }).height;
  const W = p.getViewport({ scale: 1 }).width;
  const near = (await boxesOf(p, H)).filter((i) => i.y + i.h > y + 1 && (x == null || (x < W * 0.45 ? i.x < W / 2 + 10 || x < 1 : i.x > x - 30)));
  const lines = textLines(near).sort((a, b) => a.y0 - b.y0);
  if (!lines.length) return null;
  const box = { y0: lines[0].y0, y1: lines[0].y1 };
  const size = lines[0].y1 - lines[0].y0;
  for (const l of lines.slice(1, 14)) {
    if (l.y0 - box.y1 > size * 0.55) break;
    box.y1 = Math.max(box.y1, l.y1);
  }
  const own = near.filter((i) => i.y < box.y1 && i.y + i.h > box.y0);
  const x0 = Math.min(...own.map((i) => i.x)); const x1 = Math.max(...own.map((i) => i.x + i.w));
  return { page, x: x0 - 3, y: box.y0 - 2, w: x1 - x0 + 6, h: box.y1 - box.y0 + 4 };
}

/**
 * excerpt: { page, x, y } its top left corner in points; scale: CSS px per
 * point, or fit: the width its text column should have; mark: the passage { page, x, y, w, h } or a promise of it; label:
 * told the number of the page being read.
 */
export async function pdfReading(doc, { page, x = 0, y = 0, scale = 0, fit = 0, mark = null, label = null }) {
  if (!scale) {
    const v = (await doc.getPage(page)).getViewport({ scale: 1 });
    const ink = inkOf(await regionCanvas(doc, page, { x: 0, y: 0, w: v.width, h: v.height }, 0.6), v.width, v.height);
    scale = Math.min(1.35, fit / Math.max(v.width * 0.4, ink.x1 - ink.x0 + 2 * PAD));
  }
  const sharp = Math.min(4, scale * Math.min(2, window.devicePixelRatio || 1));
  const pages = new Map(); // element → { n, W, H, ink, canvas }
  const passage = await Promise.resolve(mark).catch(() => null);
  let closed = false;
  const draw = async (n) => {
    const p = await doc.getPage(n);
    const v = p.getViewport({ scale: 1 });
    const canvas = await regionCanvas(doc, n, { x: 0, y: 0, w: v.width, h: v.height }, sharp);
    canvas.style.width = `${v.width * scale}px`;
    canvas.style.height = `${v.height * scale}px`;
    return { n, W: v.width, H: v.height, canvas };
  };
  const block = async (n) => {
    if (n < 1 || n > doc.numPages || closed) return null;
    const d = await draw(n);
    d.ink = inkOf(d.canvas, d.W, d.H, await boxesOf(await doc.getPage(n), d.H).catch(() => []));
    const el = document.createElement('div');
    el.className = 'peek-page';
    el.dataset.page = n;
    el.dataset.from = d.ink.y0; // (points)
    el.style.width = `${d.W * scale}px`;
    el.style.height = `${(d.ink.y1 - d.ink.y0) * scale}px`;
    d.canvas.style.top = `${-d.ink.y0 * scale}px`;
    el.append(d.canvas);
    if (passage && passage.page === n) {
      const m = document.createElement('div');
      m.className = 'peek-box';
      Object.assign(m.style, { left: `${passage.x * scale}px`, top: `${(passage.y - d.ink.y0) * scale}px`, width: `${passage.w * scale}px`, height: `${passage.h * scale}px` });
      el.append(m);
    }
    pages.set(el, d);
    return el;
  };
  const first = await block(page);
  const base = pages.get(first);
  const s = strip({ first, more: (dir, el) => block(pages.get(el).n + dir), className: 'peek-pdf' });
  s.el.style.width = `${base.W * scale}px`;
  s.el.dataset.scale = scale;
  await s.ready();
  const inks = [...pages.values()].map((d) => d.ink).filter((i) => i.x1 > i.x0);
  const edge = Math.max(0, Math.min(base.ink.x0, ...inks.map((i) => i.x0)) - PAD);
  const right = Math.min(base.W, Math.max(base.ink.x1, ...inks.map((i) => i.x1)) + PAD);
  const inPage = (py) => first.offsetTop + (Math.max(base.ink.y0, Math.min(base.ink.y1, py)) - base.ink.y0) * scale;
  /** The pictures near the view are there, far ones aren't. */
  const pictures = (view) => {
    for (const [el, d] of pages) {
      const away = Math.max(el.offsetTop - view.scrollTop - view.clientHeight, view.scrollTop - el.offsetTop - el.offsetHeight);
      if (away > FAR && d.canvas) { d.canvas.remove(); d.canvas = null; } else if (away < FAR / 2 && !d.canvas && !d.busy) {
        d.busy = draw(d.n).then(({ canvas }) => { d.busy = null; if (closed) return; d.canvas = canvas; canvas.style.top = `${-d.ink.y0 * scale}px`; el.prepend(canvas); }).catch(() => { d.busy = null; });
      }
    }
  };
  const { near, close } = s;
  let at = 1; // the pointer's place in the view
  return Object.assign(s, {
    width: (right - edge) * scale,
    edge: edge * scale,
    left: (px) => x * scale + px,
    at: (py) => inPage(y + py / scale),
    start: () => Math.max(0, inPage(passage && passage.page === page ? passage.y : y) - 6),
    near(view, pointer = null) {
      near(view);
      pictures(view);
      // The page being read: the one under the pointer; at the ends the first and the last.
      if (pointer != null) at = Math.max(1, Math.min(view.clientHeight - 2, pointer));
      const y = view.scrollTop + (view.scrollTop < 2 ? 1 : view.scrollHeight - view.clientHeight - view.scrollTop < 2 ? view.clientHeight - 2 : at);
      for (const [el, d] of pages) if (el.offsetTop <= y && el.offsetTop + el.offsetHeight > y) { label?.(d.n); break; }
    },
    close() { closed = true; close(); pages.clear(); },
  });
}

/** The page number in the corner of a preview. */
export function pageCorner(el) {
  const c = document.createElement('span');
  c.className = 'peek-page-number';
  el.append(c);
  return (n) => { c.textContent = String(n); };
}
