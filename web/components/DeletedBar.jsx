// "This file was deleted" above a tab whose file is gone (actions.js
// checkDeleted). Restore uses the first of these that applies, per file:
//   1. unsaved edits in the tab: written back (Save Again);
//   2. the deletion is in the trash (in WebAiTeX or by an agent): that item restored;
//   3. a text file whose content the tab holds: that content written back;
//   4. tracked in Git at HEAD: Restore from Git (any file, PDFs and images too);
//   5. none: only Close.
// Something created at the path meanwhile: Replace, Keep Both or Cancel.
import { useEffect, useState } from 'preact/hooks';
import { useStore } from '../store.js';
import { t } from '../i18n.js';
import { api } from '../api.js';
import { closeTab, tabFiles, setDeleted, errorToast, showDialog } from '../actions.js';
import { saveFileAgain, heldText } from './TextFilePane.jsx';
import { lastKnownText } from '../doccache.js';
import { restoreTrashItems } from '../trash.js';

/** Write a file back from Git or from text; asks when something is at the path now. */
async function restoreFile(repo, path, body) {
  let resolution = null;
  for (;;) {
    try { return await api.post('/api/repo/restore-file', { repo, path, ...body, ...(resolution ? { resolution } : {}) }); } catch (e) {
      if (e.status !== 409 || !(e.data && e.data.conflict) || resolution) throw e;
      resolution = await showDialog({
        kind: 'choice', title: t('Restore'), body: t('{p} already exists.', { p: path }),
        choices: [{ value: 'cancel', label: t('Cancel') }, { value: 'keep', label: t('Keep Both') }, { value: 'replace', label: t('Replace'), danger: true }],
      });
      if (!resolution || resolution === 'cancel') return null;
    }
  }
}

/** How a deleted file comes back: 'save' | 'trash' | 'text' | 'git' | null (info: /api/repo/restorable's answer for it). */
export function restorePlan(path, { dirty, info, repo }) {
  if (dirty) return 'save';
  if (info && info.trash) return 'trash';
  const held = heldText(path) || lastKnownText(repo, path);
  if (held && typeof held.text === 'string') return 'text';
  if (info && info.git) return 'git';
  return null;
}

export function DeletedBar({ tab }) {
  const repo = useStore((s) => s.repo);
  const gone = useStore((s) => tabFiles(tab).filter((p) => s.deletedFiles && s.deletedFiles[p]).join('\n'));
  const dirty = useStore((s) => tabFiles(tab).filter((p) => s.deletedFiles && s.deletedFiles[p] && s.dirtyFiles && s.dirtyFiles[p]).join('\n'));
  const trashVersion = useStore((s) => s.trashVersion || 0);
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setInfo(null);
    if (!gone || !repo) return undefined;
    let live = true;
    api.post('/api/repo/restorable', { repo: repo.path, paths: gone.split('\n') })
      .then((r) => { if (live) setInfo(r.restorable || {}); }, () => { if (live) setInfo({}); });
    return () => { live = false; };
  }, [gone, repo && repo.path, trashVersion]);
  if (!gone) return null;
  const paths = gone.split('\n');
  const dirtySet = new Set(dirty ? dirty.split('\n') : []);
  const plans = info ? paths.map((p) => [p, restorePlan(p, { dirty: dirtySet.has(p), info: info[p], repo: repo.path })]).filter(([, k]) => k) : [];
  const fromGit = plans.length > 0 && plans.every(([, k]) => k === 'git');
  const restore = async () => {
    setBusy(true);
    try {
      for (const [p, kind] of plans) {
        if (kind === 'save') await saveFileAgain(p);
        else if (kind === 'trash') await restoreTrashItems([info[p].trash]);
        else {
          const held = kind === 'text' ? (heldText(p) || lastKnownText(repo.path, p)) : null;
          const r = await restoreFile(repo.path, p, kind === 'git' ? { source: 'git' } : { source: 'text', text: held.text, encoding: held.encoding || null });
          if (r && r.path === p) setDeleted({ [p]: false });
        }
      }
    } catch (e) { errorToast(e); } finally { setBusy(false); }
  };
  return (
    <div class="file-banner warn deleted-bar" data-deleted-bar data-restore={plans.map(([, k]) => k).join(' ') || 'none'} role="status" title={gone}>
      <span>{t('This file was deleted')}</span>
      <button class="btn small" data-action="close-deleted" onClick={() => closeTab(tab.id)}>{t('Close')}</button>
      {plans.length > 0 && (
        <button class="btn small" data-action="restore-deleted" disabled={busy}
          title={fromGit ? t('Write the version of the last commit (HEAD) back') : t('Bring the file back')}
          onClick={restore}>{fromGit ? t('Restore from Git') : t('Restore')}</button>
      )}
    </div>
  );
}
