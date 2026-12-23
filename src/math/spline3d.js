/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — 3D Parallel-Transport Spline & Track-Space Projection Math
 * GEMINI.md §1.2 & §4.2 Standard:
 * - Zero hot-path heap allocations (reusable scratch vectors and output frame objects)
 * - Continuous C1/C2 Catmull-Rom spline with Parallel-Transport / Bishop Frenet frames
 *   (no gimbal flip at vertical slopes or corkscrew loops)
 * - Supports infinite forward progression OR closed-loop / repeating lap circuits
 * - Encodes track width, banking roll, split-route skyway bifurcation, launch ramps,
 *   enclosed neon tunnel masks, and pit-lane shield repair strips directly along arc-length `s`
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';

// Pre-allocated module scratch objects (§1.2)
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _vD = new THREE.Vector3();
const _vTan = new THREE.Vector3();
const _vNorm = new THREE.Vector3();
const _vBinorm = new THREE.Vector3();
const _vUp = new THREE.Vector3(0, 1, 0);
const _vDelta = new THREE.Vector3();
const _qBank = new THREE.Quaternion();

/**
 * Reusable frame container structure populated by `evaluateFrame`.
 * @returns {TrackFrame}
 */
export function createTrackFrame() {
  return {
    s: 0,
    position: new THREE.Vector3(),
    tangent: new THREE.Vector3(0, 0, -1),
    normal: new THREE.Vector3(0, 1, 0),
    binormal: new THREE.Vector3(1, 0, 0),
    pitch: 0,
    yaw: 0,
    roll: 0,
    bankAngle: 0,
    halfWidth: CONFIG.PHYSICS.MAX_LANE_X + 2.0,
    rampHeight: 0,
    rampSlope: 0,
    tunnelFactor: 0,
    splitFactor: 0,
    splitUpperY: 0,
    splitSlope: 0,
    pitLaneSide: 0, // -1 left, 0 none, +1 right
    boostZone: 0,
    gap: 0, // progress (0..1) across a gap in the road, 0 where there is road
    boostPad: 0, // editor boost strip strength (0 = none)
    gripMultiplier: 1.0
  };
}

/**
 * Reusable track-space coordinate descriptor returned by `worldToTrackSpace`.
 */
export function createTrackCoords() {
  return {
    s: 0,
    d: 0, // lateral signed distance from centerline (+ right, - left)
    h: 0, // height above road surface along track normal
    inBounds: true,
    onSplitUpper: false
  };
}

const _defaultFrame = createTrackFrame();
const _probeFrame = createTrackFrame();
const _nextProbeFrame = createTrackFrame();

export class FrenetTrackSpline {
  constructor() {
    this.circuitIndex = 0;
    this.curveIntensity = 1.0;
    this.elevationIntensity = 1.0;
    this.baseHalfWidth = CONFIG.PHYSICS.MAX_LANE_X + 2.0;

    // Parametric spline wave coefficients per circuit (smooth deterministic continuous track)
    this.freqX1 = 0.0048;
    this.ampX1 = 16.0;
    this.freqX2 = 0.0021;
    this.ampX2 = 11.0;

    this.freqY1 = 0.0068;
    this.ampY1 = 4.5;
    this.freqY2 = 0.0145;
    this.ampY2 = 2.2;

    this.bankGain = 0.72;
    this.straightIntroLength = 65.0; // Smooth launch grid straightaway

    // Optional explicit Catmull-Rom control point override for closed circuit tests
    this.controlPoints = [];
    this.cumulativeLengths = [];
    this.totalLength = 0;
    this.useControlPoints = false;

    // Custom (editor) track: closed loops wrap s, one lap = one loop, authored banking.
    this.isCustomTrack = false;
    this.closedLoop = false;
    /** @type {Float32Array|null} per spline point (padded like controlPoints) */
    this.customBanks = null;

    // Feature Zone Schedule along arc length (repeating modulo lapLength)
    this.lapLength = CONFIG.PROGRESSION.LAP_LENGTH_METERS;
    this.featureZones = [];
    this._buildDefaultFeatures();
  }

