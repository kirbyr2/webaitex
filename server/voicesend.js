// What happens to the recordings of a message that goes to an agent
// (update46): a recording can't be chosen again like an image, so its file
// stays until the agent has the message (it answers, or the turn is over) and
// is then deleted at once: the conversation's history has it. A message the
// agent didn't take (it is too long, the service refuses it) becomes a draft
// again and goes back to its queue with the reason (agentqueue.js).
//
// An agent doesn't say that it took a message; its first answer after it does.
import { buildMessage } from '../shared/message.js';
import { resolveDraft } from '../shared/draftmodel.js';
import { setConversationMeta } from './conversations.js';
import { dropRecordings, localDir, putBackDraft } from './draftstore.js';

export const hasAudio = (parts) => (parts || []).some((p) => p.type === 'audio');
const ANSWERS = ['assistant', 'reasoning', 'tool', 'plan', 'image'];

/** changed(dir, directoryOnly, store): a draft was put back. */
export function watchRecordings(agents, { changed = () => {} } = {}) {
  const given = new Map(); // task id → its messages with recordings: [{ kept, parts, paper, dir, directoryOnly, steer, taken, before }]
  const said = new Map(); // task id → the ids of what the agent has answered in it

  const take = (x) => {
    if (x.taken) return;
    x.taken = true;
    if (!x.kept) return;
    x.kept.release();
    try { dropRecordings(localDir(x.dir, x.directoryOnly), x.kept.ids, x.kept.draftId); } catch (e) { console.error('recordings', e.message); }
  };

  agents.on('event', (ev) => {
    if (!ev.task) return;
    const list = given.get(ev.task.id) || [];
    // A conversation that begins without words is called after its recording.
    for (const x of list) if (x.names && ev.sessionId) { x.names = false; setConversationMeta(ev.agent, ev.sessionId, { voice: true }); }
    const id = ev.type === 'text_delta' ? ev.itemId : ev.type === 'item' && ANSWERS.includes(ev.item.kind) ? ev.item.id : null;
    if (id == null) return;
    // (What a reply that was running already still says is no answer to a message sent into it.)
    for (const x of list) if (!x.before.has(id)) take(x);
    if (!said.has(ev.task.id)) said.set(ev.task.id, new Set());
    said.get(ev.task.id).add(id);
  });

  return {
    /** A message goes to the agent in `task`. kept: its draft (draftstore.js keepDraft), or null; steer: into a running reply. */
    give(task, { kept = null, parts, paper = null, dir, directoryOnly, steer = false }) {
      if (!hasAudio(parts)) { if (kept) kept.release(); return; }
      const words = parts.some((p) => p.type === 'text' && p.text && p.text.trim());
      given.set(task.id, [...(given.get(task.id) || []), { kept, parts, paper, dir, directoryOnly, steer, taken: false, names: !!task.fresh && !steer && !words, before: new Set(said.get(task.id)) }]);
    },
    /** The agent refused the last message given at once: its draft was never let go. */
    refused(task) {
      const list = given.get(task.id) || [];
      const x = list.pop();
      if (x && x.kept) x.kept.release();
      if (!list.length) given.delete(task.id);
    },
    /**
     * The turn is over. Returns the messages it didn't take, for the queue:
     * [{ draftId, text, images, paper, steer }]; the recordings of the others go.
     */
    ended(task, { status, limit = null, didWork = false }) {
      const list = given.get(task.id) || [];
      given.delete(task.id);
      said.delete(task.id);
      const back = [];
      for (const x of list) {
        // (A limit before any work: the message is sent again, also one the agent had begun to think about.)
        if (status !== 'failed' || (x.taken && !(limit && !didWork && !x.steer))) { take(x); continue; }
        try { back.push({ ...putBack(x), paper: x.paper, steer: x.steer }); } catch (e) { console.error('recordings', e.message); } finally { if (x.kept) x.kept.release(); }
      }
      return back;
    },
    /** A message without a saved draft that didn't reach the agent (a Retry, after the conversation was rewound): the same. */
    putBack: (x) => putBack({ kept: null, ...x }),
  };

  function putBack({ kept, parts, dir, directoryOnly }) {
    const { draftId, store } = putBackDraft(localDir(dir, directoryOnly), kept, parts);
    changed(dir, directoryOnly, store);
    const m = buildMessage(resolveDraft(store, draftId));
    const url = (id) => `/api/drafts/attachment?${new URLSearchParams({ repo: dir, directoryOnly: directoryOnly ? 'true' : '', id })}`;
    return { draftId, text: m.text || '', images: m.images.map((x) => ({ id: x.id, type: x.type, name: x.name, mime: x.mime, sha: x.sha, seconds: x.seconds, url: url(x.id) })) };
  }
}
