// Trimmed reading: the part of each PDF page worth showing. Margins, running
// heads, running feet and page numbers are hidden; the page coordinates of
// everything else (Notes, SyncTeX, find, links) stay as they are, and
// PdfViewer converts them for display (see `pageView` there).
//
// Analysis, per page (measurePage): the ink of a low-resolution render, as
// runs of rows, and the text lines from pdf.js. Across pages (analyse): the
// outermost text line at the top or bottom is a running head or foot when it
// is set off from the body by a gap, recurs at the same height on most pages,
// and is a page number (12, xii, Page 12, 12 / 40), starts or ends with one,
// or repeats on other pages. Only that line (with a rule next to it) goes;
// footnotes and everything else stay. A page's body is its remaining ink.
// Text rotated 90° in the side margins (an arXiv identifier) is not body when
// only one page or a few have it; on most pages it stays (a page design).
//
// Two-sided layout is recognized page by page (sideGroups): each page's body
// sits in one of two positions, left-shifted (group 0) or right-shifted
// (group 1, mirrored), so a cover, a blank or an inserted page doesn't flip
// the pages after it.
//
// The document's margins are the lower median of its pages' (with padding).
// The result is a margin model in points from the page edges for the
// majority page size: { t, b, l, r, twoside, align, W, H }. l and r are
// group 0's left and right; group 1 mirrors them, so both boxes have the same
// size. align: the side margins that only line the bodies up (see analyse).
// A page whose body goes further shows it (automatic trimming never cuts
// content; an edge dragged by hand, listed in the model's `fixed`, may);
// landscape, rotated, differently sized and full-bleed pages (slides, scans
// without margins) stay whole. When nothing is recognized, only white
// margins go.
//
// The sides are whole unless asked (withMargins): a document's `sides` is
// 'whole' (top and bottom only), 'align' (only the excess of the wider side
// margin, so the text columns line up) or 'auto' (trimmed to the body).

export const PAD = 6; // points of white kept around the body
const INK = 236; // a pixel darker than this (0–255, any channel) is ink
const GAP = 6; // points of white between a running head or foot and the body
const BAND = 0.22; // running heads and feet lie in this fraction of the page height
const SAME = 3; // points: the same height on another page

const ROMAN = /^m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/;

/** A line's text with page numbers (Arabic and Roman) replaced by #. */
export function normalizeLine(text) {
  return text.toLowerCase().replace(/\s+/g, ' ').trim().split(' ')
    .map((w) => w.replace(/\d+/g, '#').replace(/^[ivxlcdm]+([.,:]?)$/, (m, p) => (ROMAN.test(m.slice(0, m.length - p.length)) ? `#${p}` : m)))
    .join(' ');
}
/** A page number by itself: 12, xii, Page 12, 12 / 40, 12 of 40, – 12 –. */
export const isPageNumber = (norm) => /^(page |p\. ?|s\. ?|seite )?#( ?(\/|of|von|sur) ?#)?$/.test(norm) || /^[-–—] ?# ?[-–—]$/.test(norm);
/** A page number at either end of a running head ("12 Chapter 1. Introduction"). */
export const hasEdgeNumber = (norm) => /^#[.:]? \S|\S [-–—|•·]? ?#$/.test(norm);

/**
 * Rows of ink in an RGBA image: for each row, [minX, maxX] or null.
 * holes: pixel rectangles [x0, y0, x1, y1] left out.
 */
export function inkRows(data, width, height, holes = []) {
  const rows = new Array(height).fill(null);
  for (let y = 0; y < height; y += 1) {
    let lo = -1, hi = -1;
    const o = y * width * 4;
    const out = holes.filter((h) => y >= h[1] && y <= h[3]);
    for (let x = 0; x < width; x += 1) {
      if (out.length && out.some((h) => x >= h[0] && x <= h[2])) continue;
      const i = o + x * 4;
      if (data[i + 3] > 16 && (data[i] < INK || data[i + 1] < INK || data[i + 2] < INK)) { if (lo < 0) lo = x; hi = x; }
    }
    if (lo >= 0) rows[y] = [lo, hi];
  }
  return rows;
}

