// The shortcut of the microphone for attachments (update46): it ends the
// recording that runs, or starts one for the Note whose question field has the
// focus or whose popup is open, else for the Prompt.
import { getState } from './store.js';
import { t } from './i18n.js';
import { activeDraftId, agentHears, findNote, noteRecipient, toast } from './actions.js';
import { AGENT_IDS } from '../shared/activity.js';
import { finishRecording, startRecording } from './recorder.js';
import { deafText } from './sendstate.js';

export function recordShortcut() {
  const s = getState();
  if (!s.repo) return;
  if (s.recording) { finishRecording(); return; }
  const focus = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.noteQuestion : null;
  const noteId = [focus, s.popupNoteId].find((id) => id && findNote(id)) || null;
  const agent = noteId || !AGENT_IDS.includes(s.activity) ? noteRecipient(s) : s.activity;
  if (!agent || agentHears(agent) !== true) { toast(deafText(agent), 'info', 7000); return; }
  startRecording(noteId ? { noteId } : { draftId: activeDraftId() });
}
