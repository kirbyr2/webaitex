// Per-file undo and redo history, in page memory only (never uploaded or
// stored). One CodeMirror EditorState per editable source file of an open
// document tab, carrying CodeMirror's own incremental history:
//  - While the file's source editor is mounted, its EditorView owns the state
//    (manual edits, and agent edits applied as minimal changes, are recorded by
//    CodeMirror as usual). When it unmounts, the state — history included — is
//    kept here and the next editor for the file continues it (see CodeEditor).
//  - While no editor shows the file (Preview, the PDF, other tabs), agent
//    changes are applied here as minimal, separately undoable changes, and
//    Undo / Redo run CodeMirror's commands on the stored state, then save the
//    text through the normal save API (the preview refreshes from the change).
//  - Toolbar buttons, menu items, editor keys and the window shortcut all call
//    undoFile / redoFile.
//  - A Note's quote editor (QuoteEditor.jsx) edits the same document: its
//    changes go into the file's editor when one is mounted, else into the
//    stored state (saved after a pause), and both share this history. Every
//    change of a file's text is reported to onFileEdit listeners (the Notes on
//    that file follow it, notes.js). Notes and quote editors hold their files.
//  - Closing the last tab of a file (with no Note holding it), leaving the
//    repository or reloading the page releases its history. Memory is bounded: the oldest undo steps are
//    dropped first when a file or all files together exceed their budget.
import { EditorState, EditorSelection, Transaction } from '@codemirror/state';
import { history, historyField, isolateHistory, undo, redo, undoDepth, redoDepth } from '@codemirror/commands';
import { useEffect, useState } from 'preact/hooks';
import { api } from './api.js';
import { getState } from './store.js';

/** CodeMirror's history configuration, shared by editors and stored states. */
export const HISTORY_CONFIG = { minDepth: 1000 };
export const historyExtension = () => history(HISTORY_CONFIG);
const BASE = () => [historyExtension()];

// History budget in serialized characters (about two bytes each in memory):
// one file at most 8 M, all files together 24 M. Over budget, the oldest undo
// steps are dropped until the total is back under 3/4 of it.
const budget = { file: 8e6, total: 24e6 };

const entries = new Map(); // key -> { key, repo, path, state, view, writable, mtimeMs, encoding, saving, saveTimer, size, tabs:Set, holds:Set, ready }
const listeners = new Set();
const notify = (key) => listeners.forEach((f) => f(key));
const editListeners = new Set();
/** Every change of a file's text the page makes or learns of: fn({ repo, path, changes, startDoc, doc, userEvent }). */
export function onFileEdit(fn) { editListeners.add(fn); return () => editListeners.delete(fn); }
/** A mounted editor's change (CodeEditor's update listener), or a stored state's. */
export function fileEdited(repo, path, changes, startDoc, doc, userEvent = null) {
  if (changes.empty) return;
  for (const f of [...editListeners]) {
    try { f({ repo, path, changes, startDoc, doc, userEvent }); } catch (err) { console.error(err); }
  }
}
const storedEdit = (e, tr) => { if (tr.docChanged) fileEdited(e.repo, e.path, tr.changes, tr.startState.doc, tr.state.doc, tr.annotation(Transaction.userEvent) || null); };
const STORED_SAVE_MS = 900;
export const historyKey = (repo, path) => `${repo}\n${path}`;

/** The smallest single change turning a into b. */
export function minimalChange(a, b) {
  if (a === b) return null;
  let s = 0;
  const n = Math.min(a.length, b.length);
  while (s < n && a.charCodeAt(s) === b.charCodeAt(s)) s += 1;
  let e = 0;
  while (e < n - s && a.charCodeAt(a.length - 1 - e) === b.charCodeAt(b.length - 1 - e)) e += 1;
  return { from: s, to: a.length - e, insert: b.slice(s, b.length - e) };
}

/** Apply text from outside the editor (an agent, another client) as one separately undoable change. */
export function externalChange(state, text) {
  const ch = minimalChange(state.doc.toString(), text);
  if (!ch) return null;
  const cs = state.changes(ch);
  return { changes: cs, selection: EditorSelection.cursor(cs.mapPos(state.selection.main.head, 1)), annotations: isolateHistory.of('full') };
}

const current = (e) => (e.view ? e.view.state : e.state);
const info = (e) => {
  const st = e && current(e);
  return st ? { canUndo: e.writable && undoDepth(st) > 0, canRedo: e.writable && redoDepth(st) > 0, writable: !!e.writable, undo: undoDepth(st), redo: redoDepth(st) } : { canUndo: false, canRedo: false, writable: false, undo: 0, redo: 0 };
};

