// Temporary Note gestures in Pointer mode (PDF, Markdown, DjVu and the HTML
// preview, whose frame document is handled the same way: `ref` may point at an
// element of another same-origin document).
//
// A gesture is anchored at pointer-down and follows the latest pointer
// position. It becomes a text or rectangle Note gesture either by its mouse
// button (middle / right drag beyond ~5 px) or by its key held with a left
// drag (Shift / Space by default), in either order: pressing the key during
// an ordinary left drag immediately previews from the original press. Once
// active it lasts until pointer-up even if the key is released; Esc or
// pointer cancellation discards it; at most one Note is committed.
// Clicks (no drag): every enabled Create Note click (right, middle, both, or
// Shift + left-click) opens the Note at once, quoting the selection it lands
// in, else an insertion Note at that point. There is no Note menu, and a
// double-click is left to the browser (word selection). Buttons that no
// binding uses keep their ordinary behaviour.
import { useEffect, useRef } from 'preact/hooks';
import { EditorView } from '@codemirror/view';
import { stepBoundary, takeBack } from './edithistory.js';
import { gestureBindings, gesturesEnabled, isMac } from './prefs.js';

/** PDF links take no pointer events (the reader hit-tests them): is the pointer over one? */
function overPdfLink(e) {
  const sc = e.target && e.target.closest && e.target.closest('.pdf-scroll');
  if (!sc) return false;
  for (const a of sc.querySelectorAll('.pdf-page:not(.djvu-page) .pdf-link')) {
    const r = a.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) return true;
  }
  return false;
}

export const DRAG_THRESHOLD = 5;

// The gesture keys held anywhere in the window (update29: a PDF margin drag
// gives way to a Note gesture, so the reader asks which keys are down).
const heldKeys = new Set();
/** The Note gesture a key starts ('text', 'rect') under the current settings, or null. */
export function gestureModeForKey(k) {
  if (!k) return null;
  const b = gestureBindings('preview');
  if (b.previewText.key === k) return 'text';
  if (b.previewRect.key === k) return 'rect';
  return null;
}
/** The gesture key of a key event ('Space', 'Shift', 'Alt') or null. */
export const gestureKeyOf = (e) => keyOf(e);
/** The Note gesture a held key (or the event's Shift / Alt) stands for now, or null. */
export function heldGestureMode(e = null) {
  const keys = new Set(heldKeys);
  if (e && e.shiftKey) keys.add('Shift');
  if (e && e.altKey) keys.add('Alt');
  for (const k of keys) { const m = gestureModeForKey(k); if (m) return m; }
  return null;
}
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => { const k = keyOf(e); if (k) heldKeys.add(k); }, true);
  window.addEventListener('keyup', (e) => { const k = keyOf(e); if (k) heldKeys.delete(k); }, true);
  window.addEventListener('blur', () => heldKeys.clear());
}

const BUTTON = { 0: 'left', 1: 'middle', 2: 'right' };
const keyOf = (e) => (e.key === ' ' || e.code === 'Space' ? 'Space' : e.key === 'Shift' ? 'Shift' : e.key === 'Alt' ? 'Alt' : null);
const editable = (el) => !!(el && el.closest && el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], .cm-editor'));

// Space typed into a field just before a Space + drag gesture. Pressing Space
// in a field types a space as usual (you may just be typing); the first
// press remembers the field, its text and its selection. If a gesture then
// starts while that Space is held, the field goes back to how it was, through
// its own editing path: an input event for a text field, the editor's own
// history for a source editor (CodeMirror). Released without a gesture, or
// with focus elsewhere, nothing is undone.
let spaceField = null;

function rememberField(target) {
  const cm = target.closest && target.closest('.cm-editor');
  if (cm) {
    const view = EditorView.findFromDOM(cm);
    if (!view) return null;
    stepBoundary(view); // the spaces are steps of their own, so taking them back removes exactly them
    return { kind: 'cm', view, doc: view.state.doc.toString(), sel: view.state.selection };
  }
  if (target.matches && target.matches('input, textarea') && typeof target.value === 'string') {
    return { kind: 'input', el: target, value: target.value, start: target.selectionStart, end: target.selectionEnd, dir: target.selectionDirection };
  }
  return null;
}

