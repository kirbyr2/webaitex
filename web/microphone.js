// The microphone (update46), as blocks of samples: the browser's, which pages
// get only over HTTPS or from this computer's own address, or in the desktop
// app the app's own, which works for every server added there.
import { desktop } from './desktop.js';

const appMicrophone = desktop && typeof desktop.openMicrophone === 'function' ? desktop : null;
/** Whether recording can work at this address at all. */
export const canRecordHere = () => !!appMicrophone || (!!window.isSecureContext && !!navigator.mediaDevices?.getUserMedia);

const MUTED_MS = 1500; // (some devices begin muted for a moment)
const failed = (code) => Object.assign(new Error(code), { code });
/** 'denied' | 'none' | 'busy': why the microphone can't be used. */
const codeOf = (e) => ({ NotAllowedError: 'denied', SecurityError: 'denied', NotFoundError: 'none', OverconstrainedError: 'none' }[e && e.name] || 'busy');

/**
 * Start it. onBlock(Float32Array, rate): what it hears; onEnd(): it ended by
 * itself (a call, another app, unplugged). Resolves to close(); rejects with
 * { code: 'denied' | 'none' | 'busy' }. To be called in a click: a browser
 * lets the sound through only then.
 */
export const openMicrophone = (on) => (appMicrophone ? openApps(on) : openBrowsers(on));

async function openApps({ onBlock, onEnd }) {
  const r = await appMicrophone.openMicrophone((m) => { if (m.ended) onEnd(); else onBlock(m.samples, m.rate); });
  if (r && r.error) throw failed(r.error);
  return () => appMicrophone.closeMicrophone(r.id);
}

async function openBrowsers({ onBlock, onEnd }) {
  const ctx = new AudioContext();
  const running = ctx.resume().catch(() => {});
  let stream;
  const close = () => {
    for (const x of stream ? stream.getTracks() : []) { x.onended = null; x.onmute = null; x.stop(); }
    ctx.onstatechange = null;
    ctx.close().catch(() => {});
  };
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    await Promise.race([running, new Promise((r) => { setTimeout(r, 1000); })]);
    const from = ctx.createMediaStreamSource(stream);
    const heard = (samples) => onBlock(samples, ctx.sampleRate);
    let to;
    try {
      await ctx.audioWorklet.addModule('/assets/recorder-worklet.js');
      to = new AudioWorkletNode(ctx, 'webaitex-recorder', { numberOfOutputs: 1, outputChannelCount: [1] });
      to.port.onmessage = (e) => heard(e.data);
    } catch {
      // (Its file couldn't be loaded, offline for example.)
      to = ctx.createScriptProcessor(4096, 1, 1);
      to.onaudioprocess = (e) => heard(e.inputBuffer.getChannelData(0).slice());
    }
    from.connect(to);
    to.connect(ctx.destination); // (silent; a node that leads nowhere doesn't run)
  } catch (e) { close(); throw failed(codeOf(e)); }
  const [track] = stream.getAudioTracks();
  track.onended = onEnd;
  track.onmute = () => setTimeout(() => { if (track.muted && track.readyState === 'live') onEnd(); }, MUTED_MS);
  ctx.onstatechange = () => { if (ctx.state === 'interrupted' || ctx.state === 'suspended') onEnd(); };
  return close;
}