/** Runs of inked rows (in points): [{ y0, y1, x0, x1 }], rows closer than 1.2 points joined. */
export function inkRuns(rows, k) {
  const runs = [];
  let cur = null;
  rows.forEach((r, y) => {
    if (!r) return;
    const y0 = y / k, y1 = (y + 1) / k, x0 = r[0] / k, x1 = (r[1] + 1) / k;
    if (cur && y0 - cur.y1 < 1.2) { cur.y1 = y1; cur.x0 = Math.min(cur.x0, x0); cur.x1 = Math.max(cur.x1, x1); }
    else { cur = { y0, y1, x0, x1 }; runs.push(cur); }
  });
  return runs.map((r) => ({ y0: round(r.y0), y1: round(r.y1), x0: round(r.x0), x1: round(r.x1) }));
}

const round = (v) => Math.round(v * 10) / 10;

/** Text lines from text items ({ str, x, y, w, h, base } in points, y down). */
export function textLines(items) {
  const its = items.filter((it) => it.str && it.str.trim()).sort((a, b) => a.base - b.base || a.x - b.x);
  const lines = [];
  for (const it of its) {
    const l = lines.find((x) => Math.abs(x.base - it.base) < 2);
    if (l) { l.items.push(it); l.y0 = Math.min(l.y0, it.y); l.y1 = Math.max(l.y1, it.y + it.h); }
    else lines.push({ base: it.base, y0: it.y, y1: it.y + it.h, items: [it] });
  }
  return lines.map((l) => ({ base: round(l.base), y0: round(l.y0), y1: round(l.y1), text: l.items.sort((a, b) => a.x - b.x).map((i) => i.str.trim()).join(' ') }));
}

/**
 * The running head (side 'top') or foot ('bottom') a page may have: the
 * outermost text line in its band, with the ink next to it (a rule), set off
 * from the rest by a gap. { cut, base, text } where cut is the page y the
 * removed part ends (top) or starts (bottom); null when there is none.
 */
function edgeLine(runs, lines, H, side) {
  if (!lines.length || runs.length < 2) return null;
  const top = side === 'top';
  const line = top ? lines.reduce((a, b) => (b.y0 < a.y0 ? b : a)) : lines.reduce((a, b) => (b.y1 > a.y1 ? b : a));
  if (top ? line.y1 > H * BAND : line.y0 < H * (1 - BAND)) return null;
  const order = top ? runs : [...runs].reverse();
  const overlaps = (r) => r.y1 >= line.y0 - 1 && r.y0 <= line.y1 + 1;
  const first = order.findIndex(overlaps);
  if (first < 0) return null;
  // Ink beyond the line (towards the edge) may only be a rule.
  if (order.slice(0, first).some((r) => r.y1 - r.y0 > 2.5)) return null;
  let end = first;
  while (end + 1 < order.length && overlaps(order[end + 1])) end += 1;
  const dist = (a, b) => (top ? b.y0 - a.y1 : a.y0 - b.y1);
  // A rule next to the line belongs to it.
  if (end + 2 < order.length && order[end + 1].y1 - order[end + 1].y0 <= 2.5 && dist(order[end], order[end + 1]) <= 12) end += 1;
  const next = order[end + 1];
  if (!next || dist(order[end], next) < GAP) return null;
  const cut = top ? (order[end].y1 + next.y0) / 2 : (next.y1 + order[end].y0) / 2;
  return { cut: round(cut), base: line.base, text: line.text };
}

/**
 * One page's measurements (kept per PDF version): { W, H, full, runs, top, bottom }.
 *   rows: inkRows of a render at k pixels per point; lines: textLines
 *   full: the page stays whole (rotated, landscape or no margins)
 */
