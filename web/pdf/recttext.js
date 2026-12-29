// The rectangle rule shared by PDFs and DjVu: only the characters whose
// centres lie inside the box, in reading order. When an item carries the
// measured boxes of its characters (`chars`, from the rendered text layer)
// those are used; otherwise the item (a pdf.js run or a DjVu word zone) is
// divided evenly among its characters, an estimate.

/**
 * items: [{ str, x, y, w, h, base?, chars? }] with a top-left origin, in the
 * same units as rect; chars: [{ x, w }] per character of str (measured).
 * Returns the text with lines joined by "\n".
 */
export function textInBoxes(items, rect) {
  const x1 = rect.x + rect.w;
  const y1 = rect.y + rect.h;
  const picked = [];
  items.forEach((it, order) => {
    if (!it.str || it.w <= 0) return;
    const cy = it.y + it.h / 2;
    if (cy < rect.y || cy > y1 || it.x > x1 || it.x + it.w < rect.x) return;
    const chars = Array.from(it.str);
    const measured = Array.isArray(it.chars) && it.chars.length === chars.length ? it.chars : null;
    const cw = it.w / chars.length;
    const box = (i) => (measured ? measured[i] : { x: it.x + cw * i, w: cw });
    let run = null;
    chars.forEach((ch, i) => {
      const b = box(i);
      const cx = b.x + b.w / 2;
      if (cx < rect.x || cx > x1) { run = null; return; }
      if (!run) { run = { text: '', x: b.x, end: 0, base: it.base ?? it.y + it.h, h: it.h, order }; picked.push(run); }
      run.text += ch;
      run.end = b.x + b.w;
    });
  });
  if (!picked.length) return '';
  const tol = (a, b) => Math.max(2, 0.45 * Math.min(a.h, b.h));
  // Lines by baseline (the larger letters first; a superscript or subscript
  // belongs to the line it stands beside), then left to right.
  const lines = [];
  for (const r of [...picked].sort((a, b) => b.h - a.h || a.order - b.order)) {
    const cy = r.base - r.h / 2;
    const near = lines.filter((l) => Math.abs(l.base - r.base) <= tol(l, r) || (r.h < 0.85 * l.h && cy < l.base && cy > l.base - l.h));
    r.line = near.sort((k, l) => Math.abs(k.base - k.h / 2 - cy) - Math.abs(l.base - l.h / 2 - cy))[0];
    if (!r.line) { r.line = { base: r.base, h: r.h }; lines.push(r.line); }
  }
  picked.sort((a, b) => (a.line !== b.line ? a.line.base - b.line.base : a.x - b.x || a.order - b.order));
  let out = '';
  let prev = null;
  for (const r of picked) {
    if (prev) {
      if (r.line !== prev.line) out += '\n';
      else if (r.x - prev.end > 0.12 * Math.min(r.h, prev.h) && !/\s$/.test(out) && !/^\s/.test(r.text)) out += ' ';
    }
    out += r.text;
    prev = r;
  }
  return out.split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim()).filter((l, i, a) => l || (i > 0 && i < a.length - 1)).join('\n').trim();
}

/**
 * The text line at item `i` across its column, for a point Note's screenshot:
 * { x, y, w, h } in PDF points (top-left origin). boxes: itemBox()es of the
 * page's text items. The line: the items on the same baseline, joined while
 * the gaps between them are word spaces. Its column: the left and right edges
 * most lines nearby share (the 10th and 90th percentiles), so a short last line
 * still shows the column's width and a heading across two columns doesn't widen it.
 */
export function lineAcrossColumn(boxes, i) {
  const b0 = boxes[i];
  if (!b0) return null;
  const sameLine = (b, ref) => Math.abs(b.base - ref.base) <= ref.h * 0.4;
  const lineOf = (k) => {
    const ref = boxes[k];
    const items = boxes.filter((b) => b && b.w > 0 && sameLine(b, ref)).sort((p, q) => p.x - q.x);
    let at = items.indexOf(ref);
    if (at < 0) { items.push(ref); items.sort((p, q) => p.x - q.x); at = items.indexOf(ref); }
    const gapMax = Math.max(2 * ref.h, 12);
    let lo = at; let hi = at;
    while (lo > 0 && items[lo].x - (items[lo - 1].x + items[lo - 1].w) <= gapMax) lo -= 1;
    while (hi < items.length - 1 && items[hi + 1].x - (items[hi].x + items[hi].w) <= gapMax) hi += 1;
    const part = items.slice(lo, hi + 1);
    const top = Math.min(...part.map((b) => b.y));
    return { x0: part[0].x, x1: Math.max(...part.map((b) => b.x + b.w)), top, bottom: Math.max(...part.map((b) => b.y + b.h)), base: ref.base };
  };
  const line = lineOf(i);
  // Lines within a dozen lines above and below that overlap this one horizontally.
  const seen = new Set();
  const lines = [];
  boxes.forEach((b, k) => {
    if (!b || !(b.w > 0) || Math.abs(b.base - line.base) > 12 * b0.h) return;
    if (b.x > line.x1 || b.x + b.w < line.x0) return;
    const key = Math.round(b.base);
    if (seen.has(key)) return;
    seen.add(key);
    const l = lineOf(k);
    if (l.x0 <= line.x1 && l.x1 >= line.x0) lines.push(l);
  });
  const pct = (xs, p) => { const v = [...xs].sort((a, c) => a - c); return v[Math.min(v.length - 1, Math.max(0, Math.round((v.length - 1) * p)))]; };
  const x0 = Math.min(line.x0, lines.length ? pct(lines.map((l) => l.x0), 0.1) : line.x0);
  const x1 = Math.max(line.x1, lines.length ? pct(lines.map((l) => l.x1), 0.9) : line.x1);
  return { x: x0, y: line.top, w: x1 - x0, h: line.bottom - line.top };
}
