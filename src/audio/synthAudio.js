/**
 * CYBERDRIVE 2099 - Procedural Web Audio API Synthesizer & Dynamic Soundtrack
 * GEMINI.md §5.1 & §5.2 Standard
 * - Zero external audio dependencies (100% procedural synthesis)
 * - Safe user-gesture unlocking
 * - Master DynamicsCompressorNode limiter to prevent clipping
 * - Voice cap (max 24) with node cleanup to prevent memory leaks
 * - Dynamic BPM & layer intensity scaling with vehicle speed
 * - Dedicated procedural SFX: Engine, Blaster, Explosions, Orbs, Boost, Graze
 */

import { eventBus, Events } from '../core/eventBus.js';
import { saveSystem } from '../core/save.js';
import { CONFIG } from '../config/constants.js';

class ProceduralAudioEngine {
  constructor() {
    this.ctx = null;
    this.isUnlocked = false;

    // Bus Gains & Limiter
    this.masterGain = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.compressor = null;

    // Music Sequencer State
    this.isPlayingMusic = false;
    this.currentBpm = CONFIG.AUDIO.BASE_BPM;
    this.targetBpm = CONFIG.AUDIO.BASE_BPM;
    this.stepIndex = 0;
    this.nextNoteTime = 0;
    this.timerHandle = null;

    // Engine Hum Voice
    this.engineOsc = null;
    this.engineGain = null;

    // Pre-calculated Noise Buffer (Shared across explosions/sweeps to prevent per-sound allocation)
    this.noiseBuffer = null;

    // Active voice tracking for voice cap (§5.1)
    this.activeVoiceCount = 0;
    this.MAX_VOICES = 24;

    this._initBus();
  }

  _initBus() {
    // Lazy AudioContext creation on first interaction
    const initContext = () => {
      if (this.isUnlocked) return;
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AudioCtx();

        // 1. Limiter / DynamicsCompressorNode (§5.1)
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.setValueAtTime(-18, this.ctx.currentTime);
        this.compressor.knee.setValueAtTime(12, this.ctx.currentTime);
        this.compressor.ratio.setValueAtTime(10, this.ctx.currentTime);
        this.compressor.attack.setValueAtTime(0.003, this.ctx.currentTime);
        this.compressor.release.setValueAtTime(0.25, this.ctx.currentTime);
        this.compressor.connect(this.ctx.destination);

        // 2. Master Gain
        this.masterGain = this.ctx.createGain();
        const masterVol = (saveSystem.getSetting('volMaster') ?? 85) / 100;
        this.masterGain.gain.setValueAtTime(masterVol * CONFIG.AUDIO.MASTER_GAIN, this.ctx.currentTime);
        this.masterGain.connect(this.compressor);

        // 3. Category Buses + Music Low-Pass Ducking Filter (§5.1)
        this.musicFilter = this.ctx.createBiquadFilter();
        this.musicFilter.type = 'lowpass';
        this.musicFilter.frequency.setValueAtTime(18000, this.ctx.currentTime);
        this.musicFilter.connect(this.masterGain);

        this.musicGain = this.ctx.createGain();
        const musicVol = (saveSystem.getSetting('volMusic') ?? 80) / 100;
        this.musicGain.gain.setValueAtTime(musicVol * CONFIG.AUDIO.MUSIC_GAIN, this.ctx.currentTime);
        this.musicGain.connect(this.musicFilter);

        this.sfxGain = this.ctx.createGain();
        const sfxVol = (saveSystem.getSetting('volSfx') ?? 90) / 100;
        this.sfxGain.gain.setValueAtTime(sfxVol * CONFIG.AUDIO.SFX_GAIN, this.ctx.currentTime);
        this.sfxGain.connect(this.masterGain);

        // 4. Pre-generate reusable noise buffer (1 second)
        this._buildNoiseBuffer();

        // 5. Initialize Continuous Engine Hum
        this._initEngineHum();

        this.isUnlocked = true;
        console.info('[AudioEngine] Web Audio context unlocked and limiter active.');
      } catch (e) {
        console.warn('[AudioEngine] Web Audio initialization deferred:', e);
      }
    };