function entry(repo, path) {
  const key = historyKey(repo, path);
  let e = entries.get(key);
  if (!e) {
    e = { key, repo, path, state: null, view: null, writable: false, mtimeMs: 0, encoding: 'UTF-8', saving: null, saveTimer: 0, size: 0, tabs: new Set(), holds: new Set(), ready: null };
    entries.set(key, e);
  }
  return e;
}

/** Start the history of a file shown in a tab (fetches its text once). */
function track(repo, path, tabId) {
  const e = entry(repo, path);
  e.tabs.add(tabId);
  load(e);
}
function load(e) {
  if (!e.state && !e.view && !e.ready) {
    e.ready = (async () => {
      try {
        const r = await api.get('/api/repo/file', { repo, path });
        if (entries.get(e.key) !== e || e.state || e.view) return;
        e.state = EditorState.create({ doc: r.text, extensions: BASE() });
        e.writable = !!r.writable; e.mtimeMs = r.mtimeMs; e.encoding = r.encoding || 'UTF-8';
        notify(e.key);
      } catch { /* not a text file, or gone */ } finally { e.ready = null; }
    })();
  }
  return e.ready || Promise.resolve();
}
const unused = (e) => !e.tabs.size && !e.holds.size;

/**
 * Keep a file's document while something other than a tab needs it (a Note's
 * quote editor, the Notes quoting it). Resolves once its text is loaded.
 */
export function holdFile(repo, path, holder) {
  const e = entry(repo, path);
  e.holds.add(holder);
  return load(e);
}
export function releaseHold(repo, path, holder) {
  const e = entries.get(historyKey(repo, path));
  if (!e) return;
  e.holds.delete(holder);
  if (unused(e)) { flushStored(e); release(e.key); }
}

/** The file's current document (a CodeMirror Text), or null when the page doesn't have it. */
export function fileDoc(repo, path) {
  const e = entries.get(historyKey(repo, path));
  const st = e && current(e);
  return st ? st.doc : null;
}
/** Whether the file can be edited here (null: not loaded). */
export function fileWritable(repo, path) {
  const e = entries.get(historyKey(repo, path));
  return e && current(e) ? !!e.writable : null;
}

/**
 * Change a file from outside its editor as typing would (a Note's quote
 * editor): in the mounted editor, saved like typing there; else in the stored
 * state, saved after a pause. changes: a ChangeSpec on the current document.
 */
export function changeFile(repo, path, changes, userEvent = 'input') {
  const e = entries.get(historyKey(repo, path));
  if (!e || !e.writable) return false;
  if (e.view) { e.view.dispatch({ changes, userEvent }); return true; }
  if (!e.state) return false;
  const tr = e.state.update({ changes, userEvent });
  e.state = tr.state;
  storedEdit(e, tr);
  notify(e.key);
  scheduleBudget();
  clearTimeout(e.saveTimer);
  e.saveTimer = setTimeout(() => { e.saveTimer = 0; if (entries.get(e.key) === e && !e.view && e.state) saveStored(e).catch((err) => import('./actions.js').then((m) => m.errorToast(err))); }, STORED_SAVE_MS);
  return true;
}
/** A stored state's pending save runs now. */
function flushStored(e) {
  if (!e.saveTimer) return;
  clearTimeout(e.saveTimer);
  e.saveTimer = 0;
  if (!e.view && e.state) saveStored(e).catch(() => {});
}

function release(key) {
  const e = entries.get(key);
  if (!e || e.view) return;
  entries.delete(key);
  notify(key);
}

/** The source file a tab edits, or null (PDF, DjVu, images, read-only and guest tabs). */
export function tabSourceFile(tab) {
  if (!tab || tab.readOnly || tab.guest) return null;
  if (tab.type === 'markdown' || tab.type === 'html') return tab.path;
  if (tab.type === 'paper') return tab.texFile || tab.root || null;
  if (tab.type === 'file' && !/\.(png|jpe?g|gif|svg|webp|pdf|djvu?|zip|gz|7z|rar)$/i.test(tab.path || '')) return tab.path;
  return null;
}

/**
 * Keep histories for the files of the open tabs (call when tabs or the
 * repository change). A file a tab showed earlier (a paper's other TeX file)
 * keeps its history until that tab closes.
 */
