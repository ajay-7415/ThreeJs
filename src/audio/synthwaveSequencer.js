/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — 4-Track Procedural Synthwave Music Engine
 * GEMINI.md §1.2 & §5.1 Standard:
 * - 100% Procedural Web Audio API sound generator (Zero external audio files)
 * - 4 Independent Stem Tracks:
 *   Track 1: Analog 808/909 Drum Synthesizer (Pitch-swept Kick, Noise Snare, Metallic Hats)
 *   Track 2: Roland TB-303 Acid Bass Sequencer (Resonant 24dB Filter Modulation & Accents)
 *   Track 3: Polyphonic Cyber Lead Synthesizer (Multi-voice Detuned Supersaws + Delay)
 *   Track 4: Ambient Binaural Drone Pad (Sub-bass drone + Cyberpunk Shimmer Filter)
 * - 6 Multi-Pattern Cyberpunk Compositions:
 *   1. "NEO-TOKYO DRIFT" (132 BPM, D minor)
 *   2. "CYBER OVERDRIVE" (144 BPM, F minor)
 *   3. "CHRONOS EVENT HORIZON" (152 BPM, C minor)
 *   4. "CRIMSON MAGMA SKYWAY" (138 BPM, E minor)
 *   5. "SHIBUYA RAIN PROTOCOL" (128 BPM, A minor)
 *   6. "HELIOS ORBITAL RUSH" (148 BPM, G minor)
 * - Adaptive Stem Layering: Stems automatically activate and filter open based on player velocity and combat state.
 * - Voice gate: every one-shot voice asks the owning engine for a slot (shared voice cap, §5.1)
 *   and disconnects its nodes in `onended`, so the audio graph never grows.
 */

import { strike } from './envelope.js';

/**
 * @typedef {object} VoiceGate
 * @property {() => boolean} acquire  Reserve a voice; false means drop the note.
 * @property {() => void} release     Return a voice when it has finished.
 */

/** @type {VoiceGate} */
const UNLIMITED_VOICES = { acquire: () => true, release: () => {} };

