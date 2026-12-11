// A Note's code quotation, editable in place (0.4.0 §7): the pencil in the
// popup's top row, or a right-click on a word of the quote, turns the quote
// box into an editor of the same text, with the caret where clicked.
//
// It edits the file's one document (edithistory.js), not a copy: typing here
// changes the TeX tab at once and the other way round, saving and automatic
// builds follow the editor's rules, and Cmd/Ctrl+Z steps the file's shared
// history. The box shows the file between the quote's two ends (the excluded
// parts struck through, as in the read-only box); text typed at either end
// belongs to it, and the Note's quote follows every change (notes.js).
// Esc or the pencil turns it back to read-only.
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { EditorState, EditorSelection, StateEffect, StateField, Annotation, Compartment, Transaction } from '@codemirror/state';
import { EditorView, Decoration, keymap, drawSelection } from '@codemirror/view';
import { defaultKeymap } from '@codemirror/commands';
import { syntaxHighlighting } from '@codemirror/language';
import { holdFile, releaseHold, fileDoc, changeFile, onFileEdit, undoFile, redoFile, minimalChange } from '../edithistory.js';
import { languageFor, highlightStyle, schemeTheme } from './CodeEditor.jsx';
import { isDark, onSchemeChange } from '../colorscheme.js';
import { sentRange, refreshSourceQuote } from '../../shared/texquote.js';
import { getState, setState } from '../store.js';
import { findNote, updateNote, errorToast } from '../actions.js';
import { snapshotStart } from '../../shared/notefollow.js';
import { quoteSpans } from '../../shared/mdquote.js';
import { t } from '../i18n.js';

const mirror = Annotation.define();
const setMarks = StateEffect.define();
const marksField = StateField.define({
  create: () => Decoration.none,
  update(v, tr) {
    let out = v.map(tr.changes);
    for (const e of tr.effects) if (e.is(setMarks)) out = e.value;
    return out;
  },
  provide: (f) => EditorView.decorations.from(f),
});
const excludedMark = Decoration.mark({ class: 'quote-part excluded' });

/** The quote's window in the note's snapshot: [lo, hi] (offsets into texSource.text). */
const windowOf = (n) => {
  const [a, b] = sentRange(n);
  return [Math.min(a, n.texSource.qs), Math.max(b, n.texSource.qe)];
};

