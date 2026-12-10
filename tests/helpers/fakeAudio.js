/**
 * Minimal Web Audio stand-in for unit tests (jsdom has no AudioContext).
 * Records node creation, connections and scheduled stops so tests can assert
 * on graph growth, voice caps and cleanup without real audio hardware.
 */

class FakeParam {
  constructor(value = 0) {
    this.value = value;
    /** @type {Array<[string, ...number[]]>} */
    this.events = [];
  }
  setValueAtTime(v, t) { this.value = v; this.events.push(['set', v, t]); return this; }
  linearRampToValueAtTime(v, t) { this.value = v; this.events.push(['linear', v, t]); return this; }
  exponentialRampToValueAtTime(v, t) { this.value = v; this.events.push(['exp', v, t]); return this; }
  setTargetAtTime(v, t, k) { this.value = v; this.events.push(['target', v, t, k]); return this; }
  cancelScheduledValues(t) { this.events.push(['cancel', t]); return this; }
}

class FakeNode {
  /** @param {FakeAudioContext} ctx @param {string} kind */
  constructor(ctx, kind) {
    this.ctx = ctx;
    this.kind = kind;
    /** @type {FakeNode[]} */
    this.outputs = [];
    this.disconnected = false;
    ctx.created.push(this);
  }
  connect(dest) { this.outputs.push(dest); this.disconnected = false; return dest; }
  disconnect() { this.outputs.length = 0; this.disconnected = true; }
}

class FakeSource extends FakeNode {
  constructor(ctx, kind) {
    super(ctx, kind);
    this.started = false;
    this.stopAt = Infinity;
    /** @type {null | (() => void)} */
    this.onended = null;
    this.frequency = new FakeParam(440);
    this.detune = new FakeParam(0);
    this.type = 'sine';
    this.buffer = null;
  }
  start() { this.started = true; this.ctx.live.add(this); }
  stop(t = this.ctx.currentTime) { this.stopAt = t; }
}

export class FakeAudioContext {
  constructor() {
    this.currentTime = 0;
    this.sampleRate = 8000;
    this.state = 'running';
    /** @type {FakeNode[]} */
    this.created = [];
    /** @type {Set<FakeSource>} */
    this.live = new Set();
    this.destination = new FakeNode(this, 'destination');
  }
  createGain() { const n = new FakeNode(this, 'gain'); n.gain = new FakeParam(1); return n; }
  createBiquadFilter() {
    const n = new FakeNode(this, 'biquad');
    n.type = 'lowpass';
    n.frequency = new FakeParam(350);
    n.Q = new FakeParam(1);
    n.gain = new FakeParam(0);
    return n;
  }
  createDelay() { const n = new FakeNode(this, 'delay'); n.delayTime = new FakeParam(0); return n; }
  createDynamicsCompressor() {
    const n = new FakeNode(this, 'compressor');
    for (const k of ['threshold', 'knee', 'ratio', 'attack', 'release']) n[k] = new FakeParam(0);
    return n;
  }
  createStereoPanner() { const n = new FakeNode(this, 'panner'); n.pan = new FakeParam(0); return n; }
  createOscillator() { return new FakeSource(this, 'oscillator'); }
  createBufferSource() { return new FakeSource(this, 'buffer-source'); }
  createBuffer(channels, length, sampleRate) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate, getChannelData: (c) => data[c] };
  }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  resume() { this.state = 'running'; return Promise.resolve(); }

  /**
   * Advance the clock and fire `onended` for every source whose stop time has passed.
   * @param {number} seconds
   */
  advance(seconds) {
    this.currentTime += seconds;
    for (const src of [...this.live]) {
      if (src.stopAt <= this.currentTime) {
        this.live.delete(src);
        if (src.onended) src.onended();
      }
    }
  }
}
