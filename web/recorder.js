// Recording a voice message (update46): one at a time, into the draft or the
// Note it was started in, whatever is shown meanwhile. What the microphone
// gives becomes samples at 16 kHz at once and is kept on the device while it
// runs (recstore.js); ended, it is an attachment like an image, and its upload
// goes on by itself (imageuploads.js).
//
// State: recording: { id, owner ({ draftId } or { noteId }), whole (started
// with Send: the whole message), at, state: 'starting' | 'on' } or null. How
// long it is and how loud, which change all the time, are recordingNow()'s.
import { getState, setState } from './store.js';
import { t } from './i18n.js';
import { storeOf, activeDraftId, toast, ownerOf } from './actions.js';
import { addRecording } from './imageuploads.js';
import { keepHere } from './keptrecordings.js';
import { canRecordHere, openMicrophone } from './microphone.js';
import { beginStored, patchStored, removeStored, storeSamples } from './recstore.js';
import { stopPlaying } from './player.js';
import { stopReading } from './readaloud.js';
import { desktop } from './desktop.js';
import { isMac } from './prefs.js';
import { touchOnly } from './touch.js';
import { uuid } from '../shared/draftmodel.js';
import { AUDIO_MIME, MAX_SECONDS, RATE, Resampler, recordingName, wavParts } from '../shared/recording.js';

const MIN_SECONDS = 0.2; // shorter is a slip of the finger
const DOUBLE_MS = 400; // the second click of a double click
const SILENT_MS = 3000; // nothing came for this long: it was interrupted
const WATCH_MS = 500;
const STORE_EVERY = RATE; // samples

let rec = null; // the one running, with its samples

/** How long the running recording is, and how loud it is now (0 to 1). */
export const recordingNow = () => ({ seconds: rec ? rec.samples / RATE : 0, level: rec ? rec.level : 0 });

/** Whether the running recording is a draft's, its Notes' included. */
export function recordingIn(draftId, s = getState()) {
  const r = s.recording;
  if (!r) return false;
  return r.owner.draftId ? r.owner.draftId === draftId : (ownerOf(r.owner.noteId, s) || {}).draftId === draftId;
}
/** Whether it is this draft's own (not a Note's) or this Note's. */
export const recordingOf = (owner, s = getState()) => !!s.recording && (owner.noteId ? s.recording.owner.noteId === owner.noteId : s.recording.owner.draftId === owner.draftId);

/** Why there is no recording, and what helps. */
function explain(code) {
  const text = {
    address: t('Browsers record only over HTTPS or on this computer’s own address (http://localhost). Open WebAiTeX over HTTPS, or in its desktop app, where recording works for every server.'),
    denied: !desktop ? t('The microphone is blocked for this page. Allow it in the browser’s settings for this site (beside the address), and allow the browser itself to use the microphone in the system’s privacy settings.')
      : isMac ? t('WebAiTeX may not use the microphone. Allow it in System Settings → Privacy & Security → Microphone.') : t('WebAiTeX may not use the microphone. Allow it in the system’s privacy settings.'),
    none: t('No microphone was found.'),
    busy: t('The microphone could not be started. Another program may be using it.'),
  }[code];
  toast(text, 'error', 12_000);
}

/** Start one in a draft or a Note (in a click); one that runs ends in its own. whole: it is to be the whole message. */
export async function startRecording(owner, { whole = false } = {}) {
  const { repo } = getState();
  if (!repo) return false;
  if (!canRecordHere()) { explain('address'); return false; }
  finishRecording();
  stopPlaying();
  stopReading();
  const at = new Date();
  const mine = { id: uuid(), repo, name: recordingName(at), chunks: [], samples: 0, stored: 0, parts: 0, level: 0, resampler: null, close: null, heardAt: Date.now(), watch: 0, kept: null };
  rec = mine;
  const to = owner.noteId ? { noteId: owner.noteId } : { draftId: owner.draftId || activeDraftId() };
  setState({ recording: { id: mine.id, owner: to, whole, at: at.getTime(), state: 'starting' } });
  let close;
  try {
    close = await openMicrophone({ onBlock: (samples, rate) => heard(mine, samples, rate), onEnd: () => interrupted(mine) });
  } catch (e) {
    if (rec === mine) { end(); explain(e.code || 'busy'); }
    return false;
  }
  if (rec !== mine) { close(); return false; } // (ended before it began)
  mine.close = close;
  mine.heardAt = Date.now();
  mine.watch = setInterval(() => { if (Date.now() - mine.heardAt > SILENT_MS) interrupted(mine); }, WATCH_MS);
  return true;
}

