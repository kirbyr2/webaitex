// The desktop repository home screen's main pane: a file manager for the
// server (breadcrumbs, the directory listing and its actions) that opens Git
// repositories into the editing workbench; or, with Projects chosen at the
// right end of the path, every project below the shown folder (ProjectsView.jsx).
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { visibleAgents, activityLayout } from '../../shared/activity.js';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import { promptText, errorToast, closeRepo, openDirectoryWorkspace, copyText, toast } from '../actions.js';
import { pathsText } from '../copypath.js';
import { openTrash } from '../trash.js';
import { openContextMenu } from '../components/ContextMenu.jsx';
import { openShareDialog } from '../components/ShareDialog.jsx';
import {
  crumbs, fmtSize, fmtTime, previewable, useSortRule, sortEntries, sortLabel, openSortMenu, isArchive, useDirectory, useDirScroll, recentOf, openGesture, copyDirectLink,
  downloadPaths, repoRootOf, deletePaths, undoLast, refreshBrowser, recordRename, recordBlocked,
} from './core.js';
import { rootCheck, rootState, linkItems, linkable, linksFor, openInNewWindow, outsideTip, sharingAvailable } from '../links.js';
import { UploadPanel, MoveDialog, extractArchive, openUpload } from './transfer.jsx';
import { hasFiles, filesOver, filesGone } from '../filedrag.js';
import { FilePreview } from './preview.jsx';
import { startMoveDrag, endMoveDrag, dropTargetProps, uploadLabel } from './dragmove.js';
import { NewRepoScreen } from './NewRepo.jsx';
import { ProjectsView, ViewSwitch } from './ProjectsView.jsx';
import { NoAccess } from './NoAccess.jsx';
import { browserView, folderShown } from '../projects.js';
import { isEntryName, openEntryFile, openEntryDialog } from '../components/Projects.jsx';
import {
  IconFolder, IconFile, IconRepo, IconLink, IconNewFolder, IconPlus, IconUpload, IconDownload, IconMove, IconArchive, IconTrash, IconRefresh, IconPdf, IconChevronLeft, IconGpt, IconClaude,
  IconCopy, IconUndo, IconSearch, IconReveal, IconSort, IconFilter,
} from '../components/icons.jsx';
import { agentName } from '../agentnames.js';
import { AgentIcon } from '../components/AgentIcon.jsx';
import { hint } from '../hint.js';

const editableTarget = (el) => !!(el && el.closest && el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], .cm-editor'));

/** The Select all checkbox: checked, unchecked or indeterminate. */
function SelectAll({ total, count, onChange }) {
  const ref = useRef();
  const all = total > 0 && count === total;
  useLayoutEffect(() => { if (ref.current) ref.current.indeterminate = count > 0 && !all; });
  return <input ref={ref} type="checkbox" class="hb-check-all" data-action="select-all" aria-label={t('Select all')} title={t('Select all')} disabled={!total} checked={all} onChange={() => onChange(!all && total > 0)} />;
}

/** The blue Open button: the same component, states and gestures in the toolbar and on rows. */
export function OpenButton({ path, label = null, disabled = false, className = '' }) {
  const g = path ? openGesture(path) : {};
  return (
    <button class={`btn primary small open-repo-btn ${className}`} data-open-repo={path || undefined} disabled={disabled || !path}
      {...hint(path ? `${t('Click: {a}', { a: t('open the workbench') })}\n${t('Middle-click or {k}+click: {a}', { k: /Mac/.test(navigator.platform) ? 'Cmd' : 'Ctrl', a: t('open it in a new window') })}` : undefined)} {...g}>
      {label || t('Open')}
    </button>
  );
}

/** Make WebAiTeX Project: those of these folders that are none yet get their .webaitex-local/. */
async function makeProjects(paths) {
  try {
    const { made } = await api.post('/api/projects/make', { paths });
    toast(made.length === 1 ? t('{n} is a WebAiTeX project now', { n: made[0].split('/').pop() }) : t('{n} folders are WebAiTeX projects now', { n: made.length }));
    refreshBrowser();
  } catch (e) { errorToast(e); }
}

