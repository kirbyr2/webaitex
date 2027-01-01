// Interactive pages (update46): which HTML tabs run their scripts now. Not
// saved: after a reload a page of .webaitex-local/explain/ starts again when
// its tab is shown, any other HTML file is the static preview again until Run.
// The frames themselves are in components/PageFrames.jsx.
//
//   state.pages: { [tab id]: { repo, path, on, run, from, ask, error, stuck, anchor } }
//     on: it runs; run: counts the starts; from: the view Stop returns to;
//     ask: it waits for Run, because it hung (or could not be started: error);
//     stuck: it doesn't answer now; anchor: { name, at } to go to in it.
//
// A page that hangs can take WebAiTeX with it where the browser runs both in
// one process. So a mark is kept in the browser's storage while a page runs,
// renewed each second and gone when the window is left with the page still
// answering. A mark left behind: the page waits for Run.
import { getState, setState, subscribe } from './store.js';
import { isExplainPage } from '../shared/explain.js';

export const pageOf = (id, s = getState()) => (s.pages || {})[id] || null;
/** Whether an HTML tab is a page: it has Preview and Source only, and its Preview is the running page (or waits for Run). */
export const isPage = (tab, s = getState()) => !!tab && tab.type === 'html' && (isExplainPage(tab.path) || !!(pageOf(tab.id, s) || {}).on);
/** The view an HTML tab shows. */
export const htmlView = (tab, s = getState()) => (isPage(tab, s) ? (tab.view === 'source' ? 'source' : 'preview') : tab.view || 'split');

/** Change a page's state; null: it is none any more. */
export function setPage(id, patch) {
  setState((s) => {
    const pages = { ...(s.pages || {}) };
    if (patch) pages[id] = { ...pages[id], ...patch }; else if (pages[id]) delete pages[id]; else return null;
    return { pages };
  });
}

// ---------------------------------------------------------------------------
// The marks.

const PREFIX = 'webaitex-page:';
const FRESH = 3000; // ms: a mark this young may be another window's
const WINDOW = Math.random().toString(36).slice(2);
const fileOf = (repo, path) => `${repo}\n${path}`;
const store = { // (storage may be blocked: then nothing is remembered)
  all: () => { try { return Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).map((k) => [k, JSON.parse(localStorage.getItem(k))]).filter(([, v]) => v); } catch { return []; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* none */ } },
  drop: (k) => { try { localStorage.removeItem(k); } catch { /* none */ } },
};
const markOf = (id) => `${PREFIX}${WINDOW}:${id}`;
export const mark = (id, page, stuck = false) => store.set(markOf(id), { file: fileOf(page.repo, page.path), at: Date.now(), ...(stuck ? { stuck: true } : {}) });
export const unmark = (id) => store.drop(markOf(id));

/** What the marks say of a page: null, 'hung', or 'perhaps': a fresh one, another window's or that of one just closed. */
export function leftBehind(marks, file, now, own = '') {
  let found = null;
  for (const [k, v] of marks) {
    if (v.file !== file || (!v.stuck && own && k.startsWith(own))) continue;
    if (v.stuck || now - v.at > FRESH) return 'hung';
    found = 'perhaps';
  }
  return found;
}
const ownMarks = `${PREFIX}${WINDOW}:`;
const marksOf = (repo, path) => leftBehind(store.all(), fileOf(repo, path), Date.now(), ownMarks);

// ---------------------------------------------------------------------------
// Start and stop.

/** Start a page (the Run button, or a page of explain/ by itself). */
export function runPage(tab) {
  const { repo } = getState();
  if (!repo) return;
  const file = fileOf(repo.path, tab.path);
  // (What was left behind has been answered by Run; another window's healthy page keeps its mark.)
  for (const [k, v] of store.all()) if (v.file === file && (v.stuck || Date.now() - v.at > FRESH)) store.drop(k);
  const was = pageOf(tab.id) || {};
  const page = { repo: repo.path, path: tab.path, on: true, run: (was.run || 0) + 1, from: tab.view || 'split', ask: false, error: null, stuck: false };
  mark(tab.id, page); // before anything of the page runs
  setPage(tab.id, page);
}

/** A page of explain/ is shown: it starts by itself, unless it hung the last time. */
export function startPage(tab) {
  const { repo } = getState();
  if (!repo || (pageOf(tab.id) || {}).path) return;
  const was = marksOf(repo.path, tab.path);
  if (!was) { runPage(tab); return; }
  setPage(tab.id, { repo: repo.path, path: tab.path, on: false, ask: was === 'hung' });
  // Another window renews its mark meanwhile; one just closed doesn't.
  if (was === 'perhaps') setTimeout(() => {
    const p = pageOf(tab.id);
    if (!p || p.on || p.ask || p.repo !== repo.path || p.path !== tab.path) return;
    if (marksOf(repo.path, tab.path) === 'hung') setPage(tab.id, { ask: true }); else runPage(tab);
  }, FRESH + 1200);
}

/** Stop a page: one of explain/ waits for Run, another HTML file is its static preview again. The view to show, or null. */
export function stopPage(tab, error = null) {
  const p = pageOf(tab.id);
  if (!p) return null;
  if (!p.stuck) unmark(tab.id); // (one that hung keeps its mark)
  if (isExplainPage(tab.path)) { setPage(tab.id, { on: false, ask: true, stuck: false, error }); return null; }
  setPage(tab.id, null);
  return p.from === 'split' && tab.view === 'preview' ? 'split' : null;
}

/** Go to an anchor in a page, as soon as it can. */
export const goToAnchor = (id, name) => setPage(id, { anchor: { name, at: Date.now() } });

// A tab that was closed, or has another file or another repository now, has no page.
subscribe((s = getState()) => {
  const gone = Object.entries(s.pages || {}).filter(([id, p]) => p && p.path && (!s.repo || s.repo.path !== p.repo || !(s.tabs || []).some((x) => x.id === id && x.path === p.path)));
  for (const [id, p] of gone) { if (p.on && !p.stuck) unmark(id); setPage(id, null); }
});
