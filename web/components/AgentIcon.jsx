// An agent's model icon: the uploaded one (Settings → Agents → Customize
// third-party model name and icon), else the native model's mark (the OpenAI
// mark for GPT, Claude's star for Claude, Gemini's for Antigravity). And the user's avatar on their chat
// messages: the built-in one, an uploaded one, or none. In dark mode an
// uploaded image sits on a light disc, so that even a black logo shows. See
// agentnames.js and iconupload.js.
import { useStore } from '../store.js';
import { agentIcon } from '../agentnames.js';
import { iconUrl } from '../iconupload.js';
import { IconGpt, IconClaude, IconGemini } from './icons.jsx';

/** An uploaded image (by name) at the given size. */
export function UploadedIcon({ name, size = 18, class: cls = '', ...p }) {
  return (
    <span class={`uploaded-icon ${cls}`} data-uploaded-icon={name} aria-hidden="true" style={{ width: `${size}px`, height: `${size}px` }} {...p}>
      <img src={iconUrl(name)} alt="" width={size} height={size} draggable={false} />
    </span>
  );
}

/** The model's icon: the uploaded one, else the native mark. */
export function AgentIcon({ agent, size = 18, class: cls = '', ...p }) {
  const icon = useStore((s) => agentIcon(agent, s));
  if (icon) return <UploadedIcon name={icon} size={size} class={cls} {...p} />;
  const Icon = agent === 'claude' ? IconClaude : agent === 'antigravity' ? IconGemini : IconGpt;
  return <Icon size={size} class={cls || undefined} {...p} />;
}

/** The avatar setting: 'default', null (none) or an uploaded image's name. */
export const userAvatar = (s) => { const v = s.settings && s.settings.userAvatar; return v === undefined ? 'default' : v; };
export const DEFAULT_AVATAR_URL = '/user-avatar.svg';

/** The user's avatar (nothing when deleted: its place stays empty). */
export function UserMark({ size = 11, class: cls = '' }) {
  const v = useStore(userAvatar);
  if (!v) return <span class={`user-mark empty ${cls}`} aria-hidden="true" />;
  if (v === 'default') return <span class={`user-mark ${cls}`} aria-hidden="true" data-avatar="default"><img src={DEFAULT_AVATAR_URL} alt="" width={size} height={size} draggable={false} /></span>;
  return <UploadedIcon name={v} size={size} class={`user-mark ${cls}`} data-avatar="uploaded" />;
}
