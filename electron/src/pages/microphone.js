// The app's page that listens (microphone.js in shared/): it starts at once and
// sends blocks of samples until its window is closed.
'use strict';

const BLOCK = 4096; // about 12 a second
const MUTED_MS = 1500; // (some devices begin muted for a moment)

async function listen(to) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) { to.failed(e && e.name); return; }
  const ctx = new AudioContext();
  // (A script processor, not a worklet: this page does nothing else, so nothing holds it up, and a page
  // of the app's files needs no module of its own for it.)
  const node = ctx.createScriptProcessor(BLOCK, 1, 1);
  node.onaudioprocess = (e) => to.samples(e.inputBuffer.getChannelData(0).slice(), ctx.sampleRate);
  ctx.createMediaStreamSource(stream).connect(node);
  node.connect(ctx.destination); // (silent; a node that leads nowhere doesn't run)
  const [track] = stream.getAudioTracks();
  track.onended = () => to.ended();
  track.onmute = () => setTimeout(() => { if (track.muted && track.readyState === 'live') to.ended(); }, MUTED_MS);
  await ctx.resume();
}

listen(window.webaitexMicrophone).catch((e) => window.webaitexMicrophone.failed(e && e.name));