function restoreField(f) {
  if (!f) return;
  if (f.kind === 'input') {
    const el = f.el;
    if (!el.isConnected || el.value === f.value) return;
    el.value = f.value;
    try { el.setSelectionRange(f.start, f.end, f.dir || 'none'); } catch { /* not a text input */ }
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    return;
  }
  const { view } = f;
  if (!view.dom.isConnected || view.state.doc.toString() === f.doc) return;
  takeBack(view, f.doc, f.sel);
}

const winOf = (el) => (el && el.ownerDocument && el.ownerDocument.defaultView) || window;

/** Caret (text node + offset) at a client point, or the nearest text inside `root`. */
/**
 * Browsers do not start a text selection on a link (Chrome would drag the
 * link). A left press on a link in a rendered preview selects like ordinary
 * text instead: call this on its pointerdown; the selection follows the
 * pointer from the press point until release. Returns a stop function.
 */
export function selectFromLink(root, e) {
  const doc = root.ownerDocument || document;
  const win = doc.defaultView || window;
  const start = caretAt(root, e.clientX, e.clientY);
  if (!start) return () => {};
  e.preventDefault(); // no link drag, no focus change
  const sel = win.getSelection();
  sel.removeAllRanges();
  const move = (ev) => {
    if (!(ev.buttons & 1)) return;
    const c = caretAt(root, ev.clientX, ev.clientY);
    if (c) try { sel.setBaseAndExtent(start.node, start.offset, c.node, c.offset); } catch { /* detached */ }
  };
  const stop = () => { doc.removeEventListener('pointermove', move, true); doc.removeEventListener('pointerup', stop, true); doc.removeEventListener('pointercancel', stop, true); };
  doc.addEventListener('pointermove', move, true);
  doc.addEventListener('pointerup', stop, true);
  doc.addEventListener('pointercancel', stop, true);
  return stop;
}

export function caretAt(root, x, y) {
  const doc = root.ownerDocument || document;
  let node = null; let offset = 0;
  if (doc.caretPositionFromPoint) { const c = doc.caretPositionFromPoint(x, y); if (c) { node = c.offsetNode; offset = c.offset; } }
  else if (doc.caretRangeFromPoint) { const c = doc.caretRangeFromPoint(x, y); if (c) { node = c.startContainer; offset = c.startOffset; } }
  if (node && node.nodeType === 3 && root.contains(node)) return { node, offset };
  // Between PDF text spans (or beside a block): the nearest text on the same line.
  let best = null;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.nodeValue.trim() && !n.parentElement.closest('.note-popup, .pdf-marker, .md-marker, .md-overlay, [data-webaitex-anchor-preview]') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
  const r = doc.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    r.selectNodeContents(n);
    const b = r.getBoundingClientRect();
    if (!b.width && !b.height) continue;
    const dy = y < b.top ? b.top - y : y > b.bottom ? y - b.bottom : 0;
    const dx = x < b.left ? b.left - x : x > b.right ? x - b.right : 0;
    const d = dy * 4 + dx;
    if (!best || d < best.d) best = { d, n, b };
  }
  if (!best) return null;
  const len = best.n.nodeValue.length;
  let off = x <= best.b.left ? 0 : x >= best.b.right ? len : Math.round(((x - best.b.left) / Math.max(1, best.b.width)) * len);
  off = Math.max(0, Math.min(len, off));
  return { node: best.n, offset: off };
}

/** Select from the anchor caret to the caret at (x, y), keeping the direction. */
export function selectBetween(root, anchor, x, y, caret = (px, py) => caretAt(root, px, py)) {
  const focus = caret(x, y);
  const sel = winOf(root).getSelection();
  if (!anchor || !focus || !sel) return false;
  try { sel.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset); } catch { return false; }
  return true;
}

/** Whether a client point lies on the current selection inside `root`. */
export function pointInSelection(root, x, y) {
  const sel = winOf(root).getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return false;
  for (const r of range.getClientRects()) if (x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2) return true;
  return false;
}

