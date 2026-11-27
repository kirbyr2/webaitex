// The rectangle rule shared by standalone PDFs and DjVu: only the characters
// whose centres lie inside the box, in reading order. A text item (a pdf.js
// run or a DjVu word zone) is divided evenly among its characters.

/**
 * items: [{ str, x, y, w, h, base? }] with a top-left origin, in the same
 * units as rect. Returns the text with lines joined by "\n".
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
    const cw = it.w / chars.length;
    let run = null;
    chars.forEach((ch, i) => {
      const cx = it.x + cw * (i + 0.5);
      if (cx < rect.x || cx > x1) { run = null; return; }
      if (!run) { run = { text: '', x: it.x + cw * i, end: 0, base: it.base ?? it.y + it.h, h: it.h, order }; picked.push(run); }
      run.text += ch;
      run.end = it.x + cw * (i + 1);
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
