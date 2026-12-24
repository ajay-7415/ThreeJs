/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Real-Time Race Telemetry & Diagnostics Monitor
 * GEMINI.md §1.2 & §9 Standard:
 * - Pre-allocated fixed-capacity Float32Array time-series channels (Speed, Shield, Boost, Combo, FrameMs)
 * - Captures 1 Hz run telemetry (the highest speed of each second) for post-race Canvas2D telemetry graphing
 * - Tracks 30-minute soak stability metrics (peak frame time, average FPS, GC/memory guard)
 */

const MAX_TELEMETRY_SAMPLES = 1800; // 30 minutes at 1 Hz, longer runs at a lower rate

export class TelemetryMonitor {
  constructor() {
    this.speedSeries = new Float32Array(MAX_TELEMETRY_SAMPLES);
    this.shieldSeries = new Float32Array(MAX_TELEMETRY_SAMPLES);
    this.boostSeries = new Float32Array(MAX_TELEMETRY_SAMPLES);
    this.comboSeries = new Float32Array(MAX_TELEMETRY_SAMPLES);
    this.frameTimeSeries = new Float32Array(MAX_TELEMETRY_SAMPLES);

    this.sampleCount = 0;
    this.sampleAccumulator = 0;
    this.sampleInterval = 1.0;
    /** Highest speed since the last sample: a graph of single moments would miss short peaks. */
    this._intervalPeakKmh = 0;
    this._lastShieldPct = 0;
    this._lastBoostPct = 0;
    this._lastCombo = 0;

    // Run aggregates
    this.peakSpeedKmh = 0;
    this.totalAirtimeSeconds = 0;
    this.totalDriftSeconds = 0;
    this.totalSlipstreamSeconds = 0;
    this.totalDamageTaken = 0;
    this.totalDamageDealt = 0;
    this.barrelRollsCompleted = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;

    // Performance diagnostics
    this.minFps = 999;
    this.maxFps = 0;
    this.avgFrameMs = 16.6;
  }

  reset() {
    this.sampleCount = 0;
    this.sampleAccumulator = 0;
    this.sampleInterval = 1.0;
    this._intervalPeakKmh = 0;
    this.peakSpeedKmh = 0;
    this.totalAirtimeSeconds = 0;
    this.totalDriftSeconds = 0;
    this.totalSlipstreamSeconds = 0;
    this.totalDamageTaken = 0;
    this.totalDamageDealt = 0;
    this.barrelRollsCompleted = 0;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.minFps = 999;
    this.maxFps = 0;
    this.avgFrameMs = 16.6;
  }

  recordSample(speedKmh, shieldPct, boostPct, combo) {
    if (this.sampleCount < MAX_TELEMETRY_SAMPLES) {
      const idx = this.sampleCount++;
      this.speedSeries[idx] = speedKmh;
      this.shieldSeries[idx] = shieldPct;
      this.boostSeries[idx] = boostPct;
      this.comboSeries[idx] = combo;
    }
  }

  recordFrameMetrics(dt, speedKmh, shieldPct, boostPct, combo, frameMs) {
    if (speedKmh > this.peakSpeedKmh) {
      this.peakSpeedKmh = speedKmh;
    }
    if (speedKmh > this._intervalPeakKmh) this._intervalPeakKmh = speedKmh;

    const safeMs = Math.max(1, frameMs || 16.6);
    this.avgFrameMs = this.avgFrameMs * 0.96 + safeMs * 0.04;
    const fps = Math.round(1000 / safeMs);
    if (fps > 0 && fps < this.minFps) this.minFps = fps;
    if (fps > this.maxFps) this.maxFps = fps;

    this._lastShieldPct = shieldPct;
    this._lastBoostPct = boostPct;
    this._lastCombo = combo;
    this.sampleAccumulator += dt;
    if (this.sampleAccumulator >= this.sampleInterval) {
      this.sampleAccumulator -= this.sampleInterval;
      this._storeSample();
    }
  }

  /** The run is over: also keep what happened since the last sample. */
  finish() {
    if (this._intervalPeakKmh > 0) this._storeSample();
    this.sampleAccumulator = 0;
  }

  _storeSample() {
    if (this.sampleCount === MAX_TELEMETRY_SAMPLES) this._halveSamples();
    const idx = this.sampleCount++;
    this.speedSeries[idx] = this._intervalPeakKmh;
    this.shieldSeries[idx] = this._lastShieldPct;
    this.boostSeries[idx] = this._lastBoostPct;
    this.comboSeries[idx] = this._lastCombo;
    this.frameTimeSeries[idx] = this.avgFrameMs;
    this._intervalPeakKmh = 0;
  }

  /** A run longer than the series: go on at half the sample rate instead of cutting its end off. */
  _halveSamples() {
    const half = MAX_TELEMETRY_SAMPLES / 2;
    for (let i = 0; i < half; i++) {
      this.speedSeries[i] = Math.max(this.speedSeries[2 * i], this.speedSeries[2 * i + 1]);
      this.shieldSeries[i] = this.shieldSeries[2 * i + 1];
      this.boostSeries[i] = this.boostSeries[2 * i + 1];
      this.comboSeries[i] = this.comboSeries[2 * i + 1];
      this.frameTimeSeries[i] = this.frameTimeSeries[2 * i + 1];
    }
    this.sampleCount = half;
    this.sampleInterval *= 2;
  }

  getAccuracyPercent() {
    if (this.shotsFired === 0) return 100;
    return Math.min(100, Math.round((this.shotsHit / this.shotsFired) * 100));
  }

  getSummary() {
    return {
      samples: this.sampleCount,
      peakSpeedKmh: Math.round(this.peakSpeedKmh),
      airtimeSec: Number(this.totalAirtimeSeconds.toFixed(1)),
      driftSec: Number(this.totalDriftSeconds.toFixed(1)),
      slipstreamSec: Number(this.totalSlipstreamSeconds.toFixed(1)),
      damageTaken: Math.round(this.totalDamageTaken),
      damageDealt: Math.round(this.totalDamageDealt),
      barrelRolls: this.barrelRollsCompleted,
      accuracyPct: this.getAccuracyPercent(),
      avgFrameMs: Number(this.avgFrameMs.toFixed(2))
    };
  }
}

export const telemetryMonitor = new TelemetryMonitor();