export const SYNTHWAVE_TRACKS = [
  {
    id: 'neo_tokyo',
    title: 'NEO-TOKYO DRIFT',
    bpm: 132,
    rootFreq: 73.42, // D2
    scale: [73.42, 82.41, 87.31, 98.00, 110.00, 116.54, 130.81, 146.83], // D Natural Minor
    bassPattern: [0, 0, 7, 0, 3, 3, 5, 0, 0, 0, 7, 0, 4, 3, 2, 1],
    leadMelody: [7, -1, 5, -1, 3, 4, 5, -1, 7, 8, 7, 5, 3, -1, 2, 0],
    mood: 'STREET RACING',
    color: '#00ffff'
  },
  {
    id: 'cyber_overdrive',
    title: 'CYBER OVERDRIVE',
    bpm: 144,
    rootFreq: 87.31, // F2
    scale: [87.31, 98.00, 103.83, 116.54, 130.81, 138.59, 155.56, 174.61], // F Minor
    bassPattern: [0, 7, 0, 7, 3, 3, 5, 5, 0, 7, 0, 7, 6, 5, 4, 3],
    leadMelody: [7, 7, 10, 8, 7, 5, 7, -1, 8, 8, 10, 12, 10, 8, 7, 5],
    mood: 'HIGH-VELOCITY',
    color: '#ff007f'
  },
  {
    id: 'chronos_core',
    title: 'CHRONOS EVENT HORIZON',
    bpm: 152,
    rootFreq: 65.41, // C2
    scale: [65.41, 73.42, 77.78, 87.31, 98.00, 103.83, 116.54, 130.81], // C Minor
    bassPattern: [0, 0, 0, 7, 0, 0, 5, 0, 0, 0, 0, 8, 0, 0, 7, 0],
    leadMelody: [12, -1, 11, -1, 9, 8, 7, -1, 12, 14, 12, 11, 9, 8, 7, 5],
    mood: 'BOSS SHOWDOWN',
    color: '#9933ff'
  },
  {
    id: 'crimson_skyway',
    title: 'CRIMSON MAGMA SKYWAY',
    bpm: 138,
    rootFreq: 82.41, // E2
    scale: [82.41, 92.50, 98.00, 110.00, 123.47, 130.81, 146.83, 164.81], // E Minor
    bassPattern: [0, 0, 3, 5, 0, 0, 7, 5, 0, 0, 3, 5, 7, 8, 7, 5],
    leadMelody: [7, 8, 7, 5, 3, -1, 5, 7, 8, 10, 8, 7, 5, 3, 2, 0],
    mood: 'INDUSTRIAL HEAT',
    color: '#ff9900'
  },
  {
    id: 'shibuya_rain',
    title: 'SHIBUYA RAIN PROTOCOL',
    bpm: 128,
    rootFreq: 110.00, // A2
    scale: [110.00, 123.47, 130.81, 146.83, 164.81, 174.61, 196.00, 220.00], // A Minor
    bassPattern: [0, 0, 0, 0, 5, 5, 5, 5, 3, 3, 3, 3, 4, 4, 2, 2],
    leadMelody: [4, 5, 7, -1, 5, 4, 2, -1, 3, 4, 5, -1, 4, 3, 2, 0],
    mood: 'ATMOSPHERIC NEON',
    color: '#38bdf8'
  },
  {
    id: 'helios_orbital',
    title: 'HELIOS ORBITAL RUSH',
    bpm: 148,
    rootFreq: 98.00, // G2
    scale: [98.00, 110.00, 116.54, 130.81, 146.83, 155.56, 174.61, 196.00], // G Minor
    bassPattern: [0, 7, 0, 7, 0, 7, 5, 7, 0, 8, 0, 8, 7, 5, 3, 2],
    leadMelody: [7, 7, 7, 10, 8, 7, 5, -1, 10, 10, 12, 14, 12, 10, 8, 7],
    mood: 'ORBITAL VACUUM',
    color: '#facc15'
  }
];

export class SynthwaveSequencer {
  /**
   * @param {BaseAudioContext} audioContext
   * @param {AudioNode} masterMusicGain
   * @param {VoiceGate} [voiceGate]
   */
  constructor(audioContext, masterMusicGain, voiceGate = UNLIMITED_VOICES) {
    this.ctx = audioContext;
    this.outputNode = masterMusicGain;
    this.voiceGate = voiceGate;

    // Track Selection
    this.trackIndex = 0;
    this.activeTrack = SYNTHWAVE_TRACKS[0];

    // Sequencer Clock
    this.isPlaying = false;
    this.currentStep = 0;
    this.stepDuration = 0.125; // 16th notes
    this.nextStepTime = 0;
    this.timerId = null;

    // Stem Gain Channels
    this.drumGain = null;
    this.bassGain = null;
    this.leadGain = null;
    this.padGain = null;

    // Stem Filters & Delay Line
    this.bassFilter = null;
    this.leadDelay = null;
    this.leadFeedback = null;
    this.leadFilter = null;
    this.padFilter = null;

    // Pad Sustained Voices
    this.padOscs = [];

    // Adaptive Layer Intensities (0.0 to 1.0)
    this.speedRatio = 0.0;
    this.isOverdrive = false;
    this.isBossEncounter = false;

    this._initStemNodes();
  }