export function pageRecord({ W, H, rows, k, lines, rotated = false, stamp = null, bareRows = null }) {
  const runs = inkRuns(rows, k);
  const rec = { W: round(W), H: round(H), runs, top: null, bottom: null, full: false };
  if (rotated || W > H) { rec.full = true; return rec; }
  const ink = bodyOf(runs, null, null);
  if (ink && ink.w >= W * 0.94 && ink.h >= H * 0.94) { rec.full = true; return rec; }
  // A margin stamp: the ink without it, and its text (analyse decides).
  const bare = stamp && bareRows ? inkRuns(bareRows, k) : runs;
  if (bare !== runs) { rec.stamp = stamp; rec.bare = bare; }
  rec.top = edgeLine(bare, lines, H, 'top');
  rec.bottom = edgeLine(bare, lines, H, 'bottom');
  return rec;
}

/** The ink between the cuts: { x, y, w, h } or null. */
function bodyOf(runs, top, bottom) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of runs) {
    if (top != null && r.y1 <= top) continue;
    if (bottom != null && r.y0 >= bottom) continue;
    x0 = Math.min(x0, r.x0); x1 = Math.max(x1, r.x1); y0 = Math.min(y0, r.y0); y1 = Math.max(y1, r.y1);
  }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Which pages' edge lines are running heads or feet: Set of `${side}:${index}`. */
function runningLines(recs) {
  const out = new Set();
  const pages = recs.filter((r) => r && !r.full).length;
  for (const side of ['top', 'bottom']) {
    const cands = recs.map((r, i) => (r && !r.full && r[side] ? { i, ...r[side], norm: normalizeLine(r[side].text) } : null)).filter(Boolean);
    const ok = cands.filter((c) => isPageNumber(c.norm) || hasEdgeNumber(c.norm) || cands.some((d) => d !== c && d.norm === c.norm));
    // The largest group at one height.
    let best = [];
    for (const c of ok) {
      const g = ok.filter((d) => Math.abs(d.base - c.base) <= SAME);
      if (g.length > best.length) best = g;
    }
    if (best.length >= Math.max(2, Math.ceil(pages * 0.5))) for (const c of best) out.add(`${side}:${c.i}`);
    // A bare page number set off at the edge needs only another at the same
    // height (a book's chapter openings in the plain style).
    for (const c of ok) {
      if (isPageNumber(c.norm) && ok.some((d) => d !== c && isPageNumber(d.norm) && Math.abs(d.base - c.base) <= SAME)) out.add(`${side}:${c.i}`);
    }
  }
  return out;
}

const SIDE_TOL = 2.5; // points: the same body position
const SIDE_SPLIT = 8; // points between the two positions of a two-sided layout

/**
 * Two-sided layout, page by page: groups[i] is 0 when page i + 1's body is in
 * the left-shifted position, 1 in the right-shifted one; null for a
 * one-sided document. Two positions (the left edge of the body) more than 8 pt
 * apart, each with at least 3 pages and 20 % of the pages, among at least 4;
 * a page with no clear body (blank, whole, a centred title, not measured yet)
 * takes the opposite group of the page before it.
 */