const entryIcon = (e) => (e.isFilter ? <IconFilter size={17} /> : e.isRepo ? <IconRepo size={17} /> : e.isDir ? <IconFolder size={17} class="folder-icon" /> : /\.pdf$/i.test(e.name) ? <IconPdf size={17} /> : <IconFile size={17} />);

export function HomeBrowser({ workspace = null }) {
  const { listing, error, failure, setError, load, refresh } = useDirectory({ initialPath: workspace ? workspace.path : null });
  // (The folder an agent works in shows its files.)
  const projects = useStore((s) => browserView(s) === 'projects') && !workspace;
  const [selected, setSelected] = useState([]);
  const anchor = useRef(null);
  const [preview, setPreview] = useState(null);
  // The upload window: { dir, initial } (initial: the files of a drop, on this list or on a folder in the sidebar).
  const uploading = useStore((s) => s.browserUpload || null);
  useEffect(() => () => setState({ browserUpload: null }), []);
  const [moving, setMoving] = useState(null);
  const [copying, setCopying] = useState(null);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState(null); // { q, results, truncated } of the filename search
  const [dropOver, setDropOver] = useState(false);
  const undoEntry = useStore((s) => s.browserUndo || null);
  const [creating, setCreating] = useState(false);
  const [flash, setFlash] = useState(null);
  const bodyRef = useRef();
  const linkError = useStore((s) => s.deepLinkError || null);
  useDirScroll(bodyRef, !projects && listing && listing.path);
  // The Recent panel (sidebar) shows the recent repositories and a tree from the browser root.
  useEffect(() => { if (listing) setState({ browserRecent: recentOf(listing), browserRecentOpened: listing.recentOpened || {}, recentFilters: listing.recentFilters || [], browserRoot: listing.root || '/' }); }, [listing]);
  useEffect(() => { if (listing && !workspace) folderShown(listing.path); }, [listing && listing.path]);
  // Entering a directory (also returning to one) starts with nothing checked and no search.
  // A search result revealed in its folder: selected, scrolled into view and highlighted once listed.
  const reveal = useRef(null);
  useEffect(() => {
    setSelected([]); anchor.current = null; setQuery(''); setFound(null);
  }, [listing && listing.path]);
  useEffect(() => {
    const r = reveal.current;
    if (!r || !listing || listing.path !== r.dir || !listing.entries.some((x) => x.path === r.path)) return;
    reveal.current = null;
    setSelected([r.path]);
    setFlash(r.path);
    setTimeout(() => setFlash((f) => (f === r.path ? null : f)), 1600);
    requestAnimationFrame(() => {
      const row = bodyRef.current && bodyRef.current.querySelector(`.hb-row[data-path="${CSS.escape(r.path)}"]`);
      if (row) row.scrollIntoView({ block: 'center' });
    });
  }, [listing]);
  // Filename search below the shown directory (debounced).
  useEffect(() => {
    const q = query.trim();
    if (!q || !listing) { setFound(null); return undefined; }
    let live = true;
    const id = setTimeout(async () => {
      try { const r = await api.get('/api/fs/search', { path: listing.path, q }); if (live) setFound({ q, ...r }); } catch (e) { if (live) setFound({ q, results: [], error: e.message }); }
    }, 220);
    return () => { live = false; clearTimeout(id); };
  }, [query, listing && listing.path, listing]);
  useEffect(() => { setSelected([]); anchor.current = null; }, [found && found.q]);

  const denied = failure && (failure.data || {}).reason === 'no-access' ? <NoAccess path={failure.data.path} error={failure} onRetry={() => load(failure.data.path)} /> : null;
  if (!listing) return <div class="home-browser">{denied || <div class="pad muted">{error || t('Loading…')}</div>}</div>;
  const searching = !!query.trim();
  const rule = useSortRule('picker');
  const entries = searching ? (found ? found.results : []) : sortEntries(listing.entries, rule);
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const sel = selected.filter((p) => byPath.has(p));
  const selEntries = sel.map((p) => byPath.get(p));
  const oneRepo = selEntries.length === 1 && selEntries[0].isRepo ? selEntries[0].path : null;
  const openTarget = oneRepo || (!sel.length && listing.isRepo ? listing.path : null);
  const linkTarget = openTarget;
  // Whether the selected repository is inside the root (asked once per repository).
  const [, setChecked] = useState(0);
  useEffect(() => { if (linkTarget && !rootState(linkTarget)) rootCheck([linkTarget]).then(() => setChecked((n) => n + 1)); }, [linkTarget]);
  const targetLinkable = !!linkTarget && linkable(linkTarget);
  const oneArchive = selEntries.length === 1 && !selEntries[0].isDir && isArchive(selEntries[0].name) ? selEntries[0].path : null;
  const repoRoot = repoRootOf(listing);
  // A selected project entry (.webaitex) opens with the toolbar's Open button too.
  const oneEntry = !oneRepo && selEntries.length === 1 && !selEntries[0].isDir && isEntryName(selEntries[0].name) ? selEntries[0].path : null;
  // Create Project Entry: the selected repository, else the one containing this folder (and a selected file).
  const entryRepo = oneRepo || repoRoot;
  const inRepo = (p) => !!repoRoot && p.startsWith(`${repoRoot}/`);
  const entryFor = (e) => (!e.isDir && !isEntryName(e.name) && inRepo(e.path) ? e.path.slice(repoRoot.length + 1) : null);
  const createEntry = () => openEntryDialog({ repo: entryRepo, file: !oneRepo && selEntries.length === 1 ? entryFor(selEntries[0]) : null });

  const browse = (p) => { setError(null); load(p); };
  /** Leave the search, open the item's folder (the sidebar tree follows the shown folder) and highlight the item. */
  const revealInFolder = (e) => {
    const dir = e.path.slice(0, e.path.lastIndexOf('/')) || '/';
    reveal.current = { dir, path: e.path };
    setQuery(''); setFound(null);
    if (dir === listing.path) load(dir, { fresh: true }); else browse(dir);
  };
  const select = (e, ev) => {
    const idx = entries.indexOf(e);
    if (ev && ev.shiftKey && anchor.current != null) {
      const [a, b] = [Math.min(anchor.current, idx), Math.max(anchor.current, idx)];
      setSelected(entries.slice(a, b + 1).map((x) => x.path));
      return;
    }
    if (ev && (ev.metaKey || ev.ctrlKey)) {
      anchor.current = idx;
      setSelected((cur) => (cur.includes(e.path) ? cur.filter((x) => x !== e.path) : [...cur, e.path]));
      return;
    }
    anchor.current = idx;
    setSelected([e.path]);
  };
  const newFolder = async () => {
    const name = await promptText(t('New folder in {p}', { p: listing.path }), '', { placeholder: t('Folder name') });
    if (!name) return;
    try { const r = await api.post('/api/fs/mkdir', { parent: listing.path, name }); recordBlocked('mkdir'); await load(listing.path); setSelected([r.path]); } catch (e) { errorToast(e); }
  };
  const doDelete = async (paths) => { if (await deletePaths(paths)) { setSelected([]); refresh(); } };
  const doExtract = async (p) => { if (await extractArchive(p, listing.path)) refresh(); };
  const toggle = (e) => { anchor.current = entries.indexOf(e); setSelected((cur) => (cur.includes(e.path) ? cur.filter((x) => x !== e.path) : [...cur, e.path])); };
  const doRename = async (e) => {
    const name = await promptText(t('Rename {n}', { n: e.name }), e.name, { placeholder: t('New name') });
    if (!name || name === e.name) return;
    try { const r = await api.post('/api/fs/rename', { path: e.path, name }); recordRename(r); setSelected([r.to]); refresh(); } catch (err) { errorToast(err); }
  };
  const doUndo = async () => { if (await undoLast()) { setSelected([]); refresh(); } };
  const undoTitle = !undoEntry ? t('Nothing to undo') : undoEntry.blocked ? t('The last operation cannot be undone') : t('Undo the last move or rename');
  const onListKey = (ev) => {
    if (editableTarget(ev.target)) return; // text undo in inputs and editors
    if ((ev.metaKey || ev.ctrlKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'z') {
      ev.preventDefault();
      if (undoEntry && !undoEntry.blocked) doUndo();
    }
  };
  const chooseUpload = () => setState({ browserUpload: { dir: listing.path } });
  // Files from the computer over the list: a folder's row takes them itself (dragmove.js), anywhere else is the shown folder (update39).
  const onListOver = (ev) => {
    if (!hasFiles(ev) || ev.defaultPrevented) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'copy';
    setDropOver(true);
    filesOver(ev.currentTarget, () => setDropOver(false));
  };
  const onListDrop = (ev) => {
    if (!hasFiles(ev) || ev.defaultPrevented) return;
    ev.preventDefault();
    filesGone();
    openUpload(listing.path, ev.dataTransfer);
  };
  const rowMenu = async (ev, e) => {
    ev.preventDefault();
    // Links, sharing and entries need the repository inside the root (the server decides).
    await rootCheck([e.isRepo ? e.path : repoRoot].filter(Boolean));
    const fileOff = repoRoot && !linkable(repoRoot) ? { disabled: true, title: outsideTip() } : {};
    // The menu acts on the selection when the row is in it, else on the row alone; a right-click selects nothing (update26).
    const targets = sel.includes(e.path) ? sel : [e.path];
    const items = [];
    if (e.isRepo) {
      items.push({ label: t('Open'), onClick: () => openGesture(e.path).onClick({ button: 0, stopPropagation() {}, preventDefault() {} }) });
      items.push({ label: t('Open in new window'), onClick: () => openInNewWindow(e.path) });
      items.push({ sep: true });
      items.push(...linkItems(e.path, null, { entry: { label: t('Create Project Entry…'), action: 'create-entry', onClick: () => openEntryDialog({ repo: e.path }) } }));
      items.push({ sep: true });
    }
    const plain = targets.map((p) => byPath.get(p)).filter((x) => x.isDir && !x.isProject);
    if (plain.length) items.push({ label: t('Make WebAiTeX Project'), action: 'make-project', title: t('It is listed under Projects then. Only its own .webaitex-local/ is made; no other file is touched.'), onClick: () => makeProjects(plain.map((x) => x.path)) }, { sep: true });
    if (!e.isDir && isEntryName(e.name)) items.push({ label: t('Open'), action: 'open-entry', onClick: () => openEntryFile(e.path) }, { sep: true });
    if (entryFor(e)) items.push({ label: t('Create WebAiTeX Entry for This File…'), action: 'create-file-entry', ...fileOff, onClick: () => openEntryDialog({ repo: repoRoot, file: entryFor(e) }) }, { sep: true });
    // Search results: the same reveal as the row's own button.
    if (searching) items.push({ label: t('Reveal in containing folder'), action: 'reveal', onClick: () => revealInFolder(e) }, { sep: true });
    if (e.isDir) items.push({ label: t('Browse'), onClick: () => browse(e.path) });
    if (!e.isDir && previewable(e.name)) items.push({ label: t('Preview'), onClick: () => setPreview(e.path) });
    items.push({ label: targets.length > 1 ? t('Download {n} items', { n: targets.length }) : t('Download'), onClick: () => downloadPaths(targets) });
    items.push({ label: targets.length > 1 ? t('Copy {n} paths', { n: targets.length }) : t('Copy path'), action: 'copy-path', onClick: () => copyText(pathsText(targets)) });
    if (!e.isDir && repoRoot && sharingAvailable()) items.push({ label: t('Share file…'), action: 'share-file', ...fileOff, onClick: () => openShareDialog({ absPath: e.path }) });
    if (!e.isDir && isArchive(e.name)) items.push({ label: t('Extract here'), onClick: () => doExtract(e.path) });
    items.push({ label: t('Rename…'), action: 'rename', onClick: () => doRename(e) });
    items.push({ label: t('Move to…'), onClick: () => setMoving(targets) });
    items.push({ label: t('Copy to…'), action: 'copy-to', onClick: () => setCopying(targets) });
    items.push({ sep: true });
    items.push({ label: t('Delete'), danger: true, onClick: () => doDelete(targets) });
    openContextMenu(ev, items, { label: e.name });
  };
  const files = entries.filter((e) => !e.isDir).length;
  const dirs = entries.length - files;

  return (
    <div class="home-browser" data-browser-path={listing.path}>
      {workspace && (
        <div class="hb-workspace" role="status">
          <span><b>{t('Agent working directory')}</b> <code>{workspace.path}</code></span>
          <span class="muted small">{t('Codex and Claude Code work in this folder. Repositories they create appear in the list with Open.')}</span>
          <span class="spacer" />
          {listing.path !== workspace.path && <button class="btn small" onClick={() => browse(workspace.path)}>{t('Show working directory')}</button>}
          <button class="btn small" onClick={closeRepo}>{t('Back to repositories')}</button>
        </div>
      )}
      <div class="hb-head browser-path">
        <button class="btn icon" disabled={!listing.parent} title={t('Go to the parent folder')} aria-label={t('Go to the parent folder')} onClick={() => browse(listing.parent)}><IconChevronLeft size={16} /></button>
        <code class="crumbs" title={listing.path}>
          {crumbs(listing.path).map((c, i) => (
            <span key={c.path} class="crumb-wrap">{i > 1 && <span class="crumb-sep">/</span>}<button class={`crumb ${c.path === listing.path ? 'current' : ''}`} data-crumb={c.path} onClick={() => browse(c.path)}
              onContextMenu={(ev) => { ev.preventDefault(); openContextMenu(ev, [{ label: t('Copy path'), action: 'copy-path', onClick: () => copyText(pathsText([c.path])) }], { label: c.path }); }} {...dropTargetProps(c.path)}>{c.name}</button></span>
          ))}
        </code>
        {listing.isRepo && <span class="hb-badge"><IconRepo size={13} /> {t('Git repository')}</span>}
        {!workspace && <><span class="spacer" /><ViewSwitch /></>}
      </div>
      {linkError && <div class="file-banner warn deep-link-error" role="alert">{linkError} <button class="btn icon tiny" aria-label={t('Dismiss')} onClick={() => setState({ deepLinkError: null })}>×</button></div>}
      {denied || (error && <div class="file-banner warn" role="alert">{error}</div>)}
      {projects ? <ProjectsView dir={listing.path} /> : <>
      <div class="hb-toolbar browser-actions" role="toolbar" aria-label={t('File actions')}>
        <button class="btn small" onClick={newFolder}><IconNewFolder size={15} /> {t('New Folder')}</button>
        <button class="btn small" disabled={listing.isRepo} title={listing.isRepo ? t('This folder is already a Git repository') : undefined} onClick={() => setCreating(true)}><IconPlus size={15} /> {t('New Git Repository')}</button>
        <button class="btn small" data-action="create-entry" disabled={!entryRepo} title={entryRepo ? t('A .webaitex file that opens {n}', { n: entryRepo.split('/').pop() }) : t('Select a Git repository')} onClick={createEntry}><IconRepo size={15} /> {t('Create Project Entry…')}</button>
        <span class="tb-sep" />
        <button class="btn small" data-action="upload" onClick={chooseUpload}><IconUpload size={15} /> {t('Upload')}</button>
        <button class="btn small" data-action="download" disabled={!sel.length} onClick={() => downloadPaths(sel)}><IconDownload size={15} /> {t('Download')}</button>
        <button class="btn small" data-action="copy-direct-link" disabled={!linkTarget || !targetLinkable} title={!linkTarget ? t('Select a Git repository') : targetLinkable ? linksFor(linkTarget).direct : outsideTip()} onClick={() => copyDirectLink(linkTarget)}><IconLink size={15} /> {t('Copy direct link')}</button>
        <button class="btn small" data-action="move" disabled={!sel.length} onClick={() => setMoving(sel)}><IconMove size={15} /> {t('Move files')}</button>
        <button class="btn small" data-action="copy-to" disabled={!sel.length} onClick={() => setCopying(sel)}><IconCopy size={15} /> {t('Copy to…')}</button>
        <button class="btn small" data-action="extract" disabled={!oneArchive} title={oneArchive ? undefined : t('Select one ZIP, 7z, RAR or tar.gz archive')} onClick={() => doExtract(oneArchive)}><IconArchive size={15} /> {t('Extract')}</button>
        <button class="btn small" data-action="delete" disabled={!sel.length} onClick={() => doDelete(sel)}><IconTrash size={15} /> {t('Delete')}</button>
        <button class="btn small" data-action="recently-deleted" title={t('Recently Deleted: restore what was deleted outside a repository, and whole repositories')} onClick={() => openTrash(null)}><IconTrash size={15} /> {t('Recently Deleted')}</button>
        <button class="btn small" data-action="undo" disabled={!undoEntry || !!undoEntry.blocked} title={undoTitle} onClick={doUndo}><IconUndo size={15} /> {t('Undo')}</button>
        <span class="spacer" />
        <button class="btn icon" data-action="sort" aria-haspopup="menu" title={`${t('Sort')}: ${sortLabel(rule)}`} aria-label={`${t('Sort')}: ${sortLabel(rule)}`}
          onClick={(ev) => openSortMenu(ev.currentTarget, 'picker', openContextMenu)}><IconSort size={15} /></button>
        <button class="btn icon" title={t('Refresh')} aria-label={t('Refresh')} onClick={refresh}><IconRefresh size={15} /></button>
        {oneEntry
          ? <button class="btn primary small open-repo-btn toolbar-open" data-open-entry={oneEntry} onClick={() => openEntryFile(oneEntry)}>{t('Open')}</button>
          : <OpenButton path={openTarget} label={t('Open repository')} className="toolbar-open" />}
      </div>
      <div class="hb-search">
        <IconSearch size={16} class="muted" />
        <input type="search" class="hb-search-input" data-action="search-files" placeholder={t('Search files')} aria-label={t('Search files')} value={query}
          onInput={(e) => setQuery(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); } }} />
        {searching && <span class="muted small hb-search-info">{!found ? t('Searching…') : found.error ? found.error : t('{n} match(es) in {p} and its subfolders', { n: found.results.length, p: listing.path.split('/').pop() || '/' })}{found && found.truncated ? ' +' : ''}</span>}
      </div>
      <div class={`hb-body ${dropOver ? 'drop-over' : ''}`} ref={bodyRef} tabIndex={-1} data-file-list onKeyDown={onListKey}
        onDragEnter={onListOver} onDragOver={onListOver}
        onDragLeave={(ev) => { if (hasFiles(ev) && !ev.currentTarget.contains(ev.relatedTarget)) filesGone(); }}
        onDrop={onListDrop}>
        {dropOver && <div class="hb-drop-label" aria-hidden="true"><span data-list-drop-label>{uploadLabel(listing.path)}</span></div>}
        <div class="hb-table" role="grid" aria-label={t('Files in {p}', { p: listing.path })}>
          <div class="hb-row hb-header" role="row">
            <span class="hb-check"><SelectAll total={entries.length} count={sel.length} onChange={(on) => { anchor.current = null; setSelected(on ? entries.map((x) => x.path) : []); }} /></span>
            <span class="hb-icon" /><span class="hb-name-h">{t('Name')}</span><span class="hb-size">{t('Size')}</span><span class="hb-time">{t('Modified')}</span><span class="hb-actions" />
          </div>
          {entries.map((e) => (
            <div key={e.path} role="row" aria-selected={sel.includes(e.path)} class={`hb-row ${sel.includes(e.path) ? 'sel' : ''} ${e.isRepo ? 'is-repo' : ''} ${flash === e.path ? 'flash' : ''}`}
              data-path={e.path} data-repo={e.isRepo ? e.path : undefined}
              draggable={sel.includes(e.path)}
              onDragStart={(ev) => { if (!sel.includes(e.path)) { ev.preventDefault(); return; } startMoveDrag(ev, selEntries); }}
              onDragEnd={endMoveDrag}
              {...(e.isDir ? dropTargetProps(e.path, { files: true }) : {})}
              onClick={(ev) => select(e, ev)}
              onDblClick={() => (e.isDir ? browse(e.path) : isEntryName(e.name) ? openEntryFile(e.path) : previewable(e.name) && setPreview(e.path))}
              onContextMenu={(ev) => rowMenu(ev, e)}>
              <span class="hb-check" onClick={(ev) => ev.stopPropagation()} onDblClick={(ev) => ev.stopPropagation()}>
                <input type="checkbox" class="hb-row-check" aria-label={e.name} checked={sel.includes(e.path)} onChange={() => toggle(e)} />
              </span>
              <span class="hb-icon">{entryIcon(e)}</span>
              <span class="hb-name">
                {e.isDir
                  ? <button class="hb-name-btn tree-main" title={e.path} onClick={(ev) => { ev.stopPropagation(); if (ev.metaKey || ev.ctrlKey || ev.shiftKey) { select(e, ev); return; } browse(e.path); }}>{searching ? e.rel : e.name}</button>
                  : previewable(e.name)
                    ? <button class="hb-name-btn hb-file-btn" title={e.path} onClick={(ev) => { ev.stopPropagation(); if (ev.metaKey || ev.ctrlKey || ev.shiftKey) { select(e, ev); return; } setPreview(e.path); }}>{searching ? e.rel : e.name}</button>
                    : <span class="hb-name-text" title={e.path}>{searching ? e.rel : e.name}</span>}
                {e.link && <IconLink size={12} class="muted" />}
              </span>
              <span class="hb-size muted small">{e.isDir ? '' : fmtSize(e.size)}</span>
              <span class="hb-time muted small">{fmtTime(e.mtime)}</span>
              <span class="hb-actions">
                {!e.isDir && previewable(e.name) && <button class="btn ghost small" data-action="preview" onClick={(ev) => { ev.stopPropagation(); setPreview(e.path); }}>{t('Preview')}</button>}
                {searching && <button class="btn ghost small icon-only hb-reveal" data-action="reveal" title={t('Reveal in containing folder')} aria-label={t('Reveal in containing folder')} onClick={(ev) => { ev.stopPropagation(); revealInFolder(e); }}><IconReveal size={15} /></button>}
                {e.isRepo && <OpenButton path={e.path} />}
                {!e.isDir && isEntryName(e.name) && <button class="btn primary small open-repo-btn" data-open-entry={e.path} title={e.isFilter ? t('Show the projects that fit this filter') : t('Open the project this entry names')} onClick={(ev) => { ev.stopPropagation(); openEntryFile(e.path); }}>{t('Open')}</button>}
              </span>
            </div>
          ))}
          {!entries.length && searching && <div class="hb-empty"><p class="muted">{found ? t('No file names match.') : t('Searching…')}</p></div>}
          {!entries.length && !searching && (
            <div class="hb-empty">
              <p>{t('This folder is empty.')}</p>
              <p class="muted small">{t('Upload a paper or create a folder. Codex or Claude Code can initialize a repository here.')}</p>
              <p class="muted small">{t('You can also drop files here to upload them.')}</p>
              <div class="browser-actions">
                <button class="btn small" onClick={chooseUpload}><IconUpload size={15} /> {t('Upload')}</button>
                {visibleAgents(activityLayout(getState())).map((a) => (
                  <button key={a} class="btn small" data-agent={a} onClick={() => openDirectoryWorkspace(listing.path, a)}><AgentIcon agent={a} size={15} /> {agentName(a)}</button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      <div class="hb-status muted small">
        {t('{d} folders, {f} files', { d: dirs, f: files })}{sel.length ? ` · ${t('{n} selected', { n: sel.length })}` : ''}
      </div>
      </>}
      {creating && (
        <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) setCreating(false); }}>
          <div class="modal wide new-repo-dialog" role="dialog" aria-label={t('New Git Repository')}>
            <NewRepoScreen listing={listing} onBack={() => setCreating(false)} onDone={async (p) => {
              setCreating(false);
              if (!p) return;
              const parent = p.slice(0, p.lastIndexOf('/')) || '/';
              await load(parent === listing.path ? listing.path : (p === listing.path ? listing.path : parent));
              setSelected(p === listing.path ? [] : [p]);
              setFlash(p);
              setTimeout(() => setFlash(null), 1600);
            }} />
          </div>
        </div>
      )}
      {uploading && <UploadPanel dir={uploading.dir} initial={uploading.initial || null} onClose={() => setState({ browserUpload: null })} onDone={refreshBrowser} />}
      {moving && <MoveDialog sources={moving} start={listing.path} onClose={() => setMoving(null)} onDone={() => { setSelected([]); refresh(); }} />}
      {copying && <MoveDialog copy sources={copying} start={listing.path} onClose={() => setCopying(null)} onDone={() => { setSelected([]); refresh(); }} />}
      {preview && <FilePreview path={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
