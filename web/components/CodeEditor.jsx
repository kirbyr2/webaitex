// CodeMirror 6 editor for TeX and other text files.
import { useEffect, useRef } from 'preact/hooks';
import { EditorState, Compartment, StateEffect, StateField, Transaction } from '@codemirror/state';
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, Decoration, WidgetType } from '@codemirror/view';
import { defaultKeymap, historyKeymap, historyField, indentWithTab } from '@codemirror/commands';
import { historyExtension, attachEditor, detachEditor, editorUpdated, historyChanged, externalChange, undoFile, redoFile, fileEdited } from '../edithistory.js';
import { StreamLanguage, syntaxHighlighting, HighlightStyle, bracketMatching, indentOnInput, indentUnit } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { isDark, onSchemeChange } from '../colorscheme.js';
import { texCompletion, texHover, markdownHover } from '../assist.js';
import { gestureBindings, gesturesEnabled, isMac } from '../prefs.js';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { highlightSelectionMatches } from '@codemirror/search';
import { openNoteFromMark } from './NoteMarks.jsx';

const EMPTY_KEYS = [];
class SourceCaret extends WidgetType {
  toDOM() {
    const el = document.createElement('span');
    el.className = 'source-note-caret';
    return el;
  }
}

// A Note's number beside the first line of its range (update29): a click opens the Note.
class NoteNumber extends WidgetType {
  constructor(id, num, color) { super(); this.id = id; this.num = num; this.color = color; }
  eq(o) { return o.id === this.id && o.num === this.num && o.color === this.color; }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'cm-note-num';
    el.dataset.noteId = this.id;
    el.textContent = String(this.num);
    el.style.background = this.color;
    el.addEventListener('mousedown', (e) => e.preventDefault());
    el.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openNoteFromMark(e, this.id); });
    return el;
  }
  ignoreEvent() { return true; }
}

const setNoteRange = StateEffect.define();
const noteRangeField = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    const update = tr.effects.find((e) => e.is(setNoteRange));
    return update ? update.value : value.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});
const setMarks = StateEffect.define();
const marksField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setMarks)) deco = e.value;
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// The line flashed after a jump (gotoLine): a field of its own, so that its
// end leaves the search marks alone.
const setFlash = StateEffect.define();
const flashField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setFlash)) deco = e.value;
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// The live range of a right-drag (or key + drag) Note gesture.
const setGestureRange = StateEffect.define();
const gestureMark = Decoration.mark({ class: 'source-gesture-range' });
const gestureField = StateField.define({
  create: () => Decoration.none,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setGestureRange)) return e.value ? Decoration.set([gestureMark.range(e.value.from, e.value.to)]) : Decoration.none;
    return value.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

function indentConfig(tabWidth, indentWithTabs) {
  const w = Math.max(1, Math.min(16, tabWidth || 4));
  return [EditorState.tabSize.of(w), indentUnit.of(indentWithTabs ? '\t' : ' '.repeat(w))];
}

/** The Note info for a source range (point when empty), as Write Note builds it. */
function noteInfo(doc, from, to) {
  const first = doc.lineAt(from);
  const last = doc.lineAt(to);
  const quote = from === to
    ? doc.sliceString(Math.max(first.from, from - 48), from) + '▏' + doc.sliceString(to, Math.min(last.to, to + 48))
    : doc.sliceString(from, to);
  return { kind: from === to ? 'point' : 'text', quote, startLine: first.number, startColumn: from - first.from, endLine: last.number, endColumn: to - last.from };
}

const markSearch = Decoration.mark({ class: 'cm-search-hit' });
const markCurrent = Decoration.mark({ class: 'cm-search-current' });
const lineFlash = Decoration.line({ class: 'cm-flash-line' });

export function languageFor(path) {
  const ext = (path.split('.').pop() || '').toLowerCase();
  if (['tex', 'sty', 'cls', 'ltx', 'dtx', 'bib', 'bbx', 'cbx', 'def', 'clo'].includes(ext)) return StreamLanguage.define(stex);
  return [];
}

/**
 * Props: path, value, readOnly, onChange(text), onSave(), fontSize, onFontSize,
 * apiRef (gotoLine, setMarks, cursorLine, getText), onCursor(line, col), keymaps
 */