export function syncOpenTabs(repo, tabs) {
  const ids = new Set(tabs.map((t) => t.id));
  for (const t of tabs) { const f = tabSourceFile(t); if (repo && f) track(repo, f, t.id); }
  for (const e of [...entries.values()]) {
    for (const id of [...e.tabs]) if (!ids.has(id)) e.tabs.delete(id);
    if (e.repo !== repo || unused(e)) { flushStored(e); release(e.key); }
  }
}

/**
 * A mounted source editor takes over the file's history (returns the state to
 * start from, or null for a fresh one); detach gives it back.
 */
export function attachEditor(repo, path, view, { writable, mtimeMs, encoding } = {}) {
  const e = entry(repo, path);
  flushStored(e);
  const st = e.state;
  e.view = view;
  e.state = null;
  if (writable != null) e.writable = writable;
  if (mtimeMs) e.mtimeMs = mtimeMs;
  if (encoding) e.encoding = encoding;
  notify(e.key);
  return st;
}
export function detachEditor(repo, path, view) {
  const e = entries.get(historyKey(repo, path));
  if (!e || e.view !== view) return;
  // Keep only the document and its history (no editor configuration).
  try { e.state = EditorState.fromJSON(view.state.toJSON({ h: historyField }), { extensions: BASE() }, { h: historyField }); } catch { e.state = view.state; }
  e.view = null;
  if (unused(e)) release(e.key); else notify(e.key);
}
/** The mounted editor reports file metadata (writable, saved mtime) and changes. */
export function editorUpdated(repo, path, meta = {}) {
  const e = entries.get(historyKey(repo, path));
  if (!e) return;
  if (meta.writable != null) e.writable = meta.writable;
  if (meta.mtimeMs) e.mtimeMs = meta.mtimeMs;
  notify(e.key);
  scheduleBudget();
}

/** Wait until a stored-state save of the file has finished (an editor loading it waits). */
export async function settled(repo, path) {
  const e = entries.get(historyKey(repo, path));
  if (e) flushStored(e);
  if (e && e.saving) await e.saving.catch(() => {});
}

/** A file changed on disk while no editor shows it: record the change. */
export async function filesChanged(repo, paths) {
  for (const p of paths || []) {
    const e = entries.get(historyKey(repo, p));
    if (!e || e.view || !e.state) continue;
    if (e.saving) await e.saving.catch(() => {});
    try {
      const r = await api.get('/api/repo/file', { repo, path: p });
      if (entries.get(e.key) !== e || e.view || !e.state) continue;
      e.mtimeMs = r.mtimeMs; e.writable = !!r.writable;
      const spec = externalChange(e.state, r.text);
      if (spec) { const tr = e.state.update(spec); e.state = tr.state; storedEdit(e, tr); }
      notify(e.key);
      scheduleBudget();
    } catch { /* deleted */ }
  }
}

async function saveStored(e) {
  const text = e.state.doc.toString();
  const run = (async () => {
    try {
      const r = await api.put('/api/repo/file', { repo: e.repo, path: e.path, text, expectedMtime: e.mtimeMs, encoding: e.encoding });
      e.mtimeMs = r.mtimeMs;
    } catch (err) {
      if (err.status === 409) {
        // Changed on disk meanwhile: take the disk version as a new change.
        const r = await api.get('/api/repo/file', { repo: e.repo, path: e.path });
        e.mtimeMs = r.mtimeMs;
        if (!e.view && e.state) { const spec = externalChange(e.state, r.text); if (spec) { const tr = e.state.update(spec); e.state = tr.state; storedEdit(e, tr); } }
      }
      throw err;
    }
  })();
  e.saving = run;
  try { await run; } finally { if (e.saving === run) e.saving = null; notify(e.key); }
}

/**
 * An edit made outside the source editor (a task-list checkbox in the
 * preview): change(text) gives { from, to, insert } or null. With the file's
 * editor open (split), a change in that editor, saved like typing; otherwise
 * an undoable change of the stored state, saved at once (a file changed on
 * disk meanwhile is a conflict: the disk version is taken, nothing is
 * overwritten). Resolves to whether the change was made.
 */
export async function editFile(repo, path, change) {
  const e = entries.get(historyKey(repo, path));
  if (!e) return false;
  if (e.ready) await e.ready;
  if (e.saving) await e.saving.catch(() => {});
  if (!e.writable) return false;
  if (e.view) {
    const spec = change(e.view.state.doc.toString());
    if (!spec) return false;
    e.view.dispatch({ changes: spec, userEvent: 'input.preview', annotations: isolateHistory.of('full') });
    return true;
  }
  if (!e.state) return false;
  const spec = change(e.state.doc.toString());
  if (!spec) return false;
  const tr = e.state.update({ changes: spec, annotations: isolateHistory.of('full') });
  e.state = tr.state;
  storedEdit(e, tr);
  notify(e.key);
  await saveStored(e);
  return true;
}