export function sideGroups(bodies, full = [], n = bodies.length) {
  const pages = [];
  for (let i = 0; i < n; i++) if (bodies[i] && !full[i]) pages.push(i);
  if (pages.length < 4) return null;
  // Clusters of left edges.
  const xs = pages.map((i) => bodies[i].x).sort((a, b) => a - b);
  const clusters = [];
  for (const x of xs) {
    const c = clusters[clusters.length - 1];
    if (c && x - c.last <= SIDE_TOL) { c.xs.push(x); c.last = x; } else clusters.push({ xs: [x], last: x });
  }
  const top = clusters.sort((a, b) => b.xs.length - a.xs.length).slice(0, 2);
  const need = Math.max(3, pages.length * 0.2);
  if (top.length < 2 || top.some((c) => c.xs.length < need)) return null;
  const mid = (c) => c.xs[Math.floor((c.xs.length - 1) / 2)];
  const [a, b] = top.map(mid).sort((p, q) => p - q);
  if (b - a <= SIDE_SPLIT) return null;
  const right = (g) => {
    const rs = pages.filter((i) => Math.abs(bodies[i].x - (g ? b : a)) <= SIDE_TOL).map((i) => bodies[i].x + bodies[i].w).sort((p, q) => p - q);
    return rs[Math.floor((rs.length - 1) / 2)];
  };
  const ra = right(0), rb = right(1);
  const groups = new Array(n).fill(null);
  for (const i of pages) {
    const x = bodies[i].x, x1 = x + bodies[i].w;
    if (Math.abs(x - a) <= SIDE_TOL) groups[i] = 0;
    else if (Math.abs(x - b) <= SIDE_TOL) groups[i] = 1;
    else if (Math.abs(x1 - ra) <= SIDE_TOL && Math.abs(x1 - rb) > SIDE_TOL) groups[i] = 0;
    else if (Math.abs(x1 - rb) <= SIDE_TOL && Math.abs(x1 - ra) > SIDE_TOL) groups[i] = 1;
  }
  // The rest: the opposite of the page before (before the first clear page: of the page after).
  const first = groups.findIndex((g) => g != null);
  for (let i = first - 1; i >= 0; i--) groups[i] = 1 - groups[i + 1];
  for (let i = first + 1; i < n; i++) if (groups[i] == null) groups[i] = 1 - groups[i - 1];
  return groups;
}

/**
 * The trim of a document from its page records (an array by page index − 1,
 * with holes for pages not measured yet): { model, bodies, full, groups }
 * with cuts[i] where page i + 1's running head ends and its foot starts (null:
 * none; a page number counts even alone), for the reading order (reading.js),
 * where bodies[i] is page i + 1's body box (null: blank or unknown), full[i]
 * marks the pages that stay whole and groups[i] is page i + 1's side group
 * (sideGroups; null: one-sided). model is null when nothing can be trimmed.
 */
