/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Real-Time Race Telemetry & Diagnostics Monitor
 * GEMINI.md §1.2 & §9 Standard:
 * - Pre-allocated fixed-capacity Float32Array time-series channels (Speed, Shield, Boost, Combo, FrameMs)
 * - Captures 1 Hz run telemetry for post-race Canvas2D telemetry graphing
 * - Tracks 30-minute soak stability metrics (peak frame time, average FPS, GC/memory guard)
 */

const MAX_TELEMETRY_SAMPLES = 1800; // 30 minutes at 1 Hz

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

    const safeMs = Math.max(1, frameMs || 16.6);
    this.avgFrameMs = this.avgFrameMs * 0.96 + safeMs * 0.04;
    const fps = Math.round(1000 / safeMs);
    if (fps > 0 && fps < this.minFps) this.minFps = fps;
    if (fps > this.maxFps) this.maxFps = fps;

    this.sampleAccumulator += dt;
    if (this.sampleAccumulator >= this.sampleInterval) {
      this.sampleAccumulator -= this.sampleInterval;
      if (this.sampleCount < MAX_TELEMETRY_SAMPLES) {
        const idx = this.sampleCount;
        this.speedSeries[idx] = speedKmh;
        this.shieldSeries[idx] = shieldPct;
        this.boostSeries[idx] = boostPct;
        this.comboSeries[idx] = combo;
        this.frameTimeSeries[idx] = this.avgFrameMs;
        this.sampleCount++;
      }
    }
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

