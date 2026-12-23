// What an agent's permission request is about, for the cards in the chat and
// on phones (components/Approval.jsx), and the requests that wait.
import { getState, setState } from './store.js';
import { selectConversation, CONV_KEY } from './actions.js';

const TARGETS = ['command', 'file_path', 'notebook_path', 'path', 'url', 'pattern', 'query', 'plan'];

/**
 * { target, reason, rest }: the command, file or address it is for; why the
 * agent asks; anything else it sent (an object, a text, or null).
 */
export function requestParts(req) {
  const input = req.input && typeof req.input === 'object' ? req.input : null;
  if (!input) return { target: req.target != null ? req.target : req.detail || '', reason: req.reason || '', rest: null };
  const key = TARGETS.find((k) => typeof input[k] === 'string' && input[k].trim());
  const { description, ...others } = input;
  if (key) delete others[key];
  const why = [...new Set([req.detail, typeof description === 'string' ? description : ''].filter(Boolean))].join('\n');
  return { target: key ? input[key] : '', reason: why, rest: Object.keys(others).length ? others : null };
}

const DENY = /^(deny|decline|reject|cancel)/i;
/** The options of a request: the ones always in view (this once, and no), and the ones under More choices. */
export function splitOptions(options = []) {
  if (options.length <= 3) return { main: options, more: [] };
  const yes = options.find((o) => !DENY.test(o.id));
  const no = options.find((o) => DENY.test(o.id) && !/always/i.test(o.id)) || options.find((o) => DENY.test(o.id));
  const main = [yes, no].filter(Boolean);
  return { main, more: options.filter((o) => !main.includes(o)) };
}

/** Every request that waits in this repository: [{ agent, sessionId, req }], the oldest first in each conversation. */
export function waitingRequests(s = getState()) {
  const out = [];
  for (const [key, c] of Object.entries(s.chats || {})) {
    if (!c || !(c.approvals || []).length) continue;
    const at = key.indexOf(':');
    const id = key.slice(at + 1);
    for (const req of c.approvals) out.push({ agent: key.slice(0, at), sessionId: id === 'new' ? null : id, req });
  }
  return out;
}

/** Show the conversation a request belongs to; on a phone over the document. */
export function openRequest({ agent, sessionId }) {
  const s = getState();
  setState({ activity: agent, lastAgent: agent, ...(s.mobile ? { mobileDrawer: true, mobilePane: 'agent', mobileSheet: null } : {}) });
  const shown = ((s.conversations || {})[CONV_KEY] || {})[agent] || null;
  if ((sessionId || null) !== shown) selectConversation(agent, null, sessionId);
}
