// Finding a passage again in another row of signs (update46, item 7): an
// agent's quotation in the PDF, or a marked place in the file after a change.
// What stands around it decides: the signs before and after are aligned with
// every place there, and a place counts only when it fits clearly better than
// every other one, and than the passage not being there at all. A wrong place
// is never given; rather none.
const MATCH = 2;
const MISS = -3;
const GAP = -2;
const JUMP = -14; // over any number of signs: a page's head and foot, a footnote, a macro that isn't known

/**
 * For the ends wanted (`rows`, lengths of a beginning of W): how well W's
 * signs up to there fit what stands in P before each position. Returns a Map
 * of row → Int16Array (P.length + 1), 0 where nothing fits.
 */
export function fits(W, P, rows) {
  const n = W.length;
  const m = P.length;
  const want = new Set(rows);
  const last = Math.max(0, ...rows);
  const out = new Map();
  let prev = new Int16Array(m + 1);
  let cur = new Int16Array(m + 1);
  const col = new Int16Array(m + 1); // the best so far of each column
  const codes = new Uint16Array(m);
  for (let j = 0; j < m; j += 1) codes[j] = P.charCodeAt(j);
  if (want.has(0)) out.set(0, prev.slice());
  for (let i = 1; i <= Math.min(n, last); i += 1) {
    const c = W.charCodeAt(i - 1);
    let best = 0; // the best so far of this row
    cur[0] = 0;
    for (let j = 1; j <= m; j += 1) {
      let v = prev[j - 1] + (codes[j - 1] === c ? MATCH : MISS);
      const up = prev[j] + GAP; if (up > v) v = up;
      const left = cur[j - 1] + GAP; if (left > v) v = left;
      const over = best + JUMP; if (over > v) v = over;
      const down = col[j] + JUMP; if (down > v) v = down;
      if (v < 0) v = 0;
      cur[j] = v;
      if (v > best) best = v;
    }
    for (let j = 0; j <= m; j += 1) if (prev[j] > col[j]) col[j] = prev[j];
    if (want.has(i)) out.set(i, cur.slice());
    [prev, cur] = [cur, prev];
  }
  return out;
}

const reversed = (s) => { let r = ''; for (let i = s.length - 1; i >= 0; i -= 1) r += s[i]; return r; };

/** The same for what stands after: rows are lengths of a beginning of W, as in fits(); position j: before P[j]. */
export function fitsAfter(W, P, rows) {
  const r = fits(reversed(W), reversed(P), rows.map((i) => W.length - i));
  return new Map(rows.map((i) => [i, r.get(W.length - i).reverse()]));
}

/**
 * The passage itself, W[a..b), on from where its beginning may stand
 * (`start`: what each position before it is worth): for each position its end
 * may stand, { score, from, hits } (from: where it began there, hits: how many
 * of its signs are the same). breaks: positions where a page ends.
 */
function through(W, a, b, P, start, breaks, gap = GAP) {
  const m = P.length;
  let prev = { v: Int32Array.from(start), from: Int32Array.from({ length: m + 1 }, (_, j) => j), hits: new Int32Array(m + 1) };
  for (let i = a; i < b; i += 1) {
    const cur = { v: new Int32Array(m + 1).fill(-1e6), from: new Int32Array(m + 1), hits: new Int32Array(m + 1) };
    const c = W[i];
    let k = 0;
    let page = -1; // the best end in the page before, for a passage that goes on in the next
    for (let j = 0; j <= m; j += 1) {
      let v = prev.v[j] + gap;
      let from = prev.from[j];
      let hits = prev.hits[j];
      if (j) {
        const same = P[j - 1] === c;
        const d = prev.v[j - 1] + (same ? MATCH : MISS);
        if (d > v || (d === v && same)) { v = d; from = prev.from[j - 1]; hits = prev.hits[j - 1] + (same ? 1 : 0); }
        const l = cur.v[j - 1] + gap;
        if (l > v) { v = l; from = cur.from[j - 1]; hits = cur.hits[j - 1]; }
      }
      while (k < breaks.length && breaks[k] <= j) {
        // From the last lines of a page to the first ones of the next, past foot and head.
        page = -1;
        for (let q = Math.max(0, breaks[k] - 400); q <= breaks[k]; q += 1) if (cur.hits[q] && (page < 0 || cur.v[q] > cur.v[page])) page = q;
        k += 1;
      }
      if (page >= 0 && page < j && j - breaks[k - 1] < 300 && cur.v[page] - 6 > v) { v = cur.v[page] - 6; from = cur.from[page]; hits = cur.hits[page]; }
      cur.v[j] = v; cur.from[j] = from; cur.hits[j] = hits;
    }
    prev = cur;
  }
  return prev;
}

