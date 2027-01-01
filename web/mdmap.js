// Text of a rendered Markdown document and its place in the source
// (update39): a selection's source, and the shown text of a part of the
// source. The document's blocks carry their source lines (mdrender.js); each
// character, formula, reference and image of a block is found from there on
// (shared/mdquote.js alignMarkdown). A block is read once: another rendering
// has other elements.
import { alignMarkdown, markdownSyntax, selectedSource } from '../shared/mdquote.js';
import { DRAWN, drawingOf } from './diagramblock.js';

// In the page but not of the document (MarkdownTab.jsx).
const NOT_SHOWN = '.md-marker, .note-popup, .md-overlay, .katex-mathml, .code-corner, .code-copy, .code-wrap, .md-anchor-preview, diagram-view';
const BLOCKS = 'p, li, pre, h1, h2, h3, h4, h5, h6, td, th, blockquote, .md-math, .li-text';

const parsed = { text: null, syntax: null };
const syntaxOf = (text) => { if (parsed.text !== text) { parsed.text = text; parsed.syntax = markdownSyntax(text); } return parsed.syntax; };
/** Where a line begins in a text. */
export const lineStart = (text, line) => { let i = 0; for (let k = 1; k < line; k += 1) { i = text.indexOf('\n', i) + 1; if (!i) return text.length; } return i; };

