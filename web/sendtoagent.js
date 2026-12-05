// Send to Claude / Send to Codex: links to files and folders inserted into
// that agent's draft where the user was last typing (the Prompt input or a
// Note card's editor, at the cursor), else appended to the Prompt. The draft
// text changes only; nothing is sent. See agentlinks.js for the link format.
import { getState, setState } from './store.js';
import { activeDraftId, getDraft, setPromptText, updateNote, scheduleWorkspaceSave, chatKey, CONV_KEY } from './actions.js';
import { agentLinks, insertAt, appendText, insertionTarget } from './agentlinks.js';

// The last focused draft field and its selection (memory only: the text itself is saved with the draft).
let remembered = null;
const conversationOf = (agent, s = getState()) => ((s.conversations || {})[CONV_KEY] || {})[agent] || null;

function remember(el) {
  if (!(el instanceof HTMLTextAreaElement)) return;
  const kind = el.classList.contains('general-input') ? 'prompt' : el.classList.contains('note-input') ? 'note' : null;
  const panel = el.closest('.agent-panel[data-agent]');
  if (!kind || !panel) return;
  const agent = panel.dataset.agent;
  const noteEl = kind === 'note' ? el.closest('[data-note-id]') : null;
  remembered = {
    agent, kind, draftId: activeDraftId(), conversation: conversationOf(agent),
    noteId: noteEl ? noteEl.dataset.noteId : null, start: el.selectionStart, end: el.selectionEnd,
  };
}

/** Start remembering the last focused draft field (once, at start). */
export function startDraftFieldMemory() {
  document.addEventListener('focusout', (e) => remember(e.target), true);
}

/** The conversation's working directory: the chat's own, else the repository. */
function workingDirectory(agent, s = getState()) {
  const sid = conversationOf(agent, s);
  const chat = sid ? (s.chats || {})[chatKey(agent, sid)] : null;
  return (chat && chat.cwd) || s.repo.path;
}

/** Put the caret after the inserted text once the field is shown. */
function focusField(agent, target, caret) {
  let tries = 0;
  const go = () => {
    const panel = document.querySelector(`.agent-panel[data-agent="${agent}"]`);
    const el = panel && (target.kind === 'note'
      ? panel.querySelector(`[data-note-id="${CSS.escape(target.noteId)}"] textarea.note-input`)
      : panel.querySelector('textarea.general-input'));
    if (!el || !el.offsetParent) { if ((tries += 1) < 20) requestAnimationFrame(go); return; }
    el.focus();
    try { el.setSelectionRange(caret, caret); } catch { /* not a text field */ }
  };
  requestAnimationFrame(go);
}

/** Insert links to the items ([{ path, isDir }], repository-relative) into the agent's draft and show it. */
export function sendToAgent(agent, items) {
  const s = getState();
  if (!s.repo || !items.length) return;
  const text = agentLinks(items, { repo: s.repo.path, cwd: workingDirectory(agent, s) });
  const draft = getDraft(s);
  const valid = remembered && remembered.conversation === conversationOf(agent, s) ? remembered : null;
  const target = insertionTarget(valid, {
    agent, draftId: activeDraftId(s),
    noteExists: (id) => !!((draft && draft.notes) || []).find((n) => n.id === id),
  });
  let caret;
  if (target.kind === 'note') {
    const note = draft.notes.find((n) => n.id === target.noteId);
    const r = insertAt(note.comment || '', target.start, target.end, text);
    updateNote(target.noteId, { comment: r.value });
    caret = r.caret;
  } else {
    const cur = (draft && draft.text) || '';
    const r = target.kind === 'prompt' ? insertAt(cur, target.start, target.end, text) : appendText(cur, text);
    setPromptText(r.value);
    caret = r.caret;
  }
  // The next send goes after this one.
  remembered = { agent, kind: target.kind === 'note' ? 'note' : 'prompt', noteId: target.noteId || null, draftId: activeDraftId(), conversation: conversationOf(agent), start: caret, end: caret };
  setState({ activity: agent, lastAgent: agent });
  scheduleWorkspaceSave();
  focusField(agent, target.kind === 'note' ? target : { kind: 'prompt' }, caret);
}

/** For tests: the remembered field. */
export const rememberedField = () => remembered;
