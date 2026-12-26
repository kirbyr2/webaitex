// The build panel of each paper (update38): at the bottom of its tab, with
// the pages Diagnostics and Log. Here: which papers have it open, and what a
// reported failure or a good build does to it. The server says when a failed
// build is due, and only once for the same errors (server/buildreport.js).
import { getState, setState, updateIn } from './store.js';
import { t } from './i18n.js';
import { toast, dismissToast, openPath } from './actions.js';

const statusOf = (root) => (getState().paperStatus || {})[root] || null;

/** by: 'user' (stays open until collapsed) or 'auto' (opened for an error: goes with it). */
export function openBuildPanel(root, { page = 'diagnostics', by = 'user' } = {}) {
  updateIn('buildPanels', root, (cur) => ({ ...cur, open: true, page, by }));
}

export const setBuildPage = (root, page) => updateIn('buildPanels', root, { page });

/** Collapsed by the user: the same failure doesn't open it again, the next one does. */
export function collapseBuildPanel(root) {
  const st = statusOf(root);
  updateIn('buildPanels', root, (cur) => ({ ...cur, open: false, dismissed: st && st.reported ? st.reported.id : null }));
}

const dropToasts = (root) => { for (const x of getState().toasts || []) if (x.buildRoot === root) dismissToast(x.id); };

/** A failed build is due: the current document's panel opens, another one with a tab here says so at the bottom right; one without a tab is not this page's (update39). */
export function buildFailed(root, status) {
  const s = getState();
  if (!(s.tabs || []).some((x) => x.type === 'paper' && !x.guest && x.root === root)) return;
  const cur = (s.tabs || []).find((x) => x.id === s.activeTabId);
  dropToasts(root);
  if (cur && cur.type === 'paper' && cur.root === root) {
    const p = (s.buildPanels || {})[root];
    if (p && (p.open || p.dismissed === status.reported.id)) return;
    openBuildPanel(root, { by: 'auto' });
    return;
  }
  const n = status.reported.errors;
  toast(n === 1 ? t('{f}: the build failed with 1 error.', { f: root }) : t('{f}: the build failed with {n} errors.', { f: root, n }), 'error', 15000, {
    buildRoot: root,
    onClick: async () => { if (await openPath(root)) openBuildPanel(root); },
  });
}

/** A good build: a panel that opened by itself closes, one the user opened shows it. */
export function buildSucceeded(root) {
  dropToasts(root);
  const p = (getState().buildPanels || {})[root];
  if (p) updateIn('buildPanels', root, { dismissed: null, ...(p.by === 'auto' ? { open: false } : {}) });
}

/** A paper's tab closed: its panel closes with it, and what was said about it goes. */
export function forgetBuildPanel(root) {
  dropToasts(root);
  setState((s) => { const { [root]: gone, ...rest } = s.buildPanels || {}; return gone ? { buildPanels: rest } : null; });
}
