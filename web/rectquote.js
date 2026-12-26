// The quotation of a rectangle Note in a rendered preview (HTML frame,
// Markdown): the characters whose rendered boxes lie inside the rectangle, on
// each visual line, in reading order. Characters of one block run together
// (a line wrap inside a word adds nothing, a wrap at a space adds a space);
// a new block starts a new line. `rect` is in client coordinates of `root`'s
// window; `skip(el)` excludes elements (markers, previews, hidden math).

/**
 * Returns { text, first, last, runs }: first / last: { node, offset } of the
 * quoted characters; runs: [{ node, from, to }], the pieces of text nodes they
 * make up (white space between two of them included).
 */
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
  const runs = [];
  let run = null; // the piece being read, until a character of its node outside the box
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || skip(el)) continue;
    const eb = el.getBoundingClientRect();
    if (!hits(eb) && el.getClientRects().length <= 1) { if (prev) gapSpace = true; continue; }
    const v = n.nodeValue;
    run = null;
    for (let i = 0; i < v.length; i += 1) {
      const ch = v[i];
      r.setStart(n, i); r.setEnd(n, i + 1);
      const rects = r.getClientRects();
      const b = rects[0];
      if (run && b && !inside(b) && !/\s/.test(ch)) run = null;
      if (!b || !inside(b)) { if (prev) gapSpace = gapSpace || /\s/.test(ch) || (b && !inside(b)); continue; }
      if (/\s/.test(ch)) { if (prev) gapSpace = true; continue; }
      const block = blockOf(n);
      if (prev) {
        if (prev.block !== block) out += '\n';
        else if (gapSpace && (prev.node !== n || prev.index !== i - 1) && /\s/.test(between(prev, n, i))) out += ' ';
      }
      if (!first) first = { node: n, offset: i };
      if (run) run.to = i + 1; else { run = { node: n, from: i, to: i + 1 }; runs.push(run); }
      out += ch;
      prev = { node: n, index: i, block };
      gapSpace = false;
    }
  }
  return { text: out.trim(), first, last: prev ? { node: prev.node, offset: prev.index } : null, runs };
}

// The source characters between two positions (to tell a space from a line wrap of one word).
function between(prev, node, i) {
  if (prev.node === node) return node.nodeValue.slice(prev.index + 1, i);
  return `${prev.node.nodeValue.slice(prev.index + 1)}${node.nodeValue.slice(0, i)}` || ' ';
}

/**
 * The text from `from` to `to` ({ node, offset }, both included) in document
 * order, continuous as a text selection dragged between them would be, without
 * the text of skipped elements (update26: a Markdown box's Code is the source
 * from its start to its end). Blocks run together: only its letters are used.
 */
export function textBetween(root, from, to, skip = () => false) {
  if (!from || !to) return '';
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  walker.currentNode = from.node;
  let out = '';
  for (let n = from.node; n; n = walker.nextNode()) {
    const a = n === from.node ? from.offset : 0;
    const b = n === to.node ? to.offset + 1 : n.nodeValue.length;
    if (n.parentElement && !skip(n.parentElement)) out += n.nodeValue.slice(a, b);
    if (n === to.node) break;
  }
  return out;
}

/** The number of letters and digits in `block` before `at` ({ node, offset }), skipped elements left out. */
export function lettersBefore(block, at, skip = () => false) {
  if (!block || !at || !block.contains(at.node)) return -1;
  const walker = block.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let count = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n === at.node ? n.nodeValue.slice(0, at.offset) : n.nodeValue;
    if (n.parentElement && !skip(n.parentElement)) count += countLetters(text);
    if (n === at.node) return count;
  }
  return -1;
}

// Letters counted one UTF-16 unit at a time, as shared/mdquote.js reads the source.
const LETTER = /[\p{L}\p{N}]/u;
export function countLetters(text) {
  let n = 0;
  for (let i = 0; i < text.length; i += 1) if (LETTER.test(text[i])) n += 1;
  return n;
}
