// The source quotation of a Note (shared/texquote.js: a PDF's TeX, a Markdown
// preview's Markdown) with its two handles; in its sidebar card, the quotation
// of an agent reply (update39: ReplyQuote.jsx). The handles choose what is
// sent: drag one inward to send less; pressing one (mouse, finger or keyboard
// focus) shows the source around the quotation, and dragging into it sends
// more. Selecting text in the box stays an ordinary selection for copying.
// Nothing here writes the file.
//
// From pressing a handle to releasing it nothing already on screen moves: the
// box lifts out as a layer over the Note (same left edge and width), placed so
// the quotation's rows stay where they were, with the context on rows of its
// own above and below ("…" where a source line is cut), clamped to the
// visible area (the clamped side scrolls). Its place in the Note keeps its
// height. The handles and the dashed rules take no width, so they never
// re-wrap the text; while dragging, text joins or leaves what is sent only by
// changing its style. Editing the code is QuoteEditor.jsx's (the pencil).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { charStops, moveHandle, SHOWN_CONTEXT } from '../../shared/texquote.js';
import { isMac } from '../prefs.js';

const HANDLE_TIP_DELAY = 500;
const noPan = (e) => { if (e.cancelable) e.preventDefault(); };

/** Offset of the start of line `n` lines from the one holding `off` (negative: before). */
function lineStart(text, off, n) {
  let i = text.lastIndexOf('\n', Math.max(0, off - 1));
  for (let k = 0; k > n && i >= 0; k -= 1) i = text.lastIndexOf('\n', i - 1);
  return i < 0 ? 0 : i + 1;
}
/** Offset of the end of line `n` lines after the one holding `off`. */
function lineEnd(text, off, n) {
  let i = text.indexOf('\n', off);
  for (let k = 0; k < n && i >= 0; k += 1) i = text.indexOf('\n', i + 1);
  return i < 0 ? text.length : i;
}

/**
 * Text offset (in the stored source) of a client point inside the box, or
 * null: each piece and mark carries its source offset (data-src).
 */
function offsetAt(box, x, y) {
  let node = null; let offset = 0;
  if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(x, y);
    if (p) { node = p.offsetNode; offset = p.offset; }
  } else if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(x, y);
    if (r) { node = r.startContainer; offset = r.startOffset; }
  }
  if (!node || !box.contains(node)) return null;
  if (node.nodeType === 3) {
    const part = node.parentElement && node.parentElement.closest('[data-src]');
    if (!part || !box.contains(part)) return null;
    const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
    let total = 0;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n === node) return Number(part.dataset.src) + total + offset;
      total += n.nodeValue.length;
    }
    return null;
  }
  // An element (a handle, a rule, a row block): the piece or mark at that position.
  const child = node.childNodes[offset];
  const el = child ? (child.nodeType === 1 ? child : child.parentElement).closest('[data-src]') : node.closest('[data-src]');
  return el && box.contains(el) ? Number(el.dataset.src) : null;
}

/** The part of the window that is visible: the viewport and every clipping ancestor. */
function visibleBounds(el) {
  let top = 0;
  let bottom = window.innerHeight;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (!/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowY)) continue;
    const r = p.getBoundingClientRect();
    top = Math.max(top, r.top);
    bottom = Math.min(bottom, r.bottom);
  }
  return { top, bottom };
}
const LAYER_PROPS = ['position', 'left', 'right', 'top', 'height', 'max-height', 'z-index'];

/**
 * The quotation box. `words(text, base)` renders a piece of the sent text as
 * focusable word spans (the quotation's word focus and right-click); `base`
 * is that piece's offset within the box's textContent.
 *   src: { text, qs, qe }: the text around, the quotation at first;
 *   pieces: [[a, b], …], what is sent (one, or a reply's several); the
 *     handles move the first one's start and the last one's end;
 *   onRange([a, b]): from that start to that end.
 */
