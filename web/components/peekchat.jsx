// Scrolling the preview of a prompt in the chat's navigation rail (update42):
// the conversation from that prompt on, and what came before it. Messages the
// chat hasn't loaded are read for this alone; the chat stays as it is.
import { render } from 'preact';
import { api } from '../api.js';
import { chatKey } from '../actions.js';
import { getState } from '../store.js';
import { strip } from '../peekread.js';
import { AssistantMessage, UserMessage } from './ChatMessages.jsx';
import { replyModel } from './AgentPanel.jsx';

const BATCH = 40;

/** A reading (peekread.js) of a conversation at a turn of the rail. */
export async function chatReading(agent, sessionId, turn, { width, cwd }) {
  const chat = getState().chats[chatKey(agent, sessionId)] || {};
  const get = (q) => api.get('/api/agents/session', { agent, id: sessionId, limit: BATCH, railHave: chat.railTotal, ...q });
  const isTurn = (m) => m.role === 'user' && (turn.seq != null ? m.seq === turn.seq : m.id === turn.id);
  // What the chat shows now, or else the messages around the prompt.
  let list = (chat.messages || []).filter((m) => !(chat.bottomCollapsed && (m.seq == null || m.turn)));
  let start = chat.start || 0;
  let end = chat.bottomCollapsed ? chat.end : null; // null: nothing comes after it
  if (!list.some(isTurn)) {
    const r = await get({ page: 'around', seq: turn.seq });
    list = r.messages; start = r.start; end = r.end < r.total ? r.end : null;
  }
  const at = list.findIndex(isTurn);
  if (at < 0) return null;
  const blocks = [];
  const block = (i) => {
    const m = list[i];
    const el = document.createElement('div');
    el.className = 'peek-msg';
    el.dataset.at = m.seq != null ? m.seq : m.id;
    el.__msg = m;
    render(m.role === 'user' ? <UserMessage msg={m} agent={agent} sessionId={sessionId} cwd={cwd} /> : <AssistantMessage msg={m} agent={agent} sessionId={sessionId} cwd={cwd} model={replyModel(list, i, chat)} />, el);
    blocks.push(el);
    return el;
  };
  const first = block(at);
  first.classList.add('peek-mark');
  const more = async (dir, el) => {
    let i = list.indexOf(el.__msg) + dir;
    if (i < 0 && start > 0) {
      const r = await get({ page: 'before', before: start });
      if (!r.messages.length) return null;
      list = [...r.messages, ...list]; start = r.start; i += r.messages.length;
    } else if (i >= list.length && end != null) {
      const r = await get({ page: 'after', after: end });
      list = [...list, ...r.messages]; end = r.messages.length && r.end < r.total ? r.end : null;
    }
    return list[i] ? block(i) : null;
  };
  const s = strip({ first, more, className: 'peek-chat' });
  await s.ready(4);
  const { close } = s;
  return Object.assign(s, { width, at: (y) => y, start: () => Math.max(0, first.offsetTop - 4), close() { close(); for (const b of blocks) render(null, b); } });
}
