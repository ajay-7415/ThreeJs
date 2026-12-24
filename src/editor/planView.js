// @ts-check
/**
 * CYBERDRIVE 2099 — Track editor plan view: top-down 2D drawing of the track with
 * pan/zoom and hit testing.
 *
 * World x maps to screen right, world -z (forward) to screen up. The road is drawn at
 * its real width, coloured by height; feature zones, the start line, control points
 * and validation markers are layered on top. Without a 2D context (tests, very old
 * browsers) drawing is skipped but transforms and hit tests still work.
 */

import { VALIDATION_RULES } from './trackValidator.js';

/** @typedef {import('./editorDocument.js').EditorDocument} EditorDocument */

export const FEATURE_COLORS = Object.freeze({
  ramp: '#ff9900',
  tunnel: '#9933ff',
  split: '#00a2ff',
  pit: '#00ff66',
  ice: '#bfefff',
  boost: '#ff007f',
  gap: '#ff3333'
});

const SAMPLE_STEP = 6;
const POINT_RADIUS = 7;
const MIN_SCALE = 0.02;
const MAX_SCALE = 8;

export class PlanView {
  /**
   * @param {HTMLCanvasElement|null} canvas
   */
  constructor(canvas) {
    this.canvas = canvas;
    /** @type {CanvasRenderingContext2D|null} */
    this.ctx = null;
    try {
      this.ctx = canvas ? canvas.getContext('2d') : null;
    } catch {
      this.ctx = null; // jsdom without canvas support
    }
    this.width = canvas ? canvas.width || 800 : 800;
    this.height = canvas ? canvas.height || 600 : 600;
    this.pixelRatio = 1; // device pixels per CSS pixel; all view maths is in CSS pixels
    this.scale = 1; // pixels per metre
    this.offsetX = this.width / 2; // screen x of world x = 0
    this.offsetY = this.height / 2; // screen y of world z = 0
    /** @type {{ x: number, y: number }} */
    this._out = { x: 0, y: 0 };
  }

  /** @param {number} width @param {number} height @param {number} [pixelRatio] */
  resize(width, height, pixelRatio = 1) {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const cx = this.width / 2;
    const cy = this.height / 2;
    // keep the world point at the centre of the view in the centre
    const wx = (cx - this.offsetX) / this.scale;
    const wz = (cy - this.offsetY) / this.scale;
    this.width = w;
    this.height = h;
    this.pixelRatio = Math.max(1, Math.min(3, pixelRatio || 1));
    if (this.canvas) {
      this.canvas.width = Math.round(w * this.pixelRatio);
      this.canvas.height = Math.round(h * this.pixelRatio);
    }
    this.offsetX = w / 2 - wx * this.scale;
    this.offsetY = h / 2 - wz * this.scale;
  }

  /**
   * @param {number} x world x
   * @param {number} z world z
   * @param {{x: number, y: number}} [out]
   */
  worldToScreen(x, z, out = this._out) {
    out.x = this.offsetX + x * this.scale;
    out.y = this.offsetY + z * this.scale;
    return out;
  }

  /**
   * @param {number} px
   * @param {number} py
   * @param {{x: number, y: number}} [out] out.x = world x, out.y = world z
   */
  screenToWorld(px, py, out = this._out) {
    out.x = (px - this.offsetX) / this.scale;
    out.y = (py - this.offsetY) / this.scale;
    return out;
  }

  /**
   * Fit the whole track (plus margin) into the view.
   * @param {EditorDocument} doc
   * @param {number} [marginPx]
   */
  fit(doc, marginPx = 40) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const sampler = doc.sampler;
    const p = { x: 0, y: 0, z: 0 };
    for (let s = 0; s <= sampler.totalLength; s += SAMPLE_STEP) {
      sampler.pointAt(s, p);
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    for (const c of doc.def.controlPoints) {
      minX = Math.min(minX, c.x);
      maxX = Math.max(maxX, c.x);
      minZ = Math.min(minZ, c.z);
      maxZ = Math.max(maxZ, c.z);
    }
    const spanX = Math.max(20, maxX - minX);
    const spanZ = Math.max(20, maxZ - minZ);
    const sx = (this.width - 2 * marginPx) / spanX;
    const sz = (this.height - 2 * marginPx) / spanZ;
    this.scale = clamp(Math.min(sx, sz), MIN_SCALE, MAX_SCALE);
    this.offsetX = this.width / 2 - ((minX + maxX) / 2) * this.scale;
    this.offsetY = this.height / 2 - ((minZ + maxZ) / 2) * this.scale;
  }