export function SourceQuote({ src, pieces, onRange, color, mobile, words, quoteRef, boxProps, class: cls = '', onTip, onPress }) {
  const text = src.text;
  const stops = useMemo(() => charStops(text), [text]); // any character, inside commands, formulas and markup too (update38 §12)
  const a = pieces[0][0];
  const b = pieces[pieces.length - 1][1];
  const { qs, qe } = src;
  // Which handle is pressed ('start' | 'end' | null), and how much context shows while it is.
  const [pressed, setPressed] = useState(null);
  const [extent, setExtent] = useState(null); // [from, to] while pressed
  const [frozen, setFrozen] = useState(null); // the quotation's rows at the press: [from, to]
  const drag = useRef(null);
  const [dragging, setDragging] = useState(false);
  const slotRef = useRef(null);
  const geom = useRef(null); // at the press: { top (the quotation's first row), scroll }
  const tipTimer = useRef(0);
  const reveal = useRef(0);

  const lo = Math.min(a, qs);
  const hi = Math.max(b, qe);
  const initialExtent = () => [lineStart(text, lo, -SHOWN_CONTEXT), lineEnd(text, hi, SHOWN_CONTEXT)];
  const win = pressed && extent ? [Math.min(extent[0], lo), Math.max(extent[1], hi)] : [lo, hi];

  const press = (which) => {
    if (!pressed) {
      // Where the quotation's rows are now; its place in the Note keeps its height.
      const box = quoteRef.current;
      const rows = box && box.querySelector('.quote-rows.mid');
      const slot = slotRef.current;
      if (box && rows && slot) {
        geom.current = { top: rows.getBoundingClientRect().top, scroll: box.scrollTop };
        slot.style.height = `${slot.getBoundingClientRect().height}px`;
      }
      setFrozen([lo, hi]);
      onPress && onPress(true);
    }
    setPressed(which);
    setExtent((x) => x || initialExtent());
    onTip && onTip(null);
  };
  const release = () => { setPressed(null); setExtent(null); setFrozen(null); setDragging(false); drag.current = null; onPress && onPress(false); };

  // Pressed: the layer, placed so the quotation's rows stay where they were. Released: back in place, as before.
  useLayoutEffect(() => {
    const box = quoteRef.current;
    const slot = slotRef.current;
    const g = geom.current;
    if (!box || !slot) return;
    if (!pressed || !g) {
      if (slot.style.height) {
        for (const p of LAYER_PROPS) box.style.removeProperty(p);
        slot.style.height = '';
        if (g) box.scrollTop = g.scroll;
        geom.current = null;
      }
      return;
    }
    Object.assign(box.style, { position: 'absolute', left: '0', right: '0', maxHeight: 'none', height: 'auto', zIndex: '30' });
    const before = box.querySelector('.quote-rows.before');
    const pad = parseFloat(getComputedStyle(box).paddingTop) || 0;
    const above = before ? before.getBoundingClientRect().height : 0;
    const natural = box.getBoundingClientRect().height;
    const bounds = visibleBounds(slot);
    let top = g.top - pad - above;
    let scroll = 0;
    if (top < bounds.top) { scroll = bounds.top - top; top = bounds.top; }
    const height = Math.max(0, Math.min(natural - scroll, bounds.bottom - top));
    box.style.top = `${top - slot.getBoundingClientRect().top}px`;
    box.style.height = `${height}px`;
    box.scrollTop = scroll;
  }, [pressed, extent && extent[0], extent && extent[1]]);
  // What is sent in sight (0.4.0 §7): when the box opens, after a handle is
  // released and after an edit, it scrolls so the sent part starts at its top,
  // with at most one line of excluded text above (a sent part taller than the
  // box shows its start). The excluded parts can still be scrolled to.
  // While the popup settles (its width and place are set after it opens, the
  // fonts load) the scroll follows the layout, until the user scrolls the box.
  useLayoutEffect(() => {
    const box = quoteRef.current;
    if (!box || pressed) return undefined;
    const toSent = () => {
      const first = box.querySelector('.quote-part.sent');
      if (!first) return;
      const cs = getComputedStyle(box);
      const line = parseFloat(cs.lineHeight) || 18;
      const top = first.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - (parseFloat(cs.paddingTop) || 0);
      box.scrollTop = Math.max(0, top - line);
    };
    toSent();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => toSent());
    ro.observe(box);
    const mid = box.querySelector('.quote-rows.mid');
    if (mid) ro.observe(mid);
    const stop = () => { ro.disconnect(); box.removeEventListener('wheel', stop); box.removeEventListener('pointerdown', stop); box.removeEventListener('keydown', stop); };
    box.addEventListener('wheel', stop, { passive: true });
    box.addEventListener('pointerdown', stop);
    box.addEventListener('keydown', stop);
    return stop;
  }, [pressed, text, a, b]);
  useEffect(() => () => clearTimeout(tipTimer.current), []);

  const writing = () => { const el = document.activeElement; return !!el && el.matches('.note-card.card .note-input') && el.closest('.note-card').contains(quoteRef.current); };
  const setRange = (next) => {
    if (next[0] === a && next[1] === b) return;
    onRange(next);
  };
  /** Within its own piece: at least one character of it stays. */
  const moved = (which, to) => (which === 'start' ? [moveHandle(text, [a, pieces[0][1]], which, to, stops)[0], b] : [a, moveHandle(text, [pieces[pieces.length - 1][0], b], which, to, stops)[1]]);

  // A drag is followed on the window: a handle that moves into another row
  // block is a new element, which has no pointer capture.
  const onHandleDown = (which) => (e) => {
    if (e.button != null && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    // (Being written in, the question keeps the focus: its card stays as tall as it is.)
    if (!writing()) e.currentTarget.focus({ preventScroll: true });
    const id = e.pointerId;
    // (A finger drags the handle, never the page: also where touch-action isn't honoured, and once the
    // handle has moved into another row block, when this element, the touch's target, is gone.)
    e.currentTarget.addEventListener('touchmove', noPan, { passive: false });
    // The handle keeps its place under the pointer: pressed beside its bar or on its knob, it does not jump.
    const at = e.currentTarget.getBoundingClientRect();
    drag.current = { which, id, dx: e.clientX - at.left, dy: e.clientY - (at.top + at.height / 2) };
    setDragging(true);
    press(which);
    const move = (ev) => { if (ev.pointerId === id) moveRef.current(ev); };
    const up = (ev) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      if (!drag.current) return;
      drag.current = null;
      if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.quote-handle')) document.activeElement.blur();
      release();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
  };
  const onHandleMove = (e) => {
    const d = drag.current;
    const box = quoteRef.current;
    if (!d || !box) return;
    const r = box.getBoundingClientRect();
    // At the box's edge: one more line of context (up to the five stored lines).
    const now = Date.now();
    if ((e.clientY < r.top + 6 || e.clientY > r.bottom - 6) && now - reveal.current > 180) {
      reveal.current = now;
      setExtent((x) => {
        const cur = x || initialExtent();
        return e.clientY < r.top + 6 ? [lineStart(text, cur[0], -1), cur[1]] : [cur[0], lineEnd(text, cur[1] + 1, 0)];
      });
      if (e.clientY < r.top + 6) box.scrollTop -= 20; else box.scrollTop += 20;
    }
    const y = Math.min(r.bottom - 2, Math.max(r.top + 2, e.clientY - d.dy));
    const x = Math.min(r.right - 2, Math.max(r.left + 2, e.clientX - d.dx));
    const off = offsetAt(box, x, y);
    if (off == null) return;
    setRange(moved(d.which, off));
  };
  const moveRef = useRef(onHandleMove);
  moveRef.current = onHandleMove;
  // A handle moved by the keyboard into another row block is a new element: the focus (and the press) stays on it.
  const keyMoved = useRef(null);
  useLayoutEffect(() => {
    const which = keyMoved.current;
    if (!which) return;
    keyMoved.current = null;
    const h = quoteRef.current && quoteRef.current.querySelector(`.quote-handle.${which}`);
    if (h && document.activeElement !== h) h.focus({ preventScroll: true });
  });
  const onHandleKey = (which) => (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    const next = moved(which, { step: e.key === 'ArrowLeft' ? -1 : 1, word: isMac ? e.altKey : e.ctrlKey });
    if (next[0] === a && next[1] === b) return; // (at the end of the text)
    keyMoved.current = which;
    if (next[0] < win[0] || next[1] > win[1]) setExtent((x) => { const cur = x || initialExtent(); return [Math.min(cur[0], lineStart(text, next[0], 0)), Math.max(cur[1], lineEnd(text, next[1], 0))]; });
    setRange(next);
  };
  const tipOn = (e) => {
    if (mobile || pressed) return;
    const el = e.currentTarget;
    clearTimeout(tipTimer.current);
    tipTimer.current = setTimeout(() => { if (el.isConnected) onTip && onTip({ rect: el.getBoundingClientRect(), text: t('Drag to choose what is sent') }); }, HANDLE_TIP_DELAY);
  };
  const tipOff = () => { clearTimeout(tipTimer.current); onTip && onTip(null); };

  const handle = (which) => (
    <span key={`h-${which}`} class={`quote-handle ${which}${pressed === which ? ' pressed' : ''}`} style={{ '--handle': color }}
      role="slider" tabIndex={0} data-handle={which} data-src={which === 'start' ? a : b}
      aria-label={which === 'start' ? t('Start of what is sent') : t('End of what is sent')}
      aria-valuemin={0} aria-valuemax={text.length} aria-valuenow={which === 'start' ? a : b}
      onPointerDown={onHandleDown(which)} onMouseDown={(e) => { if (writing()) e.preventDefault(); }}
      onPointerEnter={tipOn} onPointerLeave={tipOff}
      onFocus={(e) => { press(which); tipOn(e); }} onBlur={() => { tipOff(); if (!drag.current && !keyMoved.current) release(); }}
      onKeyDown={onHandleKey(which)} onClick={(e) => e.stopPropagation()}
    ><span class="bar"><span class="knob" /></span></span>
  );
  const rule = (k, at) => <span key={k} class="quote-edge" data-src={at} aria-hidden="true" />;

  // Pieces of the window: context (outside the original quotation and the
  // range), excluded (inside the original, outside the range) and sent. While
  // pressed they fall in three row blocks: before, the quotation's rows at the
  // press (F), after.
  const F = pressed && frozen ? frozen : [lo, hi];
  const cuts = [...new Set([win[0], win[1], ...pieces.flat(), qs, qe, F[0], F[1]].filter((x) => x >= win[0] && x <= win[1]))].sort((p, q) => p - q);
  const blocks = { before: [], mid: [], after: [] };
  const markIn = (x) => (x < F[0] ? 'before' : x > F[1] ? 'after' : 'mid');
  let base = 0;
  for (let i = 0; i < cuts.length; i += 1) {
    const x = cuts[i];
    const at = markIn(x);
    if (pressed && x === qs && x !== a) blocks[at].push(rule(`r-s-${x}`, x));
    if (x === a) blocks[at].push(handle('start'));
    if (x === b) blocks[at].push(handle('end'));
    if (pressed && x === qe && x !== b) blocks[at].push(rule(`r-e-${x}`, x));
    const y = cuts[i + 1];
    if (y == null) break;
    const where = x < F[0] ? 'before' : x >= F[1] ? 'after' : 'mid';
    let from = x;
    let piece = text.slice(x, y);
    // Rows of their own: the line break between a block and the quotation is the block's edge.
    if (where === 'before' && y === F[0] && piece.endsWith('\n')) piece = piece.slice(0, -1);
    if (where === 'after' && x === F[1] && piece.startsWith('\n')) { piece = piece.slice(1); from += 1; }
    if (!piece) continue;
    const sent = pieces.some((p) => x >= p[0] && y <= p[1]);
    const original = x >= qs && y <= qe;
    const kind = sent ? 'sent' : original ? 'excluded' : 'context';
    blocks[where].push(<span key={`p-${x}`} class={`quote-part ${kind}`} data-src={from}>{sent ? words(piece, base) : piece}</span>);
    base += piece.length;
  }
  // "…" where the quotation's first or last source line is cut.
  const cutBefore = F[0] > win[0] && text[F[0] - 1] !== '\n';
  const cutAfter = F[1] < win[1] && text[F[1]] !== '\n';
  return (
    <div class="source-quote-slot" ref={slotRef}>
      <div class={`note-quote source-quote ${cls}${pressed ? ' pressed' : ''}${dragging ? ' dragging' : ''}`} ref={quoteRef} data-source="yes" data-window={win.join(',')} {...boxProps}>
        {blocks.before.length > 0 && <div class={`quote-rows before${cutBefore ? ' cut' : ''}`}>{blocks.before}</div>}
        <div class="quote-rows mid">{blocks.mid}</div>
        {blocks.after.length > 0 && <div class={`quote-rows after${cutAfter ? ' cut' : ''}`}>{blocks.after}</div>}
      </div>
    </div>
  );
}
