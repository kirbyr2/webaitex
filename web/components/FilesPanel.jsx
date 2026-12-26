// Files: the repository file tree (the browser before a repository is open
// is web/repository-browser/).
import { askBeforeConfigDelete } from './ConfigDelete.jsx';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { openContextMenu } from './ContextMenu.jsx';
import { uploadAll, droppedItems, MoveDialog } from '../repository-browser/transfer.jsx';
import { hasFiles, filesOver, filesGone } from '../filedrag.js';
import { downloadPaths } from '../repository-browser/core.js';
import { isSystemFile } from '../../shared/sysfiles.js';
import { TREE_MOVE_MIME, dragGroup, startTreeDrag, endTreeDrag, treeDropProps, topLevel, afterTreeMove, dropTargetOf, dropVerdict, draggedPaths, moveTreeEntries, ours as treeDrag } from '../treemove.js';
import { dropLabelTop, edgeScrollSpeed } from '../treedrop.js';
import { fmtTime, useSortRule, sortEntries, sortLabel, openSortMenu } from '../repository-browser/core.js';
import { openShareDialog } from './ShareDialog.jsx';
import { rootCheck, linkItems, rootState, outsideTip } from '../links.js';
import { openEntryDialog, isEntryName, openEntryFile, moveIntoRoot } from './Projects.jsx';
import { useStore, setState, getState } from '../store.js';
import { visibleAgents, activityLayout } from '../../shared/activity.js';
import { sendToAgent } from '../sendtoagent.js';
import { t, fmtAgo } from '../i18n.js';
import { isMac, settingsInUse } from '../prefs.js';
import { openRepo, openDirectoryWorkspace, closeRepo, openPath, promptText, confirmDialog, errorToast, toast, showDialog, scheduleWorkspaceSave, downloadRepoFile, copyText, REPO_FILES_MIME } from '../actions.js';
import {
  IconFolder, IconFile, IconChevronRight, IconChevronDown, IconChevronLeft, IconUpload, IconSort, IconNewFolder, IconRefresh, IconRepo, IconPdf, IconLink, IconPlus, IconGpt, IconClaude, IconTrash,
} from './icons.jsx';
import { deleteWithUndo, openTrash } from '../trash.js';
import { pathsText } from '../copypath.js';
import { agentName, hasCustomName } from '../agentnames.js';
import { AgentIcon } from './AgentIcon.jsx';

// ---------------------------------------------------------------------------
// Uploads with conflict handling (shared by Upload Files and paste).

const join = (dir, rel) => (dir === '.' ? rel : `${dir}/${rel}`);

/**
 * Upload into a folder of `repo` (relative to it); shares the conflict
 * handling of the repository browser. The files go there also when another
 * repository is opened meanwhile (its questions then name this one). Afterwards
 * the folder is open and what is new in it (a file, or a whole folder) is
 * highlighted for a moment (update39).
 */
async function uploadFiles(dir, files, repo = getState().repo) {
  const shown = () => getState().repo && getState().repo.path === repo.path;
  const where = (sub) => {
    const rel = sub ? join(dir, sub) : dir;
    return !shown() ? join(repo.name, rel === '.' ? '' : rel) : rel === '.' ? t('the repository root') : rel;
  };
  const fresh = new Set();
  const done = await uploadAll(files, async (p, file) => {
    const r = await api.upload({ repo: repo.path, dir, sub: p.sub, name: p.name, conflict: p.conflict }, file);
    if (!r.skipped) fresh.add(join(dir, p.sub ? p.sub.split('/')[0] : r.name));
    return r;
  }, { where });
  if (!done.length || !shown()) return;
  const open = {};
  for (let d = dir; d !== '.'; d = d.includes('/') ? d.slice(0, d.lastIndexOf('/')) : '.') open[d] = true;
  const flash = { paths: [...fresh] };
  setState((s) => ({ expandedDirs: { ...s.expandedDirs, ...open }, treeVersion: (s.treeVersion || 0) + 1, treeFlash: flash }));
  setTimeout(() => { if (getState().treeFlash === flash) setState({ treeFlash: null }); }, FLASH_KEPT_MS);
}
const FLASH_KEPT_MS = 5000; // long enough for the folder to be listed; each row's own highlight lasts 1.2 s

/** Files dropped on the tree, whole folders included, into the folder the box showed. */
async function uploadDropped(dir, dt) {
  const repo = getState().repo;
  let items = [];
  try { items = await droppedItems(dt); } catch (e) { errorToast(e); }
  if (items.length) await uploadFiles(dir, items, repo);
}

// ---------------------------------------------------------------------------
// File tree.

