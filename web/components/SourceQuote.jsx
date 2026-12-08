// The TeX source quotation of a PDF Note (shared/texquote.js), with its two
// handles. The handles choose what is sent: drag one inward to send less;
// pressing one (mouse, finger or keyboard focus) shows the source around the
// quotation, and dragging into it sends more. Selecting text in the box stays
// an ordinary selection for copying. Nothing here writes the file.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { updateNote } from '../actions.js';
import { quoteUnits, moveHandle, sentRange, SHOWN_CONTEXT } from '../../shared/texquote.js';

const HANDLE_TIP_DELAY = 500;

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

/** Text offset (in the stored source) of a client point inside the box, or null. */
function offsetAt(box, x, y, windowStart) {
  let node = null; let offset = 0;
  if (document.caretPositionFromPoint) {
    const p = document.caretPositionFromPoint(x, y);
    if (p) { node = p.offsetNode; offset = p.offset; }
  } else if (document.caretRangeFromPoint) {
    const r = document.caretRangeFromPoint(x, y);
    if (r) { node = r.startContainer; offset = r.startOffset; }
  }
  if (!node || !box.contains(node)) return null;
  if (node.nodeType !== 3) {
    // An element (a handle, a rule): the text before it.
    const walker0 = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    let total0 = 0;
    for (let n = walker0.nextNode(); n; n = walker0.nextNode()) {
      if (node.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING && !node.contains(n)) break;
      total0 += n.nodeValue.length;
    }
    return windowStart + total0;
  }
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  let total = 0;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n === node) return windowStart + total + offset;
    total += n.nodeValue.length;
  }
  return null;
}

/**
 * The quotation box. `words(text, base)` renders a piece of the sent text as
 * focusable word spans (the quotation's word focus and right-click); `base`
 * is that piece's offset within the box's textContent.
 */
export function SourceQuote({ note, color, mobile, words, quoteRef, boxProps, onTip }) {
  const src = note.texSource;
  const text = src.text;
  const units = useMemo(() => quoteUnits(text), [text]);
  const range = sentRange(note);
  const [a, b] = range;
  const { qs, qe } = src;
  // Which handle is pressed ('start' | 'end' | null), and how much context shows while it is.
  const [pressed, setPressed] = useState(null);
  const [extent, setExtent] = useState(null); // [from, to] while pressed
  const drag = useRef(null);
  const tipTimer = useRef(0);
  const reveal = useRef(0);

  const lo = Math.min(a, qs);
  const hi = Math.max(b, qe);
  const initialExtent = () => [lineStart(text, lo, -SHOWN_CONTEXT), lineEnd(text, hi, SHOWN_CONTEXT)];
  const win = pressed && extent ? [Math.min(extent[0], lo), Math.max(extent[1], hi)] : [lo, hi];

  const press = (which) => { setPressed(which); setExtent((x) => x || initialExtent()); onTip && onTip(null); };
  const release = () => { setPressed(null); setExtent(null); drag.current = null; };
  useEffect(() => () => clearTimeout(tipTimer.current), []);

  const setRange = (next) => {
    if (next[0] === a && next[1] === b) return;
    const initial = next[0] === qs && next[1] === qe;
    updateNote(note.id, { texRange: initial ? null : next });
  };

  const onHandleDown = (which) => (e) => {
    if (e.button != null && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.focus({ preventScroll: true });
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    drag.current = { which, range: [a, b] };
    press(which);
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
    const y = Math.min(r.bottom - 2, Math.max(r.top + 2, e.clientY));
    const x = Math.min(r.right - 2, Math.max(r.left + 2, e.clientX));
    const off = offsetAt(box, x, y, win[0]);
    if (off == null) return;
    const next = moveHandle(text, d.range, d.which, off, units);
    d.range = next;
    setRange(next);
  };
  const onHandleUp = (e) => {
    if (!drag.current) return;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* released */ }
    drag.current = null;
    e.currentTarget.blur();
    release();
  };
  const onHandleKey = (which) => (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    const next = moveHandle(text, [a, b], which, { step: e.key === 'ArrowLeft' ? -1 : 1 }, units);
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
      role="slider" tabIndex={0} data-handle={which}
      aria-label={which === 'start' ? t('Start of what is sent') : t('End of what is sent')}
      aria-valuemin={0} aria-valuemax={text.length} aria-valuenow={which === 'start' ? a : b}
      onPointerDown={onHandleDown(which)} onPointerMove={onHandleMove} onPointerUp={onHandleUp} onPointerCancel={onHandleUp}
      onPointerEnter={tipOn} onPointerLeave={tipOff}
      onFocus={(e) => { press(which); tipOn(e); }} onBlur={() => { tipOff(); if (!drag.current) release(); }}
      onKeyDown={onHandleKey(which)} onClick={(e) => e.stopPropagation()}
    ><span class="knob" /></span>
  );
  const rule = (k) => <span key={k} class="quote-edge" aria-hidden="true" />;

  // Pieces of the window: context (outside the original quotation and the
  // range), excluded (inside the original, outside the range) and sent.
  const cuts = [...new Set([win[0], win[1], a, b, qs, qe].filter((x) => x >= win[0] && x <= win[1]))].sort((p, q) => p - q);
  const out = [];
  let base = 0;
  for (let i = 0; i < cuts.length; i += 1) {
    const x = cuts[i];
    if (pressed && x === qs && x !== a) out.push(rule(`r-s-${x}`));
    if (x === a) out.push(handle('start'));
    if (x === b) out.push(handle('end'));
    if (pressed && x === qe && x !== b) out.push(rule(`r-e-${x}`));
    const y = cuts[i + 1];
    if (y == null) break;
    const piece = text.slice(x, y);
    const sent = x >= a && y <= b;
    const original = x >= qs && y <= qe;
    const kind = sent ? 'sent' : original ? 'excluded' : 'context';
    out.push(<span key={`p-${x}`} class={`quote-part ${kind}`}>{sent ? words(piece, base) : piece}</span>);
    base += piece.length;
  }
  return (
    <div class={`note-quote source-quote${pressed ? ' pressed' : ''}`} ref={quoteRef} data-source="yes" data-window={win.join(',')} {...boxProps}>{out}</div>
  );
}
