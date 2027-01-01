// The repository overview, shown when both the sidebar and the document
// workspace are hidden: the WebAiTeX logo, the repository name, its branch and
// working tree status, file counts and (cached or on request) total size, with
// the two restore actions first and the repository / session actions.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import { closeRepo, resetRepoState, signOut, errorToast, localMode } from '../actions.js';
import { setSidebarAutoHide, setDocHidden } from '../layoutmodes.js';
import { fmtSize } from '../repository-browser/core.js';
import { ServerVersion } from './Chrome.jsx';

export function RepoOverview() {
  const repo = useStore((s) => s.repo);
  const sizes = useStore((s) => s.repoSizes || {});
  const [git, setGit] = useState(null); // { branch, changed } | { error }
  const [counts, setCounts] = useState(null); // { files, tex }
  const [sizing, setSizing] = useState(false);
  const path = repo && repo.path;
  useEffect(() => {
    if (!path) return undefined;
    let live = true;
    // Both requests run in the background: the restore actions never wait for them.
    api.get('/api/git/status', { repo: path }).then((st) => {
      if (!live) return;
      const changed = new Set([...st.staged, ...st.unstaged, ...st.untracked, ...st.conflicted].map((x) => x.path)).size;
      setGit({ branch: st.branch, changed });
    }).catch(() => live && setGit({ error: true }));
    api.get('/api/repo/overview', { repo: path }).then((r) => live && setCounts(r)).catch(() => {});
    return () => { live = false; };
  }, [path]);
  if (!repo) return null;
  const size = sizes[path];
  const calc = async () => {
    setSizing(true);
    try {
      const r = await api.get('/api/repo/overview', { repo: path, size: '1' });
      setCounts({ files: r.files, tex: r.tex });
      setState((s) => ({ repoSizes: { ...(s.repoSizes || {}), [path]: r.size } }));
    } catch (e) { errorToast(e); } finally { setSizing(false); }
  };
  const gitLine = !git ? null : git.error ? t('Not a Git working tree') : `${git.branch && git.branch !== '(detached)' ? git.branch : t('detached HEAD')} · ${git.changed ? t('{n} changed file(s)', { n: git.changed }) : t('Working tree clean')}`;
  return (
    <div class="repo-overview" data-overview>
      <img class="overview-logo" src="/logo.svg" alt="WebAiTeX" width="236" height="58" />
      <ServerVersion class="overview-version" />
      <h2 class="overview-name" title={path}>{repo.name || path.split('/').pop()}</h2>
      <div class="overview-details">
        <div data-overview-git>{gitLine || <span class="muted">{t('Loading…')}</span>}</div>
        <div data-overview-files>
          {counts ? t('{n} files, {k} .tex files', { n: counts.files, k: counts.tex }) : <span class="muted">{t('Loading…')}</span>}
          {counts && (size != null
            ? <span data-overview-size> · {fmtSize(size)}</span>
            : <> · <button class="btn link small" data-action="calculate-size" disabled={sizing} onClick={calc}>{sizing ? t('Calculating…') : t('Calculate size')}</button></>)}
        </div>
      </div>
      <div class="overview-actions">
        <button class="btn primary" data-action="show-sidebar" onClick={() => setSidebarAutoHide(false)}>{t('Show sidebar')}</button>
        <button class="btn primary" data-action="show-doc-overview" onClick={() => setDocHidden(false)}>{t('Show document workspace')}</button>
      </div>
      <div class="overview-actions secondary">
        <button class="btn" data-action="back-to-repositories" onClick={closeRepo}>{t('Back to repositories')}</button>
        <button class="btn" data-action="reset-state" title={t('Empty this repository’s .webaitex-local/: tabs, reading positions, unsent drafts, the trash, its settings, type and tags, review snapshots and build caches')}
          onClick={() => resetRepoState(getState().repo.path)}>{t('Reset WebAiTeX state for this repository…')}</button>
        <button class="btn" data-action="refresh-page" onClick={() => window.location.reload()}>{t('Refresh page')}</button>
        {!localMode() && <button class="btn" data-action="sign-out" onClick={signOut}>{t('Sign out')}</button>}
      </div>
    </div>
  );
}
