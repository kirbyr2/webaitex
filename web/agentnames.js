// The agents as the user sees them: a harness (Codex, Claude Code, Antigravity)
// and the model behind it (GPT, Claude, Gemini). Wherever one name is shown it is the model's,
// beside the model's icon; the harness's own name stays where the harness is
// meant (Settings → Agents shows "harness + model", signing in, installing,
// messages about its CLI). A third-party model can have a custom display name
// and icon (Settings → Agents → <harness> → Customize third-party model name
// and icon; the server's agentAppearance): appearance only, authentication,
// models, execution and conversations stay the harness's own. A blank name
// shows the native model's name, no uploaded icon its icon; switched off,
// both are native and the values are kept. "GPT" and "Claude" are names, not translated.
import { getState, useStore } from './store.js';
import { NATIVE_NAMES, MODEL_NAMES, modelName } from '../shared/agentnames.js';

export { NATIVE_NAMES, MODEL_NAMES };

/** The harness's custom appearance when it is switched on, else null. */
export function agentAppearance(agent, s = getState()) {
  const a = (((s && s.settings) || {}).agentAppearance || {})[agent];
  return a && a.enabled ? a : null;
}

/** The model's name: in the chat panel, tooltips, accessible labels, send actions, the phone. */
export function agentName(agent, s = getState()) {
  return modelName(agent, agentAppearance(agent, s));
}

/** The uploaded icon's name, or null for the native icon. */
export function agentIcon(agent, s = getState()) {
  const a = agentAppearance(agent, s);
  return (a && a.icon) || null;
}

/** Whether the harness shows a custom name. */
export const hasCustomName = (agent, s = getState()) => !!(agentAppearance(agent, s) || {}).name;

/**
 * A Settings → Agents row: { harness, model, icon }: the harness's name (with
 * its own icon), and the model's name with its icon (null: the native one).
 */
export function agentListParts(agent, s = getState()) {
  return { harness: NATIVE_NAMES[agent] || agent, model: agentName(agent, s), icon: agentIcon(agent, s) };
}

/** The display name, re-rendering when the appearance changes. */
export const useAgentName = (agent) => useStore((s) => agentName(agent, s));

/** agentName as a lookup table (AGENT_NAMES[agent]): always the current names. */
export const AGENT_NAMES = new Proxy({}, { get: (_, k) => (typeof k === 'string' ? agentName(k) : undefined) });
