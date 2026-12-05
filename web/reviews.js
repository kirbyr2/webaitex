// The count of changes to review on the changes button (pure, for tests).

/** Pending items of a ready round (0 for none, a running round or one awaiting its build). */
export function pendingCount(round) {
  return round && round.status === 'ready' && Array.isArray(round.items) ? round.items.filter((i) => i.status === 'pending').length : 0;
}

/**
 * The repository's latest round, for tabs that are not a paper (Markdown):
 * of the rounds known for the repository's papers, the one that finished last.
 */
export function latestRound(reviews) {
  let best = null;
  for (const r of Object.values(reviews || {})) {
    if (r && (!best || (r.finishedAt || 0) > (best.finishedAt || 0))) best = r;
  }
  return best;
}
