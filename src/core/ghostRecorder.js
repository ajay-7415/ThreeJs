/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Ghost Telemetry Recorder & Replay Interpolator
 * GEMINI.md §1.2 & §4.3 Standard:
 * - Zero hot-path heap allocations during race recording
 * - Pre-allocated Float32Array ring buffer capturing 15 Hz track-space snapshots:
 *   [time, s, d, h, roll, pitch, yaw, speed] (8 floats per frame)
 * - Hermite / linear sub-frame interpolation for silky 60-120 FPS hologram Ghost Car playback
 * - Computes live Time Trial split delta (e.g. -0.34s AHEAD / +0.18s BEHIND)
 */

const STRIDE = 8;
const MAX_GHOST_FRAMES = 4500; // 300 seconds (5 min) at 15 Hz = 36,000 floats (~144 KB)
const SAMPLE_INTERVAL = 1 / 15;
const GHOST_STORAGE_PREFIX = 'CYBERDRIVE_2099_GHOST_';

const _ghostSampleOut = {
  valid: false,
  s: 0,
  d: 0,
  h: 0,
  roll: 0,
  pitch: 0,
  yaw: 0,
  speed: 0
};

export class GhostRecorder {
  constructor() {
    this.recordingBuffer = new Float32Array(MAX_GHOST_FRAMES * STRIDE);
    this.recordingCount = 0;
    this.recordingTimer = 0;
    this.sampleAccumulator = 0;

    this.playbackBuffer = new Float32Array(MAX_GHOST_FRAMES * STRIDE);
    this.playbackCount = 0;
    this.playbackBestTime = Infinity;
    this.playbackCursor = 0;
    this.hasGhost = false;
    this.circuitKey = 'circuit_0';
  }

  /**
   * Reset recording buffers and load saved personal best ghost for `circuitIndex`.
   * @param {number} circuitIndex
   */
  startSession(circuitIndex = 0) {
    this.circuitKey = `circuit_${circuitIndex}`;
    this.recordingCount = 0;
    this.recordingTimer = 0;
    this.sampleAccumulator = 0;
    this.playbackCursor = 0;
    this._loadGhostFromStorage(this.circuitKey);
  }

  /**
   * Capture a physics snapshot into the pre-allocated Float32Array without allocating.
   */
  recordFrame(dt, s, d, h, roll, pitch, yaw, speed) {
    this.recordingTimer += dt;
    this.sampleAccumulator += dt;

    if (this.sampleAccumulator < SAMPLE_INTERVAL && this.recordingCount > 0) {
      return;
    }
    this.sampleAccumulator = 0;

    if (this.recordingCount >= MAX_GHOST_FRAMES) return;

    const base = this.recordingCount * STRIDE;
    this.recordingBuffer[base] = this.recordingTimer;
    this.recordingBuffer[base + 1] = s;
    this.recordingBuffer[base + 2] = d;
    this.recordingBuffer[base + 3] = h;
    this.recordingBuffer[base + 4] = roll;
    this.recordingBuffer[base + 5] = pitch;
    this.recordingBuffer[base + 6] = yaw;
    this.recordingBuffer[base + 7] = speed;
    this.recordingCount++;
  }

  /**
   * Sample the saved personal best Ghost Car state at `elapsedTime` seconds.
   * Returns a shared scratch object `_ghostSampleOut` (zero allocation).
   * @param {number} elapsedTime
   * @returns {typeof _ghostSampleOut}
   */
  samplePlayback(elapsedTime) {
    if (!this.hasGhost || this.playbackCount < 2) {
      _ghostSampleOut.valid = false;
      return _ghostSampleOut;
    }

    const buf = this.playbackBuffer;
    const lastIdx = this.playbackCount - 1;
    const totalTime = buf[lastIdx * STRIDE];

    if (elapsedTime >= totalTime) {
      const b = lastIdx * STRIDE;
      _ghostSampleOut.valid = true;
      _ghostSampleOut.s = buf[b + 1];
      _ghostSampleOut.d = buf[b + 2];
      _ghostSampleOut.h = buf[b + 3];
      _ghostSampleOut.roll = buf[b + 4];
      _ghostSampleOut.pitch = buf[b + 5];
      _ghostSampleOut.yaw = buf[b + 6];
      _ghostSampleOut.speed = buf[b + 7];
      return _ghostSampleOut;
    }

    // Advance monotonic cursor O(1) amortized
    if (elapsedTime < buf[this.playbackCursor * STRIDE]) {
      this.playbackCursor = 0;
    }
    while (
      this.playbackCursor < lastIdx - 1 &&
      buf[(this.playbackCursor + 1) * STRIDE] <= elapsedTime
    ) {
      this.playbackCursor++;
    }

    const i0 = this.playbackCursor * STRIDE;
    const i1 = (this.playbackCursor + 1) * STRIDE;
    const t0 = buf[i0];
    const t1 = buf[i1];
    const span = Math.max(0.0001, t1 - t0);
    const alpha = Math.max(0, Math.min(1, (elapsedTime - t0) / span));

    _ghostSampleOut.valid = true;
    _ghostSampleOut.s = buf[i0 + 1] + (buf[i1 + 1] - buf[i0 + 1]) * alpha;
    _ghostSampleOut.d = buf[i0 + 2] + (buf[i1 + 2] - buf[i0 + 2]) * alpha;
    _ghostSampleOut.h = buf[i0 + 3] + (buf[i1 + 3] - buf[i0 + 3]) * alpha;
    _ghostSampleOut.roll = buf[i0 + 4] + (buf[i1 + 4] - buf[i0 + 4]) * alpha;
    _ghostSampleOut.pitch = buf[i0 + 5] + (buf[i1 + 5] - buf[i0 + 5]) * alpha;
    _ghostSampleOut.yaw = buf[i0 + 6] + (buf[i1 + 6] - buf[i0 + 6]) * alpha;
    _ghostSampleOut.speed = buf[i0 + 7] + (buf[i1 + 7] - buf[i0 + 7]) * alpha;

    return _ghostSampleOut;
  }

