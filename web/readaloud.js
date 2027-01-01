// Reading a reply aloud with the device's own voice (update46): one at a time,
// piece by piece, until it is done, Stop is clicked, a recording begins or is
// played, or another conversation or repository shows. Scrolling and changing
// documents leave it alone. What is read and by which voice: speech.js.
//
// State: reading: { agent, conversation, id, text } or null: the reply that is
// read; voicesVersion: goes up when the device names its voices.
import { getState, setState, subscribe } from './store.js';
import { t } from './i18n.js';
import { chatKey, shownConversation, toast } from './actions.js';
import { stopPlaying } from './player.js';
import { AGENT_IDS } from '../shared/activity.js';
import { languageOf, pieces, readText, voiceFor } from './speech.js';

const synth = typeof window !== 'undefined' && window.speechSynthesis && window.SpeechSynthesisUtterance ? window.speechSynthesis : null;
let voices = [];
const look = () => { try { voices = [...synth.getVoices()]; } catch { voices = []; } };
// One page reads at a time, also among the tabs of a browser: in some the second would otherwise wait for the first to end.
let others = null;
if (synth) {
  look();
  synth.addEventListener?.('voiceschanged', () => { look(); setState((s) => ({ voicesVersion: (s.voicesVersion || 0) + 1 })); });
  window.addEventListener('pagehide', () => stopReading());
  if (window.BroadcastChannel) { others = new BroadcastChannel('webaitex-reading'); others.onmessage = () => stopReading(); }
}

const languages = new Map(); // a reply's text → its language
/** The device's voice for a reply, or null: then it can't be read here. */
export function voiceOf(text) {
  if (!synth) return null;
  if (!voices.length) look(); // (not every browser says when it knows them)
  if (!voices.length) return null;
  if (!languages.has(text)) { if (languages.size > 500) languages.clear(); languages.set(text, languageOf(text)); }
  return voiceFor(voices, languages.get(text), navigator.languages || []);
}

let now = null; // { rest: the pieces still to come, utterance, unwatch, gone: a timer }
const textOf = (m) => m.items.filter((it) => it.kind === 'assistant').map((it) => it.text).join('\n\n');

/** Is this the reply being read? */
export const isRead = (agent, conversation, msg, s = getState()) => !!s.reading && s.reading.agent === agent && s.reading.conversation === conversation && s.reading.id === msg.id;

/** Read a reply aloud: text is its Markdown, elements are where it is shown. */
export function startReading({ agent, conversation, msg, text, elements }) {
  const voice = voiceOf(text);
  stopReading();
  if (!voice) return;
  stopPlaying();
  const rest = pieces(readText(elements), languages.get(text));
  if (!rest.length) return;
  others?.postMessage('reading');
  const mine = { rest, voice, utterance: null, spoken: false, again: false, repo: getState().repo, seq: msg.seq, chat: null, gone: 0 };
  now = mine;
  setState({ reading: { agent, conversation, id: msg.id, text } });
  mine.unwatch = subscribe(() => watch(mine));
  next(mine);
}
function next(mine) {
  if (now !== mine) return;
  if (!mine.rest.length) { stopReading(); return; }
  const text = mine.rest.shift();
  const u = new window.SpeechSynthesisUtterance(text);
  u.voice = mine.voice;
  u.lang = mine.voice.lang.replace(/_/g, '-');
  u.onend = () => { mine.spoken = true; if (mine.utterance === u) next(mine); };
  u.onerror = (e) => {
    if (now !== mine || mine.utterance !== u) return; // (stopped)
    // Another tab that stops reading for this one can silence both.
    if (['interrupted', 'canceled'].includes(e.error) && !mine.spoken && !mine.again) { mine.again = true; mine.rest.unshift(text); next(mine); return; }
    stopReading();
    if (!mine.spoken) toast(t('This device could not read the reply aloud.'), 'warn');
  };
  mine.utterance = u; // (kept: browsers forget one nobody holds, and its end is never reported)
  synth.speak(u);
}

/** Nothing is read any more. */
export function stopReading() {
  const was = now;
  if (!was) return;
  now = null;
  was.unwatch?.();
  clearTimeout(was.gone);
  synth.cancel();
  setState({ reading: null });
}

/** After every change of the state: is the reply's conversation still the one shown, and the reply in it? */
function watch(mine) {
  const s = getState();
  const r = s.reading;
  if (now !== mine || !r) return;
  if (!s.repo || s.repo.path !== mine.repo?.path || shownConversation(r.agent, s) !== r.conversation || (AGENT_IDS.includes(s.activity) && s.activity !== r.agent)) { stopReading(); return; }
  const chat = s.chats[chatKey(r.agent, r.conversation)];
  if (chat === mine.chat) return;
  mine.chat = chat;
  clearTimeout(mine.gone);
  if (!here(mine, r, chat)) mine.gone = setTimeout(() => { if (now === mine && !here(mine, getState().reading, mine.chat)) stopReading(); }, 1000); // (rewound: its Stop is gone too)
}
/** A reply gets another id once it comes from the agent's history; one that scrolling unloaded is still there. */
function here(mine, r, chat) {
  const list = chat?.messages || [];
  const same = list.find((m) => m.id === r.id) || list.findLast((m) => m.role !== 'user' && m.items && textOf(m) === r.text && (mine.seq == null || m.seq == null || m.seq === mine.seq));
  if (same) {
    mine.seq = same.seq ?? mine.seq;
    if (same.id !== r.id) setState({ reading: { ...r, id: same.id } });
    return true;
  }
  return !chat || !chat.loaded || chat.start == null || (mine.seq != null && (mine.seq < chat.start || (chat.bottomCollapsed && mine.seq >= chat.end)));
}