  /**
   * Zoom by `factor` keeping the world point under (px, py) fixed.
   * @param {number} px @param {number} py @param {number} factor
   */
  zoomAt(px, py, factor) {
    const next = clamp(this.scale * factor, MIN_SCALE, MAX_SCALE);
    const wx = (px - this.offsetX) / this.scale;
    const wz = (py - this.offsetY) / this.scale;
    this.scale = next;
    this.offsetX = px - wx * next;
    this.offsetY = py - wz * next;
  }

  /**
   * Scroll so world (x, z) is in the middle of the view.
   * @param {number} x @param {number} z
   */
  centreOn(x, z) {
    this.offsetX = this.width / 2 - x * this.scale;
    this.offsetY = this.height / 2 - z * this.scale;
  }

  /** @param {number} dx @param {number} dy */
  pan(dx, dy) {
    this.offsetX += dx;
    this.offsetY += dy;
  }

  /**
   * Index of the control point under (px, py), nearest first, or -1.
   * @param {EditorDocument} doc @param {number} px @param {number} py @param {number} [radiusPx]
   */
  hitPoint(doc, px, py, radiusPx = POINT_RADIUS + 5) {
    let best = -1;
    let bestD = radiusPx * radiusPx;
    const pts = doc.def.controlPoints;
    const o = { x: 0, y: 0 };
    for (let i = 0; i < pts.length; i++) {
      this.worldToScreen(pts[i].x, pts[i].z, o);
      const d = (o.x - px) ** 2 + (o.y - py) ** 2;
      if (d <= bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /**
   * Nearest arc position on the centreline to (px, py), if within `maxPx`.
   * @param {EditorDocument} doc @param {number} px @param {number} py @param {number} [maxPx]
   * @returns {number|null}
   */
  hitTrackS(doc, px, py, maxPx = 30) {
    const sampler = doc.sampler;
    const p = { x: 0, y: 0, z: 0 };
    const o = { x: 0, y: 0 };
    let bestS = null;
    let bestD = maxPx * maxPx;
    const step = Math.max(1, Math.min(SAMPLE_STEP, 4 / Math.max(this.scale, 1e-6)));
    for (let s = 0; s <= sampler.totalLength; s += step) {
      sampler.pointAt(s, p);
      this.worldToScreen(p.x, p.z, o);
      const d = (o.x - px) ** 2 + (o.y - py) ** 2;
      if (d < bestD) {
        bestD = d;
        bestS = s;
      }
    }
    return bestS;
  }

  /**
   * Index of the feature zone whose stretch of road is under (px, py), or -1.
   * @param {EditorDocument} doc @param {number} px @param {number} py
   */
  hitFeature(doc, px, py) {
    const s = this.hitTrackS(doc, px, py, Math.max(10, VALIDATION_RULES.ROAD_HALF_WIDTH * this.scale + 4));
    if (s === null) return -1;
    const zones = doc.def.featureZones;
    for (let i = zones.length - 1; i >= 0; i--) {
      if (s >= zones[i].startS && s <= zones[i].endS) return i;
    }
    return -1;
  }

  /**
   * Draw everything.
   * @param {EditorDocument} doc
   * @param {{ hoverPoint?: number, placing?: string|null, issues?: Array<{ severity: string, s: number|null }> }} [state]
   */
  draw(doc, state = {}) {
    const ctx = this.ctx;
    if (!ctx) return;
    const { width, height } = this;
    ctx.save();
    ctx.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);
    ctx.fillStyle = '#030712';
    ctx.fillRect(0, 0, width, height);
    this._drawGrid(ctx);

    const sampler = doc.sampler;
    const L = sampler.totalLength;
    const p = { x: 0, y: 0, z: 0 };
    const o = { x: 0, y: 0 };
    const roadPx = Math.max(2, VALIDATION_RULES.ROAD_HALF_WIDTH * 2 * this.scale);

    // height range for colouring
    let minY = Infinity;
    let maxY = -Infinity;
    for (const c of doc.def.controlPoints) {
      minY = Math.min(minY, c.y);
      maxY = Math.max(maxY, c.y);
    }
    const ySpan = Math.max(1, maxY - minY);

    // road body
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = roadPx + 4;
    this._strokeRange(ctx, sampler, 0, L);
    // centreline coloured by height (cyan low -> magenta high)
    ctx.lineWidth = Math.max(1.5, roadPx * 0.35);
    for (let s = 0; s < L; s += SAMPLE_STEP * 2) {
      sampler.pointAt(s + SAMPLE_STEP, p);
      const t = (p.y - minY) / ySpan;
      ctx.strokeStyle = `rgb(${Math.round(255 * t)}, ${Math.round(255 * (1 - t))}, 255)`;
      this._strokeRange(ctx, sampler, s, Math.min(L, s + SAMPLE_STEP * 2 + 1));
    }

    // feature zones as translucent overlays
    ctx.globalAlpha = 0.7;
    ctx.lineWidth = roadPx + 2;
    const sel = doc.selection;
    doc.def.featureZones.forEach((z, i) => {
      ctx.strokeStyle = FEATURE_COLORS[z.type] || '#ffffff';
      ctx.lineWidth = sel && sel.kind === 'feature' && sel.index === i ? roadPx + 8 : roadPx + 2;
      this._strokeRange(ctx, sampler, z.startS, z.endS);
    });
    ctx.globalAlpha = 1;

    // start line and direction arrow
    sampler.pointAt(0, p);
    const startX = p.x;
    const startZ = p.z;
    sampler.pointAt(Math.min(L, 12), p);
    const dirX = p.x - startX;
    const dirZ = p.z - startZ;
    const len = Math.hypot(dirX, dirZ) || 1;
    const nx = -dirZ / len;
    const nz = dirX / len;
    const hw = VALIDATION_RULES.ROAD_HALF_WIDTH + 2;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    this.worldToScreen(startX + nx * hw, startZ + nz * hw, o);
    ctx.moveTo(o.x, o.y);
    this.worldToScreen(startX - nx * hw, startZ - nz * hw, o);
    ctx.lineTo(o.x, o.y);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    this.worldToScreen(startX + (dirX / len) * 18, startZ + (dirZ / len) * 18, o);
    ctx.beginPath();
    ctx.arc(o.x, o.y, 4, 0, Math.PI * 2);
    ctx.fill();

    // validation markers
    for (const issue of state.issues || []) {
      if (issue.s === null || !Number.isFinite(issue.s)) continue;
      sampler.pointAt(issue.s, p);
      this.worldToScreen(p.x, p.z, o);
      ctx.strokeStyle = issue.severity === 'error' ? '#ef4444' : '#f59e0b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(o.x, o.y, 11, 0, Math.PI * 2);
      ctx.stroke();
    }

    // control points
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    doc.def.controlPoints.forEach((c, i) => {
      this.worldToScreen(c.x, c.z, o);
      const selected = sel && sel.kind === 'point' && sel.index === i;
      const hover = state.hoverPoint === i;
      ctx.fillStyle = selected ? '#00ffff' : hover ? '#67e8f9' : '#0f172a';
      ctx.strokeStyle = '#00ffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(o.x, o.y, selected ? POINT_RADIUS + 2 : POINT_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = selected ? '#030712' : '#e2e8f0';
      ctx.fillText(String(i + 1), o.x, o.y + 0.5);
    });

    if (state.placing) {
      ctx.fillStyle = '#ff9900';
      ctx.textAlign = 'left';
      ctx.font = '13px sans-serif';
      ctx.fillText(`Click the road to place: ${state.placing.toUpperCase()}  (Esc to cancel)`, 12, 18);
    }
    ctx.restore();
  }

  /** @param {CanvasRenderingContext2D} ctx */
  _drawGrid(ctx) {
    // 50 m grid, 250 m major lines
    const step = 50 * this.scale;
    if (step < 6) return;
    const tl = this.screenToWorld(0, 0, { x: 0, y: 0 });
    const startX = Math.floor(tl.x / 50) * 50;
    const startZ = Math.floor(tl.y / 50) * 50;
    const o = { x: 0, y: 0 };
    ctx.lineWidth = 1;
    for (let gx = startX; ; gx += 50) {
      this.worldToScreen(gx, 0, o);
      if (o.x > this.width) break;
      ctx.strokeStyle = gx % 250 === 0 ? 'rgba(0,255,255,0.12)' : 'rgba(0,255,255,0.05)';
      ctx.beginPath();
      ctx.moveTo(o.x, 0);
      ctx.lineTo(o.x, this.height);
      ctx.stroke();
    }
    for (let gz = startZ; ; gz += 50) {
      this.worldToScreen(0, gz, o);
      if (o.y > this.height) break;
      ctx.strokeStyle = gz % 250 === 0 ? 'rgba(0,255,255,0.12)' : 'rgba(0,255,255,0.05)';
      ctx.beginPath();
      ctx.moveTo(0, o.y);
      ctx.lineTo(this.width, o.y);
      ctx.stroke();
    }
  }

  /**
   * Stroke the centreline between two arc positions with the current style.
   * @param {CanvasRenderingContext2D} ctx
   * @param {import('./trackGeometry.js').TrackSampler} sampler
   * @param {number} s0 @param {number} s1
   */
  _strokeRange(ctx, sampler, s0, s1) {
    const p = { x: 0, y: 0, z: 0 };
    const o = { x: 0, y: 0 };
    ctx.beginPath();
    sampler.pointAt(s0, p);
    this.worldToScreen(p.x, p.z, o);
    ctx.moveTo(o.x, o.y);
    for (let s = s0 + SAMPLE_STEP; s < s1; s += SAMPLE_STEP) {
      sampler.pointAt(s, p);
      this.worldToScreen(p.x, p.z, o);
      ctx.lineTo(o.x, o.y);
    }
    sampler.pointAt(s1, p);
    this.worldToScreen(p.x, p.z, o);
    ctx.lineTo(o.x, o.y);
    ctx.stroke();
  }
}

/**
 * Elevation profile: height along the track, with feature zones underneath and the
 * selected point or feature highlighted.
 * @param {CanvasRenderingContext2D|null} ctx
 * @param {EditorDocument} doc
 * @param {number} width CSS pixels
 * @param {number} height CSS pixels
 * @param {number} [pixelRatio]
 */
export function drawProfile(ctx, doc, width, height, pixelRatio = 1) {
  if (!ctx) return;
  const sampler = doc.sampler;
  const L = sampler.totalLength;
  const p = { x: 0, y: 0, z: 0 };
  const cols = Math.max(2, Math.floor(width / 2));
  let minY = Infinity;
  let maxY = -Infinity;
  for (let c = 0; c <= cols; c++) {
    sampler.pointAt((c / cols) * L, p);
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (maxY - minY < 10) {
    const mid = (maxY + minY) / 2;
    minY = mid - 5;
    maxY = mid + 5;
  }
  const top = 8;
  const bottom = height - 14;
  const yOf = (/** @type {number} */ y) => bottom - ((y - minY) / (maxY - minY)) * (bottom - top);
  const xOf = (/** @type {number} */ s) => (s / L) * width;

  ctx.save();
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  ctx.fillStyle = '#050b18';
  ctx.fillRect(0, 0, width, height);

  // feature bands along the bottom
  const sel = doc.selection;
  doc.def.featureZones.forEach((z, i) => {
    ctx.fillStyle = FEATURE_COLORS[z.type] || '#ffffff';
    ctx.globalAlpha = sel && sel.kind === 'feature' && sel.index === i ? 0.9 : 0.5;
    ctx.fillRect(xOf(z.startS), height - 10, Math.max(2, xOf(z.endS) - xOf(z.startS)), 8);
  });
  ctx.globalAlpha = 1;

  // height curve
  ctx.beginPath();
  for (let c = 0; c <= cols; c++) {
    const s = (c / cols) * L;
    sampler.pointAt(s, p);
    if (c === 0) ctx.moveTo(xOf(s), yOf(p.y));
    else ctx.lineTo(xOf(s), yOf(p.y));
  }
  ctx.strokeStyle = '#00ffff';
  ctx.lineWidth = 2;
  ctx.stroke();

  // control point ticks
  const n = doc.def.controlPoints.length;
  for (let i = 0; i < n; i++) {
    const s = sampler.sAtControlPoint(i);
    sampler.pointAt(s, p);
    const selected = sel && sel.kind === 'point' && sel.index === i;
    ctx.fillStyle = selected ? '#ffffff' : '#0891b2';
    ctx.beginPath();
    ctx.arc(xOf(s), yOf(p.y), selected ? 4 : 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#64748b';
  ctx.font = '10px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(`${Math.round(maxY)} m`, 4, 0);
  ctx.textBaseline = 'bottom';
  ctx.fillText(`${Math.round(minY)} m`, 4, bottom);
  ctx.restore();
}

/** @param {number} v @param {number} lo @param {number} hi */
function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
