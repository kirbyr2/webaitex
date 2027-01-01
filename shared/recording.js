// Voice messages (update46): what a recording is, shared by the browser, the
// server and the desktop app. A recording is made into WAV on the device that
// records it (mono, 16 kHz, 16 bits: half a minute is about 1 MB) and goes to
// the agent as it is, like an image: an attachment of a draft or a Note of the
// type 'audio', with its length in seconds.

export const RATE = 16000;
export const AUDIO_MIME = 'audio/wav';
/** One recording lasts at most this long; then it ends by itself. */
export const MAX_SECONDS = 300;
const HEADER = 44;

/** What a conversation is called, and its entry in the navigation rail, when its message holds no text but a recording. */
export const VOICE_TITLE = 'Voice message';

/** Why a message with a recording isn't sent, as the server says it. */
export const CANT_LISTEN = 'This model can’t listen to recordings. Choose one that can, or delete the recording.';

/** Whether an element, or a part of a message, is attached to it: an image or a recording. */
export const isAttachment = (type) => type === 'image' || type === 'audio';
/** Whether a message holds a recording: as the chat shows it, or as the running turn has it (voice). */
export const isSpoken = (m) => !!m && (!!m.voice || [...(m.images || []), ...(m.parts || [])].some((x) => x && x.type === 'audio'));

const two = (n) => String(n).padStart(2, '0');
/** A recording's file name: the date and time it was started. */
export const recordingName = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}.wav`;

/** A length as it is shown: 0:07, 4:59. */
export const lengthText = (seconds) => { const s = Math.max(0, Math.round(seconds || 0)); return `${Math.floor(s / 60)}:${two(s % 60)}`; };

/** A recording as a draft's element. pending: it isn't on the server yet. */
export const recordingElement = (name, { sha = null, seconds = 0, pending = false } = {}) => ({ type: 'audio', name: name || recordingName(), mime: AUDIO_MIME, ext: 'wav', seconds, ...(sha ? { sha } : {}), ...(pending ? { pending: true } : {}) });

/** The header of a WAV file with `bytes` of samples. */
function wavHeader(bytes) {
  const b = new DataView(new ArrayBuffer(HEADER));
  const text = (at, s) => { for (let i = 0; i < s.length; i += 1) b.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); b.setUint32(4, 36 + bytes, true); text(8, 'WAVE');
  text(12, 'fmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, RATE, true); b.setUint32(28, RATE * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true);
  text(36, 'data'); b.setUint32(40, bytes, true);
  return new Uint8Array(b.buffer);
}

/** The parts of a WAV file of these samples (Int16Array each), for a Blob. */
export const wavParts = (chunks) => [wavHeader(chunks.reduce((n, c) => n + c.byteLength, 0)), ...chunks];

/** The samples in a WAV file made here (an ArrayBuffer). */
export const samplesIn = (file) => new Int16Array(file, HEADER);

/** How long a WAV file plays, in seconds, from its bytes (a Uint8Array with at least its header; size: the whole file's); null when it is none. */
export function wavSeconds(bytes, size = bytes.byteLength) {
  const b = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at) => (at + 4 <= b.byteLength ? String.fromCharCode(b.getUint8(at), b.getUint8(at + 1), b.getUint8(at + 2), b.getUint8(at + 3)) : '');
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  let rate = 0; // bytes per second
  for (let at = 12; at + 8 <= b.byteLength;) {
    const n = b.getUint32(at + 4, true);
    if (tag(at) === 'fmt ' && at + 20 <= b.byteLength) rate = b.getUint32(at + 16, true);
    if (tag(at) === 'data') return rate ? Math.min(n, size - at - 8) / rate : null;
    at += 8 + n + (n % 2);
  }
  return null;
}

/**
 * Turns what a microphone gives (Float32Array blocks at its own rate) into
 * samples at RATE, block by block: a windowed-sinc low pass, so nothing above
 * 8 kHz folds back into the voice.
 */
export class Resampler {
  constructor(rate) {
    this.step = rate / RATE;
    const low = Math.max(1, this.step);
    this.cut = 0.92 / low; // in halves of the microphone's rate
    this.half = Math.ceil(12 * low);
    this.held = new Float32Array(this.half); // what came before, for the next samples' windows
    this.at = this.half; // where the next sample lies in `held` + what comes
    this.kernels = new Map();
  }

  /** The filter for a sample this far (0 to 1) behind a sample of the microphone's. */
  kernel(frac) {
    const key = Math.round(frac * 512);
    let k = this.kernels.get(key);
    if (k) return k;
    k = new Float32Array(2 * this.half + 1);
    let sum = 0;
    for (let i = -this.half; i <= this.half; i += 1) {
      const x = i - key / 512;
      const w = Math.abs(x) >= this.half ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * x) / this.half);
      const v = (x === 0 ? 1 : Math.sin(Math.PI * this.cut * x) / (Math.PI * this.cut * x)) * w;
      k[i + this.half] = v;
      sum += v;
    }
    for (let i = 0; i < k.length; i += 1) k[i] /= sum;
    this.kernels.set(key, k);
    return k;
  }

  /** The samples (Int16Array) that are ready after this block. */
  push(block) {
    const all = new Float32Array(this.held.length + block.length);
    all.set(this.held);
    all.set(block, this.held.length);
    const out = [];
    let { at } = this;
    for (; Math.floor(at) + this.half < all.length; at += this.step) {
      const i = Math.floor(at);
      const k = this.kernel(at - i);
      let v = 0;
      for (let j = 0; j < k.length; j += 1) v += k[j] * all[i - this.half + j];
      out.push(Math.max(-32768, Math.min(32767, Math.round(v * 32767))));
    }
    const from = Math.max(0, Math.floor(at) - this.half);
    this.held = all.slice(from);
    this.at = at - from;
    return Int16Array.from(out);
  }

  /** The last samples: what still lies in the window. */
  end() { return this.push(new Float32Array(this.half)); }
}
