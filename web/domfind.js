// Find in rendered text: matches can span element boundaries (a **short**
// proof → "a short proof"); runs of whitespace match one space. Matches are
// shown with the CSS Custom Highlight API, so the DOM is never modified.
// Of a Mermaid diagram the words shown are searched: the drawing's, or its source's.
import { DRAWN } from './diagramblock.js';

const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'BUTTON', 'svg']);
const NOT_WORDS = `.diagram-error, .diagram-drawing :is(title, desc), pre.diagram:not(.drawn) .diagram-drawing, ${DRAWN} > :is(code, .code-lang)`;
/** A line of a drawing's text: its own word boundary. */
const drawnLine = (el) => el.nodeName === 'text' || (el.nodeName === 'tspan' && el.hasAttribute('x'));

/** Text nodes of root in reading order, with a whitespace-collapsed string and an index map. */
export function textIndex(root, { skip = () => false } = {}) {
  const doc = root.ownerDocument || document;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      for (let p = n.parentNode; p && p !== root; p = p.parentNode) {
        if (p.nodeType === 1 && ((SKIP.has(p.nodeName) && !p.closest('.diagram-drawing')) || p.getAttribute('aria-hidden') === 'true' || p.matches(NOT_WORDS) || skip(p))) return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let text = '';
  const map = []; // map[i] = [node, offset] for text[i]
  let lastSpace = true;
  // Block boundaries separate words even without whitespace in the source.
  let lastBlock = null;
  const blockOf = (n) => {
    for (let p = n.parentNode; p && p !== root; p = p.parentNode) {
      if (p.nodeType === 1) {
        if (drawnLine(p)) return p;
        const d = (doc.defaultView.getComputedStyle(p).display || '');
        if (!d.startsWith('inline') && d !== 'contents') return p;
      }
    }
    return root;
  };
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const block = blockOf(n);
    if (lastBlock && block !== lastBlock && !lastSpace) { text += ' '; map.push([n, 0]); lastSpace = true; }
    lastBlock = block;
    const v = n.nodeValue;
    for (let i = 0; i < v.length; i += 1) {
      const ch = v[i];
      if (/\s/.test(ch)) {
        if (lastSpace) continue;
        text += ' '; map.push([n, i]); lastSpace = true;
      } else { text += ch; map.push([n, i]); lastSpace = false; }
    }
  }
  return { text, map };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Ranges of every match of query under root. */
export function findRanges(root, query, { caseSensitive = false, skip } = {}) {
  const q = String(query || '').replace(/\s+/g, ' ').trim();
  if (!root || !q) return [];
  const { text, map } = textIndex(root, { skip });
  const re = new RegExp(escapeRe(q), caseSensitive ? 'g' : 'gi');
  const doc = root.ownerDocument || document;
  const out = [];
  let m;
  while ((m = re.exec(text))) {
    if (!m[0].length) { re.lastIndex += 1; continue; }
    const a = map[m.index];
    const b = map[m.index + m[0].length - 1];
    const r = doc.createRange();
    r.setStart(a[0], a[1]);
    r.setEnd(b[0], b[1] + 1);
    out.push(r);
  }
  return out;
}

/** Show matches (all, and the current one) as named highlights in root's document. */
export function showHighlights(win, name, ranges, current) {
  const reg = win && win.CSS && win.CSS.highlights;
  if (!reg || typeof win.Highlight !== 'function') return;
  if (!ranges || !ranges.length) { reg.delete(name); reg.delete(`${name}-current`); return; }
  reg.set(name, new win.Highlight(...ranges));
  if (ranges[current]) reg.set(`${name}-current`, new win.Highlight(ranges[current]));
  else reg.delete(`${name}-current`);
}

/** Scroll a range into the middle of its scroll container. */
export function scrollRangeIntoView(range, container) {
  if (!range) return;
  const r = range.getBoundingClientRect();
  if (!container) {
    const el = range.startContainer.parentElement;
    if (el) el.scrollIntoView({ block: 'center' });
    return;
  }
  const c = container.getBoundingClientRect();
  if (r.top < c.top + 20 || r.bottom > c.bottom - 20) container.scrollTop += r.top - c.top - c.height / 2 + r.height / 2;
  if (r.left < c.left || r.right > c.right) container.scrollLeft += r.left - c.left - c.width / 2;
}
