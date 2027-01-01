// The files being edited on this page, and their undo and redo, which the
// server keeps (update38, server/undo.js): one timeline per file with a
// person's edits, the agents' and other programs', the same on every device.
// The page has no undo stack. It keeps, for each file:
//  - the server's version it last saw (rev, and that text), and the edits
//    typed since as steps (typing in one go is one step; a pause of more than
//    half a second, deleting after typing or the other way round, or typing
//    elsewhere starts the next). A save sends them, then they are dropped.
//  - Undo and Redo save what is unsaved first, then ask the server, which
//    writes the file and answers with the change. Presses run one after
//    another; an answer that takes long blocks typing in that file with a
//    message (undoWait).
//  - A change from the server (an agent's, another device's, an undo) goes
//    into the document around unsaved edits. When both changed the same place
//    the next save is refused and the pane asks (TextFilePane).
//  - While the file's source editor is mounted, its EditorView holds the
//    document; otherwise it is kept here (Preview, the PDF, a Note's quote
//    editor), and edits are saved after a pause.
// Every change of a file's text is reported to onFileEdit listeners (the
// Notes on that file follow it, notes.js). Notes and quote editors hold their
// files; closing the last tab of a file lets its document go, not its history.
import { Annotation, ChangeSet, EditorSelection, Text, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { useEffect, useState } from 'preact/hooks';
import { api } from './api.js';
import { fileParams } from './doccache.js';
import { getState, setState } from './store.js';
import { t } from './i18n.js';
import { nameKind } from '../shared/filekind.js';

/** Marks a transaction with a change from the server: not an edit of this page. */
export const fromServer = Annotation.define();

const NEW_STEP_MS = 500; // a pause in typing that starts a new step
const WAIT_MS = 300; // an undo that takes longer says so
const STORED_SAVE_MS = 900;
const CLIENT = Math.random().toString(36).slice(2, 12);

const entries = new Map(); // key -> entry (see entry())
const listeners = new Set();
const notify = (key) => listeners.forEach((f) => f(key));
const editListeners = new Set();
/** Every change of a file's text the page makes or learns of: fn({ repo, path, changes, startDoc, doc, userEvent }). */
export function onFileEdit(fn) { editListeners.add(fn); return () => editListeners.delete(fn); }
function fileEdited(repo, path, changes, startDoc, doc, userEvent = null) {
  if (changes.empty) return;
  for (const f of [...editListeners]) {
    try { f({ repo, path, changes, startDoc, doc, userEvent }); } catch (err) { console.error(err); }
  }
}
export const historyKey = (repo, path) => `${repo}\n${path}`;
export const lf = (s) => (s.includes('\r') ? s.replace(/\r\n?/g, '\n') : s);
const textOf = (s) => Text.of(lf(s).split('\n'));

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

/** Typing, deleting, or null: a step of its own (paste, cut, a completion, a tick in the preview). */
export function editKind(userEvent) {
  if (!userEvent) return null;
  if (/^input(\.type(\.|$)|$)/.test(userEvent)) return 'type';
  return /^delete(\.(selection|forward|backward|line|word|group)|$)/.test(userEvent) ? 'delete' : null;
}

/** Whether two changes of the same text meet or touch. */
function meet(a, b) {
  let hit = false;
  a.iterChangedRanges((f1, t1) => b.iterChangedRanges((f2, t2) => { if (f1 <= t2 && f2 <= t1) hit = true; }));
  return hit;
}

/**
 * The edits of one editor (or of the document kept here) since the version
 * the server has: { rev, base: Text, steps: [{ set: ChangeSet, join }] }.
 */
export class Unsaved {
  constructor(doc, rev) { this.reset(doc, rev); }

  reset(doc, rev) {
    this.base = doc;
    this.rev = rev || null;
    this.steps = [];
    this.last = null; // the step being typed: { at, kind, from, to }, from..to: where, in the document now
  }

  get dirty() { return this.steps.length > 0; }

  add(set, userEvent = null, now = Date.now()) {
    const kind = editKind(userEvent);
    let from = Infinity; let to = -1; let fromA = Infinity; let toA = -1; let ranges = 0;
    set.iterChangedRanges((fA, tA, fB, tB) => { from = Math.min(from, fB); to = Math.max(to, tB); fromA = Math.min(fromA, fA); toA = Math.max(toA, tA); ranges += 1; }, true);
    const l = this.last;
    const goesOn = !!l && kind && l.kind === kind && (/compose/.test(userEvent) || (now - l.at <= NEW_STEP_MS && fromA <= l.to && toA >= l.from));
    const top = this.steps[this.steps.length - 1];
    if (goesOn && top && !top.sending) top.set = top.set.compose(set);
    else this.steps.push({ set, join: goesOn });
    this.last = kind && ranges ? { at: now, kind, from: goesOn ? Math.min(set.mapPos(l.from, -1), from) : from, to: goesOn ? Math.max(set.mapPos(l.to, 1), to) : to } : null;
  }

  /** The last two steps, when together they change nothing. */
  dropPair() {
    const [a, b] = this.steps.slice(-2);
    if (a && b && !a.sending && !b.sending && a.set.compose(b.set).empty) { this.steps.splice(-2); this.last = null; }
  }

  /** What a save sends; the steps are kept until sent() or failed(). */
  take() {
    for (const s of this.steps) s.sending = true;
    return {
      n: this.steps.length,
      join: !!(this.steps[0] && this.steps[0].join),
      steps: this.steps.map(({ set }) => { const c = []; set.iterChanges((f, to, _f, _t, ins) => c.push([f, to - f, ins.toString()]), true); return { c }; }),
    };
  }
  sent(n, rev) {
    for (const s of this.steps.splice(0, n)) this.base = s.set.apply(this.base);
    this.rev = rev || null;
  }
  failed() { for (const s of this.steps) delete s.sending; }

  net() { return this.steps.reduce((all, s) => (all ? all.compose(s.set) : s.set), null); }

  /**
   * A change of the base (the server's newer version). Returns it as a change
   * of the document as it is, or null when it meets an unsaved edit (nothing
   * changes then).
   */
  rebase(remote, rev) {
    const net = this.net();
    if (net && meet(remote, net)) return null;
    let r = remote;
    const steps = [];
    for (const s of this.steps) { steps.push({ ...s, set: s.set.map(r) }); r = r.map(s.set, true); }
    this.base = remote.apply(this.base);
    this.steps = steps;
    this.rev = rev || null;
    if (this.last) this.last = { ...this.last, from: r.mapPos(this.last.from, -1), to: r.mapPos(this.last.to, 1) };
    return r;
  }

  /** The server's version taken as the base of the document as it is: what differs is one unsaved edit. */
  onto(base, doc, rev) {
    const ch = minimalChange(base.toString(), doc.toString());
    this.reset(base, rev);
    if (ch) this.steps = [{ set: ChangeSet.of({ ...ch, insert: textOf(ch.insert) }, base.length), join: false }];
  }
}

// ---------------------------------------------------------------------------
// The files.

/**
 * An entry: { repo, path, doc: Text | null (the document while no editor has
 * it), unsaved (of that document), editors: Set of { view, unsaved, onServerText },
 * writable, mtimeMs, encoding, undo, redo (the server's counts), waiting,
 * turn (undo and redo, in order), chain (saves, in order), tabs, holds, ready, saveTimer }
 */
function entry(repo, path) {
  const key = historyKey(repo, path);
  let e = entries.get(key);
  if (!e) {
    e = { key, repo, path, doc: null, unsaved: null, editors: new Set(), writable: false, mtimeMs: 0, encoding: 'UTF-8', undo: 0, redo: 0, waiting: 0, turn: Promise.resolve(), chain: Promise.resolve(), tabs: new Set(), holds: new Set(), ready: null, saveTimer: 0 };
    entries.set(key, e);
  }
  return e;
}
const editorOf = (e) => [...e.editors].pop() || null;
const current = (e) => { const ed = editorOf(e); return ed ? ed.view.state.doc : e.doc; };
const unsavedOf = (e) => [...[...e.editors].map((x) => x.unsaved), ...(e.unsaved ? [e.unsaved] : [])];
const isUnsaved = (e) => unsavedOf(e).some((u) => u.dirty);
const info = (e) => {
  if (!e || !current(e)) return { canUndo: false, canRedo: false, writable: false };
  return { canUndo: e.writable && (e.undo > 0 || isUnsaved(e)), canRedo: e.writable && e.redo > 0, writable: !!e.writable };
};
function learn(e, r) {
  if (r.writable != null) e.writable = !!r.writable;
  if (r.mtimeMs) e.mtimeMs = r.mtimeMs;
  if (r.encoding) e.encoding = r.encoding;
  if (r.history) { e.undo = r.history.undo; e.redo = r.history.redo; }
  notify(e.key);
}
const say = (fn) => import('./actions.js').then(fn);

/** Load a file's text once (no editor shows it). */
function load(e) {
  if (!e.doc && !e.editors.size && !e.ready) {
    e.ready = (async () => {
      try {
        const r = await api.get('/api/repo/file', fileParams(e.repo, e.path));
        if (entries.get(e.key) !== e) return;
        if (!e.doc && !e.editors.size) { e.doc = textOf(r.text); e.unsaved = new Unsaved(e.doc, r.rev); }
        learn(e, r);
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
  if (unused(e)) release(e);
}

/** The file's current document (a CodeMirror Text), or null when the page doesn't have it. */
export function fileDoc(repo, path) {
  const e = entries.get(historyKey(repo, path));
  return e ? current(e) : null;
}
/** Whether the file can be edited here (null: not loaded). */
export function fileWritable(repo, path) {
  const e = entries.get(historyKey(repo, path));
  return e && current(e) ? !!e.writable : null;
}

/** The lines of the cursor or the selection in the file's source editor, as a link names them ({ line, endLine }); null when none is open. */
export function cursorPlace(repo, path) {
  const e = entries.get(historyKey(repo, path));
  const ed = e && editorOf(e);
  if (!ed) return null;
  const { doc, selection: { main } } = ed.view.state;
  const line = doc.lineAt(main.from).number;
  const last = doc.lineAt(main.to);
  // (a selection that ends at the start of a line doesn't take that line)
  const endLine = last.number > line && main.to === last.from ? last.number - 1 : last.number;
  return endLine > line ? { line, endLine } : { line };
}

/** An edit of the document kept here (no editor has it). */
function editStored(e, changes, userEvent) {
  const set = ChangeSet.of(changes, e.doc.length);
  if (set.empty) return false;
  const before = e.doc;
  e.doc = set.apply(before);
  e.unsaved.add(set, userEvent);
  fileEdited(e.repo, e.path, set, before, e.doc, userEvent);
  notify(e.key);
  return true;
}

/**
 * Change a file from outside its editor as typing would (a Note's quote
 * editor): in the mounted editor, saved like typing there; else in the
 * document kept here, saved after a pause. changes: on the current document.
 */
export function changeFile(repo, path, changes, userEvent = 'input') {
  const e = entries.get(historyKey(repo, path));
  if (!e || !e.writable || blocked(e)) return false;
  const ed = editorOf(e);
  if (ed) { ed.view.dispatch({ changes, userEvent }); return true; }
  if (!e.doc) return false;
  editStored(e, changes, userEvent);
  clearTimeout(e.saveTimer);
  e.saveTimer = setTimeout(() => saveStored(e).catch((err) => say((m) => m.errorToast(err))), STORED_SAVE_MS);
  return true;
}

function release(e) {
  if (e.editors.size) return;
  if (e.unsaved && e.unsaved.dirty) saveStored(e).catch(() => {});
  entries.delete(e.key);
  notify(e.key);
}

/** The source file a tab edits, or null (PDF, DjVu, images, build output, read-only and guest tabs). */
export function tabSourceFile(tab) {
  if (!tab || tab.readOnly || tab.guest) return null;
  if (tab.type === 'markdown' || tab.type === 'html') return tab.path;
  if (tab.type === 'paper') return tab.texFile || tab.root || null;
  if (tab.type === 'file' && nameKind(tab.path) === 'source' && !/\.svg$/i.test(tab.path || '')) return tab.path;
  return null;
}

/**
 * Keep the files of the open tabs (call when tabs or the repository change).
 * A file a tab showed earlier (a paper's other TeX file) stays until that tab
 * closes.
 */
export function syncOpenTabs(repo, tabs) {
  const ids = new Set(tabs.map((x) => x.id));
  for (const x of tabs) { const f = tabSourceFile(x); if (repo && f) { const e = entry(repo, f); e.tabs.add(x.id); load(e); } }
  for (const e of [...entries.values()]) {
    for (const id of [...e.tabs]) if (!ids.has(id)) e.tabs.delete(id);
    if (e.repo !== repo || unused(e)) release(e);
  }
}

// ---------------------------------------------------------------------------
// Source editors.

/**
 * A mounted source editor has the document now. onServerText(text): a change
 * from the server went into it. Returns its handle, for detachEditor.
 */
export function attachEditor(repo, path, view, { rev = null, onServerText = null, ...meta } = {}) {
  const e = entry(repo, path);
  if (e.unsaved && e.unsaved.dirty) saveStored(e).catch(() => {});
  const ed = { view, unsaved: new Unsaved(view.state.doc, rev), onServerText };
  e.editors.add(ed);
  if (!(e.unsaved && e.unsaved.dirty)) { e.doc = null; e.unsaved = null; }
  learn(e, meta);
  handleOf.set(view, ed);
  return ed;
}
export function detachEditor(repo, path, ed) {
  const e = entries.get(historyKey(repo, path));
  if (!e || !e.editors.delete(ed)) return;
  if (!e.editors.size) { e.doc = ed.view.state.doc; e.unsaved = ed.unsaved; }
  if (ed.unsaved.dirty) (e.editors.size ? save(e, ed.unsaved, () => ed.view.state.doc) : saveStored(e)).catch((err) => say((m) => m.errorToast(err)));
  if (unused(e)) release(e); else notify(e.key);
}
/** An editor's update (CodeEditor's listener): whether it was an edit of this page. */
const handleOf = new WeakMap(); // EditorView → its handle
const tookBack = Annotation.define();
/** What is typed next is a step of its own (gestures.js). */
export function stepBoundary(view) { const ed = handleOf.get(view); if (ed) ed.unsaved.last = null; }
/** Text a gesture's key typed goes away again, with its step unless that was saved meanwhile. */
export function takeBack(view, doc, selection) {
  const ch = minimalChange(view.state.doc.toString(), doc);
  view.dispatch({ ...(ch ? { changes: ch } : {}), selection, annotations: tookBack.of(true) });
}

export function editorChanged(repo, path, ed, u) {
  const e = entries.get(historyKey(repo, path));
  const server = u.transactions.some((tr) => tr.annotation(fromServer));
  const ev = u.transactions.map((tr) => tr.annotation(Transaction.userEvent)).find(Boolean) || null;
  if (!server) { ed.unsaved.add(u.changes, ev); if (u.transactions.some((tr) => tr.annotation(tookBack))) ed.unsaved.dropPair(); }
  fileEdited(repo, path, u.changes, u.startState.doc, u.state.doc, ev);
  if (e) notify(e.key);
  return !server;
}

// ---------------------------------------------------------------------------
// Saving.

/** Save the edits of one editor (or of the document kept here), after the saves before it. */
function save(e, unsaved, doc, { encoding = null, recreate = false, always = false } = {}) {
  const run = async () => {
    if (e.left || (!unsaved.dirty && !always)) return null;
    const text = doc().toString();
    const { n, ...steps } = unsaved.take();
    let r;
    try {
      r = await api.put('/api/repo/file', { repo: e.repo, path: e.path, text, encoding: encoding || e.encoding, expectedMtime: e.mtimeMs, rev: unsaved.rev, client: CLIENT, ...steps, ...(recreate ? { recreate: true } : {}) });
    } catch (err) { unsaved.failed(); throw err; }
    unsaved.sent(n, r.rev);
    learn(e, r);
    // The server put someone else's edits in as well (or the file's encoding line changed).
    if (typeof r.text === 'string') put(e, unsaved, r);
    return { ...r, text };
  };
  const p = e.chain.then(run);
  e.chain = p.catch(() => {});
  return p;
}
function saveStored(e) {
  clearTimeout(e.saveTimer);
  e.saveTimer = 0;
  const { unsaved } = e;
  if (!unsaved || !unsaved.dirty) return e.chain;
  let { doc } = e;
  return save(e, unsaved, () => { if (e.unsaved === unsaved) doc = e.doc; return doc; }).catch(async (err) => {
    // Both changed the same place, and no pane is there to ask: the disk version stays, the edit is reported.
    if (err.status === 409 && e.unsaved === unsaved && !e.editors.size) {
      const r = await api.get('/api/repo/file', fileParams(e.repo, e.path)).catch(() => null);
      if (r) { const next = textOf(r.text); const ch = minimalChange(e.doc.toString(), next.toString()); unsaved.reset(next, r.rev); if (ch) { const set = ChangeSet.of({ ...ch, insert: textOf(ch.insert) }, e.doc.length); const before = e.doc; e.doc = next; fileEdited(e.repo, e.path, set, before, next); } learn(e, r); }
    }
    throw err;
  });
}

/** A pane's save (TextFilePane): resolves to the server's answer with the text sent, or null with nothing to save. */
export function saveEditor(repo, path, ed, opts) {
  const e = entry(repo, path);
  return save(e, ed.unsaved, () => ed.view.state.doc, opts);
}

/**
 * A repository is about to be left: save all its unsaved edits, the panes'
 * their own way (panes()), then the documents kept here. Resolves to the
 * files that still have some, also when the server takes too long.
 */
export async function saveAll(repo, { panes, within = 10000 }) {
  const mine = () => [...entries.values()].filter((e) => e.repo === repo && isUnsaved(e));
  if (!mine().length) return [];
  let timer;
  const saved = panes().then(() => Promise.all(mine().filter((e) => !e.editors.size).map((e) => Promise.resolve(saveStored(e)).catch(() => {}))));
  await Promise.race([saved, new Promise((r) => { timer = setTimeout(r, within); })]);
  clearTimeout(timer);
  return mine().map((e) => e.path);
}
/** It is left without them, as the user chose: nothing saves them any more. */
export function leaveUnsaved(repo) { for (const e of entries.values()) if (e.repo === repo) e.left = true; }

/** Wait until the saves of the file have finished (a pane loading it waits). */
export async function settled(repo, path) {
  const e = entries.get(historyKey(repo, path));
  if (e) await Promise.resolve(saveStored(e)).catch(() => {});
}

// ---------------------------------------------------------------------------
// Changes from the server.

/**
 * Put the server's version r ({ text, or changes from version `from` }, rev)
 * into the document `unsaved` belongs to, around its unsaved edits. False:
 * they meet, and nothing changes. show: the place comes into view (an undo).
 */
function put(e, unsaved, r, { show = false } = {}) {
  const ed = [...e.editors].find((x) => x.unsaved === unsaved) || null;
  const doc = ed ? ed.view.state.doc : e.doc;
  let remote;
  if (r.changes && r.from === unsaved.rev) remote = ChangeSet.of(r.changes.map(([from, n, insert]) => ({ from, to: from + n, insert: textOf(insert) })), unsaved.base.length);
  else if (typeof r.text === 'string') {
    const ch = minimalChange(unsaved.base.toString(), lf(r.text));
    remote = ChangeSet.of(ch ? { ...ch, insert: textOf(ch.insert) } : [], unsaved.base.length);
  } else return false;
  const set = unsaved.rebase(remote, r.rev);
  if (!set) return false;
  if (set.empty) return true;
  if (ed) {
    let at = null;
    if (show) set.iterChangedRanges((fA, tA, fB, tB) => { at = tB; });
    ed.view.dispatch({
      changes: set, annotations: [fromServer.of(true), Transaction.addToHistory.of(false)],
      ...(at != null ? { selection: EditorSelection.cursor(at), effects: EditorView.scrollIntoView(at, { y: 'nearest', yMargin: 60 }) } : {}),
    });
    if (ed.onServerText) ed.onServerText(ed.view.state.doc.toString());
  } else {
    e.doc = set.apply(doc);
    fileEdited(e.repo, e.path, set, doc, e.doc);
  }
  notify(e.key);
  return true;
}

/** Read the file again into every document of it here that has nothing unsaved (the others merge when they are saved). */
async function refresh(e) {
  await e.chain;
  let r;
  try { r = await api.get('/api/repo/file', fileParams(e.repo, e.path)); } catch { return null; } // deleted
  if (entries.get(e.key) !== e || r.mtimeMs < e.mtimeMs) return null;
  learn(e, r);
  for (const u of unsavedOf(e)) if (!u.dirty) put(e, u, r);
  return r;
}

/** Files changed on disk (an agent, another device or program). */
export async function filesChanged(repo, paths) {
  for (const p of paths || []) {
    const e = entries.get(historyKey(repo, p));
    if (e && !e.editors.size && e.doc) await refresh(e);
  }
}
/** The same for a pane with an editor: the server's answer, or null. */
export async function refreshFile(repo, path) {
  const e = entries.get(historyKey(repo, path));
  return e ? refresh(e) : null;
}

/** The pane's answer to a conflict: 'mine' keeps the document (saved over the disk's version next), 'disk' takes the disk's. */
export async function resolveConflict(repo, path, ed, which) {
  const e = entry(repo, path);
  const r = await api.get('/api/repo/file', fileParams(repo, path));
  learn(e, r);
  if (which === 'mine') { ed.unsaved.onto(textOf(r.text), ed.view.state.doc, r.rev); return r; }
  const doc = ed.view.state.doc;
  ed.unsaved.reset(doc, null);
  const ch = minimalChange(doc.toString(), lf(r.text));
  ed.unsaved.base = doc;
  if (ch) put(e, ed.unsaved, r); else ed.unsaved.reset(doc, r.rev);
  return r;
}

/** The server says how many steps a file has now. */
export function historyMessage(repo, msg) {
  const e = entries.get(historyKey(repo, msg.path));
  if (e) learn(e, { history: { undo: msg.undo, redo: msg.redo } });
}

/** A change was too large to keep: said once, where Undo stops. */
export function historyLost(repo, msg) {
  if (!entries.has(historyKey(repo, msg.path)) || msg.reason === 'unknown') return;
  say((m) => m.toast(msg.reason === 'size'
    ? t('{f} is now too large for Undo to keep its changes (20 MB at most). The file is saved; Undo cannot go back past this change.', { f: msg.path })
    : t('This change of {f} is too large for the undo history. The file is saved; Undo cannot go back past this change.', { f: msg.path }), 'error', 10000));
}

/**
 * An edit made outside the source editor (a task-list checkbox in the
 * preview): change(text) gives { from, to, insert } or null. With the file's
 * editor open (split), a change in that editor, saved like typing; otherwise
 * saved at once. Resolves to whether the change was made.
 */
export async function editFile(repo, path, change) {
  const e = entries.get(historyKey(repo, path));
  if (!e) return false;
  if (e.ready) await e.ready;
  await e.turn;
  await e.chain;
  if (!e.writable) return false;
  const ed = editorOf(e);
  const doc = current(e);
  const spec = doc && change(doc.toString());
  if (!spec) return false;
  if (ed) { ed.view.dispatch({ changes: spec, userEvent: 'input.preview' }); return true; }
  editStored(e, spec, 'input.preview');
  await saveStored(e);
  return true;
}

// ---------------------------------------------------------------------------
// Undo and redo.

const blocked = (e) => !!(getState().undoWait || {})[e.path] && e.waiting > 0;
function showWait(e, on) {
  setState((s) => {
    if (!s.repo || s.repo.path !== e.repo) return {}; // (the repository was left meanwhile)
    if (((s.undoWait || {})[e.path] || null) === on) return {};
    const w = { ...(s.undoWait || {}) };
    if (on) w[e.path] = on; else delete w[e.path];
    return { undoWait: w };
  });
}

function step(repo, path, dir) {
  const e = entries.get(historyKey(repo, path));
  if (!e || !e.writable) return false;
  e.waiting += 1;
  if (e.waiting === 1) { e.dir = dir; e.waitTimer = setTimeout(() => showWait(e, e.dir), WAIT_MS); }
  e.turn = e.turn.then(() => { e.dir = dir; if ((getState().undoWait || {})[e.path]) showWait(e, dir); return run(e, dir); }).catch(() => {}).then(() => {
    e.waiting -= 1;
    if (!e.waiting) { clearTimeout(e.waitTimer); showWait(e, null); notify(e.key); }
  });
  return true;
}
export const undoFile = (repo, path) => step(repo, path, 'undo');
export const redoFile = (repo, path) => step(repo, path, 'redo');

/** One press: what is typed goes to the server first, then the server steps. */
async function run(e, dir) {
  try {
    clearTimeout(e.saveTimer);
    for (const ed of e.editors) await save(e, ed.unsaved, () => ed.view.state.doc);
    if (e.unsaved) await saveStored(e);
    await e.chain;
  } catch (err) {
    if (err.status === 409) window.dispatchEvent(new CustomEvent('webaitex:save-conflict', { detail: { path: e.path, deleted: !!(err.data && err.data.deleted) } }));
    say((m) => m.toast(`${dir === 'undo' ? t('Nothing was undone: your latest edits could not be saved first.') : t('Nothing was redone: your latest edits could not be saved first.')} ${err.message}`, 'error', 8000));
    return;
  }
  let r;
  try { r = await api.post('/api/repo/undo', { repo: e.repo, path: e.path, dir }); } catch (err) {
    if (err.data && err.data.history) learn(e, { history: err.data.history });
    if (!(err.data && err.data.nothing)) say((m) => m.errorToast(err));
    return;
  }
  learn(e, r);
  if (!r.deleted) {
    let full = null;
    const front = editorOf(e);
    for (const u of unsavedOf(e)) {
      const show = !!front && front.unsaved === u;
      if (r.changes && r.from === u.rev) { put(e, u, r, { show }); continue; }
      full = full || await api.get('/api/repo/file', fileParams(e.repo, e.path)).catch(() => null);
      if (full) put(e, u, full, { show });
    }
  }
  if (r.others && r.others.length) offerTurn(e.repo, r.task, dir, r.others);
}

const names = (list) => {
  const shown = list.slice(0, 3).map((p) => (list.filter((x) => x.split('/').pop() === p.split('/').pop()).length > 1 ? p : p.split('/').pop()));
  const more = list.length - shown.length;
  if (more > 0) return t('{list} and {n} more', { list: shown.join(', '), n: more });
  return shown.length === 1 ? shown[0] : t('{a} and {b}', { a: shown.slice(0, -1).join(', '), b: shown[shown.length - 1] });
};

/** The step was an agent's turn that changed other files as well: undo (redo) it there too? */
let offer = null;
function offerTurn(repo, task, dir, paths) {
  say((m) => {
    if (offer) m.dismissToast(offer);
    const id = m.toast(dir === 'undo' ? t('This turn also changed {files}. Undo there too?', { files: names(paths) }) : t('This turn also changed {files}. Redo there too?', { files: names(paths) }), 'info', 12000, {
      action: {
        name: 'undo-turn', label: dir === 'undo' ? t('Undo there too') : t('Redo there too'),
        onClick: async () => {
          m.dismissToast(id);
          try {
            // Edits of those files not saved yet: saved first, as with any undo.
            for (const p of paths) { const e = entries.get(historyKey(repo, p)); if (e) { for (const ed of e.editors) await save(e, ed.unsaved, () => ed.view.state.doc); await saveStored(e); } }
            const r = await api.post('/api/repo/undo', { repo, task, dir, paths });
            for (const f of r.files) { const e = entries.get(historyKey(repo, f.path)); if (e) { learn(e, f); if (!f.deleted) await refresh(e); } }
            if (r.skipped.length) m.toast(t('Left as they are, because they changed again after that turn: {files}', { files: r.skipped.join(', ') }), 'info', 9000);
          } catch (err) { m.errorToast(err); }
        },
      },
    });
    offer = id;
  });
}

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
  return { ...info(key ? entries.get(key) : null), repo, file };
}
