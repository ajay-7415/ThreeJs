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

    // 1. Cyber Dark Background with Gridlines
    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = 'rgba(0, 240, 255, 0.08)';
    ctx.lineWidth = 1;
    const gridCols = 8;
    const gridRows = 4;
    for (let c = 1; c < gridCols; c++) {
      const gx = (c / gridCols) * width;
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, height);
      ctx.stroke();
    }
    for (let r = 1; r < gridRows; r++) {
      const gy = (r / gridRows) * height;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(width, gy);
      ctx.stroke();
    }

    // Graph plotting bounds
    const padX = 14;
    const padY = 16;
    const plotW = width - padX * 2;
    const plotH = height - padY * 2;

    // 2. Draw Boost Energy Area (Amber Fill)
    ctx.fillStyle = 'rgba(255, 170, 0, 0.12)';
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

    // 3. Draw Shield Integrity Line (Emerald Curve)
    ctx.strokeStyle = '#00ff88';
    ctx.lineWidth = 2;
    ctx.shadowColor = 'rgba(0, 255, 136, 0.55)';
    ctx.shadowBlur = 6;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const x = padX + (i / (count - 1)) * plotW;
      const sPct = telemetryMonitor.shieldSeries[i] / 100;
      const y = height - padY - sPct * (plotH * 0.85);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // 4. Draw Speed Curve (Cyan Neon Line)
    const peakSpeed = Math.max(120, telemetryMonitor.peakSpeedKmh);
    ctx.strokeStyle = '#00f0ff';
    ctx.lineWidth = 2.5;
    ctx.shadowColor = 'rgba(0, 240, 255, 0.85)';
    ctx.shadowBlur = 10;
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

    // 5. Legend & Labels
    ctx.shadowBlur = 0;
    ctx.font = '10px "Orbitron", monospace';
    ctx.fillStyle = '#00f0ff';
    ctx.fillText(`SPEED (PEAK ${Math.round(telemetryMonitor.peakSpeedKmh)} KM/H)`, padX + 6, padY + 12);
    ctx.fillStyle = '#00ff88';
    ctx.fillText('SHIELD INTEGRITY', padX + 175, padY + 12);
    ctx.fillStyle = '#ffaa00';
    ctx.fillText('NITROUS CHARGE', padX + 310, padY + 12);

    ctx.restore();
  }

  _drawPlaceholder(ctx, width, height) {
    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, width, height);
    ctx.font = '12px "Orbitron", monospace';
    ctx.fillStyle = 'rgba(0, 240, 255, 0.4)';
    ctx.textAlign = 'center';
    ctx.fillText('NO TELEMETRY RECORDED FOR CURRENT SESSION', width * 0.5, height * 0.5);
  }
}

export const telemetryCharts = new TelemetryCharts();
