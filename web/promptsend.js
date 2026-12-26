// Enter in a Note popup's question field (update24) does what Enter does in
// the prompt box on the left: it submits the whole draft there (this Note, the
// other Notes, the general question and the attachments) once, as Send or, while
// the agent works, Queue. The agent panel registers its own Enter here.
import { openNoteAgent, sendDraft, activeTab, activeDraftId, isDraftEmpty, uploadsBlockSend } from './actions.js';
import { getState, setState } from './store.js';

const senders = new Map(); // agent → onSend of its mounted prompt box

/** The agent panel's prompt box: its Enter. Returns the unregister function. */
export function registerPromptSend(agent, onSend) {
  senders.set(agent, onSend);
  return () => { if (senders.get(agent) === onSend) senders.delete(agent); };
}

/**
 * Submit the draft of the prompt box on the left, as its Enter would. Without
 * an agent panel open, the Notes' agent panel opens first.
 */
export function sendFromPromptBox() {
  if (getState().mobile && !getState().mobileDrawer) return sendFromPhone();
  const agent = openNoteAgent();
  if (!agent) return false;
  const run = (left) => {
    const send = senders.get(agent);
    if (send) { send(); return; }
    if (left > 0) setTimeout(() => run(left - 1), 50);
  };
  run(20);
  return true;
}

/**
 * From a document on a phone (update38 §10): the document stays while the
 * message is on its way; once the server has it, its conversation opens (with
 * the images it still uploads). Not sent, the Note is open again with its text
 * and says so.
 */
function sendFromPhone() {
  const s = getState();
  if (isDraftEmpty(activeDraftId(s), s) || uploadsBlockSend()) return false; // (empty: pressed twice)
  const agent = openNoteAgent();
  if (!agent) return false;
  const noteId = s.popupNoteId;
  const tabId = s.activeTabId;
  setState({ phoneSending: { agent }, phoneSendFailed: null });
  sendDraft({ agent, tab: activeTab() }).then((ok) => {
    const now = getState();
    setState({ phoneSending: null });
    if (now.activeTabId !== tabId) return;
    if (ok) setState({ activity: agent, lastAgent: agent, mobilePane: 'agent', mobileDrawer: true });
    else if (noteId) setState({ activeNoteId: noteId, popupNoteId: noteId, phoneSendFailed: noteId });
  });
  return true;
}
