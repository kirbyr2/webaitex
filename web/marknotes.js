// The explanations in the links of a reply that quote words of the document
// (update46, item 7), in the chat: after the link stands as much of its
// explanation as fits on the link's last line, with "…" where it is cut.
// Resting on it shows all of it in a card; "…" unfolds it in place. Markdown
// gives the explanation in pieces (markdown.js); all of them stay in the text,
// so copying, reading aloud and a Note's places know the whole.
import { askPeek, closePeek, openPeek } from './peek.js';
import { renderMarkdown } from './markdown.js';
import { getState } from './store.js';
import { t } from './i18n.js';

const unfolded = new Set(); // what the reader unfolded, for this page only: the conversation and the link's source
const keyOf = (note) => `${note.closest('.agent-panel')?.dataset.sessionId || ''}|${note.dataset.src}`;
const partOf = (note, name) => note.querySelector(`:scope > .mark-${name}`);
const piecesOf = (note) => [...note.querySelectorAll('.mark-piece')];

/** The box whose right edge the note's line ends at. */
function lineBox(note) {
  let el = note.parentElement;
  while (el && /^inline/.test(getComputedStyle(el).display)) el = el.parentElement;
  const r = el.getBoundingClientRect();
  const s = getComputedStyle(el);
  return { left: r.left + parseFloat(s.paddingLeft || 0) + parseFloat(s.borderLeftWidth || 0), right: r.right - parseFloat(s.paddingRight || 0) - parseFloat(s.borderRightWidth || 0) };
}
const lineWidth = (note) => { const b = lineBox(note); return b.right - b.left; };

/** How many pieces fit on the link's last line: all of them, or as many as leave room for "…". */
function fitting(note) {
  const link = note.previousElementSibling;
  const lines = link ? link.getClientRects() : [];
  if (!lines.length) return null; // (not shown)
  const line = lines[lines.length - 1];
  let right = line.right;
  const boxes = [];
  const pieces = piecesOf(note);
  for (const p of pieces) {
    if (p.classList.contains('block')) break;
    // (a formula after a space has a box of its own)
    let end = right;
    const here = [...p.getClientRects()].every((r) => { const on = r.left >= end - 2 && r.top <= line.bottom - 1; end = Math.max(end, r.right); return on; });
    if (!here) break;
    right = end;
    boxes.push({ right });
  }
  if (boxes.length === pieces.length) return { all: true };
  const end = lineBox(note).right - partOf(note, 'more').getBoundingClientRect().width - 5;
  let n = boxes.length;
  while (n && boxes[n - 1].right > end) n -= 1;
  return { n };
}

/** Cut every explanation in `root` to its line (again, when its width changed). */
export function fitNotes(root) {
  const notes = [...root.querySelectorAll('.mark-note')].filter((n) => n.previousElementSibling);
  if (!notes.length) return;
  for (const n of notes) {
    n.classList.remove('cut');
    for (const p of n.querySelectorAll('.mark-piece.off')) p.classList.remove('off');
    partOf(n, 'more').hidden = false;
    partOf(n, 'less').hidden = true;
  }
  const fits = notes.map(fitting);
  notes.forEach((n, i) => {
    const f = fits[i];
    const open = !!f && !f.all && unfolded.has(keyOf(n));
    partOf(n, 'more').hidden = !f || f.all || open;
    partOf(n, 'less').hidden = !open;
    n.classList.toggle('open', open);
    if (open) { const width = lineWidth(n); for (const m of n.querySelectorAll('.mark-piece:not(.block) .katex')) { m.classList.remove('wide'); m.classList.toggle('wide', m.getBoundingClientRect().width > width + 1); } }
    if (!f || f.all || open) return;
    n.classList.add('cut');
    piecesOf(n).forEach((p, k) => { if (k >= f.n) p.classList.add('off'); });
  });
}

/** Keep the explanations of a message fitted while its width changes; returns what ends it. */
export function watchNotes(root) {
  let width = root.clientWidth;
  const ro = new ResizeObserver(() => { if (root.clientWidth !== width) { width = root.clientWidth; fitNotes(root); } });
  ro.observe(root);
  // (the formulas' fonts come after the first one is shown)
  const fonts = () => { if (root.isConnected) fitNotes(root); };
  document.fonts?.addEventListener?.('loadingdone', fonts);
  return () => { ro.disconnect(); document.fonts?.removeEventListener?.('loadingdone', fonts); };
}

