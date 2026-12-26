// Moving entries of the open repository's file tree (update28): dragging the
// picked rows (or one unpicked row) onto a folder or the repository root, and
// the menu's Move to… / Copy to…. Moves go through the repository browser's
// /api/fs/move with its conflict questions; afterwards open tabs follow the
// moved files to their new paths.
//
// While dragging (update29), the row under the pointer decides the folder
// that receives the drop: a folder's row is that folder, a file is the folder
// it is in, the root's files and the empty space are the repository root. A
// box encloses that folder's row and its children shown, with "Move to
// folder/", or, grey, why the drop isn't possible. Files dragged in from the
// computer (update39) get the same box, with "Upload to folder/".
import { getState, setState } from './store.js';
import { t } from './i18n.js';
import { moveFiles } from './repository-browser/transfer.jsx';
import { retargetTabs } from './actions.js';

export const TREE_MOVE_MIME = 'application/x-webaitex-tree-move';
let drag = null; // repository-relative paths being dragged

import { topLevel, canMoveInto, dropVerdict, dropTargetOf, parentOf } from './treedrop.js';

export { topLevel, canMoveInto, dropVerdict, dropTargetOf };

/** The paths being dragged in the tree now (null when none). */
export const draggedPaths = () => drag;

/** What a drag of `entry` carries: the picked group when it is among them, else the entry alone. */
export function dragGroup(entry, picked) {
  return picked.length > 1 && picked.some((x) => x.path === entry.path) ? picked.map((x) => x.path) : [entry.path];
}

export function startTreeDrag(paths) { drag = topLevel(paths); setState({ treeDragging: drag }); }
export function endTreeDrag() {
  drag = null;
  setState({ treeDragging: null, treeDropBox: null });
  for (const el of document.querySelectorAll('.tree-drop-ok, .tree-drop-no')) el.classList.remove('tree-drop-ok', 'tree-drop-no');
}
export const ours = (e) => [...((e.dataTransfer && e.dataTransfer.types) || [])].includes(TREE_MOVE_MIME);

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
