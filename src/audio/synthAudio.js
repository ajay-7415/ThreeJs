/**
 * CYBERDRIVE 2099 - Procedural Web Audio API Synthesizer & Dynamic Soundtrack
 * GEMINI.md §5.1 & §5.2 Standard
 * - Zero external audio dependencies (100% procedural synthesis)
 * - Safe user-gesture unlocking
 * - Master DynamicsCompressorNode limiter to prevent clipping
 * - Voice cap (max 24) with node cleanup to prevent memory leaks
 * - 4-stem adaptive synthwave soundtrack (SynthwaveSequencer): layers and filters open
 *   with speed, overdrive and boss encounters; one composition per circuit
 * - Tunnel acoustics: feedback-delay send on the SFX bus while inside enclosed tunnels
 * - Dedicated procedural SFX: Engine, Blaster, Explosions, Orbs, Boost, Graze
 */

import { eventBus, Events } from '../core/eventBus.js';
import { saveSystem } from '../core/save.js';
import { CONFIG } from '../config/constants.js';
import { SynthwaveSequencer, SYNTHWAVE_TRACKS } from './synthwaveSequencer.js';
import { strike } from './envelope.js';

/** Minimum seconds between two nitrous ignition sounds. */
const BOOST_SFX_COOLDOWN_S = 0.6;

class ProceduralAudioEngine {
  constructor() {
    this.ctx = null;
    this.isUnlocked = false;

    // Bus Gains & Limiter
    this.masterGain = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.compressor = null;

    // Adaptive Synthwave Soundtrack (created once the AudioContext unlocks)
    /** @type {SynthwaveSequencer|null} */
    this.sequencer = null;
    this.musicTrackIndex = 0;
    this.musicWanted = false;
    this.isBossActive = false;
    this.isOverdrive = false;
    this._lastAdaptiveSpeed = -1;
    this._lastAdaptiveFlags = -1;

    // Tunnel acoustics send (SFX bus -> feedback delay -> master)
    this.tunnelDelay = null;
    this.tunnelFeedback = null;
    this.tunnelWet = null;
    this.isInTunnel = false;

    // Engine Hum Voice
    this.engineOsc = null;
    /** @type {OscillatorNode|null} */
    this.engineSub = null;
    /** @type {BiquadFilterNode|null} */
    this.engineFilter = null;
    this.engineGain = null;
    this._engineLast = -1;
    this._lastBoostSfx = -Infinity;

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
        // A safety limiter, not a squasher: the mix is gain-staged to sit just under it.
        this.compressor.threshold.setValueAtTime(-8, this.ctx.currentTime);
        this.compressor.knee.setValueAtTime(8, this.ctx.currentTime);
        this.compressor.ratio.setValueAtTime(4, this.ctx.currentTime);
        this.compressor.attack.setValueAtTime(0.004, this.ctx.currentTime);
        this.compressor.release.setValueAtTime(0.2, this.ctx.currentTime);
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

        // 3b. Tunnel acoustics send (silent until a tunnel is entered)
        this._initTunnelSend();

        // 3c. Adaptive 4-stem soundtrack shares the SFX voice cap (§5.1)
        this.sequencer = new SynthwaveSequencer(this.ctx, this.musicGain, {
          acquire: () => {
            if (this.activeVoiceCount >= this.MAX_VOICES - 4) return false; // keep headroom for SFX
            this.activeVoiceCount++;
            return true;
          },
          release: () => {
            this.activeVoiceCount = Math.max(0, this.activeVoiceCount - 1);
          }
        });
        this.sequencer.setTrack(this.musicTrackIndex);

        // 4. Pre-generate reusable noise buffer (1 second)
        this._buildNoiseBuffer();

        // 5. Initialize Continuous Engine Hum
        this._initEngineHum();

        this.isUnlocked = true;
        console.info('[AudioEngine] Web Audio context unlocked and limiter active.');

        // A race may have started before the first gesture unlocked audio.
        if (this.musicWanted) this.startMusic();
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

  _initTunnelSend() {
    const now = this.ctx.currentTime;
    this.tunnelDelay = this.ctx.createDelay(0.5);
    this.tunnelDelay.delayTime.setValueAtTime(0.085, now);

    this.tunnelFeedback = this.ctx.createGain();
    this.tunnelFeedback.gain.setValueAtTime(0.0, now);

    const tone = this.ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.setValueAtTime(2400, now);

    this.tunnelWet = this.ctx.createGain();
    this.tunnelWet.gain.setValueAtTime(0.0, now);

    this.sfxGain.connect(this.tunnelDelay);
    this.tunnelDelay.connect(tone);
    tone.connect(this.tunnelFeedback);
    this.tunnelFeedback.connect(this.tunnelDelay);
    tone.connect(this.tunnelWet);
    this.tunnelWet.connect(this.masterGain);
  }

  /**
   * Fade the tunnel slap-back echo in or out.
   * @param {boolean} inTunnel
   */
  setTunnelAcoustics(inTunnel) {
    this.isInTunnel = !!inTunnel;
    if (!this.ctx || !this.isUnlocked || !this.tunnelWet) return;
    const now = this.ctx.currentTime;
    this.tunnelWet.gain.setTargetAtTime(this.isInTunnel ? 0.42 : 0.0, now, 0.15);
    this.tunnelFeedback.gain.setTargetAtTime(this.isInTunnel ? 0.38 : 0.0, now, 0.15);
  }

  /**
   * Engine voice: a saw plus a square one octave down (body), through a low-pass whose
   * cutoff opens with speed and boost. A single saw behind a fixed 220 Hz filter droned
   * as a flat buzz at every speed.
   */
  _initEngineHum() {
    const now = this.ctx.currentTime;
    this.engineOsc = this.ctx.createOscillator();
    this.engineSub = this.ctx.createOscillator();
    this.engineGain = this.ctx.createGain();
    this.engineFilter = this.ctx.createBiquadFilter();
    const subGain = this.ctx.createGain();

    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.setValueAtTime(50, now);
    this.engineSub.type = 'square';
    this.engineSub.frequency.setValueAtTime(25, now);
    subGain.gain.setValueAtTime(0.45, now);

    this.engineFilter.type = 'lowpass';
    this.engineFilter.Q.setValueAtTime(0.9, now);
    this.engineFilter.frequency.setValueAtTime(260, now);

    this.engineGain.gain.setValueAtTime(0.0001, now);

    this.engineOsc.connect(this.engineFilter);
    this.engineSub.connect(subGain);
    subGain.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.sfxGain);

    this.engineOsc.start();
    this.engineSub.start();
    this._engineLast = -1;
  }