    // User gesture listener
    const unlockHandler = () => {
      initContext();
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      if (this.isUnlocked) {
        window.removeEventListener('pointerdown', unlockHandler);
        window.removeEventListener('keydown', unlockHandler);
      }
    };

    if (typeof window !== 'undefined') window.addEventListener('pointerdown', unlockHandler, { once: false });
    if (typeof window !== 'undefined') window.addEventListener('keydown', unlockHandler, { once: false });

    // Handle tab visibility changes (§4.1 & §5.1)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.ctx && this.ctx.state === 'running') {
          this.ctx.suspend();
        }
      } else {
        if (this.ctx && this.ctx.state === 'suspended' && this.isUnlocked) {
          this.ctx.resume();
        }
      }
    });

    // Listen to game events
    this._bindEvents();
  }

  _buildNoiseBuffer() {
    const bufferSize = this.ctx.sampleRate; // 1 second
    this.noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const output = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      output[i] = Math.random() * 2 - 1;
    }
  }

  _initEngineHum() {
    this.engineOsc = this.ctx.createOscillator();
    this.engineGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.setValueAtTime(55, this.ctx.currentTime);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(220, this.ctx.currentTime);

    this.engineGain.gain.setValueAtTime(0.001, this.ctx.currentTime);

    this.engineOsc.connect(filter);
    filter.connect(this.engineGain);
    this.engineGain.connect(this.sfxGain);

    this.engineOsc.start();
  }

  _bindEvents() {
    eventBus.on(Events.PLAYER_FIRE, () => this.playBlaster());
    eventBus.on(Events.ORB_COLLECTED, () => this.playOrbChime());
    eventBus.on(Events.GRAZE_TRIGGER, () => this.playGrazePing());
    eventBus.on(Events.DRONE_DESTROYED, () => this.playExplosion(false));
    eventBus.on(Events.SHIELD_HIT, () => this.playShieldImpact());
    eventBus.on(Events.PLAYER_DEATH, () => this.playExplosion(true));
    eventBus.on(Events.BOOST_UPDATE, (active) => {
      if (active && !this._wasBoosting) this.playBoostSweep();
      this._wasBoosting = active;
    });

    eventBus.on(Events.VOLUME_CHANGE, () => {
      this.updateVolumes();
    });
  }

  setMenuDucking(isDucked) {
    if (!this.ctx || !this.isUnlocked || !this.musicFilter) return;
    const now = this.ctx.currentTime;
    this.musicFilter.frequency.setTargetAtTime(isDucked ? 620 : 18000, now, 0.12);
    if (this.engineGain && isDucked) {
      this.engineGain.gain.setTargetAtTime(0.001, now, 0.08);
    }
  }

  updateVolumes() {
    if (!this.ctx || !this.isUnlocked) return;
    const now = this.ctx.currentTime;
    const m = (saveSystem.getSetting('volMaster') ?? 85) / 100 * CONFIG.AUDIO.MASTER_GAIN;
    const mu = (saveSystem.getSetting('volMusic') ?? 80) / 100 * CONFIG.AUDIO.MUSIC_GAIN;
    const s = (saveSystem.getSetting('volSfx') ?? 90) / 100 * CONFIG.AUDIO.SFX_GAIN;

    this.masterGain.gain.setTargetAtTime(m, now, 0.05);
    this.musicGain.gain.setTargetAtTime(mu, now, 0.05);
    this.sfxGain.gain.setTargetAtTime(s, now, 0.05);
  }

  setEngineSpeed(speedNorm) {
    if (!this.ctx || !this.isUnlocked || !this.engineOsc) return;
    const now = this.ctx.currentTime;
    // Modulate pitch from 55 Hz (idle) up to 210 Hz (mach speed)
    const targetFreq = 55 + speedNorm * 155;
    const targetGain = 0.05 + speedNorm * 0.15;
    this.engineOsc.frequency.setTargetAtTime(targetFreq, now, 0.08);
    this.engineGain.gain.setTargetAtTime(targetGain, now, 0.08);

    // Dynamic BPM Scaling with velocity (§5.2)
    this.targetBpm = CONFIG.AUDIO.BASE_BPM + speedNorm * (CONFIG.AUDIO.MAX_BPM - CONFIG.AUDIO.BASE_BPM);
  }

  // --- Dynamic Synthwave Music Sequencer (§5.2) ---
  startMusic() {
    if (!this.ctx || !this.isUnlocked) return;
    if (this.isPlayingMusic) return;

    this.isPlayingMusic = true;
    this.stepIndex = 0;
    this.nextNoteTime = this.ctx.currentTime + 0.1;
    this._scheduler();
  }

  stopMusic() {
    this.isPlayingMusic = false;
    if (this.timerHandle) {
      clearTimeout(this.timerHandle);
      this.timerHandle = null;
    }
    if (this.engineGain && this.ctx) {
      this.engineGain.gain.setTargetAtTime(0.001, this.ctx.currentTime, 0.1);
    }
  }

  _scheduler() {
    if (!this.isPlayingMusic) return;

    // Smoothly adapt BPM
    this.currentBpm += (this.targetBpm - this.currentBpm) * 0.1;
    const secondsPer16th = 60 / this.currentBpm / 4;

    // Schedule 16th-notes with Web Audio clock look-ahead (0.1s lookahead window)
    while (this.nextNoteTime < this.ctx.currentTime + 0.12) {
      this._playStep(this.stepIndex, this.nextNoteTime);
      this.stepIndex = (this.stepIndex + 1) % 16;
      this.nextNoteTime += secondsPer16th;
    }

    this.timerHandle = setTimeout(() => this._scheduler(), 45);
  }

  _playStep(step, time) {
    // 1. Driving 4-on-the-Floor Kick Drum (steps 0, 4, 8, 12)
    if (step % 4 === 0) {
      this._triggerKick(time);
    }

    // 2. Rolling 16th Synth Bass Arpeggio in D Minor
    // Bass notes: D1 (36.7Hz), F1 (43.6Hz), G1 (49.0Hz), A1 (55.0Hz)
    const bassScale = [36.7, 36.7, 73.4, 36.7, 43.6, 36.7, 49.0, 55.0];
    const bassFreq = bassScale[step % bassScale.length];
    this._triggerBass(bassFreq, time);

    // 3. Cyber Lead Arp / Pad Chords (steps 2, 6, 10, 14)
    if (step % 2 === 0) {
      const leadNotes = [293.66, 349.23, 440.0, 523.25, 440.0, 349.23]; // D4, F4, A4, C5
      const note = leadNotes[(step / 2) % leadNotes.length];
      this._triggerLead(note, time);
    }
  }

  _triggerKick(time) {
    if (this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.frequency.setValueAtTime(140, time);
    osc.frequency.exponentialRampToValueAtTime(38, time + 0.08);

    gain.gain.setValueAtTime(0.7, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);

    osc.connect(gain);
    gain.connect(this.musicGain);

    osc.start(time);
    osc.stop(time + 0.2);

    osc.onended = () => {
      this.activeVoiceCount--;
      osc.disconnect();
      gain.disconnect();
    };
  }

  _triggerBass(freq, time) {
    if (this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;

    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(450, time);
    filter.frequency.exponentialRampToValueAtTime(120, time + 0.1);
    filter.Q.setValueAtTime(4, time);

    gain.gain.setValueAtTime(0.28, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.14);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);

    osc.start(time);
    osc.stop(time + 0.16);

    osc.onended = () => {
      this.activeVoiceCount--;
      osc.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
  }

  _triggerLead(freq, time) {
    if (this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, time);

    gain.gain.setValueAtTime(0.08, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.22);

    osc.connect(gain);
    gain.connect(this.musicGain);

    osc.start(time);
    osc.stop(time + 0.25);

    osc.onended = () => {
      this.activeVoiceCount--;
      osc.disconnect();
      gain.disconnect();
    };
  }

  // --- Procedural Sound Effects (§5.2) ---
  playBlaster() {
    if (!this.ctx || !this.isUnlocked || this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    // Small pitch & volume randomization to prevent listener fatigue (§5.2)
    const pitchJitter = 1.0 + (Math.random() - 0.5) * 0.14;
    const volJitter = 0.32 + Math.random() * 0.06;

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(880 * pitchJitter, now);
    osc.frequency.exponentialRampToValueAtTime(110 * pitchJitter, now + 0.12);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2500 * pitchJitter, now);
    filter.frequency.exponentialRampToValueAtTime(300, now + 0.12);

    gain.gain.setValueAtTime(volJitter, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);

    osc.start(now);
    osc.stop(now + 0.13);

    osc.onended = () => {
      this.activeVoiceCount--;
      osc.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
  }

  playOrbChime() {
    if (!this.ctx || !this.isUnlocked || this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;

    const now = this.ctx.currentTime;
    // Dual sine harmonized chime
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc1.type = 'sine';
    osc2.type = 'sine';
    const baseFreq = 880 + Math.random() * 80;
    osc1.frequency.setValueAtTime(baseFreq, now);
    osc2.frequency.setValueAtTime(baseFreq * 1.5, now); // Perfect fifth harmony

    gain.gain.setValueAtTime(0.25, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(this.sfxGain);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.36);
    osc2.stop(now + 0.36);

    osc1.onended = () => {
      this.activeVoiceCount--;
      osc1.disconnect();
      osc2.disconnect();
      gain.disconnect();
    };
  }

  playGrazePing() {
    if (!this.ctx || !this.isUnlocked || this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const jitter = 1.0 + (Math.random() - 0.5) * 0.12;

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1400 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(1850 * jitter, now + 0.08);

    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

    osc.connect(gain);
    gain.connect(this.sfxGain);

    osc.start(now);
    osc.stop(now + 0.11);

    osc.onended = () => {
      this.activeVoiceCount--;
      osc.disconnect();
      gain.disconnect();
    };
  }

  // FM Shield Impact Ping + Feedback Delay Reverb (§5.2)
  playShieldImpact() {
    if (!this.ctx || !this.isUnlocked || this.activeVoiceCount >= this.MAX_VOICES - 1) return;
    this.activeVoiceCount += 2;

    const now = this.ctx.currentTime;
    const carrier = this.ctx.createOscillator();
    const modulator = this.ctx.createOscillator();
    const modGain = this.ctx.createGain();
    const outGain = this.ctx.createGain();
    const delay = this.ctx.createDelay(0.25);
    const feedback = this.ctx.createGain();

    // FM synthesis parameters
    modulator.type = 'sine';
    modulator.frequency.setValueAtTime(420, now);
    modulator.frequency.exponentialRampToValueAtTime(85, now + 0.3);

    modGain.gain.setValueAtTime(650, now);
    modGain.gain.exponentialRampToValueAtTime(20, now + 0.3);

    carrier.type = 'triangle';
    carrier.frequency.setValueAtTime(320, now);
    carrier.frequency.exponentialRampToValueAtTime(110, now + 0.32);

    outGain.gain.setValueAtTime(0.45, now);
    outGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);

    // Short metallic feedback delay tail
    delay.delayTime.setValueAtTime(0.065, now);
    feedback.gain.setValueAtTime(0.32, now);

    modulator.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(outGain);
    outGain.connect(this.sfxGain);

    outGain.connect(delay);
    delay.connect(feedback);
    feedback.connect(delay);
    delay.connect(this.sfxGain);

    modulator.start(now);
    carrier.start(now);
    modulator.stop(now + 0.44);
    carrier.stop(now + 0.44);

    carrier.onended = () => {
      this.activeVoiceCount -= 2;
      modulator.disconnect();
      modGain.disconnect();
      carrier.disconnect();
      outGain.disconnect();
      delay.disconnect();
      feedback.disconnect();
    };
  }

  playEmpBlast() {
    if (!this.ctx || !this.isUnlocked || this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.65);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1800, now);
    filter.frequency.exponentialRampToValueAtTime(90, now + 0.65);
    filter.Q.setValueAtTime(3.5, now);

    gain.gain.setValueAtTime(0.65, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.68);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);

    osc.start(now);
    osc.stop(now + 0.7);

    osc.onended = () => {
      this.activeVoiceCount--;
      osc.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
  }

  playUiClick() {
    if (!this.ctx || !this.isUnlocked || this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(1200, now);
    osc.frequency.exponentialRampToValueAtTime(1900, now + 0.045);

    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);

    osc.connect(gain);
    gain.connect(this.sfxGain);

    osc.start(now);
    osc.stop(now + 0.055);

    osc.onended = () => {
      this.activeVoiceCount--;
      osc.disconnect();
      gain.disconnect();
    };
  }

  playBoostSweep() {
    if (!this.ctx || !this.isUnlocked || this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(65, now);
    osc.frequency.exponentialRampToValueAtTime(450, now + 0.45);

    gain.gain.setValueAtTime(0.4, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);

    osc.connect(gain);
    gain.connect(this.sfxGain);

    osc.start(now);
    osc.stop(now + 0.52);

    osc.onended = () => {
      this.activeVoiceCount--;
      osc.disconnect();
      gain.disconnect();
    };
  }

  playExplosion(heavy = false) {
    if (!this.ctx || !this.isUnlocked || !this.noiseBuffer) return;
    if (this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;

    const now = this.ctx.currentTime;
    const noiseSource = this.ctx.createBufferSource();
    noiseSource.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(heavy ? 600 : 900, now);
    filter.frequency.exponentialRampToValueAtTime(60, now + (heavy ? 0.8 : 0.45));

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(heavy ? 0.8 : 0.45, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.85 : 0.5));

    noiseSource.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);

    noiseSource.start(now);
    noiseSource.stop(now + (heavy ? 0.9 : 0.55));

    noiseSource.onended = () => {
      this.activeVoiceCount--;
      noiseSource.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
  }

  // --- Boss Encounter SFX (§5.2) ---
  playAlarmSiren() {
    if (!this.ctx || !this.isUnlocked || this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(440, now);
    osc.frequency.linearRampToValueAtTime(880, now + 0.35);
    osc.frequency.linearRampToValueAtTime(440, now + 0.7);
    osc.frequency.linearRampToValueAtTime(880, now + 1.05);
    osc.frequency.linearRampToValueAtTime(440, now + 1.4);

    gain.gain.setValueAtTime(0.35, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.45);

    osc.connect(gain);
    gain.connect(this.sfxGain);

    osc.start(now);
    osc.stop(now + 1.48);

    osc.onended = () => {
      this.activeVoiceCount--;
      osc.disconnect();
      gain.disconnect();
    };
  }

  playBossHit() {
    if (!this.ctx || !this.isUnlocked || this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(55, now + 0.12);

    gain.gain.setValueAtTime(0.4, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);

    osc.connect(gain);
    gain.connect(this.sfxGain);

    osc.start(now);
    osc.stop(now + 0.16);

    osc.onended = () => {
      this.activeVoiceCount--;
      osc.disconnect();
      gain.disconnect();
    };
  }

  playBossLaserSweep() {
    if (!this.ctx || !this.isUnlocked || this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.linearRampToValueAtTime(85, now + 1.5);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(900, now);
    filter.frequency.linearRampToValueAtTime(400, now + 1.5);
    filter.Q.setValueAtTime(4.0, now);

    gain.gain.setValueAtTime(0.45, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.55);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);

    osc.start(now);
    osc.stop(now + 1.58);

    osc.onended = () => {
      this.activeVoiceCount--;
      osc.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
  }

  playBossExplosion(nuclear = false) {
    if (!this.ctx || !this.isUnlocked || !this.noiseBuffer) return;
    if (this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount += 2;

    const now = this.ctx.currentTime;
    const noiseSource = this.ctx.createBufferSource();
    noiseSource.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(nuclear ? 350 : 500, now);
    filter.frequency.exponentialRampToValueAtTime(30, now + (nuclear ? 2.4 : 1.2));

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(nuclear ? 1.0 : 0.65, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (nuclear ? 2.5 : 1.3));

    // Sub-bass thump oscillator
    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(80, now);
    subOsc.frequency.exponentialRampToValueAtTime(25, now + 0.8);
    subGain.gain.setValueAtTime(0.8, now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.85);

    noiseSource.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);

    subOsc.connect(subGain);
    subGain.connect(this.sfxGain);

    noiseSource.start(now);
    subOsc.start(now);
    noiseSource.stop(now + (nuclear ? 2.6 : 1.4));
    subOsc.stop(now + 0.9);

    noiseSource.onended = () => {
      this.activeVoiceCount -= 2;
      noiseSource.disconnect();
      filter.disconnect();
      gain.disconnect();
      subOsc.disconnect();
      subGain.disconnect();
    };
  }
}

export const proceduralAudio = new ProceduralAudioEngine();
