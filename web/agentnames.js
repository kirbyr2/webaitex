// The two native harnesses, Codex and Claude Code, as the user sees them. Each
// can show a custom display name and emoji for a third-party model behind it
// (Settings → Agents → <harness> → Customize third-party model name and emoji;
// the server's agentAppearance). Appearance only: authentication, models,
// execution and conversations stay the harness's own. A blank name shows the
// native name, a blank emoji the native icon; switched off, both are native and
// the values are kept.
import { getState, useStore } from './store.js';

export const NATIVE_NAMES = { codex: 'Codex', claude: 'Claude Code' };

/** The harness's custom appearance when it is switched on, else null. */
export function agentAppearance(agent, s = getState()) {
  const a = (((s && s.settings) || {}).agentAppearance || {})[agent];
  return a && a.enabled ? a : null;
}

/** The name in the chat panel, tooltips, accessible labels and send actions. */
export function agentName(agent, s = getState()) {
  const a = agentAppearance(agent, s);
  return (a && a.name) || NATIVE_NAMES[agent] || agent || '';
}

/** The custom emoji, or null for the native icon. */
export function agentEmoji(agent, s = getState()) {
  const a = agentAppearance(agent, s);
  return (a && a.emoji) || null;
}

/** Whether the harness shows a custom name. */
export const hasCustomName = (agent, s = getState()) => !!(agentAppearance(agent, s) || {}).name;

/** The Settings → Agents list: "🐼 Codex + Qwen" (the native name always, the custom one after it). */
export function agentListLabel(agent, s = getState()) {
  const a = agentAppearance(agent, s);
  const native = NATIVE_NAMES[agent] || agent;
  if (!a) return native;
  return `${a.emoji ? `${a.emoji} ` : ''}${native}${a.name ? ` + ${a.name}` : ''}`;
}

/** The display name, re-rendering when the appearance changes. */
export const useAgentName = (agent) => useStore((s) => agentName(agent, s));

/** agentName as a lookup table (AGENT_NAMES[agent]): always the current names. */
export const AGENT_NAMES = new Proxy({}, { get: (_, k) => (typeof k === 'string' ? agentName(k) : undefined) });