/**
 * Attach the Pointer-mode gestures to the scroll element `ref`.
 * h (kept current through a ref): {
 *   active(): boolean            — Pointer mode in this pane
 *   textUpdate(anchor, x, y)     — preview the text selection (default: selectBetween)
 *   caret(x, y), inSelection(x, y) — (the PDF) its own caret at a client point,
 *                                  and whether one is in the selection
 *   textCommit()                 — create the text Note from the selection
 *   rectUpdate(down, x, y)       — preview the rectangle from down.x0/y0
 *   rectCommit(down, x, y)       — create the rectangle Note
 *   cancel(mode)                 — clear previews
 *   note(e, { inSelection })     — create the Note at a client point: quote
 *                                  the selection, else an insertion Note
 *   noSpacePaging                — (PDF and DjVu, 0.4.0 §6) Space and Shift+Space
 *                                  never scroll, not even the browser's own
 *   tool()                       — (the chat, update36) the selected tool,
 *                                  'text' or 'rect', or null for Pointer: a
 *                                  plain left drag on accepted content is that
 *                                  Note, a click on plain text a point Note
 *                                  (note(e, { inSelection: false })); a click
 *                                  on a link or button keeps its own action.
 *                                  Works with the gestures turned off too.
 * }
 */
export function usePreviewGestures(ref, handlers) {
  const h = useRef(handlers);
  h.current = handlers;
  const st = useRef({ down: null, keys: new Set(), over: false, spacePending: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const S = st.current;
    // The element's own window (a frame's for the HTML preview) and, for a
    // frame, the application window too (keys while focus is outside it).
    const win = winOf(el);
    const wins = win === window ? [window] : [win, window];
    const on = () => gesturesEnabled() && h.current.active();
    const toolMode = () => (h.current.tool && h.current.active() ? h.current.tool() || null : null);
    const binds = () => gestureBindings('preview');
    const modeForMouse = (btn) => {
      const b = binds();
      if (b.previewText.mouse === `${btn}-drag`) return 'text';
      if (b.previewRect.mouse === `${btn}-drag`) return 'rect';
      return null;
    };
    const modeForKey = (k) => {
      const b = binds();
      if (k && b.previewText.key === k) return 'text';
      if (k && b.previewRect.key === k) return 'rect';
      return null;
    };
    // Whether any binding uses a button (unbound buttons keep their ordinary behaviour).
    const usesButton = (btn) => {
      const b = binds();
      const click = b.previewMenu.mouse;
      return b.previewText.mouse === `${btn}-drag` || b.previewRect.mouse === `${btn}-drag` || click === `${btn}-click` || (click === 'right-middle-click' && (btn === 'right' || btn === 'middle'));
    };
    const clickCreates = (btn) => { const m = binds().previewMenu.mouse; return m === `${btn}-click` || (m === 'right-middle-click' && (btn === 'right' || btn === 'middle')); };
    const caret = (x, y) => (h.current.caret ? h.current.caret(x, y) : caretAt(el, x, y));
    const inSelection = (e) => (h.current.inSelection ? h.current.inSelection(e.clientX, e.clientY) : pointInSelection(el, e.clientX, e.clientY));
    const heldMode = () => { for (const k of S.keys) { const m = modeForKey(k); if (m) return m; } return null; };
    const apply = () => {
      const d = S.down;
      if (!d || !d.mode || d.cancelled) return;
      if (d.mode === 'text') {
        if (h.current.textUpdate) h.current.textUpdate(d.anchor, d.x, d.y);
        else selectBetween(el, d.anchor, d.x, d.y, caret);
      } else {
        win.getSelection()?.removeAllRanges();
        h.current.rectUpdate(d, d.x, d.y);
      }
    };
    const activate = (mode) => {
      const d = S.down;
      d.mode = mode;
      el.classList.add(`gesture-${mode}`);
      if (mode === 'text' && !d.anchor) d.anchor = caret(d.x0, d.y0);
      S.spacePending = false;
      apply();
    };
    const finish = () => {
      const d = S.down;
      S.down = null;
      // A right-button gesture claimed here: its context menu (on systems that
      // open it on release) is still ours for a moment.
      if (d && d.btn === 'right' && !d.menuSeen) S.rightEnd = performance.now();
      el.classList.remove('gesture-text', 'gesture-rect');
      if (d && d.captured) { try { el.releasePointerCapture(d.pointerId); } catch { /* released */ } }
    };
    const cancel = () => {
      const d = S.down;
      if (!d || d.cancelled) return;
      d.cancelled = true;
      if (d.mode) { if (d.mode === 'text') win.getSelection()?.removeAllRanges(); h.current.cancel && h.current.cancel(d.mode); }
      el.classList.remove('gesture-text', 'gesture-rect');
    };

    // accept(target): only presses on this content start gestures (others keep their own behaviour).
    const accepts = (e) => !h.current.accept || h.current.accept(e.target);
    const down = (e) => {
      // A new press: the click of an earlier drag is over (that click comes before any press).
      S.lastMoved = 0;
      const tool = toolMode();
      if ((!on() && !tool) || S.down) return;
      if (e.target.closest('.note-popup, .pdf-marker, .md-marker, .pdf-nav, .pdf-return, .link-preview')) return;
      if (!accepts(e)) return;
      let btn = BUTTON[e.button];
      if (isMac && btn === 'left' && e.ctrlKey && !e.metaKey) btn = 'right'; // trackpad / Control-click secondary click
      if (!btn || (btn === 'left' && (e.metaKey || e.ctrlKey))) return; // Cmd/Ctrl-click stays inverse SyncTeX
      // The gestures turned off: only the selected tool's plain left press.
      if (!on() && (btn !== 'left' || e.altKey || e.shiftKey)) return;
      if (btn !== 'left' && !usesButton(btn)) return;
      const d = { pointerId: e.pointerId, btn, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, mode: null, cancelled: false, anchor: null };
      // On a link the link gestures (click, middle-click, new-tab clicks) win over the
      // click Notes; Option / Alt ignores links, so the click Notes apply there too.
      d.onLink = !e.altKey && (!!(e.target.closest && e.target.closest('a[href], a[data-href]')) || overPdfLink(e));
      S.down = d;
      if (btn === 'left') {
        d.anchor = caret(e.clientX, e.clientY);
        const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
        // The selected Text Note or Rectangle Note tool (the chat's, update36): a
        // drag is that Note, with no native selection or link drag. No pointer
        // capture, so a click still reaches the link or button it is on.
        if (tool && plain && !e.shiftKey && !heldMode()) {
          d.keyMode = tool;
          d.toolPress = true;
          d.onControl = !!(e.target.closest && e.target.closest('a, button, summary, [role=button], input, textarea, select, label'));
          e.preventDefault();
          return;
        }
        // Shift + left-click: a Note at the click, from the selection as it stood before it.
        d.shiftClick = plain && e.shiftKey && binds().previewMenu.shiftClick && !d.onLink;
        if (d.shiftClick) d.selectionAtDown = inSelection(e);
        // A key already held: this drag is the gesture; no native selection.
        const held = heldMode() || (e.shiftKey && modeForKey('Shift'));
        if (held) d.keyMode = held;
        // Space + drag from a field: the spaces it typed go again.
        if (held && S.keys.has('Space') && modeForKey('Space') === held && spaceField) { const f = spaceField; spaceField = null; restoreField(f); d.spaceGesture = true; }
        if (held || d.shiftClick) { e.preventDefault(); el.setPointerCapture(e.pointerId); d.captured = true; }
        return;
      }
      // Bound middle and right buttons never select, scroll or open the browser menu here.
      e.preventDefault();
      e.stopPropagation();
      if (btn === 'middle' || btn === 'right') { try { el.setPointerCapture(e.pointerId); d.captured = true; } catch { /* gone */ } }
      d.anchor = caret(e.clientX, e.clientY);
      d.selectionAtDown = inSelection(e);
    };
    const move = (e) => {
      const d = S.down;
      if (!d || d.pointerId !== e.pointerId) return;
      d.x = e.clientX; d.y = e.clientY;
      if (!d.moved && Math.hypot(d.x - d.x0, d.y - d.y0) > DRAG_THRESHOLD) d.moved = true;
      if (d.cancelled) return;
      if (!d.mode && d.moved) {
        if (d.btn === 'left' && d.keyMode) activate(d.keyMode);
        else if (d.btn !== 'left') { const m = modeForMouse(d.btn); if (m) activate(m); }
      } else if (d.mode) apply();
    };
    const up = (e) => {
      const d = S.down;
      if (!d || d.pointerId !== e.pointerId) return;
      d.x = e.clientX; d.y = e.clientY;
      if (d.btn !== 'left') { e.preventDefault(); e.stopPropagation(); }
      const mode = d.mode;
      const cancelled = d.cancelled;
      if (d.moved && (d.btn !== 'left' || d.toolPress)) S.lastMoved = Date.now();
      finish();
      if (cancelled) return;
      if (mode === 'text') { h.current.textCommit(); return; }
      if (mode === 'rect') { h.current.rectCommit(d, d.x, d.y); return; }
      if (d.moved) return;
      if (d.btn === 'left') {
        // A tool's click on plain text marks a point; on a link or button it keeps its own action.
        if (d.toolPress) { if (!d.onControl) h.current.note(e, { inSelection: false, tool: d.keyMode }); return; }
        if (d.shiftClick) h.current.note(e, { inSelection: !!d.selectionAtDown });
        return;
      }
      if (d.onLink && d.btn === 'middle') return; // middle-click on a link opens it in a new tab
      if (clickCreates(d.btn)) h.current.note(e, { inSelection: d.selectionAtDown || inSelection(e) });
    };
    const pcancel = (e) => { const d = S.down; if (d && d.pointerId === e.pointerId) { cancel(); finish(); } };
    // A bound right button replaces the browser menu for the gestures claimed
    // here. The gesture is recognised by its press (or its just-ended press),
    // not by the menu event's target: under pointer capture the browser may
    // retarget contextmenu to the capturing element (the chat list). Presses
    // not claimed (buttons, inputs, markers, other panes) keep their menu.
    const ctx = (e) => {
      const d = S.down;
      const live = d && d.btn === 'right' && !d.cancelled;
      const recent = S.rightEnd && performance.now() - S.rightEnd < 700;
      if (!live && !recent && !(d && d.btn === 'right')) return;
      if (d) d.menuSeen = true;
      S.rightEnd = 0;
      e.preventDefault();
      e.stopPropagation();
    };
    const aux = (e) => {
      if (!on() || e.button !== 1 || !usesButton('middle') || !accepts(e)) return;
      e.preventDefault();
      // A middle drag that ended on a link does not follow it.
      if (S.lastMoved && Date.now() - S.lastMoved < 400) e.stopPropagation();
    };
    // A bound middle or right press never starts autoscroll or a native drag.
    const md = (e) => {
      if (!on() || !accepts(e) || e.target.closest('.note-popup, .pdf-marker, .md-marker, .pdf-nav, .pdf-return, .link-preview')) return;
      const btn = BUTTON[e.button];
      if ((btn === 'middle' || btn === 'right') && usesButton(btn)) e.preventDefault();
    };
    // A drag (not a click) that ended on a link does not navigate.
    const clk = (e) => { if (S.lastMoved && Date.now() - S.lastMoved < 400 && e.target.closest && e.target.closest('a[href], a.file-ref')) { e.preventDefault(); e.stopPropagation(); } };

    const kd = (e) => {
      const k = keyOf(e);
      if (e.key === 'Escape' && S.down && !S.down.cancelled && (S.down.mode || S.down.btn !== 'left')) {
        e.preventDefault(); e.stopPropagation();
        cancel();
        return;
      }
      if (!k) return;
      // A PDF or DjVu reader never pages with Space (the pointer over it, or the focus in it).
      if (k === 'Space' && h.current.noSpacePaging && !editable(e.target) && (S.over || el.contains(e.target))) e.preventDefault();
      if (!on() || editable(e.target)) {
        if (k === 'Space' && on() && modeForKey('Space')) {
          // During a Space gesture its key repeats type nothing.
          if (S.down && !S.down.cancelled && S.down.keyMode) { e.preventDefault(); S.keys.add(k); return; }
          if (!e.repeat && !S.keys.has('Space') && !(spaceField && spaceField.at === e.timeStamp)) {
            const f = rememberField(e.target);
            spaceField = f ? { ...f, at: e.timeStamp } : null;
          }
        }
        S.keys.add(k);
        return;
      }
      S.keys.add(k);
      const d = S.down;
      const m = modeForKey(k);
      if (d && !d.cancelled && d.btn === 'left') {
        if (m && !d.mode) {
          if (k === 'Space') e.preventDefault();
          activate(m);
        } else if (k === 'Space' && d.mode) e.preventDefault();
        return;
      }
      // Space held over the pane before a drag: no page scroll yet. A Space
      // press that never becomes a gesture scrolls on release, as usual.
      if (k === 'Space' && m && S.over && !e.repeat) { e.preventDefault(); S.spacePending = { shift: e.shiftKey }; }
      else if (k === 'Space' && m && S.over) e.preventDefault();
    };
    const ku = (e) => {
      const k = keyOf(e);
      if (!k) return;
      S.keys.delete(k);
      if (k === 'Space') spaceField = null;
      if (k === 'Space' && S.spacePending) {
        const p = S.spacePending;
        S.spacePending = false;
        if (!S.down && on() && !editable(e.target) && !h.current.noSpacePaging) el.scrollBy({ top: (p.shift ? -1 : 1) * el.clientHeight * 0.85 });
      }
    };
    // While a left-button gesture is active the browser's own drag selection stays out of the way.
    const mm = (e) => { const d = S.down; if (d && d.mode && d.btn === 'left') e.preventDefault(); };
    const blur = () => { S.keys.clear(); S.spacePending = false; spaceField = null; };
    const enter = () => { S.over = true; };
    const leave = () => { S.over = false; };

    el.addEventListener('pointerdown', down, true);
    el.addEventListener('mousedown', md, true);
    el.addEventListener('click', clk, true);
    for (const w of wins) {
      w.addEventListener('pointermove', move, true);
      w.addEventListener('pointerup', up, true);
      w.addEventListener('pointercancel', pcancel, true);
      w.addEventListener('keydown', kd, true);
      w.addEventListener('keyup', ku, true);
      w.addEventListener('blur', blur);
      w.addEventListener('mousemove', mm, true);
    }
    for (const w of wins) w.addEventListener('contextmenu', ctx, true);
    el.addEventListener('auxclick', aux, true);
    el.addEventListener('pointerenter', enter);
    el.addEventListener('pointerleave', leave);
    // A pane mounted under a resting pointer gets no pointerenter.
    el.addEventListener('pointermove', enter, { passive: true });
    try { S.over = el.matches(':hover'); } catch { /* old engines */ }
    return () => {
      for (const w of wins) {
        w.removeEventListener('mousemove', mm, true);
        w.removeEventListener('pointermove', move, true);
        w.removeEventListener('pointerup', up, true);
        w.removeEventListener('pointercancel', pcancel, true);
        w.removeEventListener('keydown', kd, true);
        w.removeEventListener('keyup', ku, true);
        w.removeEventListener('blur', blur);
      }
      el.removeEventListener('pointerdown', down, true);
      el.removeEventListener('mousedown', md, true);
      el.removeEventListener('click', clk, true);
      for (const w of wins) w.removeEventListener('contextmenu', ctx, true);
      el.removeEventListener('auxclick', aux, true);
      el.removeEventListener('pointerenter', enter);
      el.removeEventListener('pointerleave', leave);
      el.removeEventListener('pointermove', enter);
    };
  }, [ref.current]);
}

/**
 * While a Note popup is open in the pane `ref`, any mouse-button press on the
 * pane's content outside the popup hides it (keeping its draft and inline
 * edits, like the yellow minus button) before the press is interpreted. The
 * press itself is not consumed: it still selects, drags, follows a link or
 * opens another Note.
 */
export function usePopupDismissOnPress(ref, open, dismiss) {
  const cb = useRef(dismiss);
  cb.current = dismiss;
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      const el = ref.current;
      if (!el || !(e.target instanceof Element) || !el.contains(e.target) || e.target.closest('.note-popup')) return;
      cb.current();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [open]);
}
