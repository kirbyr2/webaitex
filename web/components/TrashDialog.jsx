// Recently Deleted (web/trash.js): a repository's trash from its file tree,
// the server's from the repository browser. Each item: a checkbox, its name,
// original folder, who deleted it (you, or an agent with its conversation),
// when, its size and the days left before cleanup; Restore and Delete
// Permanently for one item or the selection; a filter over the name and the
// folder; Empty Trash for all.
import { useEffect, useState } from 'preact/hooks';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import { confirmDialog, errorToast } from '../actions.js';
import { listTrash, restoreTrashItems, purgeTrash, emptyTrash } from '../trash.js';
import { fmtSize, fmtTime } from '../repository-browser/core.js';

const DAY = 24 * 3600 * 1000;
const KEEP_DAYS = 30;
/** Whole days before cleanup removes an item (at least 0). */
export const daysLeft = (deletedAt, now = Date.now()) => Math.max(0, Math.ceil((deletedAt + KEEP_DAYS * DAY - now) / DAY));
const AGENT_NAMES = { claude: 'Claude', codex: 'Codex' };

export function TrashDialog() {
  const d = useStore((s) => s.trashDialog);
  const version = useStore((s) => s.trashVersion || 0);
  const [list, setList] = useState(null);
  const [kind, setKind] = useState('repo');
  const [picked, setPicked] = useState(() => new Set());
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const repo = d ? d.repo : null;
  const load = () => listTrash(repo).then((r) => {
    setList(r.items);
    setKind(r.trash);
    setPicked((p) => new Set([...p].filter((id) => r.items.some((it) => it.id === id))));
  }).catch((e) => { errorToast(e); setList([]); });
  useEffect(() => { if (d) { setList(null); setPicked(new Set()); setFilter(''); } }, [d]);
  useEffect(() => { if (d) load(); }, [d, version]);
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
  const q = filter.trim().toLowerCase();
  const shown = (list || []).filter((it) => !q || it.name.toLowerCase().includes(q) || folder(it.path).toLowerCase().includes(q));
  const sel = shown.filter((it) => picked.has(it.id));
  const allOn = shown.length > 0 && sel.length === shown.length;
  const toggle = (id) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const run = async (fn) => { setBusy(true); try { await fn(); } finally { setBusy(false); } };
  const restore = (items) => run(async () => { await restoreTrashItems(items.map(asItem)); await load(); });
  const purge = (items) => run(async () => {
    const body = items.length === 1 ? t('Delete {p} permanently? This cannot be undone.', { p: items[0].path }) : t('Delete {n} items permanently? This cannot be undone.', { n: items.length });
    if (!(await confirmDialog(t('Delete Permanently'), body, { okLabel: t('Delete Permanently') }))) return;
    await purgeTrash(repo, items.map((it) => it.id));
    await load();
  });
  const who = (it) => (it.by ? (it.title ? t('Deleted by {a} · {c}', { a: AGENT_NAMES[it.by] || it.by, c: it.title }) : t('Deleted by {a}', { a: AGENT_NAMES[it.by] || it.by })) : t('Deleted by you'));
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal wide trash-dialog" role="dialog" aria-modal="true" aria-label={t('Recently Deleted')}>
        <div class="modal-title">{t('Recently Deleted')}</div>
        <p class="muted small">{kind === 'repo'
          ? t('Items deleted in WebAiTeX from this repository, and files agents deleted that WebAiTeX had captured: Markdown files in any task, text files of a paper in a turn on that paper (up to 2 MB). They are kept for 30 days (at most 1 GB), in .webaitex-local/trash.')
          : t('Items deleted in WebAiTeX outside a Git repository (whole repositories, folders elsewhere, folder workspaces). They are kept for 30 days (at most 1 GB), in the server’s configuration folder.')}</p>
        {list && list.length > 0 && (
          <div class="trash-tools">
            <label class="check" title={t('Select all')}><input type="checkbox" data-action="select-all" checked={allOn} onChange={() => setPicked(allOn ? new Set() : new Set(shown.map((it) => it.id)))} /> {t('Select all')}</label>
            <input class="trash-filter" type="search" data-trash-filter placeholder={t('Filter by name or folder')} aria-label={t('Filter by name or folder')} value={filter} onInput={(e) => setFilter(e.currentTarget.value)} />
            <span class="spacer" />
            <button class="btn small" data-action="restore-selected" disabled={!sel.length || busy} onClick={() => restore(sel)}>{sel.length ? t('Restore ({n})', { n: sel.length }) : t('Restore')}</button>
            <button class="btn small danger" data-action="delete-selected" disabled={!sel.length || busy} onClick={() => purge(sel)}>{t('Delete Permanently')}</button>
          </div>
        )}
        {list == null ? <div class="muted">{t('Loading…')}</div> : !list.length ? <div class="muted pad" data-trash-empty>{t('Nothing was deleted recently.')}</div> : (
          <ul class="trash-list">
            {shown.map((it) => (
              <li key={it.id} class={`trash-item${picked.has(it.id) ? ' picked' : ''}`} data-trash-item={it.path}>
                <input type="checkbox" class="trash-check" aria-label={it.name} checked={picked.has(it.id)} onChange={() => toggle(it.id)} />
                <div class="trash-name"><strong>{it.name}</strong>{it.type === 'dir' ? '/' : ''}<span class="muted small"> {t('in {f}', { f: folder(it.path) })}</span></div>
                <div class="muted small trash-meta">
                  <span data-trash-who>{who(it)}</span> · {fmtTime(it.deletedAt)} · {fmtSize(it.size)} · <span data-days-left>{t('{n} days left', { n: daysLeft(it.deletedAt) })}</span>
                </div>
                <div class="trash-actions">
                  <button class="btn small" data-action="restore" disabled={busy} onClick={() => restore([it])}>{t('Restore')}</button>
                  <button class="btn small danger" data-action="delete-permanently" disabled={busy} onClick={() => purge([it])}>{t('Delete Permanently')}</button>
                </div>
              </li>
            ))}
            {!shown.length && <li class="muted pad" data-trash-none>{t('No item matches the filter.')}</li>}
          </ul>
        )}
        <div class="modal-actions">
          <button class="btn danger" data-action="empty-trash" disabled={!list || !list.length || busy} onClick={async () => {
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