// Several items picked at once (Cmd/Ctrl+click toggles one, Shift+click adds a
// range of the shown rows), for the menu's Send to Claude / Send to Codex.
// Memory only; a plain click starts over.
const pickedOf = (s = getState()) => s.treePicked || [];
function pickClick(ev, e) {
  // Picking uses Cmd on the Mac (Ctrl+click is a right click there and never
  // changes the pick), Ctrl elsewhere; Shift picks a range everywhere.
  if (isMac && ev.ctrlKey && !ev.metaKey && !ev.shiftKey) { ev.preventDefault(); return true; }
  const mod = isMac ? ev.metaKey : ev.ctrlKey;
  if (!mod && !ev.shiftKey) { if (pickedOf().length) setState({ treePicked: [] }); return false; }
  ev.preventDefault();
  ev.stopPropagation();
  const s = getState();
  const cur = pickedOf(s);
  if (ev.shiftKey) {
    const rows = [...document.querySelectorAll('.panel-body.tree .tree-row[data-path]')];
    const paths = rows.map((r) => r.dataset.path);
    const from = paths.indexOf(s.treeAnchor || (cur.length ? cur[cur.length - 1].path : (s.selectedFile || s.selectedDir)));
    const to = paths.indexOf(e.path);
    if (from < 0 || to < 0) { setState({ treePicked: [{ path: e.path, isDir: !!e.isDir }], treeAnchor: e.path }); return true; }
    const [a, b] = from < to ? [from, to] : [to, from];
    const range = rows.slice(a, b + 1).map((r) => ({ path: r.dataset.path, isDir: r.dataset.dir === 'yes' }));
    const seen = new Set(cur.map((x) => x.path));
    setState({ treePicked: [...cur, ...range.filter((x) => !seen.has(x.path))] });
    return true;
  }
  const has = cur.some((x) => x.path === e.path);
  // The first Cmd/Ctrl+click also keeps the selected row.
  const start = cur.length ? cur : [s.selectedFile ? { path: s.selectedFile, isDir: false } : null].filter((x) => x && x.path !== e.path);
  setState({ treePicked: has ? cur.filter((x) => x.path !== e.path) : [...start, { path: e.path, isDir: !!e.isDir }], treeAnchor: e.path });
  return true;
}