/** Which signs of P[p..q) are the passage's: [[sign of the passage, position in P], …]. */
export function pairs(core, P, p, q, breaks = []) {
  const n = core.length;
  const m = q - p;
  const w = m + 1;
  const v = new Int32Array((n + 1) * w);
  const how = new Uint8Array((n + 1) * w); // 1 both, 2 up, 3 left, 4 over a page's end
  const from = new Map();
  for (let j = 1; j <= m; j += 1) { v[j] = -j * 2; how[j] = 3; }
  for (let i = 1; i <= n; i += 1) {
    v[i * w] = -i * 2; how[i * w] = 2;
    for (let j = 1; j <= m; j += 1) {
      const at = i * w + j;
      let best = v[at - w - 1] + (core[i - 1] === P[p + j - 1] ? MATCH : MISS);
      let h = 1;
      if (v[at - w] + GAP > best) { best = v[at - w] + GAP; h = 2; }
      if (v[at - 1] + GAP > best) { best = v[at - 1] + GAP; h = 3; }
      for (const br of breaks) {
        if (br <= p || br >= p + j || p + j - br >= 300) continue;
        let k = -1;
        for (let z = 1; z <= br - p; z += 1) if (k < 0 || v[i * w + z] > v[i * w + k]) k = z;
        if (k > 0 && v[i * w + k] - 6 > best) { best = v[i * w + k] - 6; h = 4; from.set(at, k); }
      }
      v[at] = best; how[at] = h;
    }
  }
  const out = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const at = i * w + j;
    const h = how[at];
    if (h === 1) { if (core[i - 1] === P[p + j - 1]) out.push([i - 1, p + j - 1]); i -= 1; j -= 1; } else if (h === 2) i -= 1;
    else if (h === 4) j = from.get(at);
    else j -= 1;
  }
  return out.reverse();
}

/** What has to fit around a place, at least, of a context of `length` signs. */
const needed = (length) => Math.min(24, Math.round(length * MATCH * 0.5));
const CLEAR = 4;

/**
 * Where W[a..b) stands in P: { from, to, hits } or null where it isn't, or
 * isn't clear. others: other passages of W with the same signs ([[a, b], …]);
 * a place that fits one of them better is that one's.
 *   share   how much of the passage has to be there
 *   edges   it may begin and end only where the signs around it do (a formula
 *           taken as a whole: what is in it is compared loosely)
 */
export function findPassage(W, a, b, P, { others = [], breaks = [], share = 0.85, edges = false } = {}) {
  if (b <= a || !P.length) return null;
  const before = fits(W.slice(0, a), P, [a]).get(a);
  const after = fitsAfter(W.slice(b), P, [0]).get(0);
  const len = b - a;
  let start = before;
  let ends = null;
  if (edges) {
    // Three signs on each side have to be the same (or the text begins or ends there).
    const l = W.slice(Math.max(0, a - 3), a);
    const r = W.slice(b, b + 3);
    start = new Int32Array(P.length + 1).fill(-1e5);
    ends = new Uint8Array(P.length + 1);
    for (let j = 0; j <= P.length; j += 1) {
      if (l ? j >= l.length && P.startsWith(l, j - l.length) : j === 0) start[j] = before[j];
      if (r ? P.startsWith(r, j) : j === P.length) ends[j] = 1;
    }
  }
  const t = through(W, a, b, P, start, breaks, edges ? -1 : GAP);
  const ok = (j) => {
    if (ends && !ends[j]) return false;
    if (t.v[j] < -5e4 || j <= t.from[j]) return false;
    if (t.hits[j] < Math.ceil(len * share)) return false;
    return edges || W[b - 1] === P[j - 1];
  };
  let best = -1;
  for (let j = 1; j <= P.length; j += 1) if (ok(j) && (best < 0 || t.v[j] + after[j] > t.v[best] + after[best])) best = j;
  if (best < 0) return null;
  const from = t.from[best];
  const score = t.v[best] + after[best];
  if (before[from] + after[best] < needed(a + W.length - b)) return null;
  // Clearly better than any other place …
  for (let j = 1; j <= P.length; j += 1) if ((j <= from || t.from[j] >= best) && ok(j) && t.v[j] + after[j] > score - CLEAR) return null;
  // … than its not being there: what stands before it, followed at once by what stands after …
  let gone = 0;
  for (let j = 0; j <= P.length; j += 1) if (before[j] + after[j] > gone) gone = before[j] + after[j];
  if (score < gone - Math.min(-JUMP, len * 2) + CLEAR && score <= gone) return null;
  // … and than another passage with the same signs being there.
  if (others.length) {
    const own = t.v[best] - before[from];
    const fa = fits(W, P, others.map(([x]) => x));
    const fb = fitsAfter(W, P, others.map(([, y]) => y));
    for (const [x, y] of others) if (fa.get(x)[from] + own + fb.get(y)[best] > score - 2) return null;
  }
  return { from, to: best, hits: t.hits[best], score, around: before[from] + after[best] };
}
