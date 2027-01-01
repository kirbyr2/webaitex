// What the microphone gives, handed to the page in blocks (web/microphone.js).
// eslint-disable-next-line no-undef
registerProcessor('webaitex-recorder', class extends AudioWorkletProcessor {
  constructor() { super(); this.block = new Float32Array(2048); this.n = 0; }

  process(inputs) {
    const channels = inputs[0];
    if (!channels || !channels.length) return true;
    for (let i = 0; i < channels[0].length; i += 1) {
      let v = 0;
      for (const c of channels) v += c[i];
      this.block[this.n] = v / channels.length;
      this.n += 1;
      if (this.n === this.block.length) { this.port.postMessage(this.block.slice()); this.n = 0; }
    }
    return true;
  }
});
