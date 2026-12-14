// Moving entries of the open repository's file tree (update28): dragging the
// picked rows (or one unpicked row) onto a folder or the repository root, and
// the menu's Move to… / Copy to…. Moves go through the repository browser's
// /api/fs/move with its conflict questions; afterwards open tabs follow the
// moved files to their new paths.
import { getState, setState } from './store.js';
import { t } from './i18n.js';
import { moveFiles } from './repository-browser/transfer.jsx';
import { retargetTabs } from './actions.js';

export const TREE_MOVE_MIME = 'application/x-webaitex-tree-move';
let drag = null; // repository-relative paths being dragged

const parentOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.');
const within = (dir, p) => dir === p || dir.startsWith(`${p}/`);

/** The entries a move takes: a folder once, without its own descendants also picked. */
export function topLevel(paths) {
  const set = [...new Set(paths)];
  return set.filter((p) => !set.some((q) => q !== p && p.startsWith(`${q}/`)));
}

/** Whether `paths` (repository-relative) may move into `dir` ('.' is the root). */
export function canMoveInto(dir, paths) {
  if (!paths || !paths.length || !dir) return false;
  const top = topLevel(paths);
  return top.every((p) => !within(dir, p)) && top.some((p) => parentOf(p) !== dir);
}

/** What a drag of `entry` carries: the picked group when it is among them, else the entry alone. */
export function dragGroup(entry, picked) {
  return picked.length > 1 && picked.some((x) => x.path === entry.path) ? picked.map((x) => x.path) : [entry.path];
}

export function startTreeDrag(paths) { drag = topLevel(paths); }
export function endTreeDrag() {
  drag = null;
  for (const el of document.querySelectorAll('.tree-drop-ok, .tree-drop-no')) el.classList.remove('tree-drop-ok', 'tree-drop-no');
}
const ours = (e) => [...((e.dataTransfer && e.dataTransfer.types) || [])].includes(TREE_MOVE_MIME);

const absOf = (repo, rel) => (rel === '.' ? repo : `${repo}/${rel}`);
const relOf = (repo, abs) => (abs === repo ? '.' : abs.startsWith(`${repo}/`) ? abs.slice(repo.length + 1) : null);

/** After a move ([{ from, to }] absolute): open tabs and the tree's selection follow. */
export function afterTreeMove(moved) {
  const repo = getState().repo;
  if (!repo) return;
  const map = moved.map((m) => ({ from: relOf(repo.path, m.from), to: relOf(repo.path, m.to) })).filter((m) => m.from && m.to);
  retargetTabs(map);
  setState((s) => ({ treePicked: [], treeVersion: (s.treeVersion || 0) + 1 }));
}

/** Move repository-relative `paths` into `dir`: conflicts asked, nothing replaced silently. */
export async function moveTreeEntries(paths, dir) {
  const repo = getState().repo;
  if (!repo || !canMoveInto(dir, paths)) return false;
  const sources = topLevel(paths).filter((p) => parentOf(p) !== dir).map((p) => absOf(repo.path, p));
  return moveFiles(sources, absOf(repo.path, dir), { onMoved: afterTreeMove });
}

/** Drop-target props for a folder row ('.' for the repository root). */
export function treeDropProps(dir) {
  const over = (e) => {
    if (!ours(e)) return;
    e.stopPropagation();
    const ok = canMoveInto(dir, drag);
    const el = e.currentTarget;
    el.classList.toggle('tree-drop-ok', ok);
    el.classList.toggle('tree-drop-no', !ok);
    if (ok) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; el.dataset.dropLabel = t('Move here'); } else e.dataTransfer.dropEffect = 'none';
  };
  return {
    onDragEnter: over,
    onDragOver: over,
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove('tree-drop-ok', 'tree-drop-no'); },
    onDrop: async (e) => {
      if (!ours(e)) return;
      e.preventDefault();
      e.stopPropagation();
      let paths = drag;
      try { paths = paths || JSON.parse(e.dataTransfer.getData(TREE_MOVE_MIME)); } catch { /* none */ }
      endTreeDrag();
      await moveTreeEntries(paths || [], dir);
    },
  };
}
