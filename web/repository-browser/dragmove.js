// Drag and drop moves in the repository picker. Dragging a checked item
// carries the whole checked selection; folders in the breadcrumb, the file
// list and the sidebar folder tree accept it. A compact card follows the
// pointer (icon, name, and the item count for several). Valid destinations
// are highlighted with "Move here"; invalid ones (a dragged folder itself or
// one of its descendants, or the folder the items are already in) show the
// prohibited cursor. The drop runs the usual Move files operation (conflict
// questions, Undo) and refreshes the listings.
import { t } from '../i18n.js';
import { moveFiles } from './transfer.jsx';
import { refreshBrowser } from './core.js';

const MIME = 'application/x-webaitex-move';
let drag = null; // { paths: [], dirs: Set }

const parentOf = (p) => p.slice(0, p.lastIndexOf('/')) || '/';
const within = (dir, p) => dir === p || dir.startsWith(p === '/' ? '/' : `${p}/`);

/** Whether the dragged items may move into `dir`. */
export function canDropInto(dir, paths = drag && drag.paths) {
  if (!paths || !paths.length || !dir) return false;
  return paths.every((p) => !within(dir, p) && parentOf(p) !== dir);
}

function clearMarks() {
  for (const el of document.querySelectorAll('.drop-ok, .drop-no')) el.classList.remove('drop-ok', 'drop-no');
}

/** Start dragging `paths` (entries: { path, name, isDir, isRepo } of them). */
export function startMoveDrag(e, entries) {
  drag = { paths: entries.map((x) => x.path) };
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData(MIME, JSON.stringify(drag.paths));
  e.dataTransfer.setData('text/plain', drag.paths.join('\n'));
  // The preview card: the first item's icon and name, and the count for several.
  const first = entries[0];
  const card = document.createElement('div');
  card.className = 'move-drag-card';
  const icon = e.currentTarget.querySelector('.hb-icon svg');
  if (icon) card.appendChild(icon.cloneNode(true));
  const name = document.createElement('span');
  name.className = 'move-drag-name';
  name.textContent = first.name;
  card.appendChild(name);
  if (entries.length > 1) {
    const n = document.createElement('span');
    n.className = 'move-drag-count';
    n.textContent = t('{n} items', { n: entries.length });
    card.appendChild(n);
  }
  document.body.appendChild(card);
  try { e.dataTransfer.setDragImage(card, 14, 14); } catch { /* default image */ }
  setTimeout(() => card.remove(), 0);
  document.body.classList.add('move-dragging');
}

export function endMoveDrag() {
  drag = null;
  clearMarks();
  document.body.classList.remove('move-dragging');
}

const ours = (e) => [...((e.dataTransfer && e.dataTransfer.types) || [])].includes(MIME);

/** Props for a folder that accepts moves. */
export function dropTargetProps(dir) {
  const over = (e) => {
    if (!ours(e)) return;
    e.stopPropagation();
    const ok = canDropInto(dir);
    const el = e.currentTarget;
    el.classList.toggle('drop-ok', ok);
    el.classList.toggle('drop-no', !ok);
    if (ok) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; el.dataset.dropLabel = t('Move here'); } else e.dataTransfer.dropEffect = 'none';
  };
  return {
    onDragEnter: over,
    onDragOver: over,
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove('drop-ok', 'drop-no'); },
    onDrop: async (e) => {
      if (!ours(e)) return;
      e.preventDefault();
      e.stopPropagation();
      let paths = drag && drag.paths;
      try { paths = paths || JSON.parse(e.dataTransfer.getData(MIME)); } catch { /* none */ }
      endMoveDrag();
      if (!canDropInto(dir, paths)) return;
      if (await moveFiles(paths, dir)) refreshBrowser();
    },
  };
}