  _initStemNodes() {
    if (!this.ctx || !this.outputNode) return;

    // 1. Drum Stem Bus
    this.drumGain = this.ctx.createGain();
    this.drumGain.gain.setValueAtTime(0.7, this.ctx.currentTime);
    this.drumGain.connect(this.outputNode);

    // 2. TB-303 Acid Bass Stem Bus
    this.bassFilter = this.ctx.createBiquadFilter();
    this.bassFilter.type = 'lowpass';
    this.bassFilter.frequency.setValueAtTime(800, this.ctx.currentTime);
    this.bassFilter.Q.setValueAtTime(5, this.ctx.currentTime);

    this.bassGain = this.ctx.createGain();
    this.bassGain.gain.setValueAtTime(0.6, this.ctx.currentTime);
    this.bassFilter.connect(this.bassGain);
    this.bassGain.connect(this.outputNode);

    // 3. Cyber Saw Lead Stem Bus with Stereo Delay Line
    this.leadFilter = this.ctx.createBiquadFilter();
    this.leadFilter.type = 'lowpass';
    this.leadFilter.frequency.setValueAtTime(4500, this.ctx.currentTime);
    this.leadFilter.Q.setValueAtTime(2.0, this.ctx.currentTime);

    this.leadDelay = this.ctx.createDelay(1.0);
    this.leadDelay.delayTime.setValueAtTime(0.24, this.ctx.currentTime); // 3/16 delay

    this.leadFeedback = this.ctx.createGain();
    this.leadFeedback.gain.setValueAtTime(0.35, this.ctx.currentTime);
    this.leadDelay.connect(this.leadFeedback);
    this.leadFeedback.connect(this.leadDelay);

    this.leadGain = this.ctx.createGain();
    this.leadGain.gain.setValueAtTime(0.0, this.ctx.currentTime); // Fades in with speed

    this.leadFilter.connect(this.leadGain);
    this.leadFilter.connect(this.leadDelay);
    this.leadDelay.connect(this.leadGain);
    this.leadGain.connect(this.outputNode);

    // 4. Ambient Binaural Drone Pad
    this.padFilter = this.ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.setValueAtTime(1200, this.ctx.currentTime);

    this.padGain = this.ctx.createGain();
    this.padGain.gain.setValueAtTime(0.3, this.ctx.currentTime);
    this.padFilter.connect(this.padGain);
    this.padGain.connect(this.outputNode);
  }

  setTrack(index) {
    this.trackIndex = Math.max(0, Math.min(SYNTHWAVE_TRACKS.length - 1, index));
    this.activeTrack = SYNTHWAVE_TRACKS[this.trackIndex];
    this.stepDuration = 60 / (this.activeTrack.bpm * 4); // 16th note timing
    this._updatePadChords();
  }

  start() {
    if (this.isPlaying || !this.ctx) return;
    this.isPlaying = true;
    this.currentStep = 0;
    this.nextStepTime = this.ctx.currentTime + 0.05;

    this._startPadDrone();
    this._scheduleNextTick();
  }

  stop() {
    this.isPlaying = false;
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    this._stopPadDrone();
  }

  _scheduleNextTick() {
    if (!this.isPlaying) return;

    while (this.nextStepTime < this.ctx.currentTime + 0.15) {
      this._playStep(this.currentStep, this.nextStepTime);
      this.currentStep = (this.currentStep + 1) % 16;
      this.nextStepTime += this.stepDuration;
    }

    this.timerId = setTimeout(() => this._scheduleNextTick(), 35);
  }

