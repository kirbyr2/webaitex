// What each agent can do beyond a conversation (update33): Antigravity's
// ACP has no rewind (pencil edit, Retry), branch, goal, compaction, side
// question (/btw) or next-message suggestion; the panel leaves those out.
export const FEATURES = {
  codex: { rewind: true, branch: true, goal: true, compact: true, sideQuestion: false, suggestions: true, network: true },
  claude: { rewind: true, branch: true, goal: true, compact: true, sideQuestion: true, suggestions: true, network: true },
  antigravity: { rewind: false, branch: false, goal: false, compact: false, sideQuestion: false, suggestions: false, network: false },
};

/** Whether `agent` has `feature`. */
export const can = (agent, feature) => !!(FEATURES[agent] && FEATURES[agent][feature]);