  /**
   * Configure spline curvature, elevation, and feature density from a Circuit/Sector preset.
   * @param {number} circuitIndex
   * @param {object} [palette]
   * @param {Array<object>} [customFeatures]
   */
  configureCircuit(circuitIndex = 0, palette = null, customFeatures = null) {
    this.circuitIndex = circuitIndex;
    const p = palette || CONFIG.PROGRESSION.SECTOR_PALETTES[circuitIndex % CONFIG.PROGRESSION.SECTOR_PALETTES.length];
    this.curveIntensity = p ? (p.curveIntensity || 1.0) : 1.0;
    this.elevationIntensity = p ? (p.elevationIntensity || 1.0) : 1.0;

    // Subtle per-circuit harmonic fingerprint so every circuit feels physically distinct
    const phase = circuitIndex * 0.73;
    this.freqX1 = 0.0046 + (circuitIndex % 3) * 0.0005;
    this.ampX1 = (15.5 + Math.sin(phase) * 3.0) * this.curveIntensity;
    this.freqX2 = 0.0019 + (circuitIndex % 4) * 0.0003;
    this.ampX2 = 10.5 * this.curveIntensity;

    this.freqY1 = 0.0065 + (circuitIndex % 2) * 0.0009;
    this.ampY1 = 4.2 * this.elevationIntensity;
    this.freqY2 = 0.0135 + (circuitIndex % 5) * 0.0012;
    this.ampY2 = 2.1 * this.elevationIntensity;

    if (Array.isArray(customFeatures) && customFeatures.length > 0) {
      this.featureZones = customFeatures;
    } else {
      this._buildDefaultFeatures(p);
    }
  }

  /**
   * Set explicit 3D Catmull-Rom control points (used for custom circuits & automated continuity tests).
   * @param {Array<THREE.Vector3>} points
   */
  setControlPoints(points) {
    if (!points || points.length < 4) {
      this.useControlPoints = false;
      this.controlPoints.length = 0;
      return;
    }
    this.controlPoints = points.map((pt) => pt.clone());
    this.cumulativeLengths = [0];
    let total = 0;
    const samplesPerSeg = 20;
    const prev = new THREE.Vector3();
    const curr = new THREE.Vector3();
    const segCount = this.controlPoints.length - 3;

    this._sampleCatmullRom(0, prev);
    for (let seg = 0; seg < segCount; seg++) {
      for (let step = 1; step <= samplesPerSeg; step++) {
        const u = (seg + step / samplesPerSeg) / segCount;
        this._sampleCatmullRom(u, curr);
        total += prev.distanceTo(curr);
        prev.copy(curr);
        if (step === samplesPerSeg) {
          this.cumulativeLengths.push(total);
        }
      }
    }
    this.totalLength = Math.max(1, total);
    this.useControlPoints = true;
  }

  /**
   * Drive a custom editor track. `points` are spline points already padded with
   * Catmull-Rom ghost points (editor/trackSchema.js buildSplinePoints), so a closed
   * loop passes through every authored point and joins up seamlessly.
   * @param {{ points: Array<{x: number, y: number, z: number, bank?: number}>, closed: boolean,
   *   bankGain?: number, featureZones?: Array<object> }} track
   */
  applyCustomTrack(track) {
    if (!track || !Array.isArray(track.points) || track.points.length < 4) {
      throw new RangeError('custom track needs at least 4 spline points');
    }
    this.setControlPoints(track.points.map((p) => new THREE.Vector3(p.x, p.y, p.z)));
    this.isCustomTrack = true;
    this.closedLoop = !!track.closed;
    this.customBanks = Float32Array.from(track.points, (p) => (Number.isFinite(p.bank) ? /** @type {number} */ (p.bank) : 0));
    this.bankGain = Number.isFinite(track.bankGain) ? /** @type {number} */ (track.bankGain) : 0.72;
    this.lapLength = this.closedLoop ? this.totalLength : CONFIG.PROGRESSION.LAP_LENGTH_METERS;
    this.featureZones = Array.isArray(track.featureZones) ? track.featureZones.map((z) => ({ ...z })) : [];
  }