function fold(note, open, focus) {
  if (open) unfolded.add(keyOf(note)); else unfolded.delete(keyOf(note));
  closePeek();
  fitNotes(note.parentElement);
  if (focus) (open ? partOf(note, 'less').querySelector('[data-mark-less]') : partOf(note, 'more')).focus({ preventScroll: true });
}
/** Show all of the explanations that a passage of a reply (a DOM Range) runs into. */
export function unfoldIn(range) {
  const at = range.commonAncestorContainer;
  const el = at.nodeType === 1 ? at : at.parentElement;
  const own = el.closest('.mark-note');
  for (const n of own ? [own] : el.querySelectorAll('.mark-note')) if (n.classList.contains('cut') && range.intersectsNode(n)) { unfolded.add(keyOf(n)); fitNotes(n.parentElement); }
}

/** A click on "…", Show less or Ask a follow-up; returns whether it was one. */
export function noteClick(e) {
  const el = e.target.closest?.('[data-mark-more], [data-mark-less], [data-mark-ask]');
  const note = el && el.closest('.mark-note');
  if (!note) return false;
  e.preventDefault();
  e.stopPropagation();
  if (el.hasAttribute('data-mark-ask')) askAbout(note.previousElementSibling);
  else fold(note, el.hasAttribute('data-mark-more'), e.detail === 0);
  return true;
}
/** Enter and Space on them; not left to the browser, as Space draws rectangles while the pointer is over the chat (gestures.js). */
export function noteKey(e) {
  if ((e.key !== 'Enter' && e.key !== ' ') || !e.target.matches?.('[data-mark-more], [data-mark-less], [data-mark-ask]')) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.repeat) return; // (held down it would fold and unfold)
  const note = e.target.closest('.mark-note');
  if (e.target.matches('[data-mark-ask]')) askAbout(note.previousElementSibling);
  else fold(note, e.target.matches('[data-mark-more]'), true);
}

/** A follow-up question on a link's text: a Note on that passage of the reply. */
function askAbout(link) {
  const block = link.closest('[data-reply-ref]');
  if (!block) return;
  const same = [...(link.closest('.agent-panel') || document).querySelectorAll('[data-reply-ref]')].filter((b) => b.dataset.replyRef === block.dataset.replyRef);
  import('./replynotes.jsx').then((m) => m.askFollowUp({ base: block.dataset.replyRef, block: same.indexOf(block), mark: Number(link.dataset.mark) }));
}

/** What a link says, all of it, and the button for a follow-up: the card's and the bubbles' content. */
export function explanation(label, { roots = [], onAsk = null } = {}) {
  const el = document.createElement('div');
  el.className = 'mark-explanation md';
  el.innerHTML = renderMarkdown(label, { roots });
  el.lastElementChild?.classList.add('last');
  if (onAsk) {
    const ask = document.createElement('button');
    ask.type = 'button';
    ask.className = 'link-btn mark-ask';
    ask.dataset.action = 'ask-follow-up';
    ask.textContent = t('Ask a follow-up');
    ask.addEventListener('click', onAsk);
    el.append(ask);
  }
  return el;
}

const HOVER_MS = 400; // (as a link's preview: filerefs.js)

function showCard(ask, note) {
  const link = note.previousElementSibling;
  const el = document.createElement('div');
  el.className = 'file-ref-preview mark-card';
  el.setAttribute('role', 'tooltip');
  const view = document.createElement('div');
  view.className = 'frp-body';
  const roots = [getState().repo && getState().repo.path, note.closest('[data-chat-cwd]')?.dataset.chatCwd];
  view.append(explanation(link.dataset.label, { roots, onAsk: link.closest('[data-reply-ref]') && (() => { closePeek(); askAbout(link); }) }));
  el.append(view);
  openPeek({ ask, el, view, above: true, rects: () => [...note.getClientRects()].filter((r) => r.width > 1) });
}

if (typeof document !== 'undefined') {
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const note = e.target.closest?.('.mark-note.cut');
    if (note) askPeek({ key: note, over: (x) => note.contains(x.target), delay: HOVER_MS, open: (ask) => { if (note.classList.contains('cut')) showCard(ask, note); } });
  }, true);
  document.addEventListener('keydown', noteKey, true);
}
