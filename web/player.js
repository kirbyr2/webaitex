// Playing recordings (update46): one at a time. One recorded on this page
// plays from its local copy until the page is reloaded; any other is
// downloaded when Play is clicked, and not a second time before a reload.
//
// State: playing: { key (the recording's id or content), state: 'loading' |
// 'playing' | 'paused' | 'gone' (no longer kept) | 'failed', at, of } or null.
import { getState, setState } from './store.js';
import { contentOf, isCalled, knownAs, localCopy } from './pictures.js';
import { AUDIO_MIME, wavParts } from '../shared/recording.js';
import { stopReading } from './readaloud.js';

const fetched = new Map(); // content or address → Promise of { url }
let audio = null;
let want = null; // the key that is to play
let real = false; // it is in the element, not the silence before it

/** What a recording ({ id, sha, url, seconds }) is called here. */
export const playKey = (p) => contentOf(p) || p.id || p.url;
/** What is playing, if it is this recording: the state above, or null. */
export const playingOf = (p, s = getState()) => (s.playing && isCalled(p, s.playing.key) ? s.playing : null);
/** Its bytes: the local copy, or downloaded once. Rejects with { gone } when the server doesn't have it any more. */
export async function recordingFile(p) {
  const here = localCopy(p);
  if (here) return { url: here };
  const key = playKey(p);
  if (!fetched.has(key)) {
    fetched.set(key, (async () => {
      let r;
      for (const address of [p.url, p.also].filter(Boolean)) {
        r = await fetch(address, { credentials: 'same-origin' });
        if (r.ok) return { url: URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: AUDIO_MIME })) };
      }
      throw Object.assign(new Error('not loaded'), { gone: !r || r.status === 404 });
    })());
    fetched.get(key).catch(() => fetched.delete(key));
  }
  return fetched.get(key);
}

const show = (patch) => setState((s) => (s.playing && s.playing.key === want ? { playing: { ...s.playing, ...patch } } : null));
function element() {
  if (audio) return audio;
  audio = new Audio();
  const on = (name, f) => audio.addEventListener(name, () => { if (real) f(); });
  on('timeupdate', () => show({ at: audio.currentTime }));
  on('seeked', () => show({ at: audio.currentTime }));
  on('play', () => show({ state: 'playing' }));
  on('pause', () => { if (!audio.ended) show({ state: 'paused' }); });
  on('ended', () => { setState({ playing: null }); want = null; });
  return audio;
}
let silence = null;
/** iPhones let a page play only in answer to a tap: begun with nothing, the download may take its time. */
function unlock(a) {
  silence ||= URL.createObjectURL(new Blob(wavParts([new Int16Array(160)]), { type: AUDIO_MIME }));
  a.src = silence;
  a.play().catch(() => {});
}

/** Play a recording, or pause or go on with it. from: where to begin (seconds). */
export async function playRecording(p, { from = null } = {}) {
  if (p.id && p.sha) knownAs(p.id, p.sha);
  const key = playKey(p);
  const a = element();
  const now = playingOf(p);
  if (now && ['playing', 'paused'].includes(now.state)) {
    if (from != null) a.currentTime = from;
    if (now.state === 'playing' && from == null) { a.pause(); return; }
    stopReading();
    a.play().catch(() => show({ state: 'failed' }));
    return;
  }
  if (now && now.state === 'loading') return;
  stopReading();
  real = false;
  a.pause();
  want = key;
  setState({ playing: { key, state: 'loading', at: from || 0, of: p.seconds || 0 } });
  if (!localCopy(p)) unlock(a);
  try {
    const { url } = await recordingFile(p);
    if (want !== key) return;
    real = true;
    a.src = url;
    if (from) a.currentTime = from;
    await a.play();
  } catch (e) { if (want === key && !(e && e.name === 'AbortError')) show({ state: e && e.gone ? 'gone' : 'failed' }); }
}
/** Nothing plays any more (a recording begins, or what played is deleted). */
export function stopPlaying(p = null) {
  if (!want || (p && !isCalled(p, want))) return;
  want = null;
  real = false;
  audio.pause();
  setState({ playing: null });
}
