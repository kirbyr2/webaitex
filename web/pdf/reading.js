// The reading order of a PDF's pages (update40 §5): a Note on text is its
// first and its last selected word, and quotes the text from the one to the
// other, whether or not a page or a column ends between them.
//
// readPage tells for each text item of a page (pdf.js, in the order the page
// draws them, which is LaTeX's reading order) what it belongs to:
//   text   the running text
//   edge   the running head and foot, page numbers, a stamp in the margin
//   foot   footnotes
//   float  figures and tables with their captions
// What isn't running text only stands between two words of it: pick leaves it
// out, except where the first or the last word is in it (a quoted footnote).
//
// Where they are: a compiled paper's SyncTeX file gives the head, the foot and
// the floats (server/pagelayout.js); without one the head and foot come from
// the trim analysis (trim.js), floats from their captions at the top or the
// bottom of a column. Footnotes are the small text that ends a column and
// starts with a raised mark or below a rule.

const SMALL = 0.95; // text smaller than this part of the body's size is no body text
const MARK = /^\s*[*∗⋆†‡§¶‖]/;
const CAPTION = /^\s*(?:Figure|Fig\.|Table|Tab\.|Algorithm|Listing|Abbildung|Abb\.|Tabelle|Tableau|Figura|Tabla|Рисунок|Рис\.|Таблица|图|圖|図|表|그림|표)\s*(?:[A-Z]\.?)?\d+(?:[.\-–]\d+)*\s*([:.|—–]?)/i;

const letters = (s) => (s.match(/[\p{L}\p{N}]/gu) || []).length;

/** The most common text size of some pages' items (by characters). */
export function bodySize(pages) {
  const n = new Map();
  for (const items of pages) for (const it of items) if (it.str) { const h = Math.round((it.height || 0) * 2) / 2; if (h) n.set(h, (n.get(h) || 0) + it.str.length); }
  return [...n.entries()].reduce((a, b) => (b[1] > a[1] ? b : a), [10, 0])[0];
}

/** Where columns start in the text items (indexes): a jump up to text that stands right of all that is beside or below it. */
function columnStarts(its, W) {
  const minX = [], minBase = [];
  minX[its.length] = minBase[its.length] = Infinity;
  for (let i = its.length - 1; i >= 0; i -= 1) { minX[i] = Math.min(minX[i + 1], its[i].x); minBase[i] = Math.min(minBase[i + 1], its[i].base); }
  const starts = [0];
  for (let k = 1; k < its.length; k += 1) {
    if (its[k].base > its[k - 1].base - 14) continue;
    let left = Infinity, right = -Infinity, low = -Infinity;
    for (let i = 0; i < k; i += 1) if (its[i].base >= minBase[k] - 2) { left = Math.min(left, its[i].x); right = Math.max(right, its[i].x + its[i].w); low = Math.max(low, its[i].base); }
    // (Wide or high enough for a column: not the rows of a matrix beside "A =".)
    if (minX[k] >= right - 2 && minX[k] > W * 0.25 && (right - left > W * 0.2 || low - minBase[k] > 80)) starts.push(k);
  }
  return starts;
}

/** The lines of some items: [{ base, first, last, left, right, text, size }], small raised or lowered items with their line. */
function linesOf(its, body) {
  const lines = [];
  for (const it of its) {
    const l = lines[lines.length - 1];
    if (l && Math.abs(it.base - l.base) < body * 0.6) {
      l.items.push(it);
      if (it.size > l.size) { l.size = it.size; l.base = it.base; }
      l.left = Math.min(l.left, it.x); l.right = Math.max(l.right, it.x + it.w);
      l.text += (it.x - (l.items[l.items.length - 2].x + l.items[l.items.length - 2].w) > 1 ? ' ' : '') + it.str;
    } else lines.push({ base: it.base, size: it.size, left: it.x, right: it.x + it.w, text: it.str, items: [it] });
  }
  return lines;
}
const median = (v) => (v.length ? v.sort((a, b) => a - b)[Math.floor(v.length / 2)] : null);

/**
 * Floats without a source: the blocks (lines without a gap) at the top or the
 * bottom of a column up to a caption, or a caption and the table below it. No
 * line of prose may stand before the caption; at the bottom, only small text.
 */
