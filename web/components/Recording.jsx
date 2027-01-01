// Voice messages on the page (update46): the microphone buttons, the strip
// above the field while one is recorded, the small mark when that strip is out
// of sight, and a recording that can be played (in a draft, in the queue, in
// the chat). Recording itself is recorder.js, playing player.js.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { getState, setState, useStore } from '../store.js';
import { activeDraftId, agentHears, draftUnheard, noteRecipient, ownerOf, downloadUrl } from '../actions.js';
import { selectDraft } from '../drafts.js';
import { keyBinding, keyLabel } from '../prefs.js';
import { sendFromPromptBox } from '../promptsend.js';
import { typingIn } from '../typefocus.js';
import { discardRecording, finishRecording, recordingIn, recordingNow, recordingOf, toggleRecording } from '../recorder.js';
import { playingOf, playRecording, recordingFile, stopPlaying } from '../player.js';
import { localCopy } from '../pictures.js';
import { shareable, sharesImages } from '../saveimage.js';
import { deafText } from '../sendstate.js';
import { AGENT_IDS } from '../../shared/activity.js';
import { lengthText } from '../../shared/recording.js';
import { IconCheck, IconDownload, IconMicrophone, IconPause, IconPlay, IconTrash } from './icons.jsx';

/** The time and the level of the running recording, drawn without going through the page's state. */
function useRecordingNow(draw) {
  useLayoutEffect(() => {
    let frame = 0;
    let last = 0;
    const step = (now) => { frame = requestAnimationFrame(step); if (now - last > 60) { last = now; draw(recordingNow()); } };
    draw(recordingNow());
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, []);
}
const Time = () => {
  const ref = useRef();
  useRecordingNow(({ seconds }) => { const s = lengthText(Math.floor(seconds)); if (ref.current.textContent !== s) ref.current.textContent = s; });
  return <span class="rec-time" role="timer" ref={ref} />;
};
function Level() {
  const ref = useRef();
  useRecordingNow(({ level }) => { ref.current.style.transform = `scaleX(${Math.max(0.02, level).toFixed(3)})`; });
  return <span class="rec-level" aria-hidden="true"><span ref={ref} /></span>;
}

/** While a recording runs in this draft or Note (owner): its time, its level, Delete and, for an attachment, Done. */
export function RecordingStrip({ owner }) {
  const r = useStore((s) => (recordingOf(owner, s) ? s.recording : null));
  if (!r) return null;
  const stop = (e) => e.stopPropagation();
  return (
    <div class="rec-strip" data-recording={r.id} role="group" aria-label={t('Recording')} onPointerDown={stop} onClick={stop}>
      <span class={`rec-dot ${r.state}`} aria-hidden="true" />
      {r.state === 'starting' ? <span class="muted small">{t('Starting the microphone…')}</span> : <><Time /><Level /></>}
      <button type="button" class="btn small" data-action="delete-recording" onMouseDown={(e) => e.preventDefault()} onClick={() => discardRecording()}><IconTrash size={13} /> {t('Delete')}</button>
      {!r.whole && <button type="button" class="btn small" data-action="finish-recording" onMouseDown={(e) => e.preventDefault()} onClick={() => finishRecording()}><IconCheck size={13} /> {t('Done')}</button>}
    </div>
  );
}

/** The agent a message from here goes to: the open panel's, for a Note the one its Send goes to. */
const agentHere = (s, noteId) => (noteId || !AGENT_IDS.includes(s.activity) ? noteRecipient(s) : s.activity);

/**
 * The microphone for attachments: one click starts, another ends. Only where
 * the model can listen; it stays while a recording of its own runs.
 */
export function MicButton({ owner, agent = null, className = '', size = 17 }) {
  const noteId = owner().noteId || null;
  const on = useStore((s) => recordingOf(owner(), s));
  const hears = useStore((s) => { const a = agent || agentHere(s, noteId); return !!a && agentHears(a, undefined, s) === true; });
  const key = useStore((s) => (s.mobile ? null : keyBinding('recordVoice', s)));
  if (!on && !hears) return null;
  const label = on ? t('End the recording') : t('Record a voice message');
  return (
    <button type="button" class={`mic-btn ${className}${on ? ' on' : ''}`} data-action="record" aria-pressed={on} aria-label={label} title={key ? `${label} (${keyLabel(key)})` : label}
      // The field keeps the focus: Enter ends it and sends.
      onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => { e.stopPropagation(); toggleRecording(owner()); }}><IconMicrophone size={size} /></button>
  );
}

/** Why a draft with a recording can't be sent: the model can't listen. */
export function DeafNotice({ agent = null, noteId = null }) {
  const to = useStore((s) => { const a = agent || agentHere(s, noteId); return draftUnheard(a, noteId ? (ownerOf(noteId, s) || {}).draftId : activeDraftId(s), s) ? a : null; });
  return to ? <div class="file-banner warn small deaf-notice" role="status">{deafText(to)}</div> : null;
}

/** Back to where it is recorded: its draft in the agent's panel, and there its Note. */
export function showRecording() {
  const s = getState();
  const r = s.recording;
  if (!r) return;
  const agent = AGENT_IDS.includes(s.activity) ? s.activity : AGENT_IDS.includes(s.lastAgent) ? s.lastAgent : noteRecipient(s) || 'codex';
  const { noteId } = r.owner;
  const draftId = noteId ? (ownerOf(noteId, s) || {}).draftId : r.owner.draftId;
  if (draftId) selectDraft(draftId);
  setState({ activity: agent, lastAgent: agent, ...(s.sidebarAutoHide ? { sidebarPeek: true } : {}), ...(s.mobile ? { mobilePane: 'agent', mobileDrawer: true } : {}), ...(noteId ? { activeNoteId: noteId, focusCardId: noteId } : {}) });
  if (!noteId) setTimeout(() => document.querySelector('.agent-panel .rec-strip')?.scrollIntoView({ block: 'nearest' }), 0);
}

