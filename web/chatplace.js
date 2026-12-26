// Places in a conversation shown in the agent panel (update39): bringing one
// into view and keeping it there while the messages around it are drawn and
// settle at their height. Used by the jump to a quoted reply and by the
// phone's Back from it.
import { getState, updateIn } from './store.js';

let jumps = 0;
export const frames = (n = 1) => new Promise((r) => { const go = () => (n-- > 0 ? requestAnimationFrame(go) : r()); go(); });

/** The message list of a conversation, while the panel shows it. */
export const chatList = (agent, sessionId) => document.querySelector(`.agent-panel[data-agent="${agent}"]${sessionId ? `[data-session-id="${CSS.escape(sessionId)}"]` : ':not([data-session-id])'} .messages`);

/** The message at the top of the view: { seq, id, offset }; null at the end of the conversation. */
export function readChatPlace(list) {
  if (list.scrollHeight - list.scrollTop - list.clientHeight < 24 && !list.querySelector('[data-history-edge="bottom"]')) return null;
  const top = list.getBoundingClientRect().top;
  const first = [...list.querySelectorAll(':scope > .msg')].find((m) => m.getBoundingClientRect().bottom > top + 1);
  return first ? { seq: first.dataset.seq != null ? Number(first.dataset.seq) : null, id: first.dataset.msgId || null, offset: first.getBoundingClientRect().top - top } : null;
}

/** The message of a place, when it is loaded. */
export const placedMessage = (list, place) => (place.seq != null && list.querySelector(`:scope > .msg[data-seq="${place.seq}"]`)) || (place.id && list.querySelector(`:scope > .msg[data-msg-id="${CSS.escape(place.id)}"]`)) || null;

/**
 * Scroll a conversation until by(list) (how far its place is from where it
 * belongs, in pixels; null: not there) stays 0, or the reader does something.
 */
export async function settleChat({ agent, sessionId, by, current = () => true }) {
  // Meanwhile the list does not follow its end, wherever the messages' heights put it.
  const key = `${agent}:${sessionId || 'new'}`;
  const me = ++jumps;
  updateIn('chats', key, (c) => ({ ...(c || {}), jumping: me, jumpVersion: ((c && c.jumpVersion) || 0) + 1 }));
  await frames(2);
  let touched = false;
  const touch = () => { touched = true; };
  const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
  for (const e of events) window.addEventListener(e, touch, { capture: true, passive: true });
  for (let i = 0, still = 0; i < 40 && still < 6 && !touched && current(); i += 1) {
    const list = chatList(agent, sessionId);
    const d = list ? by(list) : null;
    if (d == null) break;
    const before = list.scrollTop;
    if (Math.abs(d) > 1) list.scrollTop += d;
    if (list.scrollTop === before) still += 1; else still = 0;
    await frames();
  }
  for (const e of events) window.removeEventListener(e, touch, { capture: true });
  updateIn('chats', key, (c) => (c && c.jumping === me ? { ...c, jumping: null } : c));
  await frames();
  // (Whether this is the end of the conversation: the arrow to it.)
  const list = chatList(agent, sessionId);
  if (list) list.dispatchEvent(new Event('scroll'));
}

/** Wait until a conversation's history is there: its state, or null (it failed, or another conversation is shown). */
export async function chatLoaded(agent, sessionId, current = () => true) {
  const chat = () => getState().chats[`${agent}:${sessionId || 'new'}`] || {};
  for (let i = 0; i < 300 && current(); i += 1) {
    await new Promise((r) => setTimeout(r, 40));
    if (chat().error) return null;
    if (chatList(agent, sessionId) && (!sessionId || (chat().loaded && !chat().loading))) return chat();
  }
  return null;
}