function captionBlocks(lines, skip, width) {
  const blocks = [];
  lines.forEach((l, i) => { if (!i || l.base - lines[i - 1].base > skip * 1.45) blocks.push([]); blocks[blocks.length - 1].push(l); });
  const isCaption = (l) => { const m = CAPTION.exec(l.text); return !!m && (!!m[1] || l.small); };
  const prose = (l) => !isCaption(l) && l.right - l.left > width * 0.8 && l.text.trim().split(/\s+/).length > 6;
  /** The caption's line in a block when no prose stands before it, or -1. */
  const captionAt = (block) => { const k = block.findIndex(isCaption); return k >= 0 && !block.slice(0, k).some(prose) ? k : -1; };
  const out = [];
  const take = (from, n) => out.push(blocks.splice(from, n).flatMap((block) => block.flatMap((l) => l.items)));
  for (;;) {
    const k = blocks.findIndex((x) => captionAt(x) >= 0);
    if (k < 0 || blocks.slice(0, k).some((x) => x.some(prose))) break;
    const table = k === 0 && captionAt(blocks[0]) === 0 && blocks.length > 1 && !blocks[1].some(prose) && captionAt(blocks[1]) < 0;
    take(0, k + (table ? 2 : 1));
  }
  let k = blocks.length - 1;
  while (k > 0 && captionAt(blocks[k]) < 0 && !blocks[k].some(prose)) k -= 1;
  if (k > 0 && captionAt(blocks[k]) >= 0) {
    while (k > 1 && blocks[k - 1].every((l) => l.small)) k -= 1;
    take(k, blocks.length - k);
  }
  return out;
}

/**
 * What each text item of a page belongs to.
 *   items: pdf.js's; W, H: the page; vx, vy: its view's origin
 *   cuts: { top, bottom } page heights of the running head and foot (trim.js)
 *   layout: { edges, floats } of a compiled page (rectangles), or null
 *   rules: the page's horizontal rules ({ x, y, w }), or null: not known
 *   body: the size of the running text
 * { items: [{ str, eol, blank, x, base, w, size, kind, block, col }], left: [the left edge of each column], skip, ask }
 * ask: the rules decide whether there is a footnote.
 */
export function readPage({ items, W, H, vx = 0, vy = 0, cuts = null, layout = null, rules = null, body = 10 }) {
  const all = items.map((it) => {
    const [a, b, , , e, f] = it.transform;
    const o = { str: it.str || '', eol: !!it.hasEOL, blank: !(it.str || '').trim(), x: e - vx, base: H - (f - vy), w: it.width || 0, size: it.height || 0, kind: 'text', block: null, col: 0 };
    if (Math.abs(a) < Math.abs(b) * 0.2 && (o.x < W * 0.2 || o.x > W * 0.8)) { o.kind = 'edge'; o.block = 'stamp'; }
    return o;
  });
  const inside = (r, o, by) => { const x = o.x + o.w / 2, y = o.base - o.size * 0.3; return x >= r.x - by && x <= r.x + r.w + by && y >= r.y - by && y <= r.y + r.h + by; };
  const floats = (layout && layout.floats) || null;
  for (const o of all) {
    if (o.kind !== 'text') continue;
    const k = floats ? floats.findIndex((r) => inside(r, o, 2)) : -1;
    if (k >= 0) { o.kind = 'float'; o.block = `float${k}`; continue; }
    const y = o.base - o.size * 0.3;
    const side = cuts && cuts.top != null && y < cuts.top ? 'top' : cuts && cuts.bottom != null && y > cuts.bottom ? 'bottom'
      : layout && layout.edges && layout.edges.some((r) => inside(r, o, 3)) ? (y < H / 2 ? 'top' : 'bottom') : null;
    if (side) { o.kind = 'edge'; o.block = side; }
  }
  const text = all.filter((o) => o.kind === 'text' && !o.blank);
  const starts = columnStarts(text, W);
  const left = [];
  const gaps = [];
  let ask = false;
  starts.forEach((s, col) => {
    const its = text.slice(s, starts[col + 1] ?? text.length);
    if (!its.length) { left.push(0); return; }
    for (const o of its) o.col = col;
    // Footnotes: the small text the column ends with, from the start of a line.
    let j = its.length;
    while (j > 0 && (its[j - 1].size < body * SMALL || !letters(its[j - 1].str))) j -= 1;
    const low = j ? Math.max(...its.slice(0, j).map((o) => o.base)) : -Infinity;
    while (j < its.length && its[j].base < low + body * 0.6) j += 1;
    if (j < its.length) {
      const note = bodySize([its.slice(j).map((o) => ({ str: o.str, height: o.size }))]);
      const below = Math.max(...its.slice(j).map((o) => o.base));
      let foot = j > 0 && note < body * SMALL && (its[j].size < note * 0.85 || MARK.test(its[j].str));
      if (!foot && note < body * SMALL) {
        if (rules) foot = rules.some((r) => r.w > 15 && r.y > low - 1 && r.y < its[j].base && r.y < below && r.x > Math.min(...its.map((o) => o.x)) - 8);
        else ask = true;
      }
      if (foot) for (const o of its.slice(j)) { o.kind = 'foot'; o.block = `foot${col}`; }
    }
    const main = its.filter((o) => o.kind === 'text');
    const lines = linesOf(main, body);
    lines.forEach((l) => { l.small = l.size < body * SMALL; });
    const steps = lines.slice(1).map((l, i) => l.base - lines[i].base).filter((d) => d > body * 0.9 && d < body * 2.2);
    gaps.push(...steps);
    if (!floats && lines.length) {
      const width = Math.max(...lines.map((l) => l.right)) - Math.min(...lines.map((l) => l.left));
      captionBlocks(lines, median([...steps]) || body * 1.2, width).forEach((b, k) => { for (const o of b) { o.kind = 'float'; o.block = `float${col}.${k}`; } });
    }
    // (Narrow items may be line numbers in the margin.)
    const own = main.filter((o) => o.kind === 'text');
    const wide = own.filter((o) => o.w > 20);
    left.push(Math.min(...(wide.length ? wide : own.length ? own : its).map((o) => o.x)));
  });
  // An empty item (a space, the end of a line) goes with the text before it.
  let prev = null;
  for (const o of all) {
    if (!o.blank) { prev = o; continue; }
    if (prev && o.kind === 'text') { o.kind = prev.kind; o.block = prev.block; o.col = prev.col; }
  }
  return { items: all, left, skip: median(gaps) || body * 1.2, ask };
}