  /** Return to the procedural shipped circuits (no-op when none is loaded). */
  clearCustomTrack() {
    if (!this.isCustomTrack) return;
    this.isCustomTrack = false;
    this.closedLoop = false;
    this.customBanks = null;
    this.useControlPoints = false;
    this.controlPoints.length = 0;
    this.bankGain = 0.72;
    this.lapLength = CONFIG.PROGRESSION.LAP_LENGTH_METERS;
  }

  /**
   * Authored bank of a custom track at normalised u (linear between control points).
   * @param {number} u
   */
  _customBankAt(u) {
    const banks = this.customBanks;
    if (!banks) return 0;
    const segCount = banks.length - 3;
    const scaled = Math.max(0, Math.min(segCount - 0.00001, u * segCount));
    const idx = Math.floor(scaled);
    const t = scaled - idx;
    return banks[idx + 1] + (banks[idx + 2] - banks[idx + 1]) * t;
  }

  /** @param {number} s */
  _wrapS(s) {
    if (!this.closedLoop) return s;
    const L = this.totalLength;
    return ((s % L) + L) % L;
  }

  _sampleCatmullRom(uNormalized, outVec) {
    const pts = this.controlPoints;
    const segCount = pts.length - 3;
    const scaled = Math.max(0, Math.min(segCount - 0.00001, uNormalized * segCount));
    const idx = Math.floor(scaled);
    const t = scaled - idx;

    const p0 = pts[idx];
    const p1 = pts[idx + 1];
    const p2 = pts[idx + 2];
    const p3 = pts[idx + 3];

    const t2 = t * t;
    const t3 = t2 * t;

    outVec.x = 0.5 * (
      2 * p1.x +
      (-p0.x + p2.x) * t +
      (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
      (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3
    );
    outVec.y = 0.5 * (
      2 * p1.y +
      (-p0.y + p2.y) * t +
      (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
      (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3
    );
    outVec.z = 0.5 * (
      2 * p1.z +
      (-p0.z + p2.z) * t +
      (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
      (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3
    );
    return outVec;
  }

  _buildDefaultFeatures(palette = null) {
    const idx = this.circuitIndex || 0;
    const shift = (idx * 70) % 240;
    this.featureZones = [
      // Neon Tunnel Section 1
      { type: 'tunnel', startS: 220 + shift * 0.2, endS: 440 + shift * 0.2 },
      // Launch Ramp 1
      { type: 'ramp', startS: 540, endS: 590, height: 4.8, mega: false },
      // Split-Route Upper Skyway / Lower Undercity Bifurcation
      { type: 'split', startS: 740, endS: 1020, upperY: 6.2 },
      // Pit-Lane Repair Strip (Right Shoulder)
      { type: 'pit', startS: 1120, endS: 1270, side: 1 },
      // Mega Launch Ramp 2
      { type: 'ramp', startS: 1420, endS: 1485, height: 7.4, mega: true },
      // High-Speed Neon Tunnel Section 2
      { type: 'tunnel', startS: 1640, endS: 1920 },
      // Pit-Lane Repair Strip (Left Shoulder)
      { type: 'pit', startS: 2040, endS: 2180, side: -1 },
      // Final Sprint Launch Ramp
      { type: 'ramp', startS: 2240, endS: 2290, height: 5.2, mega: false }
    ];

    if (palette && palette.weather === 'CRYO_BLIZZARD') {
      this.featureZones.push({ type: 'ice', startS: 460, endS: 720, grip: 0.72 });
    }
  }

  /**
   * Evaluate centerline world coordinates at forward arc parameter `s` (where forward is -Z, so s = -z >= 0).
   * @param {number} s Longitudinal distance traveled ahead (>= 0)
   * @param {THREE.Vector3} outPos
   */
  sampleCenterline(s, outPos) {
    if (this.useControlPoints && this.controlPoints.length >= 4) {
      const u = Math.max(0, Math.min(1, this._wrapS(s) / this.totalLength));
      return this._sampleCatmullRom(u, outPos);
    }

    const z = -s;
    if (s <= 0) {
      outPos.set(0, 0, z);
      return outPos;
    }

    // Smooth quintic blend from launch grid straightaway into 3D rollercoaster curves
    const rawBlend = Math.min(1.0, s / this.straightIntroLength);
    const blend = rawBlend * rawBlend * rawBlend * (rawBlend * (rawBlend * 6 - 15) + 10);

    const x = (
      Math.sin(s * this.freqX1) * this.ampX1 +
      Math.sin(s * this.freqX2 + 1.1) * this.ampX2
    ) * blend;

    const y = (
      Math.sin(s * this.freqY1) * this.ampY1 +
      Math.cos(s * this.freqY2) * this.ampY2
    ) * blend;

    outPos.set(x, y, z);
    return outPos;
  }

  /**
   * Evaluate complete Parallel-Transport / Frenet frame and feature attributes at arc-distance `s`.
   * Zero heap allocations.
   * @param {number} s
   * @param {TrackFrame} [outFrame]
   * @returns {TrackFrame}
   */
  evaluateFrame(s, outFrame = _defaultFrame) {
    // Closed custom loops wrap, so they may be sampled behind the start line.
    const safeS = this.closedLoop ? s : Math.max(0, s);
    const ds = 1.25;

    this.sampleCenterline(safeS, _vA);
    this.sampleCenterline(safeS + ds, _vB);

    // Forward Tangent T
    _vTan.subVectors(_vB, _vA);
    if (_vTan.lengthSq() < 1e-8) {
      _vTan.set(0, 0, -1);
    } else {
      _vTan.normalize();
    }

    // Lateral Binormal B = normalize(T x WorldUp)
    _vBinorm.crossVectors(_vTan, _vUp);
    if (_vBinorm.lengthSq() < 1e-6) {
      _vBinorm.set(1, 0, 0);
    } else {
      _vBinorm.normalize();
    }

    // Orthogonal Track Up Normal N = normalize(B x T)
    _vNorm.crossVectors(_vBinorm, _vTan).normalize();

    // Compute curvature-driven banking angle (roll into turns)
    this.sampleCenterline(this.closedLoop ? safeS - ds : Math.max(0, safeS - ds), _vC);
    _vD.subVectors(_vA, _vC);
    if (_vD.lengthSq() > 1e-8) _vD.normalize();

    let bankAngle;
    if (this.isCustomTrack) {
      // Heading-independent turn rate (custom loops run in every direction) + authored roll.
      const turn = _vD.z * _vTan.x - _vD.x * _vTan.z;
      const curveBank = THREE.MathUtils.clamp(turn * 6.5 * this.bankGain, -0.34, 0.34);
      const u = this._wrapS(safeS) / this.totalLength;
      bankAngle = THREE.MathUtils.clamp(curveBank + this._customBankAt(u), -0.7, 0.7);
    } else {
      const turnCurvatureX = (_vTan.x - _vD.x);
      bankAngle = THREE.MathUtils.clamp(-turnCurvatureX * 6.5 * this.bankGain, -0.34, 0.34);
    }

    // Apply banking roll around forward tangent T to Normal & Binormal
    if (Math.abs(bankAngle) > 1e-5) {
      _qBank.setFromAxisAngle(_vTan, bankAngle);
      _vBinorm.applyQuaternion(_qBank).normalize();
      _vNorm.applyQuaternion(_qBank).normalize();
    }

    // Euler approximation for legacy compatibility (pitch, yaw, roll)
    const horizLen = Math.hypot(_vTan.x, _vTan.z) || 1;
    const yaw = Math.atan2(-_vTan.x, -_vTan.z);
    const pitch = Math.atan2(_vTan.y, horizLen);

    outFrame.s = safeS;
    outFrame.position.copy(_vA);
    outFrame.tangent.copy(_vTan);
    outFrame.normal.copy(_vNorm);
    outFrame.binormal.copy(_vBinorm);
    outFrame.pitch = pitch;
    outFrame.yaw = yaw;
    outFrame.roll = bankAngle;
    outFrame.bankAngle = bankAngle;

    // Evaluate Feature Schedule modulo lapLength
    this._evaluateFeaturesAt(safeS, outFrame);
    return outFrame;
  }

  /**
   * Legacy compatibility helper: convert world Z coordinate into track frame at s = -z.
   * @param {number} z
   * @param {object} [outObj]
   */
  getTrackTransformAtZ(z, outObj = null) {
    const s = Math.max(0, -z);
    const frame = this.evaluateFrame(s, _probeFrame);
    const target = outObj || { x: 0, y: 0, pitch: 0, yaw: 0, roll: 0 };
    target.x = frame.position.x;
    target.y = frame.position.y;
    target.pitch = frame.pitch;
    target.yaw = frame.yaw;
    target.roll = frame.roll;
    return target;
  }

  _evaluateFeaturesAt(s, outFrame) {
    // s < 0 only happens behind the start line of a closed custom loop
    const modS = s >= 0 ? s % this.lapLength : ((s % this.lapLength) + this.lapLength) % this.lapLength;
    outFrame.halfWidth = this.baseHalfWidth;
    outFrame.rampHeight = 0;
    outFrame.rampSlope = 0;
    outFrame.tunnelFactor = 0;
    outFrame.splitFactor = 0;
    outFrame.splitUpperY = 0;
    outFrame.splitSlope = 0;
    outFrame.pitLaneSide = 0;
    outFrame.boostZone = 0;
    outFrame.boostPad = 0;
    outFrame.gap = 0;
    outFrame.gripMultiplier = 1.0;

    // Do not spawn features inside the starting grid straightaway
    if (s < 120) return;

    for (let i = 0; i < this.featureZones.length; i++) {
      const f = this.featureZones[i];
      if (modS < f.startS || modS > f.endS) continue;

      const span = Math.max(1, f.endS - f.startS);
      const t = (modS - f.startS) / span;

      if (f.type === 'tunnel') {
        // Smooth fade in/out over first & last 15% of tunnel
        const edge = Math.min(t / 0.15, (1 - t) / 0.15, 1.0);
        outFrame.tunnelFactor = Math.max(outFrame.tunnelFactor, edge);
      } else if (f.type === 'ramp') {
        // Smooth ascending parabolic ramp profile terminating at launch lip (t = 1)
        const rampProfile = t * t;
        outFrame.rampHeight = Math.max(outFrame.rampHeight, rampProfile * (f.height || 4.8));
        outFrame.rampSlope = Math.max(outFrame.rampSlope, (2 * t * (f.height || 4.8)) / span);
        outFrame.boostZone = f.mega ? 2 : 1;
      } else if (f.type === 'split') {
        const archBlend = t >= 1 ? 0 : Math.sin(t * Math.PI);
        outFrame.splitFactor = archBlend;
        outFrame.splitUpperY = archBlend * (f.upperY || 6.0);
        outFrame.splitSlope = Math.cos(t * Math.PI) * Math.PI * (f.upperY || 6.0) / span;
        // Slightly widen main deck at entry/exit of split
        outFrame.halfWidth = this.baseHalfWidth + archBlend * 2.5;
      } else if (f.type === 'pit') {
        outFrame.pitLaneSide = f.side || 1;
        outFrame.halfWidth = this.baseHalfWidth + 3.2;
      } else if (f.type === 'gap') {
        outFrame.gap = t < 1 ? t : 0; // both edges are still road
      } else if (f.type === 'ice') {
        outFrame.gripMultiplier = f.grip || 0.75;
      } else if (f.type === 'boost') {
        outFrame.boostPad = Math.max(outFrame.boostPad, f.strength || 1.0);
      }
    }
  }

  /**
   * The first zone of a type that covers `s` or starts within `distance` metres. Allocation-free.
   * @param {string} type
   * @param {number} s
   * @param {number} distance
   * @returns {any} the zone, or null
   */
  featureAhead(type, s, distance) {
    if (s + distance < 120) return null;
    const L = this.lapLength;
    const at = ((s % L) + L) % L;
    let best = null;
    let bestGap = Infinity;
    for (let i = 0; i < this.featureZones.length; i++) {
      const f = this.featureZones[i];
      if (f.type !== type) continue;
      const gap = at >= f.startS && at <= f.endS ? 0 : (f.startS - at + L) % L;
      if (gap > distance || gap >= bestGap || s + gap < 120) continue;
      best = f;
      bestGap = gap;
    }
    return best;
  }

  /**
   * Convert Track-Space coordinates `(s, d, h)` into World XYZ position without allocating.
   * @param {number} s Longitudinal arc coordinate
   * @param {number} d Lateral offset (+ right, - left)
   * @param {number} h Height above road surface
   * @param {THREE.Vector3} outWorldPos
   * @returns {THREE.Vector3}
   */
  trackToWorldSpace(s, d, h, outWorldPos) {
    const f = this.evaluateFrame(s, _probeFrame);
    outWorldPos.copy(f.position);
    outWorldPos.addScaledVector(f.binormal, d);
    outWorldPos.addScaledVector(f.normal, h + f.rampHeight);
    return outWorldPos;
  }

  /**
   * Project an arbitrary World XYZ coordinate into Track-Space `(s, d, h)` using
   * Newton-like local tangent refinement around `hintS`. Zero allocation.
   * @param {THREE.Vector3} worldPos
   * @param {number} hintS Approximate longitudinal coordinate
   * @param {object} [outCoords]
   */
  worldToTrackSpace(worldPos, hintS, outCoords = null) {
    const result = outCoords || createTrackCoords();
    let bestS = Math.max(0, hintS);

    // 3 iterations of tangent projection refinement converge to sub-millimeter precision
    for (let iter = 0; iter < 3; iter++) {
      const f = this.evaluateFrame(bestS, _probeFrame);
      _vDelta.subVectors(worldPos, f.position);
      const alongTangent = _vDelta.dot(f.tangent);
      bestS = Math.max(0, bestS + alongTangent);
    }

    const finalFrame = this.evaluateFrame(bestS, _nextProbeFrame);
    _vDelta.subVectors(worldPos, finalFrame.position);

    const d = _vDelta.dot(finalFrame.binormal);
    const rawH = _vDelta.dot(finalFrame.normal);
    const h = rawH - finalFrame.rampHeight;

    result.s = bestS;
    result.d = d;
    result.h = h;
    result.inBounds = Math.abs(d) <= finalFrame.halfWidth;
    result.onSplitUpper = finalFrame.splitFactor > 0 && Math.abs(d) <= CONFIG.PHYSICS.SKYWAY_HALF_WIDTH &&
      Math.abs(h - finalFrame.splitUpperY) < 0.1 && h > 0;
    return result;
  }

  /**
   * Check if arc coordinate `s` falls near a ramp launch lip (triggers airborne jump).
   * @param {number} prevS
   * @param {number} currS
   * @returns {{triggered: boolean, isMega: boolean, launchHeight: number}}
   */
  checkRampLaunch(prevS, currS) {
    const prevMod = prevS % this.lapLength;
    const currMod = currS % this.lapLength;
    for (let i = 0; i < this.featureZones.length; i++) {
      const f = this.featureZones[i];
      if (f.type !== 'ramp') continue;
      // The sample exactly at the lip is still on the ramp. Launch on the first step beyond it.
      if (prevMod <= f.endS && currMod > f.endS) {
        return {
          triggered: true,
          isMega: !!f.mega,
          launchHeight: f.height || 4.8
        };
      }
    }
    return { triggered: false, isMega: false, launchHeight: 0 };
  }
}

export const trackSpline = new FrenetTrackSpline();

