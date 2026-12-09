// "Edit code here": edit the matching lines (plus three lines of context)
// of the original file without leaving the PDF. A click on a word of the
// Note's quotation shows that word's source in the open editor.
import { useEffect, useRef, useState } from 'preact/hooks';
import { locateInSource } from '../../shared/texlocate.js';
import { api } from '../api.js';
import { useStore, setState } from '../store.js';
import { t } from '../i18n.js';
import { errorToast, toast } from '../actions.js';
import { CodeEditor } from './CodeEditor.jsx';

// Unsaved inline edits survive collapsing or hiding their Note (keyed by Note id).
const buffers = new Map();

export function InlineSourceEditor({ source, onClose, onSaved, target = null, at = 0, persistKey = null, autoFocus = true }) {
  const repo = useStore((s) => s.repo);
  const kept = persistKey ? buffers.get(persistKey) : null;
  const usable = kept && kept.file === source.file && kept.startLine === source.startLine ? kept : null;
  const [snip, setSnip] = useState(usable ? usable.snip : null);
  const [error, setError] = useState(null);
  const text = useRef(usable ? usable.text : '');
  const initial = useRef(usable ? usable.text : null);
  const keep = (v) => { if (persistKey && snip) buffers.set(persistKey, { file: source.file, startLine: source.startLine, snip, text: v }); };
  const forget = () => { if (persistKey) buffers.delete(persistKey); };
  const ed = useRef();
  const box = useRef();
  const [found, setFound] = useState(null);

  useEffect(() => {
    if (usable) return;
    api.post('/api/paper/snippet', { repo: repo.path, file: source.file, from: source.startLine, to: source.endLine || source.startLine, context: 3 })
      .then((r) => { setSnip(r); text.current = r.lines.join('\n'); })
      .catch((e) => setError(e.message));
  }, [source.file, source.startLine, source.endLine]);

  useEffect(() => {
    if (!snip || !ed.current) return undefined;
    // Register as the focused inline edit for the sync shortcut (Cmd+Control+J / Ctrl+Alt+J).
    const focusIn = () => setState({ focusedInlineEdit: { file: snip.file, line: (ed.current.cursor() || { line: 1 }).line + snip.from - 1 } });
    const v = ed.current.view && ed.current.view();
    if (v) v.dom.addEventListener('focusin', focusIn);
    return () => { if (v) v.dom.removeEventListener('focusin', focusIn); };
  }, [snip]);

  // Show the clicked word (or the Note's lines) in the buffer as it is now,
  // so unsaved edits stay and an open editor is reused.
  useEffect(() => {
    if (!snip) return undefined;
    const h = setTimeout(() => {
      const api0 = ed.current;
      const v = api0 && api0.view && api0.view();
      if (!v) return;
      const lines = v.state.doc.toString().split('\n');
      const hit = locateInSource(lines, snip.from, { from: snip.matchFrom, to: snip.matchTo }, target || {});
      api0.gotoLine(hit.line - snip.from + 1, hit.column, { flash: true, length: hit.length });
      // An editor restored when its Note reappears leaves the focus (and the
      // prompt's caret) alone; one the user just opened or moved takes it.
      if (snip.writable && autoFocus) v.contentDOM.focus({ preventScroll: true });
      setFound({ ...hit, word: target && target.word });
      // Within the popup only (it scrolls inside when taller than the view); the document stays.
      const pop = box.current && box.current.closest('.note-popup');
      if (pop && pop.scrollHeight > pop.clientHeight) {
        const r = box.current.getBoundingClientRect(), pr = pop.getBoundingClientRect();
        if (r.bottom > pr.bottom) pop.scrollTop += Math.min(r.bottom - pr.bottom, r.top - pr.top);
        else if (r.top < pr.top) pop.scrollTop -= pr.top - r.top;
      }
    }, 30);
    return () => clearTimeout(h);
  }, [snip, at]);

  const save = async () => {
    try {
      await api.post('/api/paper/snippet-save', { repo: repo.path, file: snip.file, from: snip.from, original: snip.lines, text: text.current });
      toast(t('Saved {f}', { f: snip.file }));
      forget();
      setState({ focusedInlineEdit: null });
      if (onSaved) onSaved(); else onClose();
    } catch (e) { errorToast(e); }
  };

  if (error) return <div class="inline-src error">{error}</div>;
  if (!snip) return <div class="inline-src">{t('Loading…')}</div>;
  return (
    <div class="inline-src" ref={box} onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
      <div class="inline-src-head"><code>{snip.file}</code><span>:{snip.matchFrom}{snip.matchTo !== snip.matchFrom ? `–${snip.matchTo}` : ''}</span>
        {found && found.word && <span class={`inline-src-found ${found.exact ? '' : 'approx'}`}>{found.exact ? t('“{w}” on line {n}', { w: found.word, n: found.line }) : t('“{w}” could not be matched word for word; showing line {n}', { w: found.word, n: found.line })}</span>}
      </div>
      <div class="inline-src-lines" style={{ '--first-line': snip.from }}>
        <CodeEditor path={snip.file} firstLine={snip.from} value={initial.current != null ? initial.current : snip.lines.join('\n')} readOnly={!snip.writable} apiRef={ed} fontSize={13}
          onCursor={(line) => setState({ focusedInlineEdit: { file: snip.file, line: line + snip.from - 1 } })}
          onChange={(v) => { text.current = v; keep(v); }} onSave={save} />
      </div>
      <div class="inline-src-actions">
        <span class="muted small">{t('Lines {a}–{b}', { a: snip.from, b: snip.to })}</span>
        <span class="spacer" />
        <button class="btn" onClick={() => { forget(); setState({ focusedInlineEdit: null }); onClose(); }}>{t('Cancel')}</button>
        <button class="btn primary" disabled={!snip.writable} onClick={save}>{t('Save')}</button>
      </div>
    </div>
  );
}
