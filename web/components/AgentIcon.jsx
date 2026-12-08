// A harness's icon: its custom emoji (Settings → Agents → Customize third-party
// model name and emoji), else the native icon. See agentnames.js.
import { useStore } from '../store.js';
import { agentEmoji } from '../agentnames.js';
import { IconCodex, IconClaude } from './icons.jsx';

/** The harness's icon: the custom emoji, else the native icon. */
export function AgentIcon({ agent, size = 18, class: cls = '', ...p }) {
  const emoji = useStore((s) => agentEmoji(agent, s));
  if (emoji) {
    return <span class={`agent-emoji ${cls}`} data-agent-emoji={emoji} aria-hidden="true" style={{ fontSize: `${Math.round(size * 0.9)}px`, width: `${size}px`, height: `${size}px`, lineHeight: `${size}px` }} {...p}>{emoji}</span>;
  }
  const Icon = agent === 'claude' ? IconClaude : IconCodex;
  return <Icon size={size} class={cls || undefined} {...p} />;
}
