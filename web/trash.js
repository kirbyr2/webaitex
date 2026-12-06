// Deleting moves to a trash (server/trash.js): no confirmation before, an
// Undo toast after, and Recently Deleted (TrashDialog) to restore or delete
// permanently. A repository's deletions go to its own trash, everything else
// (outside a repository, a whole repository, a folder workspace) to the
// server's. Agents' own deletions (rm in a shell) don't pass through here.
import { api } from './api.js';
import { t } from './i18n.js';
import { toast, errorToast, showDialog, confirmDialog } from './actions.js';
import { setState } from './store.js';

/** How a deletion names what went: one path's name, or "3 items". */
const deletedLabel = (paths) => (paths.length === 1 ? paths[0] : t('{n} items', { n: paths.length }));

/**
 * Delete through `send(permanent)` (a POST answering { trashed: [...] }),
 * then offer Undo. An entry too large for the trash asks whether to delete it
 * permanently. Returns true when deleted.
 */
export async function deleteWithUndo(paths, send) {
  let r;
  try { r = await send(false); } catch (e) {
    if (e.status !== 413 || !(e.data && e.data.tooLarge)) { errorToast(e); return false; }
    const ok = await confirmDialog(t('Delete permanently?'), t('{p} is too large for the trash (1 GB). Delete it permanently? This cannot be undone.', { p: e.data.path || deletedLabel(paths) }), { okLabel: t('Delete Permanently') });
    if (!ok) return false;
    try { r = await send(true); } catch (e2) { errorToast(e2); return false; }
  }
  const items = (r && r.trashed) || [];
  if (items.length) {
    toast(t('Deleted {p}', { p: deletedLabel(paths) }), 'info', 8000, { action: { name: 'undo-delete', label: t('Undo'), onClick: () => restoreTrashItems(items) } });
  }
  return true;
}

/**
 * Restore trash items ({ id, trash: 'repo' | 'server', repo }), all of them
 * (one Undo for several). Something already at a path: Replace, Keep Both or
 * Cancel, asked once per conflict, with Apply to all.
 */
export async function restoreTrashItems(items) {
  const restored = [];
  let always = null; // Apply to all: 'replace' | 'keep' | 'cancel'
  for (const it of items) {
    const repo = it.trash === 'repo' ? it.repo : null;
    let resolution = null;
    for (;;) {
      try {
        const r = await api.post('/api/trash/restore', { ...(repo ? { repo } : {}), ids: [it.id], resolution });
        restored.push(...r.restored);
        break;
      } catch (e) {
        if (e.status !== 409 || !(e.data && e.data.conflict) || resolution) { errorToast(e); break; }
        let pick = always;
        if (!pick) {
          const multi = items.length > 1;
          const answer = await showDialog({
            kind: 'choice', title: t('Restore'), body: t('{p} already exists.', { p: e.data.conflict }), applyAll: multi,
            choices: [{ value: 'cancel', label: t('Cancel') }, { value: 'keep', label: t('Keep Both') }, { value: 'replace', label: t('Replace'), danger: true }],
          });
          pick = (multi ? answer && answer.value : answer) || 'cancel';
          if (multi && answer && answer.all) always = pick;
        }
        if (pick === 'cancel') break;
        resolution = pick;
      }
    }
  }
  setState((s) => ({ treeVersion: (s.treeVersion || 0) + 1, trashVersion: (s.trashVersion || 0) + 1 }));
  return restored;
}

/** Open Recently Deleted: a repository's trash (its file tree), or the server's (repo null: the repository browser). */
export function openTrash(repo = null) {
  setState({ trashDialog: { repo } });
}

export const listTrash = (repo) => api.get('/api/trash', repo ? { repo } : {});
export const purgeTrash = (repo, ids) => api.post('/api/trash/delete', { ...(repo ? { repo } : {}), ids }).catch(errorToast);
export const emptyTrash = (repo) => api.post('/api/trash/empty', { ...(repo ? { repo } : {}) }).catch(errorToast);