export function analyse(recs) {
  const running = runningLines(recs);
  // Margin stamps on only one page or a few are not body.
  const pages = recs.filter((r) => r && !r.full).length;
  const stamps = new Map();
  for (const r of recs) if (r && r.stamp) stamps.set(r.stamp, (stamps.get(r.stamp) || 0) + 1);
  const rare = (r) => r.stamp && stamps.get(r.stamp) <= Math.max(3, pages * 0.2);
  const bodies = [];
  const full = [];
  const cuts = [];
  const sizes = new Map();
  recs.forEach((r, i) => {
    if (!r) return;
    const top = running.has(`top:${i}`) ? r.top.cut : null;
    const bottom = running.has(`bottom:${i}`) ? r.bottom.cut : null;
    const lone = (l) => (l && isPageNumber(normalizeLine(l.text)) ? l.cut : null);
    cuts[i] = { top: top ?? lone(r.top), bottom: bottom ?? lone(r.bottom) };
    bodies[i] = r.full ? null : bodyOf(rare(r) ? r.bare : r.runs, top, bottom);
    full[i] = !!r.full;
    if (!r.full) { const k = `${Math.round(r.W)}x${Math.round(r.H)}`; sizes.set(k, (sizes.get(k) || 0) + 1); }
  });
  const major = [...sizes.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!major) return { model: null, bodies, full, groups: null, cuts };
  const [W, H] = major[0].split('x').map(Number);
  const same = (r) => Math.abs(r.W - W) < 1.5 && Math.abs(r.H - H) < 1.5;
  recs.forEach((r, i) => { if (r && !r.full && !same(r)) full[i] = true; });
  const groups = sideGroups(bodies, full, recs.length);
  // Each margin of a group: the lower median of its pages, so that a wide
  // figure or a short last page does not set it (those pages extend their own box).
  const median = (vs) => vs.sort((a, b) => a - b)[Math.floor((vs.length - 1) / 2)];
  const m = (g) => {
    const bs = bodies.map((b, i) => (b && !full[i] && (groups ? groups[i] : 0) === g ? b : null)).filter(Boolean);
    if (!bs.length) return null;
    return { l: median(bs.map((b) => b.x)), r: median(bs.map((b) => W - b.x - b.w)), t: median(bs.map((b) => b.y)), b: median(bs.map((b) => H - b.y - b.h)), c: median(bs.map((b) => b.x + b.w / 2)) };
  };
  const g0 = m(0), g1 = groups ? m(1) : null;
  if (!g0 && !g1) return { model: null, bodies, full, groups, cuts };
  const twoside = !!(g0 && g1);
  const one = (a, b) => (a == null ? b : b == null ? a : Math.min(a, b));
  const pad = (v) => Math.max(0, round(v - PAD));
  const a = g0 || g1;
  // Align: the bodies of both groups at the same place in a box of the same
  // width (group 1 mirrors l and r), trimming only the difference; one-sided,
  // the body centred. A two-sided layout's outer and inner margins become equal.
  const shift = twoside ? g1.c - g0.c : W - 2 * a.c;
  const model = {
    W, H, twoside,
    t: pad(one(g0?.t, g1?.t)), b: pad(one(g0?.b, g1?.b)),
    // Two-sided: group 0's left is group 1's right.
    l: pad(twoside ? Math.min(g0.l, g1.r) : a.l),
    r: pad(twoside ? Math.min(g0.r, g1.l) : a.r),
    align: { l: round(Math.max(0, -shift)), r: round(Math.max(0, shift)) },
  };
  return { model, bodies, full, groups, cuts };
}

/** A margin model's box on a page of side group g (0, or 1 mirrored): { x, y, w, h }. */
export function modelBox(model, g = 0) {
  const swap = model.twoside && g === 1;
  const l = swap ? model.r : model.l, r = swap ? model.l : model.r;
  return { x: l, y: model.t, w: model.W - l - r, h: model.H - model.t - model.b };
}

/**
 * The part of a page shown: the model's box, extended to the page's body,
 * or the whole page. group: the page's side group (0, or 1 mirrored).
 * reveal: { top, bottom } shows that edge in full, { full } the whole page.
 */
export function pageBox({ model, group = 0, body, full, size, reveal = null }) {
  const whole = { x: 0, y: 0, w: size.w, h: size.h };
  if (!model || full || reveal?.full || Math.abs(size.w - model.W) > 1.5 || Math.abs(size.h - model.H) > 1.5) return { ...whole, trimmed: false };
  let { x, y, w, h } = modelBox(model, group);
  let x1 = x + w, y1 = y + h;
  // The body extends the box, except at edges set by hand.
  const swap = model.twoside && group === 1;
  const own = (key) => !(model.fixed || []).includes(key);
  if (body) {
    if (own(swap ? 'r' : 'l')) x = Math.min(x, body.x - 2);
    if (own('t')) y = Math.min(y, body.y - 2);
    if (own(swap ? 'l' : 'r')) x1 = Math.max(x1, body.x + body.w + 2);
    if (own('b')) y1 = Math.max(y1, body.y + body.h + 2);
  }
  if (reveal?.top) y = 0;
  if (reveal?.bottom) y1 = size.h;
  x = Math.max(0, x); y = Math.max(0, y); x1 = Math.min(size.w, x1); y1 = Math.min(size.h, y1);
  const trimmed = x > 0.5 || y > 0.5 || x1 < size.w - 0.5 || y1 < size.h - 0.5;
  return { x, y, w: x1 - x, h: y1 - y, trimmed };
}