function step(repo, path, which) {
  const e = entries.get(historyKey(repo, path));
  if (!e || !e.writable) return false;
  const cmd = which === 'undo' ? undo : redo;
  if (e.view) {
    const ed = e.view.webaitexHistory;
    const ok = ed ? ed.run(cmd) : cmd(e.view);
    notify(e.key);
    return ok;
  }
  if (!e.state) return false;
  // A press while the previous step is still being saved runs once that save is done (never dropped).
  if (e.saving) { e.saving.catch(() => {}).then(() => { if (entries.get(e.key) === e) step(repo, path, which); }); return true; }
  flushStored(e);
  if (e.saving) { e.saving.catch(() => {}).then(() => { if (entries.get(e.key) === e) step(repo, path, which); }); return true; }
  let next = null;
  const ok = cmd({ state: e.state, dispatch: (tr) => { next = tr; } });
  if (!ok || !next) return false;
  e.state = next.state;
  storedEdit(e, next);
  notify(e.key);
  saveStored(e).catch((err) => import('./actions.js').then((m) => m.errorToast(err)));
  return true;
}
export const undoFile = (repo, path) => step(repo, path, 'undo');
export const redoFile = (repo, path) => step(repo, path, 'redo');

/** The undo / redo availability of the file a tab edits, updated live. */
export function useEditHistory(tab) {
  const repo = getState().repo && getState().repo.path;
  const file = tabSourceFile(tab);
  const key = repo && file ? historyKey(repo, file) : null;
  const [, force] = useState(0);
  useEffect(() => {
    if (!key) return undefined;
    const on = (k) => { if (k === key) force((x) => x + 1); };
    listeners.add(on);
    return () => listeners.delete(on);
  }, [key]);
  const e = key ? entries.get(key) : null;
  return { ...info(e), repo, file };
}

// ---------------------------------------------------------------------------
// Memory budget.

const historySize = (st) => { try { return JSON.stringify(st.toJSON({ h: historyField }).h).length; } catch { return 0; } };

/** Drop the oldest undo steps of a file until its history is at most `limit`. */
function trim(e, limit) {
  const st = current(e);
  const j = st.toJSON({ h: historyField });
  let size = JSON.stringify(j.h).length;
  if (size <= limit) return size;
  const sizes = j.h.done.map((x) => JSON.stringify(x).length);
  let k = 0;
  while (k < sizes.length && size > limit) { size -= sizes[k]; k += 1; }
  j.h.done = j.h.done.slice(k);
  if (size > limit) j.h.undone = j.h.undone.slice(0, Math.max(0, j.h.undone.length - 1)); // redo steps last
  if (e.view) {
    const ed = e.view.webaitexHistory;
    if (ed) ed.rebuild(j); else return size;
  } else e.state = EditorState.fromJSON(j, { extensions: BASE() }, { h: historyField });
  notify(e.key);
  return size;
}

let budgetTimer = null;
function scheduleBudget() {
  clearTimeout(budgetTimer);
  budgetTimer = setTimeout(enforceBudget, 1500);
}
export function enforceBudget() {
  const list = [...entries.values()].filter((e) => current(e));
  for (const e of list) {
    e.size = historySize(current(e));
    if (e.size > budget.file) e.size = trim(e, budget.file * 0.75);
  }
  let total = list.reduce((n, e) => n + e.size, 0);
  if (total <= budget.total) return;
  // Oldest first: the files used longest ago (not the one being edited), by size.
  const order = list.filter((e) => !e.view).sort((a, b) => b.size - a.size).concat(list.filter((e) => e.view));
  for (const e of order) {
    if (total <= budget.total * 0.75) break;
    const over = total - budget.total * 0.75;
    const before = e.size;
    e.size = trim(e, Math.max(0, before - over));
    total -= before - e.size;
  }
}
/** Notify the budget after an editor change (CodeEditor). */
export const historyChanged = () => scheduleBudget();

/** Tests: the history sizes and budget. */
export function historyStats() {
  return { budget: { ...budget }, files: [...entries.values()].map((e) => ({ path: e.path, attached: !!e.view, size: current(e) ? historySize(current(e)) : 0, ...info(e) })) };
}
export function setHistoryBudget(b) { Object.assign(budget, b); enforceBudget(); }
