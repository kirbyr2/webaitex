// Voice messages for tests in the browser (update46): a microphone that gives
// what the test says, faster than it is spoken, and what the fake agents
// received of it. Each recording is a tone of its own, told apart by its pitch.
import fs from 'node:fs';
import path from 'node:path';
import { q } from './workbench.mjs';

/**
 * For newPage's init: the page's microphone. window.mic: say(hertz, seconds):
 * that much of a tone at once; end(): the system takes it away; silent: it gives nothing; deny:
 * 'NotAllowedError' or another name getUserMedia fails with; open: how many run.
 */
export const MIC = `(() => {
  const RATE = 48000; const on = new Set();
  const mic = window.mic = { deny: null, get open() { return on.size; },
    say(hz, seconds) { const n = Math.round(RATE * seconds); for (let at = 0; at < n; at += 24000) { const b = new Float32Array(Math.min(24000, n - at)); for (let i = 0; i < b.length; i += 1) b[i] = 0.3 * Math.sin(2 * Math.PI * hz * (at + i) / RATE); for (const c of on) c.port.onmessage?.({ data: b }); } },
    silent: false, // true: nothing comes any more
    end() { for (const c of [...on]) c.track.onended?.(); } };
  setInterval(() => { if (!mic.silent) for (const c of on) c.port.onmessage?.({ data: new Float32Array(16) }); }, 300); // (a quiet room: next to nothing of its length)
  new MutationObserver((ms) => { for (const { target: e } of ms) if (e.classList?.contains('recording')) for (const c of e.classList) (e.was ||= new Set()).add(c); }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] });
  let track = null;
  navigator.mediaDevices.getUserMedia = async () => { if (mic.deny) throw new DOMException('no', mic.deny); track = { readyState: 'live', muted: false, stop() { for (const c of [...on]) if (c.track === this) on.delete(c); } }; const t = track; return { getTracks: () => [t], getAudioTracks: () => [t] }; };
  window.AudioContext = class { sampleRate = RATE; state = 'running'; destination = {}; audioWorklet = { addModule: async () => {} }; async resume() {} async close() {} createMediaStreamSource() { return { connect() {} }; } };
  window.AudioWorkletNode = class { port = {}; track = track; constructor() { on.add(this); } connect() {} };
})()`;

/** What is said now, once the microphone runs. */
export async function say(page, hz, seconds = 2) {
  await page.waitFor('window.mic.open > 0');
  await page.eval(`window.mic.say(${hz}, ${seconds})`);
}
/** Record an attachment with a place's microphone button. */
export async function record(page, scope, hz, seconds = 2) {
  await page.click(`${scope} [data-action=record]`);
  await say(page, hz, seconds);
  await page.waitFor(`!!document.querySelector('.rec-strip .rec-time')`);
  await new Promise((r) => setTimeout(r, 450)); // (a second click within 0.4 s is a double click)
  await page.click(`${scope} [data-action=record]`);
  await page.waitFor(`!document.querySelector('.rec-strip')`);
}

/** A WAV's pitch and length, as [hertz rounded to 50, seconds to 0.1]; null: no WAV as WebAiTeX makes it. */
export function heard(wav) {
  const b = Buffer.from(wav);
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE' || b.readUInt32LE(24) !== 16000 || b.readUInt16LE(22) !== 1 || b.readUInt16LE(34) !== 16 || b.readUInt32LE(40) !== b.length - 44) return null;
  const n = (b.length - 44) / 2;
  let ups = 0;
  for (let i = 1; i < n; i += 1) if (b.readInt16LE(44 + 2 * i) >= 0 && b.readInt16LE(42 + 2 * i) < 0) ups += 1;
  return [Math.round((ups / (n / 16000)) / 50) * 50, Math.round(n / 1600) / 10];
}
const files = (d, end) => { try { return fs.readdirSync(d, { recursive: true }).map(String).filter((f) => f.endsWith(end)).map((f) => path.join(d, f)); } catch { return []; } };
/** A file the fake agent may be writing this moment. */
function json(f) { for (let i = 0; ; i += 1) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (i > 20) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); } } }
const shown = (parts) => parts.map((p) => (/^data:image|^image/.test(p.kind) ? 'image' : heard(Buffer.from(p.data, 'base64'))?.[0] ?? 'broken'));
/**
 * What a fake agent was asked, in order: [{ id (its conversation), text,
 * parts: the pitch of each recording and 'image' for each image, in order }].
 * From Codex's own records, which keep what was sent; Antigravity's
 * (FAKE_AGY_LOG in agy.log), which keep no recording, from what it read.
 */
export function asked(wb, agent) {
  if (agent === 'codex') {
    return files(path.join(wb.tmp, 'codex'), '.json').filter((f) => /thread-/.test(f)).flatMap((f) => { const s = json(f); return (s.turns || []).map((t) => ({ id: s.id, c: t.items.find((i) => i.type === 'userMessage').content })); })
      .map(({ id, c }) => ({ id, text: c.filter((x) => x.type === 'text').map((x) => x.text).join('\n'), parts: shown(c.filter((x) => x.url).map((x) => ({ kind: x.url, data: x.url.split(',')[1] }))) }));
  }
  let lines; try { lines = fs.readFileSync(path.join(wb.tmp, 'agy.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; }
  return lines.flatMap((l) => { try { return [JSON.parse(l.in)]; } catch { return []; } }).filter((m) => m.method === 'session/prompt').map(({ params: p }) => ({ id: p.sessionId, text: p.prompt.filter((b) => b.type === 'text').map((b) => b.text).join('\n'), parts: shown(p.prompt.filter((b) => b.type !== 'text').map((b) => ({ kind: b.mimeType, data: b.data }))) }));
}

/** The recordings kept on the device (recstore.js), by name. */
export const onDevice = (page) => page.eval(`(async () => {
  if (!(await indexedDB.databases()).some((d) => d.name === 'webaitex-recordings')) return [];
  const db = await new Promise((r, j) => { const o = indexedDB.open('webaitex-recordings'); o.onsuccess = () => r(o.result); o.onerror = () => j(o.error); });
  const all = await new Promise((r) => { const g = db.transaction('recordings').objectStore('recordings').getAll(); g.onsuccess = () => r(g.result); });
  db.close();
  return all.map((x) => x.name);
})()`);
/** What a place shows of its recordings and images, in order: 'image', or a recording's length with its state if it isn't done. */
export const attached = (page, scope) => page.eval(`[...document.querySelectorAll(${q(`${scope} .attach-chip`)})].map((c) => c.classList.contains('audio') ? c.querySelector('.rec-length')?.textContent.split(' / ').at(-1) + (c.dataset.phase ? ' ' + c.dataset.phase : '') : 'image')`);