  _bindEvents() {
    eventBus.on(Events.ORB_COLLECTED, () => this.playOrbChime());
    eventBus.on(Events.GRAZE_TRIGGER, () => this.playGrazePing());
    eventBus.on(Events.AIRBORNE_LAUNCH, (_isMega, source) => { if (source === 'jump') this.playJump(); });
    eventBus.on(Events.AIRBORNE_LANDING, (impact) => this.playLanding(impact));
    eventBus.on(Events.GAP_FALL, () => this.playFall());
    eventBus.on(Events.GAP_RESPAWN, () => this.playRespawn());
    eventBus.on(Events.DODGE_START, () => this.playDodgeWhoosh());
    eventBus.on(Events.DRONE_DESTROYED, () => this.playExplosion(false));
    eventBus.on(Events.HAZARD_SMASHED, () => this.playExplosion(false));
    eventBus.on(Events.SHIELD_HIT, () => this.playShieldImpact());
    eventBus.on(Events.PLAYER_DEATH, () => this.playExplosion(true));
    eventBus.on(Events.BOOST_UPDATE, (active) => {
      // Cooldown: near-empty nitrous flickers on/off and would machine-gun the ignition.
      if (active && !this._wasBoosting && this.ctx && this.ctx.currentTime - this._lastBoostSfx > BOOST_SFX_COOLDOWN_S) {
        this._lastBoostSfx = this.ctx.currentTime;
        this.playBoostSweep();
      }
      this._wasBoosting = active;
    });

    eventBus.on(Events.VOLUME_CHANGE, () => {
      this.updateVolumes();
    });

    // Track features (src/track/trackFeatures.js)
    eventBus.on(Events.TUNNEL_STATE_CHANGE, (inTunnel) => this.setTunnelAcoustics(inTunnel));
    eventBus.on(Events.PIT_REPAIR_TICK, () => this.playPitRepairTick());
    eventBus.on(Events.SPLIT_ROUTE_ENTER, () => this.playOrbChime());

    // Soundtrack reacts to the circuit and to boss encounters
    eventBus.on(Events.CIRCUIT_CHANGED, (circuitIndex) => this.setMusicTrack(circuitIndex));
    eventBus.on(Events.BOSS_SPAWN, () => { this.isBossActive = true; });
    eventBus.on(Events.BOSS_DEFEATED, () => { this.isBossActive = false; });
    eventBus.on(Events.RACE_COUNTDOWN, (n) => this.playCountdownBeep(n === 0));
    eventBus.on(Events.FINAL_LAP_TRIGGER, () => this.playUiConfirm());
  }

