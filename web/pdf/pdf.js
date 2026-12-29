// pdf.js loading and text-geometry helpers.
import * as pdfjsLib from 'pdfjs-dist/build/pdf.mjs';
import { textInBoxes } from './recttext.js';
export { lineAcrossColumn } from './recttext.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/assets/pdf.worker.min.mjs';

export { pdfjsLib };

const docCache = new Map(); // url -> { promise, used }

export function loadDocument(url) {
  let e = docCache.get(url);
  if (!e) {
    const task = pdfjsLib.getDocument({
      url, withCredentials: true,
      cMapUrl: '/assets/pdfjs/cmaps/', cMapPacked: true,
      standardFontDataUrl: '/assets/pdfjs/standard_fonts/',
      wasmUrl: '/assets/pdfjs/wasm/',
      isEvalSupported: false,
    });
    e = { promise: task.promise, task, used: Date.now() };
    docCache.set(url, e);
    e.promise.catch(() => docCache.delete(url));
    // Keep a handful of documents.
    if (docCache.size > 6) {
      const oldest = [...docCache.entries()].sort((a, b) => a[1].used - b[1].used)[0];
      if (oldest && oldest[0] !== url) { docCache.delete(oldest[0]); oldest[1].promise.then(dropPages).catch(() => {}); oldest[1].task.destroy().catch(() => {}); }
    }
  }
  e.used = Date.now();
  return e.promise;
}

/** Forget (and destroy) the loaded documents whose URL matches. */
export function dropDocuments(match) {
  for (const [url, e] of [...docCache.entries()]) {
    if (!match(url)) continue;
    docCache.delete(url);
    e.promise.then((doc) => dropPages(doc)).catch(() => {});
    e.task.destroy().catch(() => {});
  }
}

// Rendered pages (canvases) in memory: a page shown again (a tab shown again,
// scrolling back) appears at once. Least recently used pages go first once
// the pixel budget is spent.
const PAGE_BUDGET = 48e6; // device pixels (about 190 MB of bitmaps at most)
const pages = new Map(); // `${docId}|${num}|${scale}|${dpr}|${rotation}` -> { canvas, px }
let pagePx = 0;
const docIds = new WeakMap();
let nextDocId = 1;
const docId = (doc) => { let id = docIds.get(doc); if (!id) { id = nextDocId; nextDocId += 1; docIds.set(doc, id); } return id; };
const pageKey = (doc, num, scale, dpr, rotation) => `${docId(doc)}|${num}|${scale}|${dpr}|${rotation || 0}`;

/** A rendered page, or null. The canvas is moved where it is needed (or copied while shown elsewhere). */
export function cachedPage(doc, num, scale, dpr, rotation) {
  const k = pageKey(doc, num, scale, dpr, rotation);
  const e = pages.get(k);
  if (!e) return null;
  pages.delete(k); pages.set(k, e); // most recently used
  if (!e.canvas.isConnected) return e.canvas;
  const copy = document.createElement('canvas');
  copy.width = e.canvas.width; copy.height = e.canvas.height;
  copy.getContext('2d').drawImage(e.canvas, 0, 0);
  return copy;
}

export function storePage(doc, num, scale, dpr, rotation, canvas) {
  const k = pageKey(doc, num, scale, dpr, rotation);
  const old = pages.get(k);
  if (old) { pagePx -= old.px; pages.delete(k); }
  const px = canvas.width * canvas.height;
  if (px > PAGE_BUDGET / 4) return;
  pages.set(k, { canvas, px });
  pagePx += px;
  for (const [k2, e] of pages) {
    if (pagePx <= PAGE_BUDGET) break;
    if (k2 === k) continue;
    pages.delete(k2); pagePx -= e.px;
  }
}

function dropPages(doc) {
  const prefix = `${docId(doc)}|`;
  for (const [k, e] of [...pages.entries()]) if (k.startsWith(prefix)) { pages.delete(k); pagePx -= e.px; }
}

const textCache = new WeakMap(); // doc -> Map(pageNum -> Promise<textContent>)

export function getTextContent(doc, pageNum) {
  let m = textCache.get(doc);
  if (!m) { m = new Map(); textCache.set(doc, m); }
  if (!m.has(pageNum)) m.set(pageNum, doc.getPage(pageNum).then((p) => p.getTextContent()));
  return m.get(pageNum);
}

/** Geometry of a text item in PDF points with a top-left origin. */
export function itemBox(item, pageHeight) {
  const [, , c, d, e, f] = item.transform;
  const h = item.height || Math.hypot(c, d) || 10;
  return { x: e, y: pageHeight - f - h * 0.8, w: item.width, h, base: pageHeight - f };
}

/** Approximate box of characters [a, b) in an item. */
export function charsBox(item, pageHeight, a, b) {
  const box = itemBox(item, pageHeight);
  const n = Math.max(1, item.str.length);
  return { x: box.x + (box.w * a) / n, y: box.y, w: Math.max(1, (box.w * (b - a)) / n), h: box.h * 1.05 };
}

/** Build a page string with a map from string offset to item index. */
export function pageString(content) {
  let s = '';
  const map = []; // per item: start offset
  content.items.forEach((it, i) => {
    map[i] = s.length;
    s += it.str || '';
    if (it.hasEOL) s += '\n';
  });
  return { s, map };
}