/**
 * A margin model after dragging one edge of a page's box to page coordinate v.
 * g: the page's side group; side: 'top' | 'bottom' | 'left' | 'right'.
 * Two-sided: a left or right edge of a group 1 page is group 0's other side,
 * so both stay the same size (mirrored on facing pages).
 * The edge is then set by hand (listed in `fixed`): it is where it was put on
 * every page, also into the body. Back at the page's automatic edge (autoAt,
 * within tol points) it is automatic again, with auto's margin. snaps: other
 * page coordinates the edge snaps to (the page's edge).
 */
export function dragEdge(model, g, side, v, { snaps = [], tol = 0, auto = null, autoAt = null } = {}) {
  const swap = model.twoside && g === 1;
  const key = side === 'top' ? 't' : side === 'bottom' ? 'b' : (side === 'left') !== swap ? 'l' : 'r';
  const next = { ...model, fixed: (model.fixed || []).filter((k) => k !== key) };
  if (auto && autoAt != null && Math.abs(v - autoAt) <= tol) {
    next[key] = auto[key];
    return next;
  }
  for (const s of snaps) if (Math.abs(v - s) <= tol) { v = s; break; }
  const minW = model.W * 0.2, minH = model.H * 0.2;
  if (side === 'top') next.t = clamp(v, 0, model.H - model.b - minH);
  else if (side === 'bottom') next.b = clamp(model.H - v, 0, model.H - model.t - minH);
  else {
    const other = key === 'l' ? 'r' : 'l';
    const want = side === 'left' ? v : model.W - v;
    next[key] = clamp(want, 0, model.W - model[other] - minW);
  }
  next[key] = round(next[key]);
  next.fixed = [...next.fixed, key].sort();
  return next;
}

export const SIDES = ['whole', 'align', 'auto', 'none'];

/**
 * The model shown, from the automatic one and what is saved for the PDF
 * (margins: { sides, fixed, W, H, t, b, l, r } or null): the sides as asked
 * ('whole' by default: only the top and bottom are trimmed; 'align'; 'auto';
 * 'none': nothing, the whole page),
 * then the edges set by hand in place of those (when they fit the page size).
 */
export function withMargins(auto, margins) {
  if (!auto) return auto;
  if (margins && !('sides' in margins)) margins = null; // a model saved in the earlier shape is not read
  const sides = margins && SIDES.includes(margins.sides) ? margins.sides : 'whole';
  const m = { ...auto, sides, fixed: [] };
  if (sides === 'none') return { ...m, t: 0, b: 0, l: 0, r: 0 };
  if (sides === 'whole') { m.l = 0; m.r = 0; }
  else if (sides === 'align') { m.l = (auto.align || {}).l || 0; m.r = (auto.align || {}).r || 0; }
  const fixed = margins && Array.isArray(margins.fixed) ? margins.fixed : [];
  if (fixed.length && Math.abs(margins.W - auto.W) < 1.5 && Math.abs(margins.H - auto.H) < 1.5) {
    m.fixed = [...fixed];
    for (const k of fixed) m[k] = margins[k];
  }
  return m;
}

/**
 * What a PDF is trimmed by: its own sides when saved, else the repository's
 * default trim (update21 §3: 'whole', 'auto' or 'none'). 'whole' adds nothing,
 * so a two-sided PDF is still aligned once by itself (shouldAutoAlign); the
 * edges set by hand before any sides were saved stay.
 */
export function marginsWithDefault(margins, trimDefault) {
  if (margins && 'sides' in margins && margins.sides) return margins;
  if (!SIDES.includes(trimDefault) || trimDefault === 'whole' || trimDefault === 'align') return margins;
  return { ...(margins || {}), sides: trimDefault, fixed: (margins && margins.fixed) || [] };
}