// Syntax colors and the editor's surfaces come from the theme's variables
// (styles.css), so both follow the theme and the color scheme.
export const highlightStyle = HighlightStyle.define([
  { tag: tags.meta, color: 'var(--cm-meta)' },
  { tag: tags.link, textDecoration: 'underline' },
  { tag: tags.heading, textDecoration: 'underline', fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.keyword, color: 'var(--cm-keyword)' },
  { tag: [tags.atom, tags.bool, tags.url, tags.contentSeparator, tags.labelName], color: 'var(--cm-atom)' },
  { tag: [tags.literal, tags.inserted], color: 'var(--cm-number)' },
  { tag: [tags.string, tags.deleted], color: 'var(--cm-string)' },
  { tag: [tags.regexp, tags.escape, tags.special(tags.string)], color: 'var(--cm-string2)' },
  { tag: tags.definition(tags.variableName), color: 'var(--cm-def)' },
  { tag: tags.local(tags.variableName), color: 'var(--cm-def)' },
  { tag: [tags.typeName, tags.namespace], color: 'var(--cm-type)' },
  { tag: tags.className, color: 'var(--cm-class)' },
  { tag: [tags.special(tags.variableName), tags.macroName], color: 'var(--cm-class)' },
  { tag: tags.definition(tags.propertyName), color: 'var(--cm-def)' },
  { tag: tags.comment, color: 'var(--cm-comment)' },
  { tag: tags.invalid, color: 'var(--cm-invalid)' },
]);

/** The editor's surfaces for the current scheme (`dark` also tells CodeMirror's own base styles). */
export function schemeTheme(dark) {
  return EditorView.theme({
    '&': { color: 'var(--text)', backgroundColor: 'var(--bg)' },
    '.cm-content': { caretColor: 'var(--text)' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--text)' },
    '.cm-selectionBackground': { backgroundColor: 'var(--cm-selection)' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': { backgroundColor: 'var(--cm-selection-focused)' },
    '.cm-activeLine': { backgroundColor: 'var(--cm-active-line)' },
    '.cm-gutters': { backgroundColor: 'var(--bg-soft)', color: 'var(--muted)', borderRight: '1px solid var(--border)' },
    '.cm-activeLineGutter': { backgroundColor: 'var(--cm-active-line-gutter)' },
    '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--cm-matching-bracket)' },
    '.cm-selectionMatch': { backgroundColor: 'var(--cm-selection-match)' },
    '.cm-tooltip': { backgroundColor: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--border-strong)' },
    '.cm-panels': { backgroundColor: 'var(--bg-soft)', color: 'var(--text)' },
  }, { dark });
}

/**
 * An editor inside a Note popup ("Edit code here") scrolls only itself and the
 * popup: CodeMirror would scroll every scrollable ancestor (the document under
 * the popup) to show a line, so their positions are put back right after.
 */
const keepOuterScroll = EditorView.scrollHandler.of((view) => {
  const popup = view.dom.closest('.note-popup');
  if (!popup) return false;
  const kept = [];
  for (let el = popup.parentElement; el; el = el.parentElement) kept.push([el, el.scrollTop, el.scrollLeft]);
  queueMicrotask(() => { for (const [el, top, left] of kept) if (el.scrollTop !== top || el.scrollLeft !== left) { el.scrollTop = top; el.scrollLeft = left; } });
  return false;
});

