// The name shown for an agent wherever one name is shown: its model's, GPT
// for Codex, Claude for Claude Code and Gemini for Antigravity (whichever model
// its session chose), or the custom display name of a third-party model behind
// the harness (agentAppearance, when switched on).
// The web app (web/agentnames.js) and the server's notices use the same rule.
// "GPT", "Claude" and "Gemini" are names, not translated.

/** The harnesses. */
export const NATIVE_NAMES = { codex: 'Codex', claude: 'Claude Code', antigravity: 'Antigravity' };
/** The native models behind them. */
export const MODEL_NAMES = { codex: 'GPT', claude: 'Claude', antigravity: 'Gemini' };

/** The model's name, from the harness's appearance setting ({ enabled, name, icon } or undefined). */
export function modelName(agent, appearance) {
  return (appearance && appearance.enabled && appearance.name) || MODEL_NAMES[agent] || agent || '';
}