/** The choices of a repository's default trim (update21 §3), with their labels (translated where shown). */
export const TRIM_DEFAULT_OPTIONS = [['whole', 'Trim top and bottom'], ['auto', 'Trim all sides'], ['none', 'No trim']];

/** The three Trim buttons and the sides each sets ('none': the whole page). */
export const TRIM_KINDS = { 'top-bottom': 'whole', 'all-sides': 'auto', none: 'none' };
/** What a Trim button saves: 'top-bottom', 'all-sides' or 'none'; the edges set by hand go. */
export const trimCommand = (kind) => ({ sides: TRIM_KINDS[kind] || 'whole', fixed: [] });
/** The Trim button the margins are exactly (its sides, no edge set by hand; nothing saved: top and bottom), or null. */
export function trimKindOf(margins) {
  if (margins && Array.isArray(margins.fixed) && margins.fixed.length) return null;
  const sides = margins && margins.sides ? margins.sides : 'whole';
  return Object.keys(TRIM_KINDS).find((k) => TRIM_KINDS[k] === sides) || null;
}
/** Whether a PDF is trimmed at all (No trim: the whole page). */
export const trimmed = (margins) => !(margins && margins.sides === 'none');

/**
 * Whether a document is aligned by itself now (once): its layout is two-sided
 * and its sides were never set (no command, no side dragged, no Undo).
 */
export function shouldAutoAlign(result, margins) {
  if (!result || !result.model || !result.model.twoside || !result.groups) return false;
  return !(margins && 'sides' in margins && margins.sides);
}

/**
 * What is saved for a PDF after its model changed (a drag) or a command:
 * { sides, fixed, W, H, t, b, l, r }, or null when nothing is set (the sides
 * not decided and no edge set by hand). sides null: not decided yet.
 */
export function marginsRecord(model, sides) {
  const fixed = (model && model.fixed) || [];
  if (!fixed.length && !sides) return null;
  const r = { sides: sides || null, fixed: [...fixed] };
  if (fixed.length) Object.assign(r, { W: model.W, H: model.H, t: model.t, b: model.b, l: model.l, r: model.r });
  return r;
}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * Measure one page with pdf.js: render it small, read its ink and text.
 * createCanvas(w, h) gives a canvas (DOM or @napi-rs/canvas).
 */
export async function measurePage(page, createCanvas) {
  const [vx0, vy0, vx1, vy1] = page.view;
  const W = vx1 - vx0, H = vy1 - vy0;
  const rotated = (page.rotate || 0) % 360 !== 0;
  const k = Math.min(1, 700 / Math.max(W, H));
  const viewport = page.getViewport({ scale: k, rotation: 0 });
  const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const rows = inkRows(img.data, canvas.width, canvas.height);
  const content = await page.getTextContent();
  const items = [];
  const stamps = []; // text rotated 90° in a side margin: { x0, y0, x1, y1, str } (y down)
  for (const it of content.items) {
    if (!it.str || !it.str.trim()) continue;
    const [a, b, c, d, e, f] = it.transform;
    if (Math.abs(a) < Math.abs(b) * 0.2) {
      // Vertical text: up the page (b > 0) or down it; its glyphs stand to one side of the baseline.
      const size = Math.hypot(a, b) || 10;
      const up = b > 0;
      const x0 = e - vx0 - (up ? size : size * 0.3), x1 = e - vx0 + (up ? size * 0.3 : size);
      const y0 = H - (f - vy0) - (up ? it.width : 0) - 2, y1 = H - (f - vy0) + (up ? 0 : it.width) + 2;
      if (x1 < W * 0.2 || x0 > W * 0.8) stamps.push({ x0: x0 - 2, x1: x1 + 2, y0, y1, str: it.str });
      continue; // never a running head or foot
    }
    const h = it.height || Math.hypot(c, d) || 10;
    items.push({ str: it.str, x: e - vx0, y: H - (f - vy0) - h * 0.8, w: it.width, h, base: H - (f - vy0) });
  }
  let stamp = null, bareRows = null;
  if (stamps.length) {
    stamp = normalizeLine(stamps.map((s) => s.str).join(' '));
    bareRows = inkRows(img.data, canvas.width, canvas.height, stamps.map((s) => [s.x0, s.y0, s.x1, s.y1].map((v) => Math.round(v * k))));
  }
  return pageRecord({ W, H, rows, k, lines: textLines(items), rotated, stamp, bareRows });
}

