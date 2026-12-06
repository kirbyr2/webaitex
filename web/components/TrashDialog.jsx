// Recently Deleted (web/trash.js): a repository's trash from its file tree,
// the server's from the repository browser. Each item: its name, original
// folder, when it was deleted and its size, with Restore and Delete
// Permanently; Empty Trash for all.
import { useEffect, useState } from 'preact/hooks';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import { confirmDialog, errorToast } from '../actions.js';
import { listTrash, restoreTrashItems, purgeTrash, emptyTrash } from '../trash.js';
import { fmtSize, fmtTime } from '../repository-browser/core.js';

export function TrashDialog() {
  const d = useStore((s) => s.trashDialog);
  const version = useStore((s) => s.trashVersion || 0);
  const [list, setList] = useState(null);
  const [kind, setKind] = useState('repo');
  const repo = d ? d.repo : null;
  const load = () => listTrash(repo).then((r) => { setList(r.items); setKind(r.trash); }).catch((e) => { errorToast(e); setList([]); });
  useEffect(() => { if (d) { setList(null); load(); } }, [d, version]);
  useEffect(() => {
    if (!d) return undefined;
    const esc = (e) => { if (e.key === 'Escape' && !e.defaultPrevented && !getState().dialog) setState({ trashDialog: null }); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [d]);
  if (!d) return null;
  const close = () => setState({ trashDialog: null });
  const folder = (p) => { const i = p.lastIndexOf('/'); return i > 0 ? p.slice(0, i) : (kind === 'repo' ? '/' : p); };
  const asItem = (it) => ({ id: it.id, trash: kind, repo });
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal wide trash-dialog" role="dialog" aria-modal="true" aria-label={t('Recently Deleted')}>
        <div class="modal-title">{t('Recently Deleted')}</div>
        <p class="muted small">{kind === 'repo'
          ? t('Items deleted in WebAiTeX from this repository. They are kept for 30 days (at most 1 GB), in .webaitex-local/trash.')
          : t('Items deleted in WebAiTeX outside a Git repository (whole repositories, folders elsewhere, folder workspaces). They are kept for 30 days (at most 1 GB), in the server’s configuration folder.')}</p>
        {list == null ? <div class="muted">{t('Loading…')}</div> : !list.length ? <div class="muted pad" data-trash-empty>{t('Nothing was deleted recently.')}</div> : (
          <ul class="trash-list">
            {list.map((it) => (
              <li key={it.id} class="trash-item" data-trash-item={it.path}>
                <div class="trash-name"><strong>{it.name}</strong>{it.type === 'dir' ? '/' : ''}<span class="muted small"> {t('in {f}', { f: folder(it.path) })}</span></div>
                <div class="muted small">{fmtTime(it.deletedAt)} · {fmtSize(it.size)}</div>
                <div class="trash-actions">
                  <button class="btn small" data-action="restore" onClick={async () => { await restoreTrashItems([asItem(it)]); }}>{t('Restore')}</button>
                  <button class="btn small danger" data-action="delete-permanently" onClick={async () => {
                    if (!(await confirmDialog(t('Delete Permanently'), t('Delete {p} permanently? This cannot be undone.', { p: it.path }), { okLabel: t('Delete Permanently') }))) return;
                    await purgeTrash(repo, [it.id]);
                    load();
                  }}>{t('Delete Permanently')}</button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div class="modal-actions">
          <button class="btn danger" data-action="empty-trash" disabled={!list || !list.length} onClick={async () => {
            if (!(await confirmDialog(t('Empty Trash'), t('Delete all {n} items permanently? This cannot be undone.', { n: list.length }), { okLabel: t('Empty Trash') }))) return;
            await emptyTrash(repo);
            load();
          }}>{t('Empty Trash')}</button>
          <span class="spacer" />
          <button class="btn primary" onClick={close}>{t('Close')}</button>
        </div>
      </div>
    </div>
  );
}
