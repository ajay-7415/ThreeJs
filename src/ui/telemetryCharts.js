/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Post-Race Canvas2D Telemetry & Diagnostics Visualizer
 * GEMINI.md §1.2 & §9 Standard:
 * - High-DPI Canvas2D rendering for Speed, Shield, Boost, and Combo curves
 * - Crisp cyberpunk neon aesthetic with gridlines, threshold markers, and glow
 * - Summary telemetry report (peak speed, airtime, drift duration, accuracy, average FPS)
 */

import { telemetryMonitor } from '../core/telemetryMonitor.js';

export class TelemetryCharts {
  constructor(canvasElement = null) {
    this.canvas = canvasElement;
    this.ctx = null;
    if (this.canvas) {
      this.ctx = this.canvas.getContext('2d');
    }
  }

  setCanvas(canvasElement) {
    this.canvas = canvasElement;
    if (this.canvas) {
      this.ctx = this.canvas.getContext('2d');
    }
  }

  render(width = 720, height = 240) {
    if (!this.canvas || !this.ctx) return;

    const dpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    // Draw at the width the chart box actually has (QA: a fixed 680 px canvas overflowed
    // the results card, badly on phones). Falls back to the requested width when hidden.
    const fit = this.canvas.parentElement ? this.canvas.parentElement.clientWidth : 0;
    if (fit > 0) {
      const cs = typeof getComputedStyle === 'function' ? getComputedStyle(this.canvas.parentElement) : null;
      const pad = cs ? (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0) : 0;
      width = Math.max(200, Math.floor(fit - pad));
    }
    this.canvas.width = width * dpr;
    this.canvas.height = height * dpr;
    this.canvas.style.width = '100%';
    this.canvas.style.height = `${height}px`;

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(dpr, dpr);

    const count = telemetryMonitor.sampleCount;
    if (count < 2) {
      this._drawPlaceholder(ctx, width, height);
      ctx.restore();
      return;
    }

    // The names of the curves are in the page, above the canvas.
    ctx.strokeStyle = '#ffffff1f';
    ctx.lineWidth = 1;
    for (let row = 1; row < 4; row++) {
      const y = Math.round((row / 4) * height) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Graph plotting bounds
    const padX = 0;
    const padY = 4;
    const plotW = width - padX * 2;
    const plotH = height - padY * 2;

    // 2. Draw Boost Energy Area (amber area)
    ctx.fillStyle = 'rgba(255, 176, 46, 0.35)';
    ctx.beginPath();
    ctx.moveTo(padX, height - padY);
    for (let i = 0; i < count; i++) {
      const x = padX + (i / (count - 1)) * plotW;
      const bPct = telemetryMonitor.boostSeries[i] / 100;
      const y = height - padY - bPct * (plotH * 0.45);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(padX + plotW, height - padY);
    ctx.closePath();
    ctx.fill();

    // 3. Draw Shield Integrity Line (white)
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const x = padX + (i / (count - 1)) * plotW;
      const sPct = telemetryMonitor.shieldSeries[i] / 100;
      const y = height - padY - sPct * (plotH * 0.85);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // 4. Draw Speed Curve (accent)
    const peakSpeed = Math.max(120, telemetryMonitor.peakSpeedKmh);
    ctx.strokeStyle = '#48f7d6';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const x = padX + (i / (count - 1)) * plotW;
      const speed = telemetryMonitor.speedSeries[i];
      const norm = speed / peakSpeed;
      const y = height - padY - norm * plotH;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.restore();
  }

  _drawPlaceholder(ctx, width, height) {
    ctx.font = '600 16px "Rajdhani", sans-serif';
    ctx.fillStyle = '#c3d2e2';
    ctx.textAlign = 'center';
    ctx.fillText('This run was too short to draw', width * 0.5, height * 0.5);
  }
}

export const telemetryCharts = new TelemetryCharts();