/** The place of a diagram's whole block (its fences too) in the source: [start, end). */
export function diagramPlace(pre, text) {
  let a = lineStart(text, Number(pre.dataset.line));
  let b = lineStart(text, Number(pre.dataset.lineEnd) + 1);
  a += Math.max(0, text.slice(a, b).search(/[`~]/)); // (after the > of a quote, a list's mark)
  if (b > a && text[b - 1] === '\n') b -= 1;
  return [a, b];
}

const read = new WeakMap(); // block element → { text, drawn, tokens }
/** What a block shows, in reading order: [{ node, offset } | { el }, with s, e: its place in the source, or -1]. */
function blockTokens(block, text) {
  const known = read.get(block);
  const drawn = [...(block.matches(DRAWN) ? [block] : block.querySelectorAll(DRAWN))];
  if (known && known.text === text && known.drawn.length === drawn.length && known.drawn.every((x, i) => x === drawn[i])) return known.tokens;
  const items = [{ line: Number(block.dataset.line) }];
  const tokens = [];
  // A drawn diagram: its whole block; what follows is read on from the next line.
  const diagram = (n) => { tokens.push({ el: n, at: items.length, place: diagramPlace(n, text) }); items.push({ line: Number(n.dataset.lineEnd) + 1 }); };
  const walk = (el) => {
    for (let n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) {
        for (let i = 0; i < n.length; i += 1) if (!/\s/.test(n.data[i])) { tokens.push({ node: n, offset: i, at: items.length }); items.push({ ch: n.data[i] }); }
        continue;
      }
      if (n.nodeType !== 1 || n.matches(NOT_SHOWN)) continue;
      if (n.matches(DRAWN)) { diagram(n); continue; }
      if (n.dataset.tex != null || n.tagName === 'IMG') { tokens.push({ el: n, at: items.length }); items.push(n.tagName === 'IMG' ? { img: true } : { tex: n.dataset.tex }); continue; }
      if (n.dataset.line) items.push({ line: Number(n.dataset.line) });
      walk(n);
    }
  };
  // (A display formula is a block of its own.)
  if (block.matches(DRAWN)) diagram(block);
  else if (block.dataset.tex != null) { tokens.push({ el: block, at: 1 }); items.push({ tex: block.dataset.tex }); } else walk(block);
  const places = alignMarkdown(text, items, syntaxOf(text));
  for (const x of tokens) { const p = x.place || places[x.at]; x.s = p ? p[0] : -1; x.e = p ? p[1] : -1; }
  read.set(block, { text, drawn, tokens });
  return tokens;
}
/** The document's outermost blocks. */
const blocksOf = (root) => [...root.querySelectorAll('[data-line]')].filter((el) => { const up = el.parentElement.closest('[data-line]'); return !up || !root.contains(up); });

/**
 * The source of a selection (a DOM Range) in a rendered document: [a, b], or
 * null when an end of it isn't found there exactly.
 */
export function selectionSource(root, range, text) {
  let first = null;
  let last = null;
  const part = document.createRange();
  const has = (x) => {
    if (x.node) return range.comparePoint(x.node, x.offset) >= 0 && range.comparePoint(x.node, x.offset + 1) <= 0;
    if (!range.intersectsNode(x.el)) return false;
    if (x.el.tagName === 'IMG') return true;
    // (An end of the selection at its edge takes nothing of it.)
    part.selectNodeContents(x.place ? drawingOf(x.el) : x.el);
    if (range.comparePoint(part.startContainer, part.startOffset) < 0) part.setStart(range.startContainer, range.startOffset);
    if (range.comparePoint(part.endContainer, part.endOffset) > 0) part.setEnd(range.endContainer, range.endOffset);
    return !!part.toString().trim();
  };
  for (const block of blocksOf(root)) {
    if (!range.intersectsNode(block)) continue;
    for (const x of blockTokens(block, text)) if (has(x)) { first = first || x; last = x; }
  }
  if (!first || first.s < 0 || last.s < 0 || last.e <= first.s) return null;
  return selectedSource(text, first.s, last.e, syntaxOf(text).spans);
}

/**
 * What the document shows of [a, b) of its source, as a DOM Range (a formula
 * whole), or null when nothing of it shows.
 */
export function shownRange(root, text, a, b) {
  let first = null;
  let last = null;
  for (const block of blocksOf(root)) {
    // (A display formula's text may go on after it in the same source line: its own lines decide.)
    if (lineStart(text, Number(block.dataset.line)) >= b || lineStart(text, Number(block.dataset.lineEnd || block.dataset.line) + 1) <= a) continue;
    for (const x of blockTokens(block, text)) if (x.s >= 0 && x.s < b && x.e > a) { first = first || x; last = x; }
  }
  if (!first) return null;
  const r = document.createRange();
  if (first.el) r.setStartBefore(first.el); else r.setStart(first.node, first.offset);
  if (last.el) r.setEndAfter(last.el); else r.setEnd(last.node, last.offset + 1);
  return r;
}

/**
 * The lines on the screen that show [a, b) of a document's source: [{ left,
 * top, right, bottom }], a formula, a picture or a diagram whole.
 */
export function shownLines(root, text, a, b) {
  const rects = [];
  let run = null;
  const end = () => { if (run) rects.push(...run.getClientRects()); run = null; };
  for (const block of blocksOf(root)) {
    if (lineStart(text, Number(block.dataset.line)) >= b || lineStart(text, Number(block.dataset.lineEnd || block.dataset.line) + 1) <= a) continue;
    for (const x of blockTokens(block, text)) {
      if (x.s < 0 || x.s >= b || x.e <= a) continue;
      if (x.node) {
        if (run && run.endContainer === x.node && !/\S/.test(x.node.data.slice(run.endOffset, x.offset))) { run.setEnd(x.node, x.offset + 1); continue; }
        end();
        run = document.createRange();
        run.setStart(x.node, x.offset); run.setEnd(x.node, x.offset + 1);
        continue;
      }
      end();
      const el = x.place ? drawingOf(x.el) : x.el;
      const bases = [...el.querySelectorAll('.katex-html > .base')];
      rects.push(...(bases.length ? bases : [el]).map((y) => y.getBoundingClientRect()));
    }
    end();
  }
  const lines = [];
  for (const r of rects) {
    if (r.width < 0.5) continue;
    const l = lines[lines.length - 1];
    const mid = (r.top + r.bottom) / 2;
    if (l && ((mid > l.top && mid < l.bottom) || ((l.top + l.bottom) / 2 > r.top && (l.top + l.bottom) / 2 < r.bottom)) && r.left > l.left - 1) { l.top = Math.min(l.top, r.top); l.right = Math.max(l.right, r.right); l.bottom = Math.max(l.bottom, r.bottom); } else lines.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  }
  return lines;
}

/** The text of a Range as it is shown: a line for each block, formulas as they look. */
export function shownText(root, range) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let out = '';
  let at = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!range.intersectsNode(n)) { if (at && range.comparePoint(n, 0) > 0) break; continue; }
    if (n.parentElement.closest(NOT_SHOWN)) continue;
    const from = n === range.startContainer ? range.startOffset : 0;
    const to = n === range.endContainer ? range.endOffset : n.length;
    const piece = n.data.slice(from, to);
    const block = n.parentElement.closest(BLOCKS);
    if (at && block !== at) out = `${out.trimEnd()}\n`;
    out += n.parentElement.closest('pre') ? piece : piece.replace(/\s+/g, ' ').slice(!out || out.endsWith('\n') ? piece.search(/\S|$/) && 1 : 0);
    if (piece) at = block;
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n').trim();
}