  _playStep(step, time) {
    const track = this.activeTrack;

    // --- TRACK 1: ANALOG DRUMS (808/909 Physical Modeling) ---
    // Kick on steps 0, 4, 8, 12 (Four-on-the-floor) + optional syncopated beats
    if (step === 0 || step === 4 || step === 8 || step === 12 || (this.isOverdrive && step === 14)) {
      this._triggerKick(time);
    }

    // Snare on steps 4, 12 (Classic 2 and 4 backbeat)
    if (step === 4 || step === 12) {
      this._triggerSnare(time);
    }

    // Hi-Hats on every offbeat 16th
    if (step % 2 === 1 || this.speedRatio > 0.4) {
      const isAccent = (step % 4 === 2);
      this._triggerHiHat(time, isAccent);
    }

    // --- TRACK 2: TB-303 ACID BASS ---
    const bassNoteIndex = track.bassPattern[step];
    if (bassNoteIndex >= 0) {
      const freq = track.scale[bassNoteIndex % track.scale.length];
      const isAccent = (step === 0 || step === 8 || step === 10);
      this._triggerAcidBass(freq, time, isAccent);
    }

    // --- TRACK 3: CYBER LEAD MELODY (Fades in with speed or boss combat) ---
    if (this.speedRatio > 0.25 || this.isBossEncounter) {
      const leadNoteIndex = track.leadMelody[step];
      if (leadNoteIndex >= 0) {
        const octaveOffset = (leadNoteIndex >= track.scale.length) ? 2.0 : 1.0;
        const baseFreq = track.scale[leadNoteIndex % track.scale.length] * 2.0 * octaveOffset;
        this._triggerCyberLead(baseFreq, time);
      }
    }
  }

  /**
   * Release the voice slot and disconnect every node once `source` ends.
   * @param {AudioScheduledSourceNode} source
   * @param {AudioNode[]} nodes
   */
  _finishVoice(source, nodes) {
    source.onended = () => {
      this.voiceGate.release();
      for (let i = 0; i < nodes.length; i++) nodes[i].disconnect();
    };
  }

  // ==========================================================================
  // DRUM VOICES
  // ==========================================================================
  _triggerKick(time) {
    if (!this.voiceGate.acquire()) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    // Pitch envelope drop: 160 Hz punch down to 42 Hz sub
    osc.frequency.setValueAtTime(160, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.08);

    strike(gain.gain, time, 1.0, time + 0.28);

    osc.connect(gain);
    gain.connect(this.drumGain);

    osc.start(time);
    osc.stop(time + 0.3);
    this._finishVoice(osc, [osc, gain]);
  }

  _triggerSnare(time) {
    // Tonal body + Noise sizzle
    const noise = this.ctx.createBufferSource();
    const buffer = this._getNoiseBuffer();
    if (!buffer || !this.voiceGate.acquire()) return;
    noise.buffer = buffer;

    const noiseFilter = this.ctx.createBiquadFilter();
    noiseFilter.type = 'highpass';
    noiseFilter.frequency.setValueAtTime(1100, time);

    const noiseGain = this.ctx.createGain();
    strike(noiseGain.gain, time, 0.75, time + 0.18);

    noise.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(this.drumGain);

    noise.start(time);
    noise.stop(time + 0.2);
    this._finishVoice(noise, [noise, noiseFilter, noiseGain]);
  }

  _triggerHiHat(time, isAccent = false) {
    const noise = this.ctx.createBufferSource();
    const buffer = this._getNoiseBuffer();
    if (!buffer || !this.voiceGate.acquire()) return;
    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(8500, time);
    filter.Q.setValueAtTime(6.0, time);

    const gain = this.ctx.createGain();
    const vol = isAccent ? 0.35 : 0.18;
    strike(gain.gain, time, vol, time + (isAccent ? 0.07 : 0.035));

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.drumGain);

