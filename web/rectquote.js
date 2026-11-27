// The quotation of a rectangle Note in a rendered preview (HTML frame,
// Markdown): the characters whose rendered boxes lie inside the rectangle, on
// each visual line, in reading order. Characters of one block run together
// (a line wrap inside a word adds nothing, a wrap at a space adds a space);
// a new block starts a new line. `rect` is in client coordinates of `root`'s
// window; `skip(el)` excludes elements (markers, previews, hidden math).

/** Returns { text, first, last } (first / last: { node, offset } of the quoted characters). */
export function quoteInRect(root, rect, skip = () => false) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const inside = (b) => { const cx = b.left + b.width / 2; const cy = b.top + b.height / 2; return cx >= rect.x && cx <= rect.x + rect.w && cy >= rect.y && cy <= rect.y + rect.h; };
  const hits = (b) => b.right > rect.x && b.left < rect.x + rect.w && b.bottom > rect.y && b.top < rect.y + rect.h;
  const blockOf = (n) => { for (let p = n.parentElement; p && p !== root; p = p.parentElement) { const d = win.getComputedStyle(p).display; if (!d.startsWith('inline')) return p; } return root; };
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const r = doc.createRange();
  let out = '';
  let first = null;
  let prev = null; // { node, index, block }
  let gapSpace = false;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || skip(el)) continue;
    const eb = el.getBoundingClientRect();
    if (!hits(eb) && el.getClientRects().length <= 1) { if (prev) gapSpace = true; continue; }
    const v = n.nodeValue;
    for (let i = 0; i < v.length; i += 1) {
      const ch = v[i];
      r.setStart(n, i); r.setEnd(n, i + 1);
      const rects = r.getClientRects();
      const b = rects[0];
      if (!b || !inside(b)) { if (prev) gapSpace = gapSpace || /\s/.test(ch) || (b && !inside(b)); continue; }
      if (/\s/.test(ch)) { if (prev) gapSpace = true; continue; }
      const block = blockOf(n);
      if (prev) {
        if (prev.block !== block) out += '\n';
        else if (gapSpace && (prev.node !== n || prev.index !== i - 1) && /\s/.test(between(prev, n, i))) out += ' ';
      }
      if (!first) first = { node: n, offset: i };
      out += ch;
      prev = { node: n, index: i, block };
      gapSpace = false;
    }
  }
  return { text: out.trim(), first, last: prev ? { node: prev.node, offset: prev.index } : null };
}

// The source characters between two positions (to tell a space from a line wrap of one word).
function between(prev, node, i) {
  if (prev.node === node) return node.nodeValue.slice(prev.index + 1, i);
  return `${prev.node.nodeValue.slice(prev.index + 1)}${node.nodeValue.slice(0, i)}` || ' ';
}
