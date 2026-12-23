// A text file in the editor: loading, autosave, external changes and conflicts.
import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'preact/hooks';
import { api } from '../api.js';
import { useStore, getState, setState, subscribe } from '../store.js';
import { t } from '../i18n.js';
import { errorToast, toast, setDeleted } from '../actions.js';
import { NoTextNotice } from './FileViews.jsx';
import { editorDefaults, viewPref } from '../prefs.js';
import { CodeEditor } from './CodeEditor.jsx';
import { settled, editorUpdated } from '../edithistory.js';
import { IconLock } from './icons.jsx';

const AUTOSAVE_MS = 900;

// Files read ahead (a paper's code pane prepared while idle): the next pane
// that opens one takes its text from here. A change of the file drops it.
const prefetched = new Map(); // `${repo}\n${path}` → Promise<file | null>
let lastFsChange = null;
subscribe(() => {
  const c = getState().fsChange;
  if (!c || c === lastFsChange) return;
  lastFsChange = c;
  for (const k of [...prefetched.keys()]) if ((c.paths || []).includes(k.slice(k.indexOf('\n') + 1))) prefetched.delete(k);
});
/** Read a text file ahead of the pane that will show it. */
export function prefetchFile(repo, path) {
  const k = `${repo}\n${path}`;
  if (!repo || !path || prefetched.has(k)) return;
  prefetched.set(k, api.get('/api/repo/file', { repo, path }).catch(() => null));
}
async function readFile(repo, path) {
  const k = `${repo}\n${path}`;
  const pre = prefetched.get(k);
  prefetched.delete(k);
  return (pre && await pre) || api.get('/api/repo/file', { repo, path });
}

// Panes with unsaved edits, so downloads and "Close other tabs" can save first.
const liveSaves = new Set();

/** Save Again (a deleted file's bar): write the unsaved edits of the panes on path back to disk. */
export function saveFileAgain(path) {
  return Promise.all([...liveSaves].filter((e) => e.path === path).map((e) => e.saveAgain()));
}

/** The text a source pane holds for path ({ text, encoding }), or null: a deleted file's Restore writes it back. */
export function heldText(path) {
  for (const e of liveSaves) if (e.path === path) { const h = e.held(); if (h) return h; }
  return null;
}

/** Whether a pane has unsaved edits (dirtyFiles: { path: true }, for the deleted file's bar). */
function markDirty(path, dirty) {
  const cur = !!(getState().dirtyFiles || {})[path];
  if (cur === dirty) return;
  setState((st) => { const d = { ...(st.dirtyFiles || {}) }; if (dirty) d[path] = true; else delete d[path]; return { dirtyFiles: d }; });
}