/** Whether a strip can be seen now: on the screen, and not under something else. */
function stripInSight() {
  for (const el of document.querySelectorAll('.rec-strip')) {
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height) continue;
    const at = document.elementFromPoint(b.left + Math.min(16, b.width / 2), b.top + b.height / 2);
    if (at && el.contains(at)) return true;
  }
  return false;
}
const LOOK_MS = 250;
/** While a recording runs and its strip is out of sight: a small mark with the time; a tap leads back. */
export function RecordingMark() {
  const id = useStore((s) => (s.recording ? s.recording.id : null));
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (!id) return undefined;
    setAway(false);
    let missed = 0; // (a menu that opens over it for a moment is no reason)
    const timer = setInterval(() => { missed = stripInSight() ? 0 : missed + 1; setAway(missed > 1); }, LOOK_MS);
    return () => clearInterval(timer);
  }, [id]);
  // Enter ends it and sends, also while reading: with the focus in no field and on no button.
  useEffect(() => {
    if (!id) return undefined;
    const key = (e) => {
      if (e.key !== 'Enter' || e.defaultPrevented || e.repeat || e.isComposing || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
      const el = document.activeElement;
      if (typingIn(el) || (el && el.closest('button, a, select, summary, [role=button], [role=menu], [role=dialog], [role=treeitem], [role=option], [role=tab]')) || !recordingIn(activeDraftId())) return;
      e.preventDefault();
      sendFromPromptBox();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [id]);
  if (!id || !away) return null;
  return (
    <button type="button" class="rec-mark" data-action="show-recording" aria-label={t('Recording: show where')} title={t('Recording: show where')} onMouseDown={(e) => e.preventDefault()} onClick={showRecording}>
      <span class="rec-dot on" aria-hidden="true" /><Time />
    </button>
  );
}

/** Download as a WAV file; on an iPhone or iPad the share sheet, as for images. */
function SaveRecording({ rec }) {
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    try {
      const { url } = await recordingFile(rec);
      const file = sharesImages() ? await shareable(url, rec.name) : null;
      if (file) { try { await navigator.share({ files: [file] }); return; } catch (err) { if (err.name === 'AbortError') return; } }
      downloadUrl(url, rec.name);
    } catch { playRecording(rec); } finally { setBusy(false); } // (playing says why it isn't there)
  };
  return <button type="button" class="rec-save" data-action="download-recording" disabled={busy} title={t('Download')} aria-label={t('Download')} onClick={save}><IconDownload size={14} /></button>;
}

/**
 * A recording: Play and Pause, how far it is (a click or the arrow keys go to
 * a place), its length, Download. rec: { id, sha, url, name, seconds,
 * unavailable: its conversation no longer has it, waits: it is still on
 * another device }.
 */
export function Recording({ rec, save = true }) {
  const now = useStore((s) => playingOf(rec, s));
  useStore((s) => s.pictures);
  const state = now ? now.state : null;
  if (rec.unavailable || state === 'gone') return <span class="rec-gone small muted"><IconMicrophone size={14} /> {t('The recording is no longer kept.')}</span>;
  const length = rec.seconds || (now && now.of) || 0;
  const at = now ? Math.min(now.at || 0, length) : 0;
  const waits = rec.waits && !localCopy(rec);
  const label = state === 'playing' ? t('Pause') : t('Play');
  const go = (to) => playRecording(rec, { from: Math.max(0, Math.min(length - 0.05, to)) });
  return (
    <span class={`recording ${state || ''}`} data-recording-length={Math.round(length * 10) / 10} title={rec.name}>
      <button type="button" class="rec-play" data-action="play-recording" data-drag-ok disabled={waits} aria-label={`${label} (${lengthText(length)})`} onClick={(e) => { e.stopPropagation(); playRecording(rec); }}>
        {state === 'loading' ? <span class="spinner" /> : state === 'playing' ? <IconPause size={15} /> : <IconPlay size={15} />}
      </button>
      <span class="rec-track" role="slider" tabIndex={now ? 0 : -1} aria-label={t('Position in the recording')} aria-valuemin={0} aria-valuemax={Math.round(length)} aria-valuenow={Math.round(at)} aria-valuetext={lengthText(at)}
        onClick={(e) => { e.stopPropagation(); if (waits || !length) return; const b = e.currentTarget.getBoundingClientRect(); go(((e.clientX - b.left) / b.width) * length); }}
        onKeyDown={(e) => { const d = { ArrowLeft: -5, ArrowRight: 5 }[e.key]; if (d && now) { e.preventDefault(); e.stopPropagation(); go(at + d); } }}>
        <span class="rec-far" style={{ width: `${length ? (at / length) * 100 : 0}%` }} />
      </span>
      <span class="rec-length">{now && state !== 'loading' ? `${lengthText(Math.floor(at))} / ${lengthText(length)}` : lengthText(length)}</span>
      {state === 'failed' && <span class="rec-failed small" role="status">{t('It could not be loaded.')}</span>}
      {save && !waits && <SaveRecording rec={rec} />}
    </span>
  );
}
/** It is deleted here: it doesn't go on playing. */
export const forgetRecording = (rec) => stopPlaying(rec);
