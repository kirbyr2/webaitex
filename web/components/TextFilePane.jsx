// A text file in the editor: loading, autosave, external changes and conflicts.
import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'preact/hooks';
import { api } from '../api.js';
import { useStore, getState, setState, subscribe } from '../store.js';
import { t } from '../i18n.js';
import { errorToast, toast, setDeleted, rememberSource, sourcePosition } from '../actions.js';
import { NoTextNotice } from './FileViews.jsx';
import { editorDefaults, viewPref } from '../prefs.js';
import { CodeEditor } from './CodeEditor.jsx';
import { settled, saveEditor, refreshFile, resolveConflict, lf } from '../edithistory.js';
import { fileParams } from '../doccache.js';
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
  return (pre && await pre) || api.get('/api/repo/file', fileParams(repo, path));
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

export function TextFilePane({ path, apiRef, reveal, extraKeys, header, onCursor, searchMarks, sourceTools, onSourceNote, sourceAnchor, sourceNotes = null, onFontSize, onUserScroll, onText, assist, onGestureNote }) {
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
  const timer = useRef(null);
  const editorApi = useRef(null);
  const dirtyRef = useRef(false);
  const fileOf = () => (editorApi.current && editorApi.current.file ? editorApi.current.file() : null); // the editor's handle in edithistory.js
  const waiting = useStore((s) => (s.undoWait && s.undoWait[path]) || null);
  const onTextRef = useRef(onText);
  const encodingRef = useRef('UTF-8');
  onTextRef.current = onText;

  const load = useCallback(async () => {
    try {
      await settled(repo.path, path); // an Undo or Redo from the preview being saved
      const r = await readFile(repo.path, path);
      r.text = lf(r.text); // (the server keeps the file's own line ends)
      textRef.current = r.text;
      dirtyRef.current = false;
      markDirty(path, false);
      encodingRef.current = r.encoding || 'UTF-8';
      setFile({ loading: false, path, text: r.text, writable: r.writable, kind: r.kind, realPath: r.realPath, mtimeMs: r.mtimeMs, conflict: false, encoding: r.encoding || 'UTF-8', rev: r.rev || null, history: r.history || null, at: Date.now() });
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
    const encoding = encodingRef.current;
    const ed = fileOf();
    if (!ed) return;
    try {
      // The edits since the version the server has, step by step (edithistory.js); an answer with
      // someone else's edits, or an encoding line kept in step, is in the editor already.
      const r = await saveEditor(repo.path, path, ed, { encoding, recreate: again, always: encoding !== file.encoding });
      if (again) setDeleted({ [path]: false });
      dirtyRef.current = ed.unsaved.dirty;
      markDirty(path, dirtyRef.current);
      setFile((f) => ({ ...f, conflict: false, ...(r ? { mtimeMs: r.mtimeMs, savedAt: Date.now(), encoding: r.encoding || encoding, pendingEncoding: null } : {}) }));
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

  // Changes from outside this page (an agent, another device, Replace All, a rejected change): into
  // the editor. With unsaved edits here, both are put together when those are saved.
  useEffect(() => {
    if (!fsChange || !fsChange.paths.includes(path) || file.loading) return;
    if (file.error) { load(); return; }
    refreshFile(repo.path, path).then((r) => {
      if (r && !dirtyRef.current && (!!r.writable !== !!file.writable || r.kind !== file.kind)) load(); // a build started or stopped making it
    });
  }, [fsChange]);
  // An undo could not save this pane's edits first: both sides changed the same place.
  useEffect(() => {
    const on = (e) => { if (e.detail.path === path) { if (e.detail.deleted) setDeleted({ [path]: true }); else setFile((f) => ({ ...f, conflict: true })); } };
    window.addEventListener('webaitex:save-conflict', on);
    return () => window.removeEventListener('webaitex:save-conflict', on);
  }, [path]);
  // Whether a build makes this file is known once it has run.
  const builds = useStore((s) => Object.values(s.paperStatus || {}).reduce((n, p) => n + (p.buildCount || 0), 0));
  const buildsSeen = useRef(builds);
  useEffect(() => {
    if (buildsSeen.current === builds) return;
    buildsSeen.current = builds;
    if (file.loading || file.error || dirtyRef.current) return;
    api.get('/api/repo/file', { repo: repo.path, path }).then((r) => { if (r.kind !== file.kind && !dirtyRef.current) load(); }).catch(() => {});
  }, [builds]);

  // Unmounting with unsaved edits: edithistory.js saves them as the editor goes.
  useEffect(() => () => { clearTimeout(timer.current); markDirty(path, false); }, [path]);

  // The line to show: in the same task as the render that brings it when the
  // editor is there already (a prepared code pane), else once it is created.
  // A file opened again is where it was read last, unless a line was asked for since (update39).
  const doReveal = () => {
    if (!editorApi.current || file.loading || file.path !== path) return false;
    const read = sourcePosition(path);
    const asked = reveal && reveal.line && (!reveal.file || reveal.file === path) ? reveal : null;
    // Near the ends of a file the line asked for is not the one in the middle: it is remembered as it was asked for.
    const go = (line, frac) => { centre.current = { line, frac, asked: true }; ours.current = performance.now() + 300; };
    if (read && !(asked && asked.at > read.at)) { go(read.line, read.frac); return editorApi.current.openAtLine(read.line, read.frac) !== false; }
    if (!asked) return false;
    go(asked.line, 0);
    // false: the editor isn't created yet (a file just loaded).
    return editorApi.current.gotoLine(asked.line, asked.column || 0, { flash: asked.flash !== false, length: asked.length || 0, endLine: asked.endLine || null }) !== false;
  };
  const scrolled = useRef(0);
  const [editors, setEditors] = useState(0); // (created so far: another file has another)
  const ours = useRef(0); // until then, scrolling is doReveal's
  const centre = useRef(null); // the line read last (taken as it is scrolled: the pane may be hidden the next moment)
  const onScrolled = () => {
    if (performance.now() > ours.current) centre.current = (editorApi.current && editorApi.current.centerLine()) || centre.current;
    clearTimeout(scrolled.current);
    scrolled.current = setTimeout(() => keepPosition.current(), 400);
  };
  const keepPosition = useRef(null);
  keepPosition.current = () => {
    if (!scrolled.current) return;
    clearTimeout(scrolled.current);
    scrolled.current = 0;
    if (centre.current) rememberSource(repo, path, centre.current);
  };
  useEffect(() => {
    const flush = () => keepPosition.current();
    window.addEventListener('webaitex:flush-position', flush);
    return () => { window.removeEventListener('webaitex:flush-position', flush); flush(); centre.current = null; };
  }, [path]);
  useLayoutEffect(() => { doReveal(); }, [reveal && reveal.at, file.loading, file.path]);
  // A pane made narrower or wider (TeX to Split) wraps its lines anew: the line gone to stays, until the user scrolls.
  useEffect(() => {
    const v = editorApi.current && editorApi.current.view && editorApi.current.view();
    if (!v) return undefined;
    let width = v.scrollDOM.clientWidth;
    const watch = new ResizeObserver(() => {
      const w = v.scrollDOM.clientWidth;
      if (!w || w === width) return;
      if (width && centre.current && centre.current.asked && editorApi.current) {
        ours.current = performance.now() + 300;
        editorApi.current.openAtLine(centre.current.line, centre.current.frac);
      }
      width = w;
    });
    watch.observe(v.scrollDOM);
    return () => watch.disconnect();
  }, [editors]);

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

  // A conflict: the disk's version into the editor, or this one saved over it (a step like any other).
  const settle = async (which) => {
    try {
      await resolveConflict(repo.path, path, fileOf(), which);
      setFile((f) => ({ ...f, conflict: false }));
      dirtyRef.current = fileOf().unsaved.dirty;
      markDirty(path, dirtyRef.current);
      if (which === 'mine') await save();
    } catch (e) { errorToast(e); }
  };

  if (file.loading) return <div class="pane-message">{t('Loading…')}</div>;
  if (file.noText) return <NoTextNotice path={path} size={file.noText.size} large={file.noText.kind === 'large'} />;
  if (file.error) return <div class="pane-message error">{file.error}</div>;

  return (
    <div class={`text-pane ${waiting ? 'undo-waiting' : ''}`}>
      {waiting && <div class="undo-wait" role="status"><span>{waiting === 'redo' ? t('Redoing, please wait') : t('Undoing, please wait')}</span></div>}
      {header}
      {(!file.writable || file.conflict) && (
        <div class={`file-banner ${file.conflict ? 'warn' : ''}`}>
          {file.conflict ? (
            <>
              <span>{t('This file changed on disk while you were editing.')}</span>
              <button class="btn small" data-action="load-disk" onClick={() => settle('disk')}>{t('Load disk version')}</button>
              <button class="btn small" data-action="keep-mine" onClick={() => settle('mine')}>{t('Keep my version')}</button>
            </>
          ) : (
            <><IconLock size={14} /><span>{file.kind === 'build' ? t('Generated by the build; the next build overwrites it.') : file.realPath ? t('Read-only here: this file links to {p}, outside the repository.', { p: file.realPath }) : t('Read-only file')}</span></>
          )}
        </div>
      )}
      <CodeEditor
        path={path}
        key={file.at}
        history={{ repo: repo.path, path, meta: { writable: !!file.writable, mtimeMs: file.mtimeMs, encoding: file.encoding, rev: file.rev, history: file.history } }}
        value={file.text}
        readOnly={!file.writable || !!onSourceNote || !!waiting}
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
        onScrolled={onScrolled}
        onReady={() => { doReveal(); setEditors((n) => n + 1); }}
        sourceAnchor={sourceAnchor} sourceNotes={sourceNotes}
        onSourceNote={onSourceNote && ((info) => onSourceNote(info, file.writable))}
        onCursor={(line, column, total) => {
          if (sourceTools) setCursor({ line, column, total });
          onCursor?.(line, column);
        }}
        onSave={save}
        onServerText={(text) => {
          textRef.current = text;
          onTextRef.current?.(text);
          setFile((f) => ({ ...f, text }));
        }}
        onChange={(text) => {
          textRef.current = text;
          onTextRef.current?.(text);
          dirtyRef.current = true;
          markDirty(path, true);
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
