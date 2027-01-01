// The type and the tags of the open repository (server/repotype.js,
// server/projectnotes.js), as the page shows them: asked when they are needed,
// and again when they changed anywhere.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from './api.js';
import { t } from './i18n.js';
import { useStore } from './store.js';

export const repoTypeName = (type) => ({ paper: t('LaTeX paper'), notes: t('Markdown notes'), code: t('Code or other') }[type]);

/** { type, tags } of a repository as it is now, or null until it is known. */
export function useProjectInfo(repo) {
  const rev = useStore((s) => `${s.repoTypeRev || 0}.${s.projectsRev || 0}`);
  const files = useStore((s) => s.treeVersion || 0);
  const [v, setV] = useState(null);
  const ask = (gone) => api.get('/api/repo/project', { repo }).then((r) => { if (!gone()) setV({ ...r, repo }); }).catch(() => {});
  useEffect(() => { let gone = false; if (repo) ask(() => gone); return () => { gone = true; }; }, [repo, rev]);
  // Files came or went in one that has no type yet: once it has been quiet for a moment.
  const first = useRef(files);
  useEffect(() => {
    if (!repo || files === first.current) return undefined;
    let gone = false;
    const timer = setTimeout(() => ask(() => gone), 800);
    return () => { gone = true; clearTimeout(timer); };
  }, [repo, files]);
  return v && v.repo === repo ? v : null;
}