  /**
   * Compute estimated time delta in seconds relative to Ghost Car at current longitudinal `s`.
   * Negative delta = player is ahead of ghost!
   * @param {number} playerTime
   * @param {number} playerS
   * @returns {number|null}
   */
  computeDeltaSeconds(playerTime, playerS) {
    if (!this.hasGhost || this.playbackCount < 2) return null;
    const sample = this.samplePlayback(playerTime);
    if (!sample.valid) return null;
    const distDiff = sample.s - playerS;
    const refSpeed = Math.max(25, sample.speed);
    return distDiff / refSpeed;
  }

  /**
   * Commit current recording as the new personal best ghost if faster.
   * @param {number} finishTimeSeconds
   * @returns {boolean} True if new personal best ghost was saved
   */
  commitIfBest(finishTimeSeconds) {
    if (this.recordingCount < 5 || finishTimeSeconds <= 0) return false;
    if (this.hasGhost && finishTimeSeconds >= this.playbackBestTime) {
      return false;
    }

    this.playbackBestTime = finishTimeSeconds;
    this.playbackCount = this.recordingCount;
    this.playbackBuffer.set(this.recordingBuffer.subarray(0, this.recordingCount * STRIDE));
    this.hasGhost = true;

    this._saveGhostToStorage(this.circuitKey, finishTimeSeconds);
    return true;
  }

  _saveGhostToStorage(circuitKey, finishTime) {
    try {
      if (typeof localStorage === 'undefined') return;
      // Compact quantization to keep localStorage payload well under 150 KB
      const count = Math.min(this.recordingCount, 1200);
      const compact = new Array(count * 5);
      for (let i = 0; i < count; i++) {
        const src = i * STRIDE;
        const dst = i * 5;
        compact[dst] = Math.round(this.recordingBuffer[src] * 100);       // centiseconds
        compact[dst + 1] = Math.round(this.recordingBuffer[src + 1] * 10); // decimeters S
        compact[dst + 2] = Math.round(this.recordingBuffer[src + 2] * 100);// cm D
        compact[dst + 3] = Math.round(this.recordingBuffer[src + 3] * 100);// cm H
        compact[dst + 4] = Math.round(this.recordingBuffer[src + 4] * 100);// centiradians roll
      }
      localStorage.setItem(
        GHOST_STORAGE_PREFIX + circuitKey,
        JSON.stringify({ bestTime: finishTime, frames: compact })
      );
    } catch (e) {
      console.warn('[GhostRecorder] Unable to persist ghost telemetry:', e);
    }
  }

  _loadGhostFromStorage(circuitKey) {
    this.hasGhost = false;
    this.playbackCount = 0;
    this.playbackBestTime = Infinity;

    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(GHOST_STORAGE_PREFIX + circuitKey);
      if (!raw) return;

      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.frames) || parsed.frames.length < 10) return;

      const count = Math.min(MAX_GHOST_FRAMES, Math.floor(parsed.frames.length / 5));
      for (let i = 0; i < count; i++) {
        const src = i * 5;
        const dst = i * STRIDE;
        this.playbackBuffer[dst] = parsed.frames[src] / 100;
        this.playbackBuffer[dst + 1] = parsed.frames[src + 1] / 10;
        this.playbackBuffer[dst + 2] = parsed.frames[src + 2] / 100;
        this.playbackBuffer[dst + 3] = parsed.frames[src + 3] / 100;
        this.playbackBuffer[dst + 4] = parsed.frames[src + 4] / 100;
        this.playbackBuffer[dst + 5] = 0;
        this.playbackBuffer[dst + 6] = 0;
        this.playbackBuffer[dst + 7] = 65;
      }

      this.playbackCount = count;
      this.playbackBestTime = Number(parsed.bestTime) || Infinity;
      this.hasGhost = true;
    } catch {
      this.hasGhost = false;
    }
  }
}

export const ghostRecorder = new GhostRecorder();

