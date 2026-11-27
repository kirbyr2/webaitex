// Icons at the top of the left panel whose order and visibility the user can
// change (Settings → Panel icon layout). The Settings gear is not part of the
// layout: it always stays at the end of the row.
export const activityIds = ['files', 'search', 'diagnostics', 'codex', 'claude', 'terminal', 'git'];

export function validActivityLayout(ids) {
  return Array.isArray(ids) && ids.length === new Set(ids).size && ids.every((id) => activityIds.includes(id));
}

/** The visible icons of a saved layout, dropping ids that no longer exist. */
export function visibleActivities(saved) {
  if (!Array.isArray(saved)) return activityIds;
  return saved.filter((id, i) => activityIds.includes(id) && saved.indexOf(id) === i);
}