export function CodeEditor({ path, value, firstLine = 1, readOnly = false, onChange, onSave, fontSize = 14, onFontSize, apiRef, onCursor, extraKeys = EMPTY_KEYS, showNumbers = true, wordWrap = true, onSourceNote, sourceAnchor, sourceNotes = null, onUserScroll,
  tabWidth = 4, indentWithTabs = false, assist = null, onGestureNote = null, history = null }) {
  const host = useRef();
  const view = useRef(null);
  const cbs = useRef({});
  cbs.current = { onChange, onSave, onCursor, onFontSize, fontSize, onSourceNote, onUserScroll, assist, onGestureNote };
  const indent = useRef(new Compartment());
  const numbers = useRef(new Compartment());
  const wrap = useRef(new Compartment());
  const programmatic = useRef(0);
  const flashTimer = useRef(null);
  const ro = useRef(new Compartment());
  const lang = useRef(new Compartment());
  const theme = useRef(new Compartment());
  const keys = useRef(new Compartment());
  const scheme = useRef(new Compartment());
  const applying = useRef(false);
  // The file's shared undo history (edithistory.js): editor keys go through its entry point.
  const hist = useRef(history);
  hist.current = history;
  const props = useRef({});
  props.current = { readOnly, path, fontSize, extraKeys, wordWrap, tabWidth, indentWithTabs, showNumbers, firstLine };

  useEffect(() => {
    const historyKeys = history
      ? [{ key: 'Mod-z', preventDefault: true, run: () => { undoFile(hist.current.repo, hist.current.path); return true; } },
        { key: 'Mod-y', preventDefault: true, run: () => { redoFile(hist.current.repo, hist.current.path); return true; } },
        { key: 'Mod-Shift-z', preventDefault: true, run: () => { redoFile(hist.current.repo, hist.current.path); return true; } }]
      : historyKeymap;
    const makeExtensions = () => {
      const p = props.current;
      return [
        numbers.current.of(p.showNumbers ? [lineNumbers(p.firstLine === 1 ? {} : { formatNumber: (n) => String(n + p.firstLine - 1) }), highlightActiveLineGutter()] : []), noteRangeField, highlightActiveLine(), drawSelection(), historyExtension(), indentOnInput(), bracketMatching(),
        syntaxHighlighting(highlightStyle, { fallback: true }), scheme.current.of(schemeTheme(isDark())), highlightSelectionMatches(), wrap.current.of(p.wordWrap ? EditorView.lineWrapping : []), marksField, flashField, gestureField, keepOuterScroll,
        indent.current.of(indentConfig(p.tabWidth, p.indentWithTabs)),
        ...(assist && assist.kind === 'tex' ? [texCompletion(() => cbs.current.assist), texHover(() => cbs.current.assist)] : []),
        ...(assist && assist.kind === 'markdown' ? [markdownHover(() => cbs.current.assist)] : []),
        keys.current.of(keymap.of(p.extraKeys)),
        keymap.of([{ key: 'Mod-s', preventDefault: true, run: () => { if (cbs.current.onSave) cbs.current.onSave(); return true; } }, ...historyKeys, indentWithTab, ...defaultKeymap]),
        ro.current.of(EditorState.readOnly.of(p.readOnly)),
        lang.current.of(languageFor(p.path || '')),
        theme.current.of(EditorView.theme({ '&': { fontSize: `${p.fontSize}px` } })),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !applying.current && cbs.current.onChange) cbs.current.onChange(u.state.doc.toString());
          if (u.docChanged && hist.current) {
            historyChanged(); reportHistory();
            const ev = u.transactions.map((tr) => tr.annotation(Transaction.userEvent)).find(Boolean) || null;
            fileEdited(hist.current.repo, hist.current.path, u.changes, u.startState.doc, u.state.doc, ev);
          }
          if ((u.selectionSet || u.docChanged) && cbs.current.onCursor) {
            const pos = u.state.selection.main.head;
            const line = u.state.doc.lineAt(pos);
            cbs.current.onCursor(line.number, pos - line.from, u.state.doc.lines);
          }
        }),
      ];
    };
    let reportPending = false;
    function reportHistory() {
      if (reportPending) return;
      reportPending = true;
      requestAnimationFrame(() => { reportPending = false; if (hist.current) editorUpdated(hist.current.repo, hist.current.path); });
    }
    const state = EditorState.create({ doc: value || '', extensions: makeExtensions() });
    view.current = new EditorView({ state, parent: host.current });
    const v = view.current;
    if (history) {
      // Undo and redo also work in a read-only (Note mode) view of a writable file.
      v.webaitexHistory = {
        run(cmd) {
          const locked = v.state.readOnly;
          if (locked) v.dispatch({ effects: ro.current.reconfigure(EditorState.readOnly.of(false)) });
          const ok = cmd(v);
          if (locked) v.dispatch({ effects: ro.current.reconfigure(EditorState.readOnly.of(props.current.readOnly)) });
          return ok;
        },
        rebuild(j) {
          const top = v.scrollDOM.scrollTop;
          v.setState(EditorState.fromJSON(j, { extensions: makeExtensions() }, { h: historyField }));
          v.scrollDOM.scrollTop = top;
        },
      };
      // Continue the file's history kept while no editor showed it.
      const stored = attachEditor(history.repo, history.path, v, history.meta || {});
      if (stored) v.setState(stored.update({ effects: StateEffect.reconfigure.of(makeExtensions()) }).state);
    }
    const el = host.current;
    let pressed = false;
    let pending = null;
    const pointerDown = (e) => {
      pressed = !!cbs.current.onSourceNote && e.isPrimary && e.button === 0 && v.contentDOM.contains(e.target);
    };
    const pointerUp = () => {
      if (!pressed) return;
      pressed = false;
      // Let CodeMirror finish the native mouse selection before reading it.
      pending = setTimeout(() => {
        if (!cbs.current.onSourceNote) return;
        const { from, to } = v.state.selection.main;
        const doc = v.state.doc;
        const first = doc.lineAt(from);
        const last = doc.lineAt(to);
        const quote = from === to
          ? doc.sliceString(Math.max(first.from, from - 48), from) + '▏' + doc.sliceString(to, Math.min(last.to, to + 48))
          : doc.sliceString(from, to);
        cbs.current.onSourceNote({
          kind: from === to ? 'point' : 'text', quote,
          startLine: first.number, startColumn: from - first.from,
          endLine: last.number, endColumn: to - last.from,
        });
      }, 0);
    };
    const cancel = () => { pressed = false; };
    el.addEventListener('pointerdown', pointerDown);
    window.addEventListener('pointerup', pointerUp);
    window.addEventListener('pointercancel', cancel);

    // Note gestures in Normal editing: middle-click (Note for the selection
    // under the pointer, or an insertion Note) and middle-drag (a range
    // Note), plus any configured key + left drag and Shift + left-click.
    // Handled here, without a menu; the right button belongs to the browser
    // and a double-click to word selection.
    let g = null; // { pointerId, btn, x0, y0, pos0, sel, moved, mode, cancelled, keyMode, shiftClick }
    let blockPasteUntil = 0; // a middle click must not paste the primary selection
    const heldKeys = new Set();
    const binds = () => gestureBindings('source');
    const gOn = () => !!cbs.current.onGestureNote && gesturesEnabled();
    const posAt = (x, y) => v.posAtCoords({ x, y }, false);
    const keyName = (e) => (e.key === ' ' ? 'Space' : e.key === 'Shift' ? 'Shift' : e.key === 'Alt' ? 'Alt' : null);
    const showRange = (a, b) => v.dispatch({ effects: setGestureRange.of(a === b ? null : { from: Math.min(a, b), to: Math.max(a, b) }) });
    const clearRange = () => v.dispatch({ effects: setGestureRange.of(null) });
    const gDown = (e) => {
      if (!gOn() || g || !v.contentDOM.contains(e.target)) return;
      let btn = e.button === 2 ? 'right' : e.button === 1 ? 'middle' : e.button === 0 ? 'left' : null;
      if (isMac && btn === 'left' && e.ctrlKey && !e.metaKey) btn = 'right';
      if (!btn) return;
      const b = binds();
      const sel = v.state.selection.main; // the selection as it stood before the press
      const pos0 = posAt(e.clientX, e.clientY);
      if (btn === 'left') {
        const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
        const held = [...heldKeys].find((k) => b.sourceDrag.key === k) || (e.shiftKey && b.sourceDrag.key === 'Shift' ? 'Shift' : null);
        const shiftClick = plain && e.shiftKey && b.sourceClick.shiftClick;
        g = { pointerId: e.pointerId, btn, x0: e.clientX, y0: e.clientY, pos0, sel, moved: false, mode: null, keyMode: held || null, shiftClick };
        if (held || shiftClick) { e.preventDefault(); e.stopPropagation(); }
        return;
      }
      const uses = [b.sourceClick.mouse, b.sourceDrag.mouse].some((m) => m && m.startsWith(btn));
      if (!uses) return;
      e.preventDefault();
      e.stopPropagation();
      if (btn === 'middle') blockPasteUntil = Date.now() + 60000; // until shortly after the release
      g = { pointerId: e.pointerId, btn, x0: e.clientX, y0: e.clientY, pos0, sel, moved: false, mode: null };
      try { el.setPointerCapture(e.pointerId); } catch { /* gone */ }
    };
    const gMove = (e) => {
      if (!g || g.pointerId !== e.pointerId || g.cancelled) return;
      if (!g.moved && Math.hypot(e.clientX - g.x0, e.clientY - g.y0) > 5) g.moved = true;
      g.x = e.clientX; g.y = e.clientY;
      if (!g.mode && g.moved) {
        const b = binds();
        if ((g.btn !== 'left' && b.sourceDrag.mouse === `${g.btn}-drag`) || (g.btn === 'left' && g.keyMode)) g.mode = 'drag';
      }
      if (g.mode === 'drag' && g.pos0 != null) {
        const p = posAt(e.clientX, e.clientY);
        if (p != null) { g.pos1 = p; showRange(g.pos0, p); }
      }
    };
    const gUp = (e) => {
      if (!g || g.pointerId !== e.pointerId) return;
      const cur = g;
      g = null;
      if (cur.btn !== 'left') { e.preventDefault(); e.stopPropagation(); try { el.releasePointerCapture(e.pointerId); } catch { /* released */ } }
      if (cur.btn === 'middle') blockPasteUntil = Date.now() + 300;
      clearRange();
      if (cur.cancelled || !cbs.current.onGestureNote) return;
      const doc = v.state.doc;
      if (cur.mode === 'drag') {
        const p1 = posAt(e.clientX, e.clientY) ?? cur.pos1;
        if (cur.pos0 == null || p1 == null || p1 === cur.pos0) return;
        // A left drag already moved the selection; keep the editor's caret where the user put it.
        cbs.current.onGestureNote(noteInfo(doc, Math.min(cur.pos0, p1), Math.max(cur.pos0, p1)));
        return;
      }
      if (cur.moved) return;
      const p = posAt(e.clientX, e.clientY);
      if (p == null) return;
      const s0 = cur.sel;
      const inSel = s0 && !s0.empty && p >= s0.from && p <= s0.to;
      if (cur.btn === 'left') {
        if (cur.shiftClick) {
          cbs.current.onGestureNote(inSel ? noteInfo(doc, s0.from, s0.to) : noteInfo(doc, p, p));
        }
        return;
      }
      if (binds().sourceClick.mouse !== `${cur.btn}-click`) return;
      cbs.current.onGestureNote(inSel ? noteInfo(doc, s0.from, s0.to) : noteInfo(doc, p, p));
    };
    // The right button and its menu stay with the browser.
    const gCtx = () => {};
    const gAux = (e) => { if (gOn() && e.button === 1 && [binds().sourceClick.mouse, binds().sourceDrag.mouse].some((m) => m && m.startsWith('middle'))) e.preventDefault(); };
    const gPaste = (e) => { if (Date.now() < blockPasteUntil) { blockPasteUntil = 0; e.preventDefault(); e.stopPropagation(); } };
    el.addEventListener('paste', gPaste, true);
    const gKeyDown = (e) => {
      const k = keyName(e);
      if (e.key === 'Escape' && g && !g.cancelled && (g.mode || g.btn !== 'left')) { e.preventDefault(); e.stopPropagation(); g.cancelled = true; clearRange(); return; }
      if (!k) return;
      heldKeys.add(k);
      // The key pressed during an ordinary left drag: the range from the original press.
      if (g && g.btn === 'left' && !g.mode && !g.cancelled && binds().sourceDrag.key === k && gOn()) {
        e.preventDefault();
        g.keyMode = k; g.mode = 'drag';
        const p = g.x != null ? posAt(g.x, g.y) : v.state.selection.main.head;
        if (p != null) { g.pos1 = p; showRange(g.pos0, p); }
      } else if (g && g.mode === 'drag' && k === 'Space') e.preventDefault();
    };
    const gKeyUp = (e) => { const k = keyName(e); if (k) heldKeys.delete(k); };
    const gMouseMove = (e) => { if (g && g.mode === 'drag' && g.btn === 'left') e.preventDefault(); };
    el.addEventListener('pointerdown', gDown, true);
    window.addEventListener('pointermove', gMove, true);
    window.addEventListener('pointerup', gUp, true);
    el.addEventListener('contextmenu', gCtx);
    el.addEventListener('auxclick', gAux);
    window.addEventListener('keydown', gKeyDown, true);
    window.addEventListener('keyup', gKeyUp, true);
    window.addEventListener('mousemove', gMouseMove, true);
    const gCancel = () => { if (g) { g = null; clearRange(); blockPasteUntil = 0; } };
    window.addEventListener('pointercancel', gCancel, true);
    const onWheel = (e) => {
      if (!(e.ctrlKey || e.metaKey) || !cbs.current.onFontSize) return;
      e.preventDefault();
      const next = Math.min(32, Math.max(8, cbs.current.fontSize + (e.deltaY < 0 ? 1 : -1)));
      cbs.current.onFontSize(next);
    };
    host.current.addEventListener('wheel', onWheel, { passive: false });
    // Scrolling the user did (not scrolling WebAiTeX did for synchronisation).
    const onScroll = () => { if (performance.now() > programmatic.current && cbs.current.onUserScroll) cbs.current.onUserScroll(); };
    v.scrollDOM.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(pending);
      v.scrollDOM.removeEventListener('scroll', onScroll);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', pointerDown);
      window.removeEventListener('pointerup', pointerUp);
      window.removeEventListener('pointercancel', cancel);
      el.removeEventListener('pointerdown', gDown, true);
      window.removeEventListener('pointermove', gMove, true);
      window.removeEventListener('pointerup', gUp, true);
      el.removeEventListener('contextmenu', gCtx);
      el.removeEventListener('paste', gPaste, true);
      el.removeEventListener('auxclick', gAux);
      window.removeEventListener('keydown', gKeyDown, true);
      window.removeEventListener('keyup', gKeyUp, true);
      window.removeEventListener('mousemove', gMouseMove, true);
      window.removeEventListener('pointercancel', gCancel, true);
      if (hist.current) detachEditor(hist.current.repo, hist.current.path, v);
      v.destroy();
      view.current = null;
    };
  }, []);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    if (value != null && value !== v.state.doc.toString()) {
      applying.current = true;
      // Text from outside (loading, an agent's edit): one minimal change, undoable on its own.
      const spec = externalChange(v.state, value);
      if (spec) v.dispatch(spec);
      applying.current = false;
    }
  }, [value]);

  useEffect(() => { if (view.current) view.current.dispatch({ effects: ro.current.reconfigure(EditorState.readOnly.of(readOnly)) }); }, [readOnly]);
  useEffect(() => { if (view.current) view.current.dispatch({ effects: lang.current.reconfigure(languageFor(path || '')) }); }, [path]);
  // Light or dark follows the device: reconfiguring keeps the cursor, selection and undo history.
  useEffect(() => onSchemeChange((dark) => { if (view.current) view.current.dispatch({ effects: scheme.current.reconfigure(schemeTheme(dark)) }); }), []);
  useEffect(() => { if (view.current) view.current.dispatch({ effects: theme.current.reconfigure(EditorView.theme({ '&': { fontSize: `${fontSize}px` } })) }); }, [fontSize]);
  useEffect(() => { if (view.current) view.current.dispatch({ effects: keys.current.reconfigure(keymap.of(extraKeys)) }); }, [extraKeys]);

  useEffect(() => { view.current?.dispatch({ effects: wrap.current.reconfigure(wordWrap ? EditorView.lineWrapping : []) }); }, [wordWrap]);
  useEffect(() => { view.current?.dispatch({ effects: indent.current.reconfigure(indentConfig(tabWidth, indentWithTabs)) }); }, [tabWidth, indentWithTabs]);

  useEffect(() => {
    const numberFormat = firstLine === 1 ? {} : { formatNumber: (n) => String(n + firstLine - 1) };
    view.current?.dispatch({ effects: numbers.current.reconfigure(showNumbers ? [lineNumbers(numberFormat), highlightActiveLineGutter()] : []) });
  }, [firstLine, showNumbers]);

  const notesKey = JSON.stringify(sourceNotes || []);
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const doc = v.state.doc;
    const span = (a) => {
      if (!a || !(a.startLine <= doc.lines)) return null;
      const line = doc.line(a.startLine);
      const end = doc.line(Math.min(doc.lines, a.endLine || a.startLine));
      // Notes made in a rendered preview carry whole lines (no columns).
      const from = Math.min(line.to, line.from + (a.startColumn ?? 0));
      return { from, to: Math.max(from, Math.min(end.to, end.from + (a.endColumn ?? end.length))), lineStart: line.from };
    };
    const ranges = [];
    const cur = span(sourceAnchor);
    if (cur) ranges.push((cur.to === cur.from ? Decoration.widget({ widget: new SourceCaret() }) : Decoration.mark({ class: 'source-note-range' })).range(cur.from, cur.to));
    // Every other Note of the draft in this file: a light mark; each with its number beside its first line (update29).
    for (const n of sourceNotes || []) {
      const r = span(n.source);
      if (!r) continue;
      if (!n.current && r.to > r.from) ranges.push(Decoration.mark({ class: 'cm-note-other' }).range(r.from, r.to));
      ranges.push(Decoration.widget({ widget: new NoteNumber(n.id, n.num, n.color), side: -1 }).range(r.lineStart));
    }
    v.dispatch({ effects: setNoteRange.of(ranges.length ? Decoration.set(ranges, true) : Decoration.none) });
  }, [sourceAnchor, value, notesKey]);

  if (apiRef) {
    apiRef.current = {
      view: () => view.current,
      focus: () => view.current && view.current.focus(),
      /** Show a line; false while the editor isn't created yet. */
      gotoLine(line, col = 0, { flash = true, length = 0 } = {}) {
        const v = view.current;
        if (!v) return false;
        const ln = v.state.doc.line(Math.min(Math.max(1, line), v.state.doc.lines));
        const from = Math.min(ln.from + Math.max(0, col), ln.to);
        v.dispatch({ selection: { anchor: from, head: Math.min(from + length, ln.to) }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
        if (flash) {
          v.dispatch({ effects: setFlash.of(Decoration.set([lineFlash.range(ln.from)])) });
          clearTimeout(flashTimer.current);
          flashTimer.current = setTimeout(() => { if (view.current) view.current.dispatch({ effects: setFlash.of(Decoration.none) }); }, 1500);
        }
      },
      setSearchMarks(matches, current) {
        const v = view.current;
        if (!v) return;
        const ranges = [];
        for (const m of matches) {
          if (m.line > v.state.doc.lines) continue;
          const ln = v.state.doc.line(m.line);
          const from = ln.from + m.column;
          const to = Math.min(ln.to, from + m.length);
          if (to > from) ranges.push((m === current ? markCurrent : markSearch).range(from, to));
        }
        ranges.sort((a, b) => a.from - b.from);
        v.dispatch({ effects: setMarks.of(Decoration.set(ranges, true)) });
      },
      cursor() {
        const v = view.current;
        if (!v) return null;
        const pos = v.state.selection.main.head;
        const ln = v.state.doc.lineAt(pos);
        return { line: ln.number, column: pos - ln.from };
      },
      getText: () => (view.current ? view.current.state.doc.toString() : ''),
      /** Source line (and fraction within it) at the vertical centre of the viewport. */
      centerLine() {
        const v = view.current;
        if (!v) return null;
        const rect = v.scrollDOM.getBoundingClientRect();
        const y = rect.top + v.scrollDOM.clientHeight / 2 - v.documentTop;
        const block = v.lineBlockAtHeight(Math.max(0, y));
        const ln = v.state.doc.lineAt(block.from);
        return { line: ln.number, frac: block.height ? Math.min(1, Math.max(0, (y - block.top) / block.height)) : 0, total: v.state.doc.lines, text: ln.text };
      },
      /** Scroll a line to the centre without moving the cursor, the selection or focus. */
      scrollToLine(line, frac = 0) {
        const v = view.current;
        if (!v) return;
        const ln = v.state.doc.line(Math.min(Math.max(1, line), v.state.doc.lines));
        const block = v.lineBlockAt(ln.from);
        const dom = v.scrollDOM;
        const center = dom.getBoundingClientRect().top + dom.clientHeight / 2 - v.documentTop;
        programmatic.current = performance.now() + 250;
        dom.scrollTop = Math.max(0, dom.scrollTop + block.top + block.height * frac - center);
      },
    };
  }

  return <div class="code-editor" ref={host} />;
}
