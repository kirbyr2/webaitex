// What the device makes of a recording (update46): mono at 16 kHz as WAV, its
// length, its name.
import './fixtures/pageaddress.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Resampler, RATE, lengthText, recordingElement, recordingName, wavParts, wavSeconds } from '../shared/recording.js';

const tone = (hz, rate, seconds) => Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate));
const through = (signal, rate, block) => {
  const r = new Resampler(rate);
  const out = [];
  for (let i = 0; i < signal.length; i += block) out.push(...r.push(signal.subarray(i, i + block)));
  out.push(...r.end());
  return Int16Array.from(out);
};
const rms = (x) => Math.sqrt(x.reduce((n, v) => n + v * v, 0) / x.length) / 32767;
/** How much of a sound at hz is in the samples, 0 to 1. */
const share = (x, hz) => { let a = 0; let b = 0; x.forEach((v, i) => { a += v * Math.cos((2 * Math.PI * hz * i) / RATE); b += v * Math.sin((2 * Math.PI * hz * i) / RATE); }); return (2 * Math.hypot(a, b)) / x.length / 32767; };

test('from any microphone rate to 16 kHz: length, pitch and loudness stay, nothing above 8 kHz folds back, the blocks don\'t matter', () => {
  for (const rate of [48000, 44100, 96000, 32000, 16000, 8000]) {
    const out = through(tone(1000, rate, 1), rate, 128);
    assert.ok(Math.abs(out.length - RATE) <= 2, `${rate}: ${out.length} samples`);
    const mid = out.subarray(1000, 15000);
    assert.ok(Math.abs(share(mid, 1000) - 0.5) < 0.01, `${rate}: ${share(mid, 1000)}`);
    assert.ok(Math.abs(rms(mid) - 0.5 / Math.SQRT2) < 0.01);
  }
  for (const rate of [48000, 44100]) assert.ok(rms(through(tone(11000, rate, 0.5), rate, 128).subarray(500, 7000)) < 0.002, 'too high a sound is silent');
  const whole = through(tone(700, 44100, 0.5), 44100, 1e9);
  assert.deepEqual([...through(tone(700, 44100, 0.5), 44100, 333).subarray(0, 7990)], [...whole.subarray(0, 7990)]);
});

test('a WAV file and its length; names and lengths as they are shown', async () => {
  const bytes = new Uint8Array(await new Blob(wavParts([new Int16Array(RATE), new Int16Array(RATE / 2)])).arrayBuffer());
  assert.equal(bytes.length, 44 + 3 * RATE);
  assert.equal(Buffer.from(bytes.subarray(0, 4)).toString(), 'RIFF');
  assert.equal(wavSeconds(bytes), 1.5);
  assert.equal(wavSeconds(bytes.subarray(0, 64), bytes.length), 1.5, 'its beginning is enough');
  assert.equal(wavSeconds(new Uint8Array(100)), null);
  assert.equal(recordingName(new Date(2027, 0, 2, 9, 5, 7)), '2027-01-02 09.05.07.wav');
  assert.deepEqual([0.4, 7, 59.6, 299.9, 300].map(lengthText), ['0:00', '0:07', '1:00', '5:00', '5:00']);
  assert.deepEqual(recordingElement('a.wav', { seconds: 3, pending: true }), { type: 'audio', name: 'a.wav', mime: 'audio/wav', ext: 'wav', seconds: 3, pending: true });
});