/** Convert a string range to item-local ranges. */
export function rangeToItems(content, map, start, end) {
  const out = [];
  content.items.forEach((it, i) => {
    const a = map[i];
    const b = a + (it.str || '').length;
    const lo = Math.max(a, start);
    const hi = Math.min(b, end);
    if (hi > lo) out.push({ item: it, a: lo - a, b: hi - a });
  });
  return out;
}

export function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** Text of the characters whose centres lie within a rectangle (points, top-left). */
export function textInRect(content, pageHeight, rect) {
  return textInBoxes(content.items.filter((it) => it.str).map((it) => ({ str: it.str, ...itemBox(it, pageHeight) })), rect);
}

/** Words with approximate positions inside a rectangle (for change highlighting). */
export function wordsInRect(content, pageHeight, rect) {
  const words = [];
  for (const it of content.items) {
    if (!it.str || !it.str.trim()) continue;
    const b = itemBox(it, pageHeight);
    const cy = b.y + b.h / 2;
    if (cy < rect.y || cy > rect.y + rect.h) continue;
    if (b.x + b.w < rect.x || b.x > rect.x + rect.w) continue;
    const re = /\S+/g;
    let m;
    while ((m = re.exec(it.str))) {
      const box = charsBox(it, pageHeight, m.index, m.index + m[0].length);
      words.push({ text: m[0], box, base: b.base });
    }
  }
  words.sort((p, q) => (Math.abs(p.base - q.base) > 3 ? p.base - q.base : p.box.x - q.box.x));
  return words;
}

/** Longest-common-subsequence word diff; returns flags for a and b. */
export function diffWords(a, b) {
  const n = a.length; const m = b.length;
  const changedA = new Array(n).fill(true);
  const changedB = new Array(m).fill(true);
  if (n * m > 4_000_000) return { changedA, changedB };
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  let i = 0; let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { changedA[i] = false; changedB[j] = false; i += 1; j += 1; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i += 1;
    else j += 1;
  }
  return { changedA, changedB };
}

/** Render a page region to a canvas. rect in points, top-left origin. */
export async function regionCanvas(doc, pageNum, rect, scale) {
  const page = await doc.getPage(pageNum);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(rect.w * scale));
  canvas.height = Math.max(1, Math.ceil(rect.h * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport, transform: [1, 0, 0, 1, -rect.x * scale, -rect.y * scale] }).promise;
  return canvas;
}

/** Render a page region to a data URL (PNG). */
export const renderRegion = async (doc, pageNum, rect, scale = 2) => (await regionCanvas(doc, pageNum, rect, scale)).toDataURL('image/png');

/**
 * Pieces of text from several pages or columns as one picture, as if their
 * lines stood on one page: each piece ({ page, x, y, w, h, left: its column's
 * edge, top and base: its first and last baseline }) follows the one before
 * by a line (skip), its column's edge below the other's.
 */
export async function renderPieces(doc, pieces, skip, scale = 2.5, pad = 4) {
  const x0 = Math.min(...pieces.map((p) => p.x - p.left)) - pad;
  const x1 = Math.max(...pieces.map((p) => p.x - p.left + p.w)) + pad;
  const edge = 1.5; // points of a piece kept past its lines where another follows
  let y = 0; // where the last baseline is
  let low = 0; // where the last piece ends
  const placed = [];
  pieces.forEach((p, i) => {
    let at = i ? y + skip - (p.top - p.y) : pad; // the piece's top
    if (i && at < low - 3) at = low; // a high formula takes the room it needs
    placed.push({ p, at });
    y = at + p.base - p.y;
    low = at + p.h;
  });
  const out = document.createElement('canvas');
  out.width = Math.ceil((x1 - x0) * scale);
  out.height = Math.ceil((low + pad) * scale);
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.globalCompositeOperation = 'multiply'; // (the white edges of two pieces may overlap)
  for (const [i, { p, at }] of placed.entries()) {
    const above = i ? edge : pad;
    const below = i < placed.length - 1 ? edge : pad;
    const c = await regionCanvas(doc, p.page, { x: x0 + p.left, y: p.y - above, w: x1 - x0, h: p.h + above + below }, scale);
    ctx.drawImage(c, 0, Math.round((at - above) * scale));
  }
  return out.toDataURL('image/png');
}

/** The horizontal rules a page draws: [{ x, y, w }] in points, top-left origin. */
export async function pageRules(doc, pageNum) {
  const page = await doc.getPage(pageNum);
  const { fnArray, argsArray } = await page.getOperatorList();
  const { OPS, Util } = pdfjsLib;
  const [vx, , , vy1] = page.view;
  const rules = [];
  const stack = [];
  let m = [1, 0, 0, 1, 0, 0];
  fnArray.forEach((fn, i) => {
    const args = argsArray[i];
    if (fn === OPS.save) stack.push(m);
    else if (fn === OPS.restore) m = stack.pop() || m;
    else if (fn === OPS.transform) m = Util.transform(m, args);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(m); if (args[0]) m = Util.transform(m, args[0]); } else if (fn === OPS.paintFormXObjectEnd) m = stack.pop() || m;
    else if (fn === OPS.constructPath && args[2]) {
      const [x0, y0, x1, y1] = args[2];
      const at = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
      const [ax, ay] = at(x0, y0);
      const [bx, by] = at(x1, y1);
      if (Math.abs(by - ay) < 1.5 && Math.abs(bx - ax) > 10) rules.push({ x: Math.min(ax, bx) - vx, y: vy1 - Math.max(ay, by), w: Math.abs(bx - ax) });
    }
  });
  return rules;
}
