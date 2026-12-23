// Reversible text changes for the undo history (undostore.js). A change is a
// sorted list of hunks [pos, del, ins] in the text it applies to: at pos, the
// text `del` becomes `ins`. With both sides stored it runs either way.

/** Line diff of the differing middle; more than MAX_D edits: one hunk. */
const MAX_D = 1200;

const splitKeep = (s) => { const out = s.split('\n'); return out.map((l, i) => (i < out.length - 1 ? `${l}\n` : l)); };

/** One hunk without what both ends share. */
export function trimmed(pos, del, ins) {
  let s = 0;
  const n = Math.min(del.length, ins.length);
  while (s < n && del.charCodeAt(s) === ins.charCodeAt(s)) s += 1;
  let e = 0;
  while (e < n - s && del.charCodeAt(del.length - 1 - e) === ins.charCodeAt(ins.length - 1 - e)) e += 1;
  return [pos + s, del.slice(s, del.length - e), ins.slice(s, ins.length - e)];
}

/** The changes that turn a into b, by lines, each reduced to what differs in it. */
export function textDiff(a, b) {
  if (a === b) return [];
  const [pos, del, ins] = trimmed(0, a, b);
  // One line on either side: nothing to divide.
  if (!del.includes('\n') || !ins.includes('\n')) return [[pos, del, ins]];
  // Whole lines around the middle, so that equal lines inside match.
  const start = pos ? a.lastIndexOf('\n', pos - 1) + 1 : 0;
  const endA = a.indexOf('\n', pos + del.length);
  const tail = endA < 0 ? a.length : endA + 1;
  const endB = tail + (b.length - a.length);
  const A = splitKeep(a.slice(start, tail));
  const B = splitKeep(b.slice(start, endB));
  const n = A.length;
  const m = B.length;
  const trace = [];
  const max = Math.min(MAX_D, n + m);
  let v = new Map([[1, 0]]);
  let found = -1;
  for (let d = 0; d <= max && found < 0; d += 1) {
    const next = new Map();
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1)) ? v.get(k + 1) ?? 0 : (v.get(k - 1) ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && A[x] === B[y]) { x += 1; y += 1; }
      next.set(k, x);
      if (x >= n && y >= m) { found = d; break; }
    }
    trace.push(v);
    v = next;
  }
  if (found < 0) return [[pos, del, ins]];
  // Back along the path: the pairs of equal lines.
  const same = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d -= 1) {
    const pv = trace[d];
    const k = x - y;
    const pk = k === -d || (k !== d && (pv.get(k - 1) ?? -1) < (pv.get(k + 1) ?? -1)) ? k + 1 : k - 1;
    const px = pv.get(pk) ?? 0;
    const py = px - pk;
    while (x > px && y > py && x > 0 && y > 0 && A[x - 1] === B[y - 1]) { x -= 1; y -= 1; same.push([x, y]); }
    x = px; y = py;
  }
  while (x > 0 && y > 0) { x -= 1; y -= 1; same.push([x, y]); }
  same.reverse();
  same.push([n, m]);
  const out = [];
  let i = 0;
  let j = 0;
  let at = start;
  for (const [si, sj] of same) {
    if (si > i || sj > j) {
      const d = A.slice(i, si).join('');
      const h = trimmed(at, d, B.slice(j, sj).join(''));
      if (h[1] || h[2]) out.push(h);
      at += d.length;
    }
    if (si < n) at += A[si].length;
    i = si + 1;
    j = sj + 1;
  }
  return out;
}

/** Apply hunks; null when the text isn't the one they were made for. */
export function applyHunks(text, hunks) {
  const out = [];
  let at = 0;
  for (const [pos, del, ins] of hunks) {
    if (pos < at || !text.startsWith(del, pos)) return null;
    out.push(text.slice(at, pos), ins);
    at = pos + del.length;
  }
  out.push(text.slice(at));
  return out.join('');
}

export function invertHunks(hunks) {
  let shift = 0;
  return hunks.map(([pos, del, ins]) => { const h = [pos + shift, ins, del]; shift += ins.length - del.length; return h; });
}

/** Two changes of one text meet (or touch): they can't both be kept safely. */
export function hunksMeet(a, b) {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const [p, d] = a[i];
    const [q, e] = b[j];
    if (p <= q + e.length && q <= p + d.length) return true;
    if (p < q) i += 1; else j += 1;
  }
  return false;
}

/** Hunks moved past another change of the same text (which doesn't meet them). */
export function mapHunks(hunks, over) {
  let j = 0;
  let shift = 0;
  return hunks.map(([pos, del, ins]) => {
    while (j < over.length && over[j][0] < pos) { shift += over[j][2].length - over[j][1].length; j += 1; }
    return [pos + shift, del, ins];
  });
}

/**
 * Steps made one after another from a text, moved onto the same text changed
 * by `over`. null: some step meets that change.
 */
export function rebaseSteps(steps, over) {
  let other = over;
  const out = [];
  for (const s of steps) {
    if (hunksMeet(s, other)) return null;
    out.push(mapHunks(s, other));
    other = mapHunks(other, s);
  }
  return out;
}
