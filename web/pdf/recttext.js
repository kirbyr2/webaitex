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
  // Lines by baseline, then left to right.
  picked.sort((a, b) => (Math.abs(a.base - b.base) > tol(a, b) ? a.base - b.base : a.x - b.x || a.order - b.order));
  let out = '';
  let prev = null;
  for (const r of picked) {
    if (prev) {
      if (Math.abs(r.base - prev.base) > tol(r, prev)) out += '\n';
      else if (r.x - prev.end > 0.12 * Math.min(r.h, prev.h) && !/\s$/.test(out) && !/^\s/.test(r.text)) out += ' ';
    }
    out += r.text;
    prev = r;
  }
  return out.split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim()).filter((l, i, a) => l || (i > 0 && i < a.length - 1)).join('\n').trim();
}
