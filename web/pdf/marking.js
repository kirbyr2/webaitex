// The places an agent's reply talks about, found in the PDF (update46, item
// 7): the server gives the words with what stands around them in the source
// (server/markplaces.js); here they are found among the signs of the pages,
// and where to underline them. Pure but for the pages' signs (glyphs.js).
import { findPassage, pairs } from '../../shared/align.js';

const GRAM = 7;
const BIG = /[∫∮∑∏∐√⋀⋁⋂⋃⨀⨁⨂⨄⨆]/;

/** The pages that share the most with the surroundings of a place, best first. */
function likely(near, texts) {
  const grams = new Set();
  for (let i = 0; i + GRAM <= near.length; i += 1) grams.add(near.slice(i, i + GRAM));
  const score = texts.map((t, k) => {
    const seen = new Set();
    for (let i = 0; i + GRAM <= t.length; i += 1) { const g = t.slice(i, i + GRAM); if (grams.has(g)) seen.add(g); }
    return { k, n: seen.size };
  }).filter((x) => x.n >= Math.min(6, Math.max(1, grams.size / 8)));
  return score.sort((a, b) => b.n - a.n);
}

/** Neighboring pages together: [[1, 3], [7, 8]] for 1 2 3 7 8. */
function runs(pages) {
  const out = [];
  for (const p of [...new Set(pages)].sort((a, b) => a - b)) { const l = out[out.length - 1]; if (l && p <= l[1] + 1) l[1] = p; else out.push([p, p]); }
  return out;
}

const LETTER = /[A-Za-z]/;
const LIGATURE = /f[fijlkbht]|[TtCcSs][th]|t[tiz]/;
/** Are these the same words? Signs a font doesn't name may be missing, and a macro may have written more; but no word is another one. */
function sameWords(core, P, { from, to }, breaks) {
  let i = 0;
  let j = from;
  for (const [x, y] of [...pairs(core, P, from, to, breaks), [core.length, to]]) {
    const lost = core.slice(i, x);
    const over = breaks.some((b) => b > j && b <= y) ? '' : P.slice(j, y);
    const letters = [...lost].filter((c) => LETTER.test(c)).length;
    if (letters && !LIGATURE.test(core.slice(Math.max(0, i - 1), x + 1)) && (letters > 1 || LETTER.test(over))) return false;
    i = x + 1;
    j = y + 1;
  }
  return true;
}

/** The words, or the formula they are a part of, in a text made of pages. */
function search(place, P, breaks) {
  const { near, a, b, others, whole } = place;
  // Words of the text may differ by a sign or two (a ligature a font doesn't name); a formula's have to be there as they are.
  let exact = findPassage(near, a, b, P, { others, breaks, share: whole ? 1 : 0.85 });
  if (exact && !whole && !sameWords(near.slice(a, b), P, exact, breaks)) exact = null;
  // (between the rows of a displayed formula stand their numbers)
  const rows = (place.displays || []).flatMap((d) => d.rows).filter((r) => r > a && r < b).length;
  if (exact && (!whole || exact.to - exact.from <= (b - a) + 2 + rows * 7 || breaks.some((x) => x > exact.from && x < exact.to))) return { ...exact, a, b };
  if (!whole) return exact && { ...exact, a, b };
  const all = findPassage(near, whole[0], whole[1], P, { breaks, share: 0.4, edges: true });
  return all && { ...all, a: whole[0], b: whole[1], loose: true };
}

/**
 * Where a place is: [{ rows: [{ page, x, y, w, top, bottom }], lines }], one
 * for each passage to underline (a slide's steps have one each), or null when
 * it isn't there or isn't clear.
 *   read(page)  its signs (pageGlyphs)
 */
export async function locate(place, count, read, slides = null) {
  if (place.elsewhere || place.missing) return null;
  const hints = (place.pages || []).filter((p) => p >= 1 && p <= count);
  const tried = new Set();
  const inPages = slides ? (pages) => inSlides(place, slides, pages, read) : (pages) => inRuns(place, runs(pages), read);
  if (hints.length) {
    const wide = [...new Set(hints.flatMap((p) => (slides ? [p] : [p - 1, p, p + 1])))].filter((p) => p >= 1 && p <= count);
    for (const p of wide) tried.add(p);
    const r = await inPages(wide);
    if (r) return r;
  }
  // Not where SyncTeX says (the PDF is older than the source, or there is no SyncTeX): all pages.
  const texts = [];
  for (let p = 1; p <= count; p += 1) texts.push((await read(p)).c);
  const best = likely(place.near, texts).slice(0, slides ? 40 : 4).map((x) => x.k + 1);
  if (!best.length || best.every((p) => tried.has(p)) && !slides) return null;
  return inPages(slides ? best : best.flatMap((p) => [p - 1, p, p + 1]).filter((p) => p >= 1 && p <= count));
}

async function inRuns(place, list, read) {
  let best = null;
  let second = -Infinity;
  for (const [from, to] of list) {
    const pages = [];
    for (let p = from; p <= to; p += 1) pages.push({ num: p, ...(await read(p)) });
    const starts = [];
    let P = '';
    for (const p of pages) { starts.push(P.length); P += p.c; }
    const r = search(place, P, starts.slice(1));
    if (!r) continue;
    if (!best || r.score > best.r.score) { second = Math.max(second, best ? best.r.score : -Infinity); best = { r, pages, starts, P }; } else second = Math.max(second, r.score);
  }
  if (!best || second > best.r.score - 4) return null;
  return [underline(place, best.r, best)];
}

