// Shared code of the repository browser (desktop home screen and the mobile
// picker): directory navigation and listing, Git detection results, the
// recent list, direct links, and the open action with its mouse gestures.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { getState, setState, useStore } from '../store.js';
import { copyLink } from '../links.js';
import { t, uiLocale } from '../i18n.js';
import { openRepo, copyText, errorToast } from '../actions.js';

export const RECENT_MAX = 8;

/** "/home/user/papers" → [{ name: '/', path: '/' }, { name: 'home', path: '/home' }, …]. */
export function crumbs(p) {
  const out = [{ name: '/', path: '/' }];
  let acc = '';
  for (const seg of String(p || '/').split('/').filter(Boolean)) { acc += `/${seg}`; out.push({ name: seg, path: acc }); }
  return out;
}

export function fmtSize(n) {
  if (n == null) return '';
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i += 1; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${u[i]}`;
}
/** Date and time in the interface language's format. */
export const fmtTime = (ms) => (ms ? new Date(ms).toLocaleString(uiLocale(), { dateStyle: 'medium', timeStyle: 'short' }) : '');

// ---------------------------------------------------------------------------
// Sorting (each browser keeps its own rule in this browser): the repository
// selection browser by name ascending, the in-repository tree by modification
// time, newest first. Folders stay before files; siblings sort at each level.

export const SORT_DEFAULTS = { picker: { by: 'name', dir: 'asc' }, tree: { by: 'mtime', dir: 'desc' } };
const sortKey = (which) => `webaitex.sort.${which}`;
export function sortRule(which, s = getState()) {
  const live = (s.sortRules || {})[which];
  if (live) return live;
  try {
    const v = JSON.parse(localStorage.getItem(sortKey(which)) || 'null');
    if (v && ['name', 'mtime'].includes(v.by) && ['asc', 'desc'].includes(v.dir)) return v;
  } catch { /* storage blocked */ }
  return SORT_DEFAULTS[which];
}
export function setSortRule(which, rule) {
  try { localStorage.setItem(sortKey(which), JSON.stringify(rule)); } catch { /* storage blocked */ }
  setState((s) => ({ sortRules: { ...(s.sortRules || {}), [which]: rule } }));
}
export const useSortRule = (which) => useStore((s) => sortRule(which, s));
export function sortEntries(list, rule) {
  const sign = rule.dir === 'desc' ? -1 : 1;
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  return [...(list || [])].sort((a, b) => (b.isDir - a.isDir)
    || (rule.by === 'mtime' ? sign * (((a.mtime || 0) - (b.mtime || 0)) || byName(a, b)) : sign * byName(a, b)));
}
export const SORT_CHOICES = [
  { by: 'name', dir: 'asc', label: 'Name (A to Z)' },
  { by: 'name', dir: 'desc', label: 'Name (Z to A)' },
  { by: 'mtime', dir: 'desc', label: 'Modified (newest first)' },
  { by: 'mtime', dir: 'asc', label: 'Modified (oldest first)' },
];
export const sortLabel = (rule) => t((SORT_CHOICES.find((c) => c.by === rule.by && c.dir === rule.dir) || SORT_CHOICES[0]).label);
/** The sort menu: the four rules, the current one checked. */
export function openSortMenu(at, which, openContextMenu) {
  const cur = sortRule(which);
  openContextMenu(at, [{ heading: t('Sort by') }, ...SORT_CHOICES.map((c) => ({
    label: `${c.by === cur.by && c.dir === cur.dir ? '✓ ' : '\u2003'}${t(c.label)}`, action: `sort-${c.by}-${c.dir}`, onClick: () => setSortRule(which, { by: c.by, dir: c.dir }),
  }))], { label: t('Sort') });
}

const PREVIEWABLE = /\.(pdf|djvu|djv|md|markdown|html?)$/i;
export const previewable = (name) => PREVIEWABLE.test(name || '');
export const previewKind = (name) => {
  const n = (name || '').toLowerCase();
  if (n.endsWith('.pdf')) return 'pdf';
  if (n.endsWith('.djvu') || n.endsWith('.djv')) return 'djvu';
  if (/\.(md|markdown)$/.test(n)) return 'markdown';
  if (/\.html?$/.test(n)) return 'html';
  return null;
};
export const isArchive = (name) => /\.(zip|7z|rar|tar\.gz|tgz)$/i.test(name || '');

// ---------------------------------------------------------------------------
// Opening a repository in a new browser window: this server's address with
// ?repo= (absolute, which works inside and outside the root). Links for
// copying are written relative to the root by web/links.js.

const enc = (v) => encodeURIComponent(v).replace(/%2F/gi, '/');
export function directLink(repo, file = null) {
  return `${location.origin}/?repo=${enc(repo)}${file ? `&file=${enc(file)}` : ''}`;
}
/** Copy a repository's (or file's) direct link, relative to the root; outside the root it explains why not. */
export function copyDirectLink(repo, file = null) {
  return copyLink('direct', repo, file);
}

/**
 * Open a repository from a link-like control. A plain left click replaces
 * the picker with the workbench in this window; a middle click or
 * Cmd/Ctrl+click (with or without Shift) opens it in a new window. Every
 * gesture is handled once.
 */
export function openGesture(repoPath, before = null) {
  const newWindow = (e) => e.button === 1 || e.metaKey || e.ctrlKey;
  return {
    onMouseDown: (e) => { if (e.button === 1) e.preventDefault(); },
    onClick: (e) => {
      e.stopPropagation();
      if (e.button !== 0) return;
      if (newWindow(e)) { e.preventDefault(); window.open(directLink(repoPath), '_blank', 'noopener'); return; }
      if (before) before();
      openRepo(repoPath);
    },
    onAuxClick: (e) => {
      if (e.button !== 1) return;
      e.preventDefault();
      e.stopPropagation();
      window.open(directLink(repoPath), '_blank', 'noopener');
    },
  };
}

// ---------------------------------------------------------------------------
// Directory navigation. The shown directory and each directory's scroll
// position live in the store, so swapping sides, switching tools or opening
// a repository and coming back restores them.

// Visited directory listings, in memory for this page: a directory shown
// again appears at once and is refreshed in the background. Kept while a
// repository is open; cleared on sign-out.
const listings = new Map(); // path ('' = starting directory) -> listing
const LISTINGS_MAX = 200;
export function clearDirectoryCache() { listings.clear(); }
function remember(p, r) {
  listings.delete(p || ''); listings.set(p || '', r);
  if (r.path && r.path !== p) { listings.delete(r.path); listings.set(r.path, r); }
  while (listings.size > LISTINGS_MAX) listings.delete(listings.keys().next().value);
}

export function useDirectory({ initialPath = null, fixed = false } = {}) {
  const storePath = useStore((s) => s.browserPath || null);
  const version = useStore((s) => s.browserVersion || 0);
  const start = fixed ? initialPath : (initialPath || storePath);
  const [listing, setListing] = useState(() => listings.get(start || '') || null);
  const [error, setError] = useState(null);
  const wanted = useRef(start);
  const load = async (p, { keepError = false, fresh = false } = {}) => {
    wanted.current = p;
    const cached = !fresh && listings.get(p || '');
    if (cached) {
      setListing(cached);
      if (!keepError) setError(null);
      if (!fixed) setState({ browserPath: cached.path });
    }
    try {
      const r = await api.get('/api/fs/list', p ? { path: p } : {});
      remember(p, r);
      if (wanted.current !== p) return;
      // The background refresh replaces the shown listing only when it differs.
      if (!cached || JSON.stringify(cached) !== JSON.stringify(r)) setListing(r);
      if (!keepError) setError(null);
      if (!fixed) setState({ browserPath: r.path });
    } catch (e) {
      if (cached) listings.delete(p || '');
      if (wanted.current !== p) return;
      setError(e.message);
      if (!listing && p) load(null, { keepError: true });
    }
  };
  useEffect(() => { load(listing ? listing.path : start); }, [version]);
  // Another view (or a link) set the shown directory: follow it.
  useEffect(() => { if (!fixed && storePath && listing && storePath !== listing.path && storePath !== wanted.current) load(storePath); }, [storePath]);
  return { listing, error, setError, load, refresh: () => listing && load(listing.path, { fresh: true }) };
}
export const refreshBrowser = () => setState((s) => ({ browserVersion: (s.browserVersion || 0) + 1 }));

/** Keep a scroller's position per directory. */
export function useDirScroll(ref, dir) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !dir) return undefined;
    const saved = (getState().browserScroll || {})[dir] || 0;
    requestAnimationFrame(() => { if (ref.current) ref.current.scrollTop = saved; });
    // The last position scrolled to (an unmounting list may already read 0).
    let last = saved;
    let id = null;
    const onScroll = () => {
      last = el.scrollTop;
      clearTimeout(id);
      id = setTimeout(() => setState((s) => ({ browserScroll: { ...(s.browserScroll || {}), [dir]: last } })), 80);
    };
    el.addEventListener('scroll', onScroll);
    return () => { el.removeEventListener('scroll', onScroll); clearTimeout(id); setState((s) => ({ browserScroll: { ...(s.browserScroll || {}), [dir]: last } })); };
  }, [dir, !!ref.current]);
}

/** The recent list: most recently opened first, up to eight. */
export const recentOf = (listing) => ((listing && listing.recent) || []).slice(0, RECENT_MAX);

// ---------------------------------------------------------------------------
// Downloads (desktop and mobile) and share links.

export function downloadPaths(paths) {
  const qs = paths.map((p) => `path=${encodeURIComponent(p)}`).join('&');
  const a = document.createElement('a');
  a.href = `/api/fs/download?${qs}`;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** The containing Git repository of an absolute path, from a listing. */
export const repoRootOf = (listing) => (listing && (listing.isRepo ? listing.path : listing.repoRoot)) || null;

/**
 * Delete: to the trash, with Undo in the toast (web/trash.js). Project
 * configuration files among them ask first (update29); nothing else does.
 */
export async function deletePaths(paths) {
  const { askBeforeConfigDelete } = await import('../components/ConfigDelete.jsx');
  if (!(await askBeforeConfigDelete(() => api.post('/api/fs/delete-check', { paths })))) return false;
  const { deleteWithUndo } = await import('../trash.js');
  const ok = await deleteWithUndo(paths.map((p) => p.split('/').pop()), (permanent) => api.post('/api/fs/delete', { paths, permanent }));
  if (ok) recordBlocked('delete');
  return ok;
}

// ---------------------------------------------------------------------------
// Undo of the picker's last file operation. Only moves and renames can be
// restored safely; any other change (deletion, copy, upload, new folder,
// extraction, a move that replaced files) becomes the last operation and
// disables Undo, which never skips back to an earlier one.

const folderName = (p) => (p === '/' ? '/' : p.split('/').filter(Boolean).pop() || '/');
const parentOf = (p) => p.slice(0, p.lastIndexOf('/')) || '/';

export function recordMove(moved) {
  if (!moved || !moved.length) return;
  setState({ browserUndo: { kind: 'move', moves: moved.map(({ from, to, sig }) => ({ from, to, sig })) } });
}
export function recordRename(r) {
  if (!r || r.unchanged) return;
  setState({ browserUndo: { kind: 'rename', moves: [{ from: r.from, to: r.to, sig: r.sig }] } });
}
/** An operation that cannot be undone: Undo is disabled until the next safe one. */
export function recordBlocked(kind) { setState({ browserUndo: { kind, blocked: true } }); }

/** The confirmation text of an undo entry: the original operation and what undoing does. */
export function undoDescription(u) {
  const m = u.moves;
  if (u.kind === 'rename') {
    const a = m[0].from.split('/').pop(); const b = m[0].to.split('/').pop();
    return `${t('Undo the rename of {a} to {b} in folder {d}?', { a, b, d: folderName(parentOf(m[0].from)) })} ${t('{b} will be renamed back to {a}.', { a, b })}`;
  }
  const from = folderName(parentOf(m[0].from));
  const to = folderName(parentOf(m[0].to));
  if (m.length === 1) {
    const name = m[0].from.split('/').pop();
    return `${t('Undo the move of {name} from folder {from} to folder {to}?', { name, from, to })} ${t('{name} will move back to folder {from}.', { name, from })}`;
  }
  return `${t('Undo the move of {n} items from folder {from} to folder {to}?', { n: m.length, from, to })} ${t('The {n} items will move back to folder {from}.', { n: m.length, from })}`;
}

/** Confirm and undo the last operation; true when restored (the entry is then used up). */
export async function undoLast() {
  const u = getState().browserUndo;
  if (!u || u.blocked) return false;
  const { confirmDialog } = await import('../actions.js');
  if (!(await confirmDialog(t('Undo'), undoDescription(u), { okLabel: t('Undo') }))) return false; // entry kept
  try {
    await api.post('/api/fs/undo-move', { moves: u.moves });
    if (getState().browserUndo === u) setState({ browserUndo: null });
    return true;
  } catch (e) {
    const reasons = (e.data && e.data.reasons) || [];
    errorToast(new Error(`${t('Nothing was changed: the operation cannot be undone safely.')}${reasons.length ? `\n${reasons.slice(0, 6).join('\n')}` : ''}`));
    return false;
  }
}
