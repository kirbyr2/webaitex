// An agent's model icon: its custom emoji (Settings → Agents → Customize
// third-party model name and emoji), else the native model's mark (the OpenAI
// mark for GPT, Claude's star for Claude). The emoji is drawn as an icon (CSS),
// not as text. See agentnames.js.
import { useStore } from '../store.js';
import { agentEmoji } from '../agentnames.js';
import { IconGpt, IconClaude } from './icons.jsx';

/** The model's icon: the custom emoji, else the native mark. */
export function AgentIcon({ agent, size = 18, class: cls = '', ...p }) {
  const emoji = useStore((s) => agentEmoji(agent, s));
  if (emoji) {
    return <span class={`agent-emoji ${cls}`} data-agent-emoji={emoji} aria-hidden="true" style={{ fontSize: `${Math.round(size * 0.9)}px`, width: `${size}px`, height: `${size}px`, lineHeight: `${size}px` }} {...p} />;
  }
  const Icon = agent === 'claude' ? IconClaude : IconGpt;
  return <Icon size={size} class={cls || undefined} {...p} />;
}