/** A presentation: each page by itself; the steps of one slide all count, different slides have to be told apart. */
async function inSlides(place, slides, pages, read) {
  const groups = [];
  for (const [from, to] of slides) if (pages.some((p) => p >= from && p <= to)) groups.push([from, to]);
  let best = null;
  let second = -Infinity;
  for (const [from, to] of groups) {
    const found = [];
    for (let num = from; num <= to; num += 1) {
      const page = { num, ...(await read(num)) };
      const r = search(place, page.c, []);
      if (r) found.push({ r, pages: [page], starts: [0], P: page.c });
    }
    if (!found.length) continue;
    const score = Math.max(...found.map((f) => f.r.score));
    if (!best || score > best.score) { second = Math.max(second, best ? best.score : -Infinity); best = { score, found }; } else second = Math.max(second, score);
  }
  if (!best || second > best.score - 4) return null;
  return best.found.map((f) => underline(place, f.r, f));
}

/** The lines to draw below what was found, row by row. */
function underline(place, r, { pages, starts, P }) {
  const own = new Map(pairs(place.near.slice(r.a, r.b), P, r.from, r.to, starts.slice(1)).map(([i, j]) => [j, r.a + i]));
  const pageAt = (j) => { let k = 0; while (k + 1 < starts.length && starts[k + 1] <= j) k += 1; return k; };
  const at = (j) => { const k = pageAt(j); const p = pages[k]; const i = j - starts[k]; return { c: p.c[i], page: p.num, x: p.x[i], y: p.y[i], w: p.w[i], size: p.size[i] }; };
  let list = [];
  if (r.loose) {
    // The whole formula, without its number.
    let { from, to } = r;
    const number = /\([^()]{1,8}\)$/.exec(P.slice(from, to));
    if (number && ![...own.keys()].some((j) => j >= to - number[0].length)) to -= number[0].length;
    const before = /^\([^()]{1,8}\)/.exec(P.slice(from, to));
    if (before && ![...own.keys()].some((j) => j < from + before[0].length)) from += before[0].length;
    for (let j = from; j < to; j += 1) list.push(j);
    // (the numbers of its other rows: far from the row, and not in the source)
    for (let j = 1; j < list.length; j += 1) {
      const n = own.has(list[j]) ? null : /^\([^()]{1,8}\)/.exec(P.slice(list[j], to));
      const p = n && at(list[j - 1]); const q = n && at(list[j]);
      if (n && (q.x - p.x - p.w > q.size * 2 || q.page !== p.page)) list.splice(j, n[0].length);
    }
  } else list = [...own.keys()].sort((x, y) => x - y);
  const signs = list.map((j) => ({ ...at(j), sign: own.get(j) ?? null }));
  const main = Math.max(...signs.map((s) => s.size));
  const rows = [];
  let row = null;
  let key = null;
  for (const s of signs) {
    // Within a displayed formula its own rows count; in the text, a line ends where the next one begins further down at the left.
    const d = s.sign == null ? undefined : (place.displays || []).find((f) => s.sign >= f.a && s.sign < f.b);
    const k = d ? `${d.a}:${d.rows.filter((x) => x <= s.sign).length}` : s.sign == null ? key : null;
    const down = row && s.y - row.base;
    const next = !row || row.page !== s.page || (k != null || key != null ? k !== key : (down > main * 0.9 && (s.x < row.x0 - main || (s.x < row.x0 + main * 3 && row.x1 - s.x > main * 6))) || down < -main * 2);
    if (next) { row = { page: s.page, x0: s.x, x1: s.x + s.w, base: s.y, top: Infinity, low: -Infinity, set: s.size >= main * 0.9 }; rows.push(row); }
    if (!row.set && s.size >= main * 0.9) { row.base = s.y; row.set = true; }
    key = k;
    row.x0 = Math.min(row.x0, s.x); row.x1 = Math.max(row.x1, s.x + s.w);
    // (a big operator hangs below the height it is set at)
    row.top = Math.min(row.top, s.y - s.size * (BIG.test(s.c) ? 0 : 0.78));
    row.low = Math.max(row.low, s.y + s.size * 0.24);
  }
  return { size: main, rows: rows.map((q) => ({ page: q.page, x: q.x0, w: Math.max(2, q.x1 - q.x0), y: q.low + main * 0.06, top: q.top, bottom: q.low + main * 0.14 })) };
}

/**
 * Beside which margin of its page a passage's bubble stands: 'right', or
 * 'left' for the left one of two columns; and where the page's text ends
 * there: { side, x }.
 */
export function besideText(page, row) {
  const { x, y, w, size } = page;
  let left = Infinity; let right = -Infinity;
  const mid = page.view.w / 2;
  const rows = new Map(); // (by half a line) which of them have signs at the middle of the page, and on both sides
  for (let i = 0; i < x.length; i += 1) {
    if (y[i] < page.view.h * 0.06 || y[i] > page.view.h * 0.95) continue; // the head and the foot
    left = Math.min(left, x[i]); right = Math.max(right, x[i] + w[i]);
    const k = Math.round(y[i] / 6);
    const r = rows.get(k) || {};
    if (x[i] < mid + size[i] * 0.3 && x[i] + w[i] > mid - size[i] * 0.3) r.mid = true;
    if (x[i] + w[i] < mid) r.l = true;
    if (x[i] > mid) r.r = true;
    rows.set(k, r);
  }
  if (!(right > left)) return { side: 'right', x: page.view.w };
  const both = [...rows.values()].filter((r) => r.l && r.r);
  const two = both.length > 8 && both.filter((r) => !r.mid).length > both.length * 0.7;
  return two && row.x + row.w / 2 < mid ? { side: 'left', x: left } : { side: 'right', x: right };
}
