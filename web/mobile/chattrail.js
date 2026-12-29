// Conversations left by tapping a link to a reply in another one, on a phone
// (update39): the browser's Back returns to each, at the place it was read at
// (one history entry per step, places.js). Closing the chat forgets them.
import { getState, setState } from '../store.js';
import { selectConversation, loadAround } from '../actions.js';
import { chatList, chatLoaded, frames, placedMessage, readChatPlace, settleChat } from '../chatplace.js';

/** Another conversation is about to be shown: remember this one. */
export function leaveChat() {
  const s = getState();
  const panel = s.mobile && document.querySelector('.agent-panel');
  const list = panel && panel.querySelector('.messages');
  if (!list) return;
  setState({ chatTrail: [...(s.chatTrail || []), { agent: panel.dataset.agent, sessionId: panel.dataset.sessionId || null, place: readChatPlace(list) }] });
}

/** Back to the conversation left last. */
export async function backInChat() {
  const trail = getState().chatTrail || [];
  const was = trail[trail.length - 1];
  if (!was) return;
  const { agent, sessionId, place } = was;
  setState({ chatTrail: trail.slice(0, -1), activity: agent, lastAgent: agent });
  selectConversation(agent, null, sessionId);
  await showInChat(agent, sessionId, place);
}

/** Bring the conversation just shown to a place in it (readChatPlace); none: its end, where it opens. */
export async function showInChat(agent, sessionId, place) {
  if (!place || !await chatLoaded(agent, sessionId)) return;
  if (!placedMessage(chatList(agent, sessionId), place) && place.seq != null) {
    try { await loadAround(agent, sessionId, { seq: place.seq }); } catch { return; }
    await frames(2);
  }
  await settleChat({ agent, sessionId, by: (list) => { const m = placedMessage(list, place); return m ? m.getBoundingClientRect().top - list.getBoundingClientRect().top - place.offset : null; } });
}