    noise.start(time);
    noise.stop(time + 0.08);
    this._finishVoice(noise, [noise, filter, gain]);
  }

  // ==========================================================================
  // TB-303 ACID BASS VOICE
  // ==========================================================================
  _triggerAcidBass(freq, time, isAccent = false) {
    if (!this.voiceGate.acquire()) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = isAccent ? 'sawtooth' : 'square';
    osc.frequency.setValueAtTime(freq, time);

    // Resonant Filter Envelope Mod
    const baseCutoff = isAccent ? 2800 : 950;
    const peakCutoff = isAccent ? 5200 : 2200;
    this.bassFilter.frequency.cancelScheduledValues(time);
    this.bassFilter.frequency.setValueAtTime(peakCutoff, time);
    this.bassFilter.frequency.exponentialRampToValueAtTime(baseCutoff, time + 0.15);

    strike(gain.gain, time, isAccent ? 0.95 : 0.65, time + 0.18);

    osc.connect(gain);
    gain.connect(this.bassFilter);

    osc.start(time);
    osc.stop(time + 0.2);
    this._finishVoice(osc, [osc, gain]);
  }

  // ==========================================================================
  // POLYPHONIC CYBER LEAD VOICE
  // ==========================================================================
  _triggerCyberLead(freq, time) {
    if (!this.voiceGate.acquire()) return;
    // Twin detuned supersaw oscillators for wide cyberpunk stereo chorus
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc1.type = 'sawtooth';
    osc2.type = 'sawtooth';

    // 12 cents detune
    osc1.frequency.setValueAtTime(freq * 1.004, time);
    osc2.frequency.setValueAtTime(freq * 0.996, time);

    strike(gain.gain, time, 0.22, time + 0.25);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(this.leadFilter);

    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + 0.28);
    osc2.stop(time + 0.28);
    this._finishVoice(osc1, [osc1, osc2, gain]);
  }

  // ==========================================================================
  // AMBIENT PAD DRONE VOICES
  // ==========================================================================
  _startPadDrone() {
    this._stopPadDrone();
    if (!this.ctx) return;

    const root = this.activeTrack.rootFreq * 2;
    const fifth = root * 1.5;

    [root, fifth].forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, this.ctx.currentTime);

      // fade in: a pad starting at full level clicks
      const t0 = this.ctx.currentTime;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(0.2, t0 + 0.6);
      osc.connect(gain);
      gain.connect(this.padFilter);

      osc.start();
      this.padOscs.push({ osc, gain });
    });
  }

  _stopPadDrone() {
    this.padOscs.forEach((p) => {
      try {
        // fade out before stopping (a hard stop clicks), then free the nodes
        const t = this.ctx.currentTime;
        p.gain.gain.cancelScheduledValues(t);
        p.gain.gain.setValueAtTime(p.gain.gain.value, t);
        p.gain.gain.linearRampToValueAtTime(0.0001, t + 0.08);
        p.osc.stop(t + 0.1);
        p.osc.onended = () => {
          p.osc.disconnect();
          p.gain.disconnect();
        };
      } catch (e) {}
    });
    this.padOscs.length = 0;
  }

  _updatePadChords() {
    if (this.isPlaying) {
      this._startPadDrone();
    }
  }

  _getNoiseBuffer() {
    if (this._cachedNoise) return this._cachedNoise;
    if (!this.ctx) return null;

    const bufferSize = this.ctx.sampleRate * 0.5;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this._cachedNoise = buffer;
    return buffer;
  }

  // ==========================================================================
  // ADAPTIVE MUSIC STEM CONTROL
  // ==========================================================================
  setAdaptiveVelocity(speedNorm, isOverdrive = false, isBoss = false) {
    if (!this.ctx) return;

    this.speedRatio = Math.max(0, Math.min(1, speedNorm));
    this.isOverdrive = !!isOverdrive;
    this.isBossEncounter = !!isBoss;

    const now = this.ctx.currentTime;

    // 1. Lead Stem Volume increases with speed
    if (this.leadGain) {
      const targetLeadVol = (this.isBossEncounter || this.isOverdrive) ? 0.85 : Math.max(0, (this.speedRatio - 0.2) * 1.25);
      this.leadGain.gain.setTargetAtTime(targetLeadVol, now, 0.2);
    }

    // 2. Open filters as speed climbs (Mach filter opening)
    if (this.bassFilter) {
      const bassCutoff = 800 + this.speedRatio * 2200 + (this.isOverdrive ? 1500 : 0);
      this.bassFilter.frequency.setTargetAtTime(bassCutoff, now, 0.15);
    }

    if (this.padFilter) {
      const padCutoff = 800 + this.speedRatio * 1400;
      this.padFilter.frequency.setTargetAtTime(padCutoff, now, 0.3);
    }
  }
}
