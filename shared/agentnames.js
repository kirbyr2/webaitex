// The name shown for an agent wherever one name is shown: its model's, GPT
// for Codex and Claude for Claude Code (Antigravity, whose sessions choose
// among several makers' models, by its own name), or the custom display name of a
// third-party model behind the harness (agentAppearance, when switched on).
// The web app (web/agentnames.js) and the server's notices use the same rule.
// "GPT" and "Claude" are names, not translated.

/** The harnesses. */
export const NATIVE_NAMES = { codex: 'Codex', claude: 'Claude Code', antigravity: 'Antigravity' };
/** The native models behind them. */
export const MODEL_NAMES = { codex: 'GPT', claude: 'Claude', antigravity: 'Antigravity' };

/** The model's name, from the harness's appearance setting ({ enabled, name, icon } or undefined). */
export function modelName(agent, appearance) {
  return (appearance && appearance.enabled && appearance.name) || MODEL_NAMES[agent] || agent || '';
}
