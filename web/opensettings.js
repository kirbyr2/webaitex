// Open Settings at a page: in the sidebar (shown for a moment when it hides
// itself), or as the phone's settings sheet.
import { getState, setState } from './store.js';

/**
 * anchor: a section's id, or { id | path, focus }: `path` names one setting
 * ('autoBuild'), `focus` puts the keyboard focus on its control.
 * repoMode: "Set for repository" of the open repository, else global.
 */
export function openSettingsAt(page, anchor = null, { repoMode = false } = {}) {
  const s = getState();
  const repo = repoMode && s.repo && s.repo.path && !s.repo.directoryOnly ? s.repo.path : null;
  const at = typeof anchor === 'string' ? { id: anchor } : anchor;
  setState({
    settingsPage: page, settingsAnchor: at ? { ...at, at: Date.now() } : null, settingsRepoMode: repo ? { page, repo } : null,
    ...(s.mobile ? { mobileSheet: 'settings' } : { activity: 'settings', ...(s.sidebarAutoHide ? { sidebarPeek: true } : {}) }),
  });
}

/** "Go to default settings" beside a document's switch: the default it started from, for this repository. */
export const openDefaultOf = (path) => openSettingsAt('latex', { path, focus: true }, { repoMode: true });
