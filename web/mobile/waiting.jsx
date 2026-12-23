// On a phone: an agent waits for an approval or an answer in a conversation
// that isn't shown (update38 §15). A tap opens it at the request.
import { useStore } from '../store.js';
import { t } from '../i18n.js';
import { CONV_KEY } from '../actions.js';
import { waitingRequests, openRequest, requestParts } from '../approvals.js';
import { AGENT_NAMES } from '../agentnames.js';
import { AgentIcon } from '../components/AgentIcon.jsx';
import { IconChevronRight } from '../components/icons.jsx';

/** shown: the agent whose chat is on the screen, or null (a document, the files). */
export function WaitingNotice({ shown = null, className = '' }) {
  const chats = useStore((s) => s.chats);
  const conversations = useStore((s) => s.conversations);
  const here = ((conversations || {})[CONV_KEY] || {})[shown] || null;
  const waiting = waitingRequests({ chats }).filter((w) => w.agent !== shown || w.sessionId !== here);
  if (!waiting.length) return null;
  const w = waiting[0];
  const { target } = requestParts(w.req);
  return (
    <button class={`m-waiting ${className}`} data-action="open-request" data-agent={w.agent} data-request={w.req.requestId} onClick={() => openRequest(w)}>
      <AgentIcon agent={w.agent} size={16} />
      <span class="m-waiting-text" role="status">
        <b>{AGENT_NAMES[w.agent]} · {w.req.kind === 'question' ? t('Waiting for your answer') : t('Waiting for approval')}{waiting.length > 1 ? ` (${waiting.length})` : ''}</b>
        <span class="muted small">{t(w.req.title)}{target ? ` ${target.replace(/\s+/g, ' ').slice(0, 120)}` : ''}</span>
      </span>
      <IconChevronRight size={16} />
    </button>
  );
}