const before = (a, b) => a.page - b.page || a.item - b.item || a.offset - b.offset;

/**
 * Which items a Note from one word to another takes: (page, item) → boolean.
 * read(page): readPage's result, or null. The running text, and the footnote,
 * float or head either word is in; between two words of footnotes, footnotes.
 */
export function taken(read, from, to) {
  const at = (e) => { const r = read(e.page); return r && r.items[e.item]; };
  const a = at(from), b = at(to);
  const own = (o, page, e, end) => !!end && end.kind !== 'text' && page === e.page && o.block === end.block;
  const notes = !!a && !!b && a.kind === 'foot' && b.kind === 'foot';
  return (page, item) => {
    const r = read(page);
    const o = r && r.items[item];
    if (!o) return true;
    if (own(o, page, from, a) || own(o, page, to, b)) return true;
    // Both words in one block: nothing else.
    if (from.page === to.page && a && b && a.block && a.block === b.block) return false;
    return o.kind === (notes ? 'foot' : 'text');
  };
}

/**
 * The text from one word to another. from, to: { page, item, offset } (to:
 * after its last character), in either order; count(page): how many items the
 * page has. { from, to, runs: [{ page, item, a, b }], parts: [runs without a
 * break between them], lines }.
 */
export function pick(read, from, to) {
  if (before(from, to) > 0) [from, to] = [to, from];
  const take = taken(read, from, to);
  const parts = [];
  const lines = [''];
  let last = null; // the last word taken
  let cut = false; // something left out since
  for (let page = from.page; page <= to.page; page += 1) {
    const r = read(page);
    if (!r) continue;
    const i0 = page === from.page ? from.item : 0;
    const i1 = page === to.page ? to.item : r.items.length - 1;
    for (let i = i0; i <= i1; i += 1) {
      const o = r.items[i];
      const a = page === from.page && i === from.item ? from.offset : 0;
      const b = page === to.page && i === to.item ? to.offset : o.str.length;
      if (!take(page, i)) { if (!o.blank) cut = true; continue; }
      if (o.blank && !last) continue;
      if (!o.blank && (!last || cut || last.page !== page || last.col !== o.col)) {
        parts.push([]);
        if (lines[lines.length - 1]) lines.push('');
        cut = false;
      }
      if (b > a) {
        parts[parts.length - 1].push({ page, item: i, a, b });
        lines[lines.length - 1] += o.str.slice(a, b);
      }
      if (o.eol && !(page === to.page && i === to.item)) lines.push('');
      if (!o.blank) last = { page, col: o.col };
    }
  }
  return { from, to, parts, runs: parts.flat(), lines };
}

// Written with a hyphen also within a line, where the text itself doesn't tell.
const PREFIXES = new Set(['all', 'co', 'cross', 'ex', 'first', 'full', 'half', 'high', 'ill', 'left', 'long', 'low', 'non', 'one', 'pseudo', 'quasi', 'right', 'second', 'self', 'semi', 'short', 'so', 'three', 'two', 'well']);

/**
 * PDF lines as one piece of text: line breaks are layout, not content. A word
 * divided at the end of a line is joined again; one written with a hyphen
 * ("co-hyponormal") keeps it. known: the document's text, which tells the two apart.
 */
export function flowText(lines, known = '') {
  let text = '';
  for (const raw of lines) {
    const l = raw.replace(/[ \t\u00a0]+/g, ' ').trim();
    if (!l) continue;
    const m = /(\p{L}+)-$/u.exec(text);
    const next = m && /^\p{L}+/u.exec(l);
    if (!next) { text += text ? ` ${l}` : l; continue; }
    text = dividedWord(m[1], next[0], known) ? text.slice(0, -1) + l : text + l;
  }
  return text.trim();
}

/** Whether "left-" at the end of a line and "right" on the next are one word divided there. */
export function dividedWord(left, right, known = '') {
  if (left.length < 2 || right.length < 2 || !/^\p{Ll}/u.test(right)) return false;
  const has = (w) => new RegExp(`(?<![\\p{L}-])${w}(?![\\p{L}-])`, 'iu').test(known);
  if (has(left + right)) return true;
  return !has(`${left}-${right}`) && !PREFIXES.has(left.toLowerCase());
}
