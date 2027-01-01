// Recordings that aren't on the server yet, kept on this device (update46):
// an image can be chosen again, a recording would have to be spoken again. In
// the browser's IndexedDB: what each is, and its samples, written about every
// second while it is recorded, so a page that closes in the middle loses at
// most the last one. Deleted once it is uploaded, or when it or its draft is.
//
// A record: { id, repo, directoryOnly, owner ({ draftId } or { noteId }),
// name, at, seconds (null: it was still being recorded), saved (the server's
// drafts have had it), gone (it was deleted here) }.
import { AUDIO_MIME, RATE, wavParts } from '../shared/recording.js';

const NAME = 'webaitex-recordings';
let opening = null;
const open = () => {
  opening ||= new Promise((resolve, reject) => {
    const r = indexedDB.open(NAME, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('recordings', { keyPath: 'id' }); r.result.createObjectStore('samples'); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); opening = null; }; r.result.onclose = () => { opening = null; }; resolve(r.result); };
    r.onerror = () => reject(r.error);
  }).catch((e) => { opening = null; throw e; });
  return opening;
};

/** One transaction; work(recordings, samples) may return a request, whose result this resolves with. */
async function within(mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['recordings', 'samples'], mode);
    const r = work(tx.objectStore('recordings'), tx.objectStore('samples'));
    tx.oncomplete = () => resolve(r ? r.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('aborted'));
  });
}
const samplesOf = (id) => IDBKeyRange.bound([id, 0], [id, Infinity]);

/** A recording begins: whether this device can keep it. */
export const beginStored = (record) => within('readwrite', (all) => all.put(record)).then(() => true, () => false);
/** Its next samples (Int16Array). */
export const storeSamples = (id, n, samples) => within('readwrite', (all, parts) => { parts.put(samples.slice().buffer, [id, n]); }).then(() => true, () => false);
/** Change what is known of it; nothing when it isn't here any more. */
export const patchStored = (id, patch) => within('readwrite', (all) => { const r = all.get(id); r.onsuccess = () => { if (r.result) all.put({ ...r.result, ...patch }); }; }).catch(() => {});
export const removeStored = (id) => within('readwrite', (all, parts) => { all.delete(id); parts.delete(samplesOf(id)); }).catch(() => {});
export const storedRecordings = () => within('readonly', (all) => all.getAll()).catch(() => []);
/** The recording itself: { blob (a WAV file), seconds }, or null when nothing of it is there. */
export async function readStored(id) {
  const parts = await within('readonly', (all, samples) => samples.getAll(samplesOf(id))).catch(() => []);
  const n = parts.reduce((sum, p) => sum + p.byteLength / 2, 0);
  return n ? { blob: new Blob(wavParts(parts.map((p) => new Int16Array(p))), { type: AUDIO_MIME }), seconds: n / RATE } : null;
}