function TreeDir({ dir, depth, version }) {
  const repo = useStore((s) => s.repo);
  const picked = useStore((s) => s.treePicked || []);
  const isPicked = (p) => picked.some((x) => x.path === p);
  // The rows being dragged fade (update29).
  const dragging = useStore((s) => s.treeDragging || null);
  const isDragged = (p) => !!dragging && dragging.includes(p);
  // What an upload has just added is highlighted (update39).
  const flash = useStore((s) => s.treeFlash || null);
  const flashOf = (p) => (flash && flash.paths.includes(p) ? 'flash' : '');
  const expanded = useStore((s) => (s.expandedDirs || {})[dir] || dir === '.');
  const selectedDir = useStore((s) => s.selectedDir || '.');
  const selectedFile = useStore((s) => s.selectedFile);
  const activePath = useStore((s) => { const tb = (s.tabs || []).find((x) => x.id === s.activeTabId); return tb ? (tb.texFile || tb.path || tb.root) : null; });
  const [listed, setEntries] = useState(null);
  // Siblings sort at each level (folders first) by this browser's rule.
  const rule = useSortRule('tree');
  // Operating-system metadata (.DS_Store, Thumbs.db, desktop.ini, …) is not shown; it stays on disk.
  const entries = listed && sortEntries(listed.filter((e) => !isSystemFile(e.name)), rule);
  useEffect(() => {
    if (!expanded) return;
    api.get('/api/repo/tree', { repo: repo.path, dir }).then((r) => setEntries(r.entries)).catch(() => setEntries([]));
  }, [expanded, version, dir]);
  if (!expanded) return null;
  if (!entries) return <div class="tree-row muted small" style={{ paddingLeft: `${12 + depth * 14}px` }}>{t('Loading…')}</div>;
  return (
    <>
      {entries.map((e) => {
        const isOpen = (getState().expandedDirs || {})[e.path];
        if (e.isDir) {
          return (
            <div key={e.path} data-dir-box={e.path}>
              <div class={`tree-row ${selectedDir === e.path ? 'sel-dir' : ''} ${isPicked(e.path) ? 'picked' : ''} ${isDragged(e.path) ? 'drag-src' : ''} ${flashOf(e.path)}`} data-path={e.path} data-dir="yes" style={{ paddingLeft: `${4 + depth * 14}px` }}
                draggable onDragStart={(ev) => treeDragStart(ev, e, picked)} onDragEnd={endTreeDrag}
                onClick={(ev) => { if (pickClick(ev, e)) return; setState((s) => ({ selectedDir: e.path, selectedFile: null, expandedDirs: { ...s.expandedDirs, [e.path]: !isOpen } })); scheduleWorkspaceSave(); }}
                onContextMenu={(ev) => { ev.preventDefault(); setState({ selectedDir: e.path }); openTreeMenu(ev, e); }}>
                {isOpen ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                <IconFolder size={16} class="folder-icon" />
                <span class="tree-name">{e.name}</span>
                {e.link && <IconLink size={12} class="muted" title={e.link} />}
                <span class="tree-time" title={fmtTime(e.mtime)}>{fmtAgo(e.mtime)}</span>
              </div>
              <TreeDir dir={e.path} depth={depth + 1} version={version} />
            </div>
          );
        }
        const isPdf = e.name.toLowerCase().endsWith('.pdf');
        return (
          <div key={e.path} data-path={e.path} class={`tree-row file ${activePath === e.path || selectedFile === e.path ? 'sel' : ''} ${isPicked(e.path) ? 'picked' : ''} ${isDragged(e.path) ? 'drag-src' : ''} ${flashOf(e.path)}`} style={{ paddingLeft: `${22 + depth * 14}px` }}
            draggable
            onDragStart={(ev) => treeDragStart(ev, e, picked)} onDragEnd={endTreeDrag}
            onClick={(ev) => { if (pickClick(ev, e)) return; const parent = e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : '.'; setState({ selectedDir: parent, selectedFile: e.path }); openPath(e.path); }}
            onContextMenu={(ev) => { ev.preventDefault(); setState({ selectedFile: e.path }); openTreeMenu(ev, e); }}
            title={e.link ? `${e.path} → ${e.link}` : e.path}>
            {isPdf ? <IconPdf size={16} /> : <IconFile size={16} />}
            <span class="tree-name">{e.name}</span>
            {e.link && <span class="link-badge" title={e.link}><IconLink size={12} />{e.writable === false ? t('read-only') : ''}</span>}
            <span class="tree-time" title={fmtTime(e.mtime)}>{fmtAgo(e.mtime)}</span>
          </div>
        );
      })}
      {!entries.length && depth > 0 && <div class="tree-row muted small" style={{ paddingLeft: `${22 + depth * 14}px` }}>{t('(empty)')}</div>}
    </>
  );
}

/**
 * Dragging rows: a picked row carries the whole pick, any other row itself.
 * Onto a folder (or the repository root) it moves; into the composer it
 * adds the file references as before.
 */
function treeDragStart(ev, e, picked) {
  const paths = dragGroup(e, picked);
  startTreeDrag(paths);
  ev.dataTransfer.effectAllowed = 'copyMove';
  ev.dataTransfer.setData(TREE_MOVE_MIME, JSON.stringify(paths));
  const files = paths.filter((p) => p === e.path ? !e.isDir : !(picked.find((x) => x.path === p) || {}).isDir);
  if (files.length) ev.dataTransfer.setData(REPO_FILES_MIME, JSON.stringify(files));
  ev.dataTransfer.setData('text/plain', paths.join('\n'));
  // The drag preview: the name of one item, "N items" for several (update29).
  const card = document.createElement('div');
  card.className = 'move-drag-card';
  card.dataset.treeDragCard = '';
  card.textContent = paths.length > 1 ? t('{n} items', { n: paths.length }) : paths[0].split('/').pop();
  document.body.appendChild(card);
  try { ev.dataTransfer.setDragImage(card, 14, 14); } catch { /* default image */ }
  setTimeout(() => card.remove(), 0);
}

const EXPAND_AFTER_MS = 700;

/**
 * The tree's drop handling (update29): the folder the row under the pointer
 * stands for, the box around it (its row and the children shown; the whole
 * tree for the root) with "Move to folder/" or why not, and a collapsed
 * folder that opens after about 0.7 s of hovering. The same for files from
 * the computer, which can go into any folder (update39).
 */
function useTreeDrop(treeRef) {
  const files = useRef(false); // files from the computer are over the tree
  const dragging = () => files.current || !!draggedPaths();
  const hover = useRef({ dir: null, timer: 0 });
  // Auto-scroll near the tree's top or bottom edge while dragging (update30): runs while dragover keeps
  // coming with the pointer at an edge, and stops when it leaves the edge, on a drop or when the drag ends.
  const edge = useRef({ speed: 0, raf: 0, seen: 0 });
  const stopEdge = () => { cancelAnimationFrame(edge.current.raf); edge.current = { speed: 0, raf: 0, seen: 0 }; };
  const runEdge = () => {
    const tree = treeRef.current;
    const ed = edge.current;
    if (!tree || !ed.speed || performance.now() - ed.seen > (files.current ? 1000 : 200) || !dragging()) { stopEdge(); return; } // (the system reports a drag from outside less often)
    tree.scrollTop += ed.speed;
    ed.raf = requestAnimationFrame(runEdge);
  };
  const reset = () => { files.current = false; stopEdge(); clearTimeout(hover.current.timer); hover.current = { dir: null, timer: 0 }; if (getState().treeDropBox) setState({ treeDropBox: null }); };
  const clear = () => { if (files.current) filesGone(); else reset(); }; // (filesGone runs reset)
  // The hint follows the tree's scrolling (by hand or by the edges).
  useEffect(() => {
    const tree = treeRef.current;
    if (!tree) return undefined;
    const onScroll = () => { const b = getState().treeDropBox; if (b && dragging()) place(b.dir); };
    tree.addEventListener('scroll', onScroll, { passive: true });
    return () => { tree.removeEventListener('scroll', onScroll); clear(); };
  }, []);
  const place = (dir) => {
    const tree = treeRef.current;
    if (!tree) return;
    const v = files.current ? { ok: true } : dropVerdict(dir, draggedPaths());
    const box = dir === '.' ? null : tree.querySelector(`[data-dir-box="${CSS.escape(dir)}"]`);
    const tr = tree.getBoundingClientRect();
    const r = box ? box.getBoundingClientRect() : null;
    const top = r ? r.top - tr.top + tree.scrollTop : 0;
    const height = r ? r.height : Math.max(tree.scrollHeight, tree.clientHeight);
    const name = dir === '.' ? `${(getState().repo || {}).name || ''}/` : `${dir.split('/').pop()}/`;
    const label = files.current ? t('Upload to {f}', { f: name }) : v.ok ? t('Move to {f}', { f: name }) : v.reason === 'itself' ? t('Can’t move into itself') : v.reason === 'already' ? t('Already in this folder') : '';
    // The hint at the box's right edge, at its top or at the top of the visible tree, wholly in sight (update30).
    const labelTop = dropLabelTop({ top, height, scrollTop: tree.scrollTop });
    const cur = getState().treeDropBox;
    if (!cur || cur.dir !== dir || cur.top !== top || cur.height !== height || cur.ok !== v.ok || cur.label !== label || cur.labelTop !== labelTop) setState({ treeDropBox: { dir, top, height, ok: v.ok, label, labelTop } });
    return v;
  };
  const onDragOver = (e) => {
    if (!treeDrag(e) && !hasFiles(e)) return false;
    files.current = !treeDrag(e);
    if (files.current) filesOver(treeRef.current, reset);
    e.stopPropagation();
    const dir = dropTargetOf(e.target);
    const v = place(dir) || { ok: false };
    const tr = treeRef.current && treeRef.current.getBoundingClientRect();
    const speed = tr ? edgeScrollSpeed(e.clientY, tr.top, tr.bottom) : 0;
    edge.current.speed = speed;
    edge.current.seen = performance.now();
    if (speed && !edge.current.raf) edge.current.raf = requestAnimationFrame(runEdge);
    if (!speed) stopEdge();
    if (v.ok) { e.preventDefault(); e.dataTransfer.dropEffect = files.current ? 'copy' : 'move'; } else { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; }
    // A collapsed folder under the pointer opens after a moment, so the drag can go deeper.
    if (hover.current.dir !== dir) {
      clearTimeout(hover.current.timer);
      const collapsed = dir !== '.' && !(getState().expandedDirs || {})[dir];
      hover.current = { dir, timer: collapsed ? setTimeout(() => {
        if (hover.current.dir === dir && dragging()) setState((s) => ({ expandedDirs: { ...s.expandedDirs, [dir]: true } }));
      }, EXPAND_AFTER_MS) : 0 };
    }
    return true;
  };
  const onDragLeave = (e) => { if ((treeDrag(e) || hasFiles(e)) && (!e.relatedTarget || !e.currentTarget.contains(e.relatedTarget))) clear(); };
  const onDrop = async (e) => {
    if (!treeDrag(e) && !hasFiles(e)) return false;
    e.preventDefault();
    e.stopPropagation();
    if (!treeDrag(e)) {
      const box = getState().treeDropBox;
      clear();
      await uploadDropped(box ? box.dir : dropTargetOf(e.target), e.dataTransfer);
      return true;
    }
    const dir = dropTargetOf(e.target);
    let paths = draggedPaths();
    try { paths = paths || JSON.parse(e.dataTransfer.getData(TREE_MOVE_MIME)); } catch { /* none */ }
    clear();
    endTreeDrag();
    if (dropVerdict(dir, paths).ok) await moveTreeEntries(paths || [], dir);
    return true;
  };
  return { onDragOver, onDragLeave, onDrop };
}

/** The box around the folder that receives the drop, with its label at the top right (update29). */
function TreeDropBox() {
  const b = useStore((s) => s.treeDropBox || null);
  if (!b) return null;
  return (
    <>
      <div class={`tree-drop-box${b.ok ? '' : ' no'}`} data-tree-drop-box={b.dir} data-drop-ok={b.ok ? 'yes' : 'no'} style={{ top: `${b.top}px`, height: `${b.height}px` }} aria-hidden="true" />
      {b.label && <span class={`tree-drop-label${b.ok ? '' : ' no'}`} data-tree-drop-label style={{ top: `${b.labelTop}px` }} aria-hidden="true">{b.label}</span>}
    </>
  );
}

/** Move to… / Copy to…: the repository browser's folder picker, inside this repository. */
function moveOrCopy(paths, copy) {
  const repo = getState().repo;
  if (!repo) return;
  const top = topLevel(paths);
  const abs = top.map((p) => `${repo.path}/${p}`);
  const first = top[0];
  const start = first.includes('/') ? `${repo.path}/${first.slice(0, first.lastIndexOf('/'))}` : repo.path;
  setState({ treeTransfer: { sources: abs, copy, start, bound: repo.path } });
}

/** Download to device / Download {n} items: one ZIP of the entries (folders whole, no .webaitex-local/). */
function downloadTree(paths) {
  const repo = getState().repo;
  if (repo) downloadPaths(topLevel(paths).map((p) => `${repo.path}/${p}`));
}

/** The open Move to… / Copy to… dialog of the file tree. */
function TreeTransferDialog() {
  const d = useStore((s) => s.treeTransfer);
  if (!d) return null;
  const close = () => setState({ treeTransfer: null });
  return <MoveDialog sources={d.sources} copy={d.copy} start={d.start} bound={d.bound} onClose={close}
    onMoved={afterTreeMove} onDone={() => setState((s) => ({ treePicked: [], treeVersion: (s.treeVersion || 0) + 1 }))} />;
}

/**
 * A file or folder's context menu (placed like every other menu). Files and
 * folders both offer their direct and WebAiTeX links; outside the root these,
 * Share file… and the entry items are disabled.
 */
/**
 * The repository name's menu: its links (relative to the root), and for a
 * repository outside the root one line saying so, with Move into the root….
 */
export async function openRepoMenu(ev, repo) {
  await rootCheck([repo.path]);
  const outside = !(rootState(repo.path) || {}).inRoot;
  openContextMenu(ev, [
    ...(outside ? [{ note: t('Outside the root: links are not available'), action: 'outside-root' }, { label: t('Move into the root…'), action: 'move-into-root', onClick: () => moveIntoRoot(repo.path) }, { sep: true }] : []),
    ...linkItems(repo.path, null, { entry: { label: t('Create Project Entry…'), action: 'create-entry', onClick: () => openEntryDialog({ repo: repo.path }) } }),
    { sep: true },
    { label: t('Back to repositories'), onClick: closeRepo },
  ], { label: repo.name });
}

/** Send to Claude / Send to Codex for the items, one per available agent. */
function sendItems(items) {
  // A custom display name (Settings → Agents) replaces the native one: Send to Qwen.
  const named = (a) => (hasCustomName(a) ? t('Send to {a}', { a: agentName(a) }) : null);
  const label = { claude: named('claude') || t('Send to Claude'), codex: named('codex') || t('Send to Codex'), antigravity: named('antigravity') || t('Send to Gemini') };
  // The sidebar's logos (or uploaded icons), in its order, without a hidden agent.
  const icon = { claude: <AgentIcon agent="claude" size={15} />, codex: <AgentIcon agent="codex" size={15} />, antigravity: <AgentIcon agent="antigravity" size={15} /> };
  return visibleAgents(activityLayout(getState()))
    .map((a) => ({ label: label[a], icon: icon[a], action: `send-to-${a}`, onClick: () => { setState({ treePicked: [] }); sendToAgent(a, items); } }));
}

/**
 * Copy relative path and Copy path for tree entries (update26), right below
 * the Send to group: the paths relative to the repository root (what goes into
 * prompts), then the absolute paths on the server, one per line.
 */
function copyPathItems(paths) {
  const repo = getState().repo;
  const n = paths.length;
  return [
    { label: n > 1 ? t('Copy {n} relative paths', { n }) : t('Copy relative path'), action: 'copy-relative-path', onClick: () => copyText(pathsText(paths)) },
    { label: n > 1 ? t('Copy {n} paths', { n }) : t('Copy path'), action: 'copy-path', onClick: () => copyText(pathsText(paths, repo.path)) },
    { sep: true },
  ];
}

/**
 * Delete tree entries in one request (to the trash): one toast, one Undo for
 * all. An entry inside another one deleted with it is left out. Project
 * configuration files ask first (update29).
 */
export async function deleteTreeEntries(paths) {
  const repo = getState().repo;
  if (!repo || !paths.length) return false;
  const sorted = [...new Set(paths)].sort();
  const top = sorted.filter((p) => !sorted.some((q) => q !== p && p.startsWith(`${q}/`)));
  // Project configuration files among them (also inside folders): explained first (update29).
  if (!(await askBeforeConfigDelete(() => api.post('/api/repo/delete-check', { repo: repo.path, paths: top })))) return false;
  setState({ treePicked: [] });
  return deleteWithUndo(top, (permanent) => api.post('/api/repo/delete', { repo: repo.path, paths: top, permanent }));
}

async function openTreeMenu(ev, e) {
  const repo = getState().repo;
  if (!repo) return;
  // A right-click on one of several picked items: the items together.
  const picked = pickedOf();
  if (picked.length > 1 && picked.some((x) => x.path === e.path)) {
    const send = sendItems(picked);
    openContextMenu(ev, [
      ...send, ...(send.length ? [{ sep: true }] : []),
      ...copyPathItems(picked.map((x) => x.path)),
      { label: t('Download {n} items', { n: picked.length }), action: 'download-picked', onClick: () => downloadTree(picked.map((x) => x.path)) },
      { label: t('Move to…'), action: 'move-to', onClick: () => moveOrCopy(picked.map((x) => x.path), false) },
      { label: t('Copy to…'), action: 'copy-to', onClick: () => moveOrCopy(picked.map((x) => x.path), true) },
      { sep: true },
      { label: t('Delete {n} items', { n: picked.length }), action: 'delete-picked', danger: true, onClick: () => deleteTreeEntries(picked.map((x) => x.path)) },
    ], { label: t('{n} items', { n: picked.length }), className: 'tree-menu' });
    return;
  }
  if (picked.length) setState({ treePicked: [] });
  await rootCheck([repo.path]);
  const dir = e.isDir ? e.path : (e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : '.');
  const rename = async () => {
    const name = await promptText(t('Rename'), e.name);
    if (!name || name === e.name) return;
    const to = (e.path.includes('/') ? `${e.path.slice(0, e.path.lastIndexOf('/'))}/` : '') + name;
    try { await api.post('/api/repo/rename', { repo: repo.path, from: e.path, to }); } catch (err) { errorToast(err); }
  };
  // No confirmation: it goes to the trash, and the toast offers Undo.
  const del = () => deleteTreeEntries([e.path]);
  const entryItem = e.isDir
    ? { label: t('Create Project Entry…'), action: 'create-entry', onClick: () => openEntryDialog({ repo: repo.path }) }
    : !isEntryName(e.name) ? { label: t('Create WebAiTeX Entry for This File…'), action: 'create-file-entry', onClick: () => openEntryDialog({ repo: repo.path, file: e.path }) } : null;
  openContextMenu(ev, [
    { label: t('New File…'), onClick: () => newEntry(dir, 'file') },
    { label: t('New Folder…'), onClick: () => newEntry(dir, 'dir') },
    { label: t('New TeX File…'), onClick: () => newTexFile(dir) },
    { sep: true },
    ...(() => { const send = sendItems([{ path: e.path, isDir: !!e.isDir }]); return send.length ? [...send, { sep: true }] : []; })(),
    ...copyPathItems([e.path]),
    { label: t('Download to device'), action: 'download', onClick: () => (e.isDir ? downloadTree([e.path]) : downloadRepoFile(e.path)) },
    ...linkItems(repo.path, e.path, { share: e.isDir ? null : () => openShareDialog({ repo: repo.path, path: e.path }), entry: entryItem }),
    !e.isDir && isEntryName(e.name) && { label: t('Open the project this entry names'), action: 'open-entry', onClick: () => openEntryFile(`${repo.path}/${e.path}`) },
    { sep: true },
    { label: t('Rename…'), onClick: rename },
    { label: t('Move to…'), action: 'move-to', onClick: () => moveOrCopy([e.path], false) },
    { label: t('Copy to…'), action: 'copy-to', onClick: () => moveOrCopy([e.path], true) },
    { label: t('Delete'), action: 'delete', danger: true, onClick: del },
  ], { label: e.name, className: 'tree-menu' });
}

function fileDefaults() {
  const st = settingsInUse();
  const nt = st.newTexDefaults || {};
  return { texEncoding: nt.encoding || 'UTF-8', engine: nt.engine || 'project', mdEncoding: st.mdEncoding || 'UTF-8' };
}

/** New File / New TeX File: a .tex name offers encoding and engine (Settings → LaTeX defaults). */
async function newFile(dir, { tex = false } = {}) {
  const where = dir === '.' ? t('the repository root') : dir;
  const r = await showDialog({ kind: 'newfile', tex, title: tex ? t('New TeX file in {d}', { d: where }) : t('New file in {d}', { d: where }), placeholder: tex ? 'paper.tex' : t('File name'), okLabel: t('Create'), defaults: fileDefaults() });
  if (!r || !r.name) return;
  let name = r.name;
  if (tex && !name.toLowerCase().endsWith('.tex')) name += '.tex';
  const path = dir === '.' ? name : `${dir}/${name}`;
  try {
    const body = { repo: getState().repo.path, path, type: 'file', content: '' };
    if (r.encoding) body.encoding = r.encoding;
    if (r.tex) body.engine = r.engine || 'project';
    await api.post('/api/repo/create', body);
    setState((s) => ({ expandedDirs: { ...s.expandedDirs, [dir]: true } }));
    await openPath(path, r.tex ? { view: 'tex' } : {});
  } catch (e) { errorToast(e); }
}

async function newEntry(dir, type) {
  if (type !== 'dir') { await newFile(dir); return; }
  const name = await promptText(t('New folder'), '', { placeholder: t('Folder name') });
  if (!name) return;
  const path = dir === '.' ? name : `${dir}/${name}`;
  try {
    await api.post('/api/repo/create', { repo: getState().repo.path, path, type });
    setState((s) => ({ expandedDirs: { ...s.expandedDirs, [path]: true }, selectedDir: path }));
  } catch (e) { errorToast(e); }
}

const newTexFile = (dir) => newFile(dir, { tex: true });

export function FileTree() {
  const repo = useStore((s) => s.repo);
  const version = useStore((s) => s.treeVersion || 0);
  const selectedDir = useStore((s) => s.selectedDir || '.');
  const rule = useSortRule('tree');
  const fileRef = useRef();
  const reveal = useStore((s) => s.revealFile);
  const treeRef = useRef();
  const rootDrop = treeDropProps('.');
  const drop = useTreeDrop(treeRef);
  // Esc clears the pick (unless a menu or dialog takes it first).
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape' && !e.defaultPrevented && pickedOf().length && !getState().contextMenu) setState({ treePicked: [] }); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  // "Reveal in file tree": scroll to the row once its folders have loaded.
  useEffect(() => {
    if (!reveal) return undefined;
    let tries = 0;
    const h = setInterval(() => {
      const row = treeRef.current && [...treeRef.current.querySelectorAll('.tree-row.file')].find((r) => r.dataset.path === reveal.path);
      if (row) { row.scrollIntoView({ block: 'center' }); row.classList.add('flash'); setTimeout(() => row.classList.remove('flash'), 1200); clearInterval(h); }
      else if ((tries += 1) > 40) clearInterval(h);
    }, 50);
    return () => clearInterval(h);
  }, [reveal && reveal.at]);
  // An upload's new rows come into sight, if none of them is.
  const flash = useStore((s) => s.treeFlash || null);
  useEffect(() => {
    if (!flash) return undefined;
    let tries = 0;
    const h = setInterval(() => {
      const tree = treeRef.current;
      const rows = tree ? [...tree.querySelectorAll('.tree-row.flash[data-path]')].filter((r) => flash.paths.includes(r.dataset.path)) : [];
      if (!rows.length && (tries += 1) <= 40) return;
      clearInterval(h);
      const tr = tree && tree.getBoundingClientRect();
      const seen = (r) => { const b = r.getBoundingClientRect(); return b.top >= tr.top && b.bottom <= tr.bottom; };
      if (rows.length && !rows.some(seen)) rows[0].scrollIntoView({ block: 'nearest' });
    }, 50);
    return () => clearInterval(h);
  }, [flash]);

  const onPaste = async (e) => {
    const files = [...(e.clipboardData ? e.clipboardData.files : [])];
    e.preventDefault();
    if (files.length) { await uploadFiles(selectedDir, files); return; }
    const text = e.clipboardData && e.clipboardData.getData('text/plain');
    const ok = await confirmDialog(t('No files on the clipboard'), text ? t('The clipboard contains only a path or text (“{x}”), not readable files. Choose files to upload instead?', { x: text.slice(0, 80) }) : t('The clipboard has no readable files. Choose files to upload instead?'), { okLabel: t('Choose files…') });
    if (ok) fileRef.current.click();
  };

  return (
    <div class="panel">
      <button class="back-link" onClick={closeRepo}><IconChevronLeft size={14} /> {t('Repositories')}</button>
      <div class="repo-title" title={repo.path} data-action="repo-name" {...rootDrop} onContextMenu={(e) => { e.preventDefault(); openRepoMenu(e, repo); }}><IconFolder size={20} /> <span>{repo.name}</span></div>
      <div class="tree-actions">
        <button class="btn small" title={t('Upload files from this device into the selected folder')} onClick={() => fileRef.current.click()}><IconUpload size={15} /> {t('Upload Files')}</button>
        <span class="spacer" />
        <button class="btn icon" data-action="sort" aria-haspopup="menu" title={`${t('Sort')}: ${sortLabel(rule)}`} aria-label={`${t('Sort')}: ${sortLabel(rule)}`}
          onClick={(ev) => openSortMenu(ev.currentTarget, 'tree', openContextMenu)}><IconSort size={15} /></button>
        {/* New File (+): ordinary files and TeX files, in the selected folder. */}
        <button class="btn icon" data-action="new-file" aria-haspopup="menu" title={t('New file in the selected folder')} aria-label={t('New file')}
          onClick={(ev) => {
            openContextMenu(ev.currentTarget, [
              { label: t('New File…'), action: 'new-plain-file', onClick: () => newEntry(selectedDir, 'file') },
              { label: t('New TeX File…'), action: 'new-tex-file', title: t('Create an empty .tex file in the selected folder'), onClick: () => newTexFile(selectedDir) },
            ], { label: t('New file') });
          }}><IconPlus size={15} /></button>
        <button class="btn icon" title={t('New folder in the selected folder')} aria-label={t('New folder')} onClick={() => newEntry(selectedDir, 'dir')}><IconNewFolder size={15} /></button>
        <button class="btn icon" data-action="recently-deleted" title={t('Recently Deleted: restore what was deleted here')} aria-label={t('Recently Deleted')} onClick={() => openTrash(repo.path)}><IconTrash size={15} /></button>
        <button class="btn icon" title={t('Refresh the file tree')} aria-label={t('Refresh the file tree')} onClick={() => setState((s) => ({ treeVersion: (s.treeVersion || 0) + 1 }))}><IconRefresh size={15} /></button>
        <input ref={fileRef} type="file" multiple hidden onChange={async (e) => { const fl = [...e.currentTarget.files]; e.currentTarget.value = ''; await uploadFiles(selectedDir, fl); }} />
      </div>
      <div class="muted small target-dir">{t('Target folder:')} <code>{selectedDir === '.' ? '/' : selectedDir}</code></div>
      <div class="panel-body tree" ref={treeRef} tabIndex={0} onPaste={onPaste}
        onKeyDown={(e) => {
          // Delete (⌘⌫ on the Mac): the picked rows, else the selected file, to the trash.
          const del = isMac ? (e.key === 'Backspace' && e.metaKey) : (e.key === 'Delete' && !e.ctrlKey && !e.metaKey);
          if (!del || e.altKey || e.shiftKey || /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
          const picked = pickedOf().map((x) => x.path);
          const targets = picked.length ? picked : getState().selectedFile ? [getState().selectedFile] : [];
          if (!targets.length) return;
          e.preventDefault();
          deleteTreeEntries(targets);
        }}
        onClick={(e) => { if (e.target === e.currentTarget) setState({ selectedDir: '.', selectedFile: null, treePicked: [] }); }}
        onContextMenu={(e) => {
          // Empty space: new files at the top level, and a project entry for the open repository.
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          openContextMenu(e, [
            { label: t('New File…'), action: 'new-plain-file', onClick: () => newEntry('.', 'file') },
            { label: t('New Folder…'), action: 'new-folder', onClick: () => newEntry('.', 'dir') },
            { sep: true },
            { label: t('Create Project Entry…'), action: 'create-entry', onClick: () => openEntryDialog({ repo: repo.path }) },
          ], { label: repo.name });
        }}
        onDragOver={(e) => { if (!drop.onDragOver(e)) e.preventDefault(); }}
        onDragEnter={(e) => { drop.onDragOver(e); }} onDragLeave={drop.onDragLeave}
        onDrop={(e) => { e.preventDefault(); drop.onDrop(e); }}>
        <TreeDir dir="." depth={0} version={version} />
        <TreeDropBox />
      </div>
      <TreeTransferDialog />
    </div>
  );
}