export function QuoteEditor({ note, caret = null, onClose }) {
  const repo = getState().repo.path;
  const file = note.texSource.file;
  const host = useRef();
  const view = useRef(null);
  const win = useRef(null); // the window in the file: [from, to]
  const close = useRef(onClose);
  close.current = onClose;
  const holder = `quote:${note.id}`;

  /** The excluded parts, from the Note as it is now. */
  const marks = () => {
    const v = view.current;
    const w = win.current;
    if (!v || !w) return;
    const n = findNote(note.id);
    const doc = fileDoc(repo, file);
    const at = n && n.texSource ? snapshotStart(doc, n.texSource) : null;
    const out = [];
    if (at != null) {
      const [a, b] = sentRange(n);
      const [lo, hi] = windowOf(n);
      const len = v.state.doc.length;
      const loc = (x) => Math.max(0, Math.min(len, at + x - w[0]));
      for (const [x, y] of [[lo, a], [b, hi]]) {
        const p = loc(x);
        const q = loc(y);
        if (q > p) out.push(excludedMark.range(p, q));
      }
    }
    v.dispatch({ effects: setMarks.of(Decoration.set(out, true)), annotations: mirror.of(true) });
  };

  /** The editor's text again from the file (after a change elsewhere, or one the file refused). */
  const sync = () => {
    const v = view.current;
    const w = win.current;
    const doc = fileDoc(repo, file);
    if (!v || !w || !doc) return;
    const want = doc.sliceString(Math.min(w[0], doc.length), Math.min(w[1], doc.length));
    const ch = minimalChange(v.state.doc.toString(), want);
    if (ch) v.dispatch({ changes: ch, annotations: [mirror.of(true), Transaction.addToHistory.of(false)] });
    marks();
  };

  useEffect(() => {
    let alive = true;
    let off = null;
    let offScheme = null;
    const scheme = new Compartment();
    holdFile(repo, file, holder).then(() => {
      if (!alive) return;
      const doc = fileDoc(repo, file);
      let n = findNote(note.id);
      if (!doc || !n || !n.texSource) { close.current(); return; }
      let at = snapshotStart(doc, n.texSource);
      if (at == null) {
        // The file changed while nothing followed it: the quote is found again on its lines.
        const texSource = refreshSourceQuote(n.texSource, doc.toString().split('\n'), (text) => quoteSpans(n.texSource, text));
        updateNote(n.id, { texSource, texRange: null });
        n = findNote(note.id);
        at = snapshotStart(doc, texSource);
        if (at == null) { errorToast(new Error(t('The source of this quotation could not be located: there is no SyncTeX mapping for it.'))); close.current(); return; }
      }
      const [lo, hi] = windowOf(n);
      win.current = [at + lo, at + hi];
      const [a] = sentRange(n);
      const len = hi - lo;
      const start = Math.max(0, Math.min(len, caret != null ? caret : a - lo));
      const v = new EditorView({
        parent: host.current,
        state: EditorState.create({
          doc: doc.sliceString(win.current[0], win.current[1]),
          selection: EditorSelection.cursor(start),
          extensions: [
            EditorView.lineWrapping, drawSelection(), marksField,
            syntaxHighlighting(highlightStyle, { fallback: true }), languageFor(file), scheme.of(schemeTheme(isDark())),
            EditorView.domEventHandlers({
              keydown(e) {
                // Esc: back to read-only (the popup stays open).
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current(); return true; }
                return false;
              },
            }),
            keymap.of([
              { key: 'Mod-z', preventDefault: true, run: () => { undoFile(repo, file); return true; } },
              { key: 'Mod-Shift-z', preventDefault: true, run: () => { redoFile(repo, file); return true; } },
              { key: 'Mod-y', preventDefault: true, run: () => { redoFile(repo, file); return true; } },
              ...defaultKeymap,
            ]),
            EditorView.updateListener.of((u) => {
              if (u.docChanged && !u.transactions.some((tr) => tr.annotation(mirror))) {
                // Typing here edits the file (its editor, or its stored document).
                const w = win.current;
                const specs = [];
                u.changes.iterChanges((fA, tA, _fB, _tB, ins) => specs.push({ from: fA + w[0], to: tA + w[0], insert: ins.toString() }));
                const ev = u.transactions.map((tr) => tr.annotation(Transaction.userEvent)).find(Boolean) || 'input';
                if (!changeFile(repo, file, specs, ev)) queueMicrotask(sync);
              }
              if (u.selectionSet || u.docChanged) {
                // The sync shortcut (Cmd+Control+J / Ctrl+Alt+J) from here shows this line in the TeX editor.
                const d = fileDoc(repo, file);
                const pos = win.current[0] + u.state.selection.main.head;
                if (d && pos <= d.length) setState({ focusedInlineEdit: { file, line: d.lineAt(pos).number } });
              }
            }),
          ],
        }),
      });
      view.current = v;
      // Every change of the file moves the window; text typed at either end belongs to it.
      off = onFileEdit(({ repo: r, path, changes }) => {
        if (r !== repo || path !== file || !win.current) return;
        win.current = [changes.mapPos(win.current[0], -1), changes.mapPos(win.current[1], 1)];
        queueMicrotask(sync);
      });
      offScheme = onSchemeChange((dark) => { if (view.current) view.current.dispatch({ effects: scheme.reconfigure(schemeTheme(dark)) }); });
      marks();
      v.focus();
      // The caret in sight; opened with the pencil, the selection's start at the top (one line above it).
      const lh = v.defaultLineHeight || 18;
      v.dispatch({ effects: EditorView.scrollIntoView(start, caret != null ? { y: 'center' } : { y: 'start', yMargin: lh }) });
    });
    return () => {
      alive = false;
      if (off) off();
      if (offScheme) offScheme();
      if (view.current) { view.current.destroy(); view.current = null; }
      releaseHold(repo, file, holder);
      const f = getState().focusedInlineEdit;
      if (f && f.file === file) setState({ focusedInlineEdit: null });
    };
  }, []);

  // The Note changed (its range, or the edit it followed): the struck-through parts again.
  useLayoutEffect(() => { marks(); }, [note.texSource, note.texRange]);

  return <div class="note-quote source-quote quote-editor" data-source="yes" ref={host} onClick={(e) => e.stopPropagation()} />;
}
