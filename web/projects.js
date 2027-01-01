// The Projects view of the repository browser (update46): which view is shown,
// its filters, sorting and search, the lists the server found, the open filter
// file, and opening a project. The table: repository-browser/ProjectsView.jsx.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from './api.js';
import { getState, setState, useStore } from './store.js';
import { t } from './i18n.js';
import { closeRepo, errorToast, promptText, toast } from './actions.js';
import { noFilter, sameFilter, tagCounts } from '../shared/projectfilter.js';

const KEY = 'webaitex.browserView';
const VIEWS = ['folders', 'projects'];
/** Folders or Projects: kept on this device. */
export function browserView(s = getState()) {
  if (s.browserView) return s.browserView;
  try { const v = localStorage.getItem(KEY); return VIEWS.includes(v) ? v : 'folders'; } catch { return 'folders'; }
}
export function showBrowserView(v) {
  try { localStorage.setItem(KEY, v); } catch { /* storage blocked: this page only */ }
  setState({ browserView: v });
}

const parentOf = (p) => p.slice(0, p.lastIndexOf('/')) || '/';

// { match, filters, sort, query, file: { path, name, saved } | null }. `filters` may hold lines that aren't filled in yet.
const START = { ...noFilter(), query: '', file: null };
export const filterState = (s = getState()) => s.projectFilter || START;
export const setFilter = (patch) => setState((s) => ({ projectFilter: { ...filterState(s), ...patch } }));
/** Whether the open filter file holds something else than what is shown. */
export const filterChanged = (f) => !!f.file && !sameFilter(f, f.file.saved);
/** Another folder is shown: the filters stay, the file no longer counts as open. */
export function folderShown(dir) { const f = filterState(); if (f.file && parentOf(f.file.path) !== dir) setFilter({ file: null }); }

// ---------------------------------------------------------------------------
// The lists, in memory for this page: a folder shown again appears at once.

const lists = new Map(); // folder → { projects, unreadable }
export const forgetProjects = () => { lists.clear(); setState({ projectFilter: null }); };
/** Tags, a type or a last opening changed somewhere: the lists at hand follow. */
export function projectsChanged(changed) {
  for (const [dir, l] of lists) {
    if (!l.projects.some((p) => changed.some((c) => c.path === p.path))) continue;
    lists.set(dir, { ...l, projects: l.projects.map((p) => { const c = changed.find((x) => x.path === p.path); return c ? { ...p, tags: c.tags, opened: c.opened, type: c.type || p.type } : p; }) });
  }
  setState((s) => ({ projectsRev: (s.projectsRev || 0) + 1 }));
}

/** The projects below a folder: { list (the last one until the new one is there), looking, error, refresh }. */
export function useProjects(dir) {
  const version = useStore((s) => s.browserVersion || 0);
  useStore((s) => s.projectsRev || 0);
  const [asked, setAsked] = useState(0);
  const [state, setLooking] = useState({ dir: null, looking: true, error: null });
  const live = useRef(0);
  useEffect(() => {
    if (!dir) return undefined;
    live.current += 1;
    const me = live.current;
    const stop = new AbortController();
    const mine = () => me === live.current;
    setLooking({ dir, looking: true, error: null });
    const show = (l) => { if (!mine() || !l) return; lists.delete(dir); lists.set(dir, l); while (lists.size > 50) lists.delete(lists.keys().next().value); setState((s) => ({ projectsRev: (s.projectsRev || 0) + 1 })); };
    if (!lists.has(dir)) api.get('/api/projects', { path: dir, last: 1 }, { signal: stop.signal }).then((l) => { if (!lists.has(dir)) show(l.projects ? l : null); }, () => {});
    api.get('/api/projects', { path: dir }, { signal: stop.signal }).then((l) => { show(l); if (mine()) setLooking({ dir, looking: false, error: null }); }, (e) => { if (mine()) setLooking({ dir, looking: false, error: e }); });
    return () => { if (mine()) live.current += 1; stop.abort(); };
  }, [dir, version, asked]);
  const here = state.dir === dir;
  return { list: lists.get(dir) || null, looking: !here || state.looking, error: here ? state.error : null, refresh: () => setAsked((n) => n + 1) };
}

/** The tags there are, the most used first: of the lists at hand, and of everything below the root once it was looked at. */
export function useKnownTags() {
  const root = useStore((s) => s.serverRoot || (s.settings || {}).fileBrowserRoot || (s.serverInfo || {}).home || null);
  useStore((s) => s.projectsRev || 0);
  const ask = () => { if (root && !lists.has(root)) api.get('/api/projects', { path: root }).then((l) => { lists.set(root, l); setState((s) => ({ projectsRev: (s.projectsRev || 0) + 1 })); }, () => {}); };
  const all = new Map();
  for (const l of lists.values()) for (const p of l.projects) all.set(p.path, p);
  return [tagCounts([...all.values()]).map((x) => x.tag), ask];
}

/** Tags for these projects: { add, remove }. */
export async function saveTags(paths, change) {
  try { const r = await api.post('/api/projects/tags', { paths, ...change }); projectsChanged(r.changed); return true; } catch (e) { errorToast(e); return false; }
}

// ---------------------------------------------------------------------------
// Filter files.

/** Open a filter file: its folder's table, with its filters and sorting. */
export async function openFilterFile(path, { quiet = false } = {}) {
  let f;
  try { f = await api.post('/api/filter/open', { path }); } catch (e) { if (!quiet) errorToast(e); return e; }
  if (getState().repo && !await closeRepo()) return null;
  const saved = { match: f.match, filters: f.filters, sort: f.sort };
  showBrowserView('projects');
  setState({ browserPath: f.dir, activity: 'files', projectFilter: { ...saved, query: '', file: { path: f.path, name: f.name, saved } }, ...recentState(f.recent) });
  return null;
}
/** The recent lists of an answer as the page keeps them. */
export const recentState = (r) => ({ browserRecent: r.recent.slice(0, 8), browserRecentOpened: r.opened || {}, recentFilters: r.filters || [] });

const plain = (f) => ({ match: f.match, filters: f.filters, sort: f.sort });
const nowOpen = (f) => { const saved = { match: f.match, filters: f.filters, sort: f.sort }; setFilter({ ...saved, file: { path: f.path, name: f.name, saved } }); setState((s) => ({ browserVersion: (s.browserVersion || 0) + 1, ...recentState(f.recent) })); };
/** Save: into the open file. */
export async function saveFilterFile() {
  const f = filterState();
  try { nowOpen(await api.put('/api/filter', { path: f.file.path, filter: plain(f) })); toast(t('Saved {p}', { p: f.file.path.split('/').pop() })); } catch (e) { errorToast(e); }
}
/** Save Filter…, Save As…: a new file in the shown folder; an existing one is never replaced. */
export async function saveFilterAs(dir) {
  const f = filterState();
  let name = f.file ? f.file.name : dir.split('/').pop() || 'projects';
  let title = t('Save the filters and sorting in {p} as', { p: dir });
  for (;;) {
    const given = await promptText(title, name, { placeholder: t('File name') });
    if (!given || !given.trim()) return;
    try { nowOpen(await api.post('/api/filter', { dir, name: given.trim(), filter: plain(f) })); toast(t('Saved {p}', { p: filterState().file.path.split('/').pop() })); return; } catch (e) {
      if (!e.data || e.data.reason !== 'exists') { errorToast(e); return; }
      title = t('{n} already exists there and is kept. Save under another name:', { n: given.trim() });
      name = e.data.suggestion;
    }
  }
}