  setMenuDucking(isDucked) {
    if (!this.ctx || !this.isUnlocked || !this.musicFilter) return;
    const now = this.ctx.currentTime;
    this.musicFilter.frequency.setTargetAtTime(isDucked ? 620 : 18000, now, 0.12);
    if (this.engineGain && isDucked) {
      this.engineGain.gain.setTargetAtTime(0.0001, now, 0.08);
      this._engineLast = -1; // re-apply the engine level when racing resumes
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
    const boosting = this._wasBoosting === true;
    // Only push automation when the input really changed: calling setTargetAtTime every
    // frame grows the AudioParam event queue for the whole session.
    const key = speedNorm + (boosting ? 10 : 0);
    if (Math.abs(key - this._engineLast) > 0.008) {
      this._engineLast = key;
      const freq = 48 + speedNorm * 140;
      this.engineOsc.frequency.setTargetAtTime(freq, now, 0.09);
      this.engineSub.frequency.setTargetAtTime(freq * 0.5, now, 0.09);
      this.engineFilter.frequency.setTargetAtTime(260 + speedNorm * 1100 + (boosting ? 900 : 0), now, 0.12);
      this.engineGain.gain.setTargetAtTime(0.03 + speedNorm * 0.05 + (boosting ? 0.02 : 0), now, 0.1);
    }

    // Adaptive stem layering (§5.2). Only push automation when the input really changed,
    // so the AudioParam event queue does not grow every frame.
    this.isOverdrive = speedNorm > 0.92 || this._wasBoosting === true;
    const flags = (this.isOverdrive ? 1 : 0) | (this.isBossActive ? 2 : 0);
    if (this.sequencer && (Math.abs(speedNorm - this._lastAdaptiveSpeed) > 0.02 || flags !== this._lastAdaptiveFlags)) {
      this._lastAdaptiveSpeed = speedNorm;
      this._lastAdaptiveFlags = flags;
      this.sequencer.setAdaptiveVelocity(speedNorm, this.isOverdrive, this.isBossActive);
    }
  }

  /** Heavy secondary ordnance: detuned saw thump with a falling pitch and a noise tail. */
  playOrdnanceLaunch() {
    if (!this.ctx || !this.isUnlocked || this.activeVoiceCount >= this.MAX_VOICES - 1) return;
    this.activeVoiceCount++;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220 * (0.95 + Math.random() * 0.1), now);
    osc.frequency.exponentialRampToValueAtTime(55, now + 0.35);
    strike(oscGain.gain, now, 0.32, now + 0.4);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2400, now);
    filter.frequency.exponentialRampToValueAtTime(300, now + 0.45);
    const noiseGain = this.ctx.createGain();
    strike(noiseGain.gain, now, 0.22, now + 0.45);

    osc.connect(oscGain);
    oscGain.connect(this.sfxGain);
    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(this.sfxGain);

