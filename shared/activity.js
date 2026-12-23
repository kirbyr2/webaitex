// Icons at the top of the left panel whose order and visibility the user can
// change (Settings → Panel icon layout). The Settings gear is not part of the
// layout: it always stays at the end of the row.
export const activityIds = ['files', 'search', 'codex', 'claude', 'antigravity', 'terminal', 'git'];

export function validActivityLayout(ids) {
  return Array.isArray(ids) && ids.length === new Set(ids).size && ids.every((id) => activityIds.includes(id) || REMOVED_IDS.includes(id));
}
// Build Diagnostics was an icon until update38: a saved layout may list it (it is ignored).
const REMOVED_IDS = ['diagnostics'];

/** The visible icons of a saved layout, dropping ids that no longer exist. */
export function visibleActivities(saved) {
  if (!Array.isArray(saved)) return activityIds;
  return saved.filter((id, i) => activityIds.includes(id) && saved.indexOf(id) === i);
}

export const AGENT_IDS = ['codex', 'claude', 'antigravity'];

/**
 * The visible agents in the sidebar's order: the leftmost is the main agent.
 * Every list that offers the agents side by side uses it (a hidden agent is
 * left out; with every agent hidden the list is empty).
 */
export function visibleAgents(saved) {
  return visibleActivities(saved).filter((id) => AGENT_IDS.includes(id));
}

/** Every agent, visible ones first in the sidebar's order, then hidden ones (Settings keeps them all). */
export function allAgentsOrdered(saved) {
  const vis = visibleAgents(saved);
  return [...vis, ...AGENT_IDS.filter((a) => !vis.includes(a))];
}

/**
 * The panel icon layout in use: the open repository's (its
 * .webaitex-local/settings.json), else the global one (the home page).
 * s: the web app's state ({ repo, settings }).
 */
export function activityLayout(s) {
  const own = s && s.repo && s.repo.settings ? s.repo.settings.activityIcons : undefined;
  return Array.isArray(own) ? own : s && s.settings ? s.settings.activityIcons : undefined;
}
