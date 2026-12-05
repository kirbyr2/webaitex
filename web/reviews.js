// The count of changes to review on the changes button (pure, for tests).

/** Pending items of a ready round (0 for none, a running round or one awaiting its build). */
export function pendingCount(round) {
  return round && round.status === 'ready' && Array.isArray(round.items) ? round.items.filter((i) => i.status === 'pending').length : 0;
}