    osc.start(now);
    noise.start(now);
    osc.stop(now + 0.42);
    noise.stop(now + 0.47);
    noise.onended = () => {
      this.activeVoiceCount--;
      osc.disconnect();
      oscGain.disconnect();
      noise.disconnect();
      filter.disconnect();
      noiseGain.disconnect();
    };
  }

  /** Band-passed squelch blip that opens a rival radio transmission. */
  playRadioChirp() {
    if (!this.ctx || !this.isUnlocked || this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;
    const now = this.ctx.currentTime;

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const band = this.ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.setValueAtTime(1800, now);
    band.Q.setValueAtTime(9, now);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.18, now + 0.01);
    gain.gain.setValueAtTime(0.18, now + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    noise.connect(band);
    band.connect(gain);
    gain.connect(this.sfxGain);
    noise.start(now);
    noise.stop(now + 0.13);
    noise.onended = () => {
      this.activeVoiceCount--;
      noise.disconnect();
      band.disconnect();
      gain.disconnect();
    };
  }

  /**
   * Start-light beep: a short square blip for 3-2-1 and a longer, octave-up tone for GO.
   * @param {boolean} isGo
   */
  playCountdownBeep(isGo) {
    if (!this.ctx || !this.isUnlocked || this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;
    const now = this.ctx.currentTime;
    const len = isGo ? 0.55 : 0.16;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(isGo ? 880 : 440, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.2, now + 0.008);
    gain.gain.setValueAtTime(0.2, now + len * 0.7);
    gain.gain.exponentialRampToValueAtTime(0.001, now + len);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + len + 0.01);
    osc.onended = () => {
      this.activeVoiceCount--;
      osc.disconnect();
      gain.disconnect();
    };
  }

  /** Positive two-tone confirmation for purchases, installs and selections. */
  playUiConfirm() {
    if (!this.ctx || !this.isUnlocked || this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.setValueAtTime(990, now + 0.07);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.16, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.21);
    osc.onended = () => {
      this.activeVoiceCount--;
      osc.disconnect();
      gain.disconnect();
    };
  }

  // --- Adaptive Synthwave Soundtrack (§5.2) ---
  /**
   * Choose the composition for a circuit. Circuits beyond the track list wrap around.
   * @param {number} circuitIndex
   */
  setMusicTrack(circuitIndex) {
    const n = SYNTHWAVE_TRACKS.length;
    this.musicTrackIndex = ((circuitIndex % n) + n) % n;
    if (this.sequencer) this.sequencer.setTrack(this.musicTrackIndex);
  }

  /** @returns {{id: string, title: string, bpm: number}} the composition that is (or will be) playing */
  getCurrentMusicTrack() {
    return SYNTHWAVE_TRACKS[this.musicTrackIndex];
  }

  get isPlayingMusic() {
    return !!(this.sequencer && this.sequencer.isPlaying);
  }

  startMusic() {
    this.musicWanted = true;
    if (!this.ctx || !this.isUnlocked || !this.sequencer) return;
    this._lastAdaptiveSpeed = -1;
    this.sequencer.start();
  }

  stopMusic() {
    this.musicWanted = false;
    if (this.sequencer) this.sequencer.stop();
    this.isBossActive = false;
    this.setTunnelAcoustics(false);
    if (this.engineGain && this.ctx) {
      this.engineGain.gain.setTargetAtTime(0.001, this.ctx.currentTime, 0.1);
    }
  }

  /** Short metallic double-blip played while the pit strip repairs the hull. */
  playPitRepairTick() {
    if (!this.ctx || !this.isUnlocked || this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const base = 1320 * (0.97 + Math.random() * 0.06);
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.setValueAtTime(base * 1.26, now + 0.06);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.16, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.17);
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
    const volJitter = 0.16 + Math.random() * 0.04;

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(880 * pitchJitter, now);
    osc.frequency.exponentialRampToValueAtTime(110 * pitchJitter, now + 0.12);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2500 * pitchJitter, now);
    filter.frequency.exponentialRampToValueAtTime(300, now + 0.12);

    strike(gain.gain, now, volJitter, now + 0.12);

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

    strike(gain.gain, now, 0.25, now + 0.35);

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

    strike(gain.gain, now, 0.18, now + 0.1);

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

  /** Rising thruster chirp. */
  playJump() {
    this._playTone('triangle', 170, 520, 0.2, 0.3);
  }

  /** Suspension thud, louder for a harder landing. @param {number} impact vertical speed (m/s) */
  playLanding(impact) {
    this._playTone('sine', 120, 38, 0.24, Math.min(0.7, impact * 0.03));
  }

  playFall() {
    this._playTone('sawtooth', 420, 55, 0.8, 0.22);
  }

  playRespawn() {
    this._playTone('triangle', 260, 780, 0.3, 0.3);
  }

  _playTone(type, fromHz, toHz, seconds, level) {
    if (!this.ctx || !this.isUnlocked || level <= 0 || this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(fromHz, now);
    osc.frequency.exponentialRampToValueAtTime(toHz, now + seconds);
    strike(gain.gain, now, level, now + seconds);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + seconds + 0.02);
    osc.onended = () => {
      this.activeVoiceCount--;
      osc.disconnect();
      gain.disconnect();
    };
  }

  /** Short burst of air: noise through a falling band-pass. */
  playDodgeWhoosh() {
    if (!this.ctx || !this.isUnlocked || !this.noiseBuffer || this.activeVoiceCount >= this.MAX_VOICES) return;
    this.activeVoiceCount++;

    const now = this.ctx.currentTime;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const band = this.ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.setValueAtTime(1.1, now);
    band.frequency.setValueAtTime(2600, now);
    band.frequency.exponentialRampToValueAtTime(500, now + 0.24);
    const gain = this.ctx.createGain();
    strike(gain.gain, now, 0.4, now + 0.26);

    noise.connect(band);
    band.connect(gain);
    gain.connect(this.sfxGain);
    noise.start(now, Math.random() * 0.2);
    noise.stop(now + 0.28);
    noise.onended = () => {
      this.activeVoiceCount--;
      noise.disconnect();
      band.disconnect();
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

    strike(outGain.gain, now, 0.45, now + 0.42);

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

    strike(gain.gain, now, 0.65, now + 0.68);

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

    strike(gain.gain, now, 0.14, now + 0.05);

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

  /**
   * Nitrous ignition: a filtered-noise "whoosh" sweeping up, a sub-bass thump that
   * drops in pitch, and a soft detuned-saw rise behind a closing low-pass. Replaces a
   * bare unfiltered saw sweep, which sounded like a harsh buzz.
   */
  playBoostSweep() {
    if (!this.ctx || !this.isUnlocked || !this.noiseBuffer) return;
    if (this.activeVoiceCount >= this.MAX_VOICES - 2) return;
    this.activeVoiceCount += 3;

    const now = this.ctx.currentTime;
    const dur = 0.75;
    const out = this.ctx.createGain();
    out.gain.setValueAtTime(1, now);
    out.connect(this.sfxGain);

    // 1. Air whoosh: noise through a band-pass sweeping 350 Hz -> 3.2 kHz
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const band = this.ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.setValueAtTime(1.4, now);
    band.frequency.setValueAtTime(350, now);
    band.frequency.exponentialRampToValueAtTime(3200, now + dur * 0.8);
    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, now);
    noiseGain.gain.linearRampToValueAtTime(0.32, now + 0.12);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    noise.connect(band);
    band.connect(noiseGain);
    noiseGain.connect(out);

    // 2. Sub thump: sine dropping 110 -> 42 Hz
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, now);
    sub.frequency.exponentialRampToValueAtTime(42, now + 0.3);
    const subGain = this.ctx.createGain();
    strike(subGain.gain, now, 0.42, now + 0.38);
    sub.connect(subGain);
    subGain.connect(out);

    // 3. Turbine rise: two detuned saws, low-passed so only the body comes through
    const sawA = this.ctx.createOscillator();
    const sawB = this.ctx.createOscillator();
    sawA.type = 'sawtooth';
    sawB.type = 'sawtooth';
    sawA.frequency.setValueAtTime(90, now);
    sawB.frequency.setValueAtTime(90 * 1.012, now);
    sawA.frequency.exponentialRampToValueAtTime(260, now + dur);
    sawB.frequency.exponentialRampToValueAtTime(260 * 1.012, now + dur);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.setValueAtTime(0.8, now);
    lp.frequency.setValueAtTime(500, now);
    lp.frequency.exponentialRampToValueAtTime(1600, now + dur * 0.6);
    const sawGain = this.ctx.createGain();
    sawGain.gain.setValueAtTime(0.0001, now);
    sawGain.gain.linearRampToValueAtTime(0.09, now + 0.18);
    sawGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    sawA.connect(lp);
    sawB.connect(lp);
    lp.connect(sawGain);
    sawGain.connect(out);

    noise.start(now, Math.random() * 0.2);
    sub.start(now);
    sawA.start(now);
    sawB.start(now);
    const stopAt = now + dur + 0.05;
    noise.stop(stopAt);
    sub.stop(stopAt);
    sawA.stop(stopAt);
    sawB.stop(stopAt);

    sawA.onended = () => {
      this.activeVoiceCount = Math.max(0, this.activeVoiceCount - 3);
      for (const n of [noise, band, noiseGain, sub, subGain, sawA, sawB, lp, sawGain, out]) n.disconnect();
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
    strike(gain.gain, now, heavy ? 0.8 : 0.45, now + (heavy ? 0.85 : 0.5));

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

    strike(gain.gain, now, 0.35, now + 1.45);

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

    strike(gain.gain, now, 0.4, now + 0.15);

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

    strike(gain.gain, now, 0.45, now + 1.55);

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
    strike(gain.gain, now, nuclear ? 1.0 : 0.65, now + (nuclear ? 2.5 : 1.3));

    // Sub-bass thump oscillator
    const subOsc = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(80, now);
    subOsc.frequency.exponentialRampToValueAtTime(25, now + 0.8);
    strike(subGain.gain, now, 0.8, now + 0.85);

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
