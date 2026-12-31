// The type of the open repository (server/repotype.js), as the page shows it:
// asked when it is needed, and again when it changed anywhere.
import { useEffect, useState } from 'preact/hooks';
import { api } from './api.js';
import { t } from './i18n.js';
import { useStore } from './store.js';

export const repoTypeName = (type) => ({ paper: t('LaTeX paper'), notes: t('Markdown notes'), code: t('Code or other') }[type]);

/** { type (in effect), found, chosen } of a repository, or null until it is known. */
export function useRepoType(repo) {
  const rev = useStore((s) => s.repoTypeRev || 0);
  const [v, setV] = useState(null);
  useEffect(() => {
    let gone = false;
    if (repo) api.get('/api/repo/type', { repo }).then((r) => { if (!gone) setV({ ...r, repo }); }).catch(() => {});
    return () => { gone = true; };
  }, [repo, rev]);
  return v && v.repo === repo ? v : null;
}