// ---------------------------------------------------------------------------
// The analysis of a loaded document: the first pages at once, the rest in the
// background, cached per PDF (its URL names the version) in memory and in
// localStorage.

const FIRST = 8;
const memory = new Map(); // url -> { recs, result, done, listeners, running }
const STORE = 'webaitex:trim:';
const STORE_LIST = 'webaitex:trim-list';

function loadStored(url) {
  try { const v = localStorage.getItem(STORE + url); return v ? JSON.parse(v) : null; } catch { return null; }
}
function saveStored(url, recs) {
  try {
    const list = JSON.parse(localStorage.getItem(STORE_LIST) || '[]').filter((u) => u !== url);
    list.push(url);
    while (list.length > 24) localStorage.removeItem(STORE + list.shift());
    localStorage.setItem(STORE + url, JSON.stringify(recs));
    localStorage.setItem(STORE_LIST, JSON.stringify(list));
  } catch { /* full or unavailable: memory only */ }
}

/**
 * Follow a document's trim: onResult({ model, bodies, full }) now (cached)
 * or after the first pages, and again when the background analysis changes
 * it. Returns a function that stops following.
 */
export function followTrim(doc, url, onResult, createCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h })) {
  let e = memory.get(url);
  if (!e) {
    e = { recs: [], result: null, done: false, listeners: new Set(), running: false };
    const stored = loadStored(url);
    if (stored && stored.length === doc.numPages) { e.recs = stored; e.done = true; e.result = analyse(stored); }
    memory.set(url, e);
    if (memory.size > 12) memory.delete(memory.keys().next().value);
  }
  e.listeners.add(onResult);
  if (e.result) onResult(e.result);
  if (!e.done && !e.running) run(doc, url, e, createCanvas);
  return () => e.listeners.delete(onResult);
}

function same(a, b) {
  if (!a || !b) return a === b;
  if (!a.model !== !b.model) return false;
  if (a.model && ['t', 'b', 'l', 'r', 'W', 'H', 'twoside'].some((k) => a.model[k] !== b.model[k])) return false;
  if (a.model && JSON.stringify(a.model.align) !== JSON.stringify(b.model.align)) return false;
  if (JSON.stringify([a.groups, a.cuts]) !== JSON.stringify([b.groups, b.cuts])) return false;
  return a.bodies.length === b.bodies.length && a.bodies.every((x, i) => JSON.stringify(x) === JSON.stringify(b.bodies[i]));
}

async function run(doc, url, e, createCanvas) {
  e.running = true;
  const n = doc.numPages;
  const publish = () => {
    const res = analyse(e.recs);
    if (same(res, e.result)) return;
    e.result = res;
    for (const f of e.listeners) f(res);
  };
  try {
    for (let i = 1; i <= n; i += 1) {
      if (e.recs[i - 1]) continue;
      if (!e.listeners.size && i > FIRST) { e.running = false; return; } // nobody reads it: resume later
      const page = await doc.getPage(i);
      e.recs[i - 1] = await measurePage(page, createCanvas);
      if (i === Math.min(n, FIRST) || (i > FIRST && (i % 16 === 0 || i === n))) publish();
      if (i >= FIRST) await new Promise((r) => setTimeout(r, 0)); // the rest in the background
    }
    e.done = true;
    publish();
    saveStored(url, e.recs);
  } catch { /* the document was closed or replaced */ }
  e.running = false;
}
