// Enter in a Note popup's question field (update24) does what Enter does in
// the prompt box on the left: it submits the whole draft there (this Note, the
// other Notes, the general question and the attachments) once, as Send or, while
// the agent works, Queue. The agent panel registers its own Enter here.
import { openNoteAgent } from './actions.js';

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