/** The next block from the microphone. */
function heard(r, block, rate) {
  if (rec !== r) return;
  r.heardAt = Date.now();
  if (!r.resampler) {
    r.resampler = new Resampler(rate);
    const { owner } = getState().recording;
    r.kept = beginStored({ id: r.id, repo: r.repo.path, directoryOnly: !!r.repo.directoryOnly, owner, name: r.name, at: r.heardAt, seconds: null, saved: false, gone: false });
    setState((s) => ({ recording: { ...s.recording, state: 'on' } }));
  }
  let sum = 0;
  for (const v of block) sum += v * v;
  // (From −60 dB, a quiet room, to −10 dB, close and loud.)
  const level = Math.min(1, Math.max(0, (10 * Math.log10(sum / block.length + 1e-9) + 60) / 50));
  r.level = Math.max(level, r.level * 0.7);
  keep(r, r.resampler.push(block));
  if (r.samples >= MAX_SECONDS * RATE) finishRecording('limit');
}
function keep(r, samples) {
  const left = MAX_SECONDS * RATE - r.samples;
  const x = samples.length > left ? samples.slice(0, left) : samples;
  if (!x.length) return;
  r.chunks.push(x);
  r.samples += x.length;
  if (r.samples - r.stored >= STORE_EVERY) store(r);
}
/** What came since the last time, onto the device. */
function store(r) {
  const fresh = [];
  let n = r.samples - r.stored;
  for (let i = r.chunks.length - 1; n > 0; i -= 1) { fresh.unshift(r.chunks[i]); n -= r.chunks[i].length; }
  const all = new Int16Array(r.samples - r.stored);
  let at = 0;
  for (const c of fresh) { all.set(c, at); at += c.length; }
  r.stored = r.samples;
  r.parts += 1;
  const part = r.parts;
  r.kept = r.kept.then(async (ok) => await storeSamples(r.id, part, all) && ok);
}

const interrupted = (r) => { if (rec === r) finishRecording('interrupted'); };
function end() {
  const r = rec;
  rec = null;
  if (r) { clearInterval(r.watch); if (r.close) r.close(); }
  setState({ recording: null });
  return r;
}

/** Where it goes: its Note or draft, or the selected draft when that is no more. */
function placeOf({ owner }) {
  const st = storeOf();
  if (owner.noteId ? st.elements[owner.noteId] : st.drafts[owner.draftId]) return owner;
  return { draftId: activeDraftId() };
}

/**
 * End the running recording: it stands in its draft or Note. why: 'limit' or
 * 'interrupted' (it ended by itself, and says so). Returns its id, or null
 * (none ran, or it had only begun).
 */
export function finishRecording(why = null) {
  if (!rec) return null;
  const was = getState().recording;
  if (rec.resampler) keep(rec, rec.resampler.end());
  const r = end();
  if (r.samples < MIN_SECONDS * RATE) {
    if (r.kept) r.kept.then(() => removeStored(r.id));
    if (why) explain('busy');
    return null;
  }
  if (r.samples > r.stored) store(r);
  const seconds = r.samples / RATE;
  const owner = placeOf(was);
  addRecording({ id: r.id, owner, name: r.name, seconds, repo: r.repo, blob: new Blob(wavParts(r.chunks), { type: AUDIO_MIME }), stored: false });
  keepHere(r.id, r.repo.path, { ready: r.kept.then(async (ok) => { await patchStored(r.id, { seconds, owner }); return ok; }) });
  if (why === 'limit') toast(t('One recording lasts at most {n} minutes. It is in the draft and was not sent.', { n: MAX_SECONDS / 60 }), 'info', 9000);
  if (why === 'interrupted') toast(t('The recording was interrupted. What was recorded is in the draft and was not sent.'), 'info', 9000);
  return r.id;
}

/** Delete in the strip: nothing of it stays. */
export function discardRecording() {
  const r = end();
  if (r && r.kept) r.kept.then(() => removeStored(r.id));
}

/** The microphone for attachments, and its shortcut: start one here, or end the one that runs here. */
export function toggleRecording(owner) {
  if (!recordingOf(owner)) return startRecording(owner);
  if (!doubleClick()) finishRecording();
  return null;
}
/** The second of two quick clicks: it doesn't end what the first began. */
export const doubleClick = () => !!getState().recording && Date.now() - getState().recording.at < DOUBLE_MS;

/** Its draft goes on under another id, or is merged into another; note(id): a Note's id now. */
export function moveRecording(from, to, note = (x) => x) {
  setState((s) => {
    const o = s.recording && s.recording.owner;
    if (!o) return null;
    return { recording: { ...s.recording, owner: o.noteId ? { noteId: note(o.noteId) } : { draftId: o.draftId === from ? to : o.draftId } } };
  });
}

if (typeof document !== 'undefined') {
  // A phone or tablet whose screen is locked, or that shows another app; a computer's window in the background goes on.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && touchOnly()) finishRecording('interrupted'); });
  // The page is closed or reloaded: it stands in its draft before the drafts are saved for the last time (capture: first).
  window.addEventListener('pagehide', () => finishRecording(), true);
}