export function TextFilePane({ editHistory = true, path, apiRef, reveal, extraKeys, header, onCursor, searchMarks, sourceTools, onSourceNote, sourceAnchor, sourceNotes = null, onFontSize, onUserScroll, onText, assist, onGestureNote }) {
  const repo = useStore((s) => s.repo);
  const fsChange = useStore((s) => s.fsChange);
  const ed = useStore((s) => editorDefaults(s));
  const encodings = useStore((s) => (s.serverInfo && s.serverInfo.encodings) || ['UTF-8']);
  const defaultFontSize = useStore((s) => s.codeFontSize || editorDefaults(s).fontSize);
  const showStatus = useStore((s) => !!sourceTools && viewPref(sourceTools, 'showStatusBar', s) !== false);
  const showNumbers = useStore((s) => viewPref(sourceTools || {}, 'showLineNumbers', s) !== false);
  const wordWrap = useStore((s) => viewPref(sourceTools || {}, 'wordWrap', s) !== false);
  const deleted = useStore((s) => !!(s.deletedFiles && s.deletedFiles[path]));
  const deletedRef = useRef(deleted);
  deletedRef.current = deleted;
  const [file, setFile] = useState({ loading: true });
  const [cursor, setCursor] = useState({ line: 1, column: 0, total: null });
  const textRef = useRef('');
  const saved = useRef({ text: '', mtimeMs: 0 });
  const timer = useRef(null);
  const editorApi = useRef(null);
  const dirtyRef = useRef(false);
  const onTextRef = useRef(onText);
  const encodingRef = useRef('UTF-8');
  onTextRef.current = onText;

  const load = useCallback(async ({ keepCursor = false } = {}) => {
    try {
      await settled(repo.path, path); // an Undo or Redo from the preview being saved
      const r = await readFile(repo.path, path);
      saved.current = { text: r.text, mtimeMs: r.mtimeMs }; editorUpdated(repo.path, path, { mtimeMs: r.mtimeMs, writable: !!r.writable });
      textRef.current = r.text;
      dirtyRef.current = false;
      markDirty(path, false);
      encodingRef.current = r.encoding || 'UTF-8';
      setFile({ loading: false, path, text: r.text, writable: r.writable, kind: r.kind, realPath: r.realPath, mtimeMs: r.mtimeMs, conflict: false, encoding: r.encoding || 'UTF-8' });
      onTextRef.current?.(r.text);
    } catch (e) {
      setFile({ loading: false, error: e.message, noText: (e.status === 415 || e.status === 413) && e.data ? e.data : null });
    }
  }, [repo && repo.path, path]);

  useEffect(() => { setFile({ loading: true }); load(); }, [path]);

  // again: Save Again, which writes a deleted file back; otherwise a deleted
  // file is not saved (the server refuses to recreate it, too).
  const save = useCallback(async (opts) => {
    const again = !!(opts && opts.again === true);
    clearTimeout(timer.current);
    if (!dirtyRef.current || !file.writable) return;
    if (deletedRef.current && !again) return;
    const text = textRef.current;
    const encoding = encodingRef.current;
    try {
      const r = await api.put('/api/repo/file', { repo: repo.path, path, text, expectedMtime: saved.current.mtimeMs, encoding, ...(again ? { recreate: true } : {}) });
      if (again) setDeleted({ [path]: false });
      // A TeX encoding directive kept in step with the new encoding.
      const written = typeof r.text === 'string' ? r.text : text;
      saved.current = { text: written, mtimeMs: r.mtimeMs };
      editorUpdated(repo.path, path, { mtimeMs: r.mtimeMs });
      if (textRef.current === text) {
        dirtyRef.current = false;
        markDirty(path, false);
        if (written !== text) { textRef.current = written; onTextRef.current?.(written); }
      }
      setFile((f) => ({ ...f, mtimeMs: r.mtimeMs, savedAt: Date.now(), dirty: dirtyRef.current, encoding: r.encoding || encoding, pendingEncoding: null, ...(written !== text && textRef.current === written ? { text: written } : {}) }));
    } catch (e) {
      if (e.status === 409 && e.data && e.data.deleted) setDeleted({ [path]: true }); // the tab's bar says so
      else if (e.status === 409) setFile((f) => ({ ...f, conflict: true }));
      else if (e.status === 422 && e.data && e.data.unrepresentable) {
        // Nothing was written: report the characters and keep the previous encoding.
        const list = e.data.unrepresentable.slice(0, 6).map((c) => t('“{c}” at line {l}, column {k}', { c: c.char, l: c.line, k: c.column })).join('; ');
        encodingRef.current = file.encoding || 'UTF-8';
        setFile((f) => ({ ...f, pendingEncoding: null }));
        toast(t('Not saved in {e}: {list}{more}', { e: encoding, list, more: e.data.unrepresentable.length > 6 ? ' …' : '' }), 'error', 9000);
      } else errorToast(e);
    }
  }, [repo && repo.path, path, file.writable, file.encoding]);

  // Downloads and tab closing save pending edits first.
  useEffect(() => {
    const entry = {
      path, flush: () => (dirtyRef.current ? save() : Promise.resolve()), saveAgain: () => save({ again: true }),
      held: () => (typeof textRef.current === 'string' ? { text: textRef.current, encoding: encodingRef.current || null } : null),
    };
    liveSaves.add(entry);
    return () => liveSaves.delete(entry);
  }, [path, save]);

  // External changes (agent edits, Replace All, review rejections).
  useEffect(() => {
    if (!fsChange || !fsChange.paths.includes(path)) return;
    (async () => {
      try {
        const r = await api.get('/api/repo/file', { repo: repo.path, path });
        if (r.text === textRef.current) { saved.current = { text: r.text, mtimeMs: r.mtimeMs }; editorUpdated(repo.path, path, { mtimeMs: r.mtimeMs }); return; }
        if (r.writable !== file.writable) { load(); return; } // a build started or stopped making it
        if (r.text === saved.current.text) return;
        if (!dirtyRef.current) {
          saved.current = { text: r.text, mtimeMs: r.mtimeMs }; editorUpdated(repo.path, path, { mtimeMs: r.mtimeMs });
          textRef.current = r.text;
          setFile((f) => ({ ...f, text: r.text, mtimeMs: r.mtimeMs }));
          onTextRef.current?.(r.text);
        } else setFile((f) => ({ ...f, conflict: true }));
      } catch { /* deleted */ }
    })();
  }, [fsChange]);
  // Whether a build makes this file is known once it has run.
  const builds = useStore((s) => Object.values(s.paperStatus || {}).reduce((n, p) => n + (p.buildCount || 0), 0));
  const buildsSeen = useRef(builds);
  useEffect(() => {
    if (buildsSeen.current === builds) return;
    buildsSeen.current = builds;
    if (file.loading || file.error || dirtyRef.current) return;
    api.get('/api/repo/file', { repo: repo.path, path }).then((r) => { if (r.kind !== file.kind && !dirtyRef.current) load(); }).catch(() => {});
  }, [builds]);

  useEffect(() => () => { if (dirtyRef.current) save(); markDirty(path, false); }, [path]);

  // The line to show: in the same task as the render that brings it when the
  // editor is there already (a prepared code pane), else once it is created
  // (the passive effect, after the editor's own); not both for one render.
  const shownInLayout = useRef(false);
  const doReveal = () => {
    if (!reveal || !reveal.line || !editorApi.current || file.loading || file.path !== path) return false;
    if (reveal.file && reveal.file !== path) return false;
    // false: the editor isn't created yet (a file just loaded).
    return editorApi.current.gotoLine(reveal.line, reveal.column || 0, { flash: reveal.flash !== false, length: reveal.length || 0 }) !== false;
  };
  useLayoutEffect(() => { shownInLayout.current = doReveal(); }, [reveal && reveal.at, file.loading, file.path]);
  useEffect(() => { if (!shownInLayout.current) doReveal(); shownInLayout.current = false; }, [reveal && reveal.at, file.loading, file.path]);

  useEffect(() => {
    if (searchMarks && editorApi.current && !file.loading) editorApi.current.setSearchMarks(searchMarks.matches, searchMarks.current);
  }, [searchMarks, file.loading, file.text]);

  if (apiRef) {
    apiRef.current = {
      ...(editorApi.current || {}),
      editor: () => editorApi.current,
      save,
      reload: load,
      isDirty: () => dirtyRef.current,
    };
  }

  if (file.loading) return <div class="pane-message">{t('Loading…')}</div>;
  if (file.noText) return <NoTextNotice path={path} size={file.noText.size} large={file.noText.kind === 'large'} />;
  if (file.error) return <div class="pane-message error">{file.error}</div>;

  return (
    <div class="text-pane">
      {header}
      {(!file.writable || file.conflict) && (
        <div class={`file-banner ${file.conflict ? 'warn' : ''}`}>
          {file.conflict ? (
            <>
              <span>{t('This file changed on disk while you were editing.')}</span>
              <button class="btn small" onClick={() => load()}>{t('Load disk version')}</button>
              <button class="btn small" onClick={async () => { saved.current.mtimeMs = (await api.get('/api/repo/file', { repo: repo.path, path })).mtimeMs; setFile((f) => ({ ...f, conflict: false })); save(); }}>{t('Keep my version')}</button>
            </>
          ) : (
            <><IconLock size={14} /><span>{file.kind === 'build' ? t('Generated by the build; the next build overwrites it.') : file.realPath ? t('Read-only here: this file links to {p}, outside the repository.', { p: file.realPath }) : t('Read-only file')}</span></>
          )}
        </div>
      )}
      <CodeEditor
        path={path}
        history={editHistory === false ? null : { repo: repo.path, path, meta: { writable: !!file.writable, mtimeMs: file.mtimeMs, encoding: file.encoding } }}
        value={file.text}
        readOnly={!file.writable || !!onSourceNote}
        apiRef={editorApi}
        fontSize={sourceTools?.texFontSize || defaultFontSize}
        tabWidth={ed.tabWidth}
        indentWithTabs={ed.indentWithTabs}
        assist={assist || null}
        onGestureNote={onGestureNote ? (info) => onGestureNote(info, file.writable) : null}
        onFontSize={onFontSize || ((n) => setState({ codeFontSize: n }))}
        extraKeys={extraKeys}
        showNumbers={showNumbers}
        wordWrap={wordWrap}
        onUserScroll={onUserScroll}
        sourceAnchor={sourceAnchor} sourceNotes={sourceNotes}
        onSourceNote={onSourceNote && ((info) => onSourceNote(info, file.writable))}
        onCursor={(line, column, total) => {
          if (sourceTools) setCursor({ line, column, total });
          onCursor?.(line, column);
        }}
        onSave={save}
        onChange={(text) => {
          textRef.current = text;
          onTextRef.current?.(text);
          dirtyRef.current = text !== saved.current.text;
          markDirty(path, dirtyRef.current);
          clearTimeout(timer.current);
          timer.current = setTimeout(save, AUTOSAVE_MS);
        }}
      />
      {showStatus && <footer class="tex-editor-status">
        <span aria-live="polite">{t('Line {line}, Column {column} · {total} lines', {
          line: cursor.line, column: cursor.column + 1, total: cursor.total ?? file.text.split('\n').length,
        })}</span>
        <span class="spacer" />
        <select class="encoding-select" value={file.pendingEncoding || file.encoding || 'UTF-8'} disabled={!file.writable}
          title={t('File encoding: choose another to convert the file on its next save')} aria-label={t('File encoding')}
          onChange={(e) => {
            const enc = e.currentTarget.value;
            if (enc === (file.encoding || 'UTF-8')) { encodingRef.current = enc; setFile((f) => ({ ...f, pendingEncoding: null })); return; }
            encodingRef.current = enc;
            setFile((f) => ({ ...f, pendingEncoding: enc }));
            // The conversion is the next save: save now, unsaved edits included.
            dirtyRef.current = true;
            clearTimeout(timer.current);
            timer.current = setTimeout(save, 50);
          }}>
          {[...new Set([...(encodings || []), file.encoding || 'UTF-8'])].map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
      </footer>}
    </div>
  );
}

/** Save the unsaved edits of open source panes (all, or one path). */
export async function flushPendingSaves(path = null) {
  await Promise.all([...liveSaves].filter((e) => !path || e.path === path).map((e) => e.flush().catch(() => {})));
}
