// @ts-check
/**
 * CYBERDRIVE 2099 — Custom Track Validator
 * GEMINI.md §4.3 Standard: every track a player can publish must be drivable and solvable.
 *
 * Returns issues, never throws: { severity, code, message, s } with optional featureIndex /
 * otherIndex. `error` blocks play/publish, `warning` is shown to the author, `info` is advisory.
 *
 * Checks:
 *  - schema (via sanitizeTrackDef), closed loop, lap length bounds, degenerate segments
 *  - minimum curve radius, maximum grade and authored banking (sampled along the spline)
 *  - self-intersection (XZ spatial hash over spline samples; enough vertical clearance = overpass)
 *  - feature zones: range, length rules, the runtime's feature-free launch grid, illegal overlaps
 *    (e.g. ramp inside a tunnel, pit inside a split), crowding, finish-line obstruction,
 *    blocked ramp landings, gaps that cannot be jumped (length, take-off and landing road)
 *  - spawn grid straightness / slope
 *
 * Pure logic: no DOM, no Three.js.
 */

import { CONFIG } from '../config/constants.js';
import { sanitizeTrackDef, FEATURE_LENGTH_RULES, LIMITS } from './trackSchema.js';
import { TrackSampler } from './trackGeometry.js';

/** @typedef {import('./trackSchema.js').TrackDef} TrackDef */
/** @typedef {import('./trackSchema.js').FeatureZone} FeatureZone */
/** @typedef {import('./trackSchema.js').FeatureType} FeatureType */

/**
 * @typedef {'error'|'warning'|'info'} Severity
 *
 * @typedef {object} TrackIssue
 * @property {Severity} severity
 * @property {string} code
 * @property {string} message
 * @property {number | null} s Arc coordinate in meters, or null when not tied to a place.
 * @property {number} [featureIndex]
 * @property {number} [otherIndex]
 *
 * @typedef {object} TrackStats
 * @property {number} length
 * @property {number} minRadius
 * @property {number} maxGrade
 * @property {number} maxBank
 *
 * @typedef {object} ValidationReport
 * @property {boolean} valid True when there are no errors.
 * @property {TrackIssue[]} issues Sorted: errors first, then by s.
 * @property {TrackStats | null} stats Null when the schema check failed.
 */

export const VALIDATION_RULES = Object.freeze({
  MIN_LENGTH: 600,
  MAX_LENGTH: 12000,
  SAMPLE_STEP: 4,
  MIN_POINT_SPACING: 2,
  RADIUS_ERROR: 20,
  RADIUS_WARN: 40,
  GRADE_ERROR: 0.35,
  GRADE_WARN: 0.22,
  BANK_ERROR: 0.6,
  BANK_WARN: 0.45,
  ROAD_HALF_WIDTH: CONFIG.PHYSICS.MAX_LANE_X + 2.0, // FrenetTrackSpline.baseHalfWidth
  OVERPASS_CLEARANCE: 9,
  /** FrenetTrackSpline._evaluateFeaturesAt ignores every feature below this s. */
  GRID_LENGTH: 120,
  SPAWN_STRAIGHT_LENGTH: 60,
  SPAWN_MIN_RADIUS: 120,
  SPAWN_MAX_GRADE: 0.06,
  FINISH_CLEAR: 40,
  FEATURE_MIN_GAP: 10,
  /** Ramp landings are checked at cruise speed: faster cars fly further, over whatever follows. */
  LANDING_SPEED: CONFIG.PHYSICS.BASE_SPEED,
  /** Clear road before a gap: half a second at cruising speed to jump from. */
  GAP_TAKEOFF: 25,
  /** Clear road behind a gap, for landing and for cars put back after a fall. */
  GAP_LANDING: 20,
  /** Road between two gaps: landing from a boosted jump, then time to see and take the next one. */
  GAP_SPACING: 200
});

/**
 * What happens when two zones overlap along s. Symmetric; key is the two types sorted.
 * Anything not listed is 'error'.
 * @type {Readonly<Record<string, 'ok'|'warning'>>}
 */
const OVERLAP_RULES = Object.freeze({
  'ice|ramp': 'warning',     // launching off ice is legal but punishing
  'pit|tunnel': 'ok',
  'ice|tunnel': 'ok',
  'boost|tunnel': 'ok',
  'ice|split': 'ok',
  'boost|split': 'ok',
  'boost|ice': 'warning',
  'gap|ice': 'warning'         // as launching off ice
});

/** Zone types a ramp landing must not touch. */
const LANDING_BLOCKERS = new Set(['ramp', 'tunnel', 'split', 'pit', 'gap']);

/** Zone types that leave the car in the air or above the road, so it cannot jump right behind them. */
const TAKEOFF_BLOCKERS = new Set(['ramp', 'split']);

/**
 * @param {FeatureType} a
 * @param {FeatureType} b
 * @returns {'ok'|'warning'|'error'}
 */
export function overlapRule(a, b) {
  if (a === b) return 'error';
  const key = a < b ? `${a}|${b}` : `${b}|${a}`;
  return OVERLAP_RULES[key] || 'error';
}

/**
 * Landing distance after a ramp lip, in meters, from the runtime's ballistic model
 * (VehiclePhysics._updateVertical: launch velocity vy, GRAVITY, lands back at h = 0).
 * @param {FeatureZone} z
 */
export function rampLandingLength(z) {
  const P = CONFIG.PHYSICS;
  const vy = z.mega ? P.MEGA_RAMP_VELOCITY_Y : P.RAMP_LAUNCH_VELOCITY_Y;
  return VALIDATION_RULES.LANDING_SPEED * ((2 * vy) / P.GRAVITY);
}

/** Crossings listed per severity. A tangled track has thousands, and each new one is compared with all listed ones. */
const MAX_CROSSINGS = 40;

/** @param {number} v */
const fmt = (v) => (Number.isFinite(v) ? (Math.round(v * 10) / 10).toString() : '∞');

/**
 * @param {TrackIssue[]} out
 * @param {Severity} severity
 * @param {string} code
 * @param {string} message
 * @param {number | null} s
 * @param {{featureIndex?: number, otherIndex?: number}} [extra]
 * @returns {TrackIssue} the pushed issue, so a caller can amend it
 */
function push(out, severity, code, message, s, extra) {
  /** @type {TrackIssue} */
  const issue = { severity, code, message, s: s === null ? null : Math.round(s * 10) / 10 };
  if (extra && extra.featureIndex !== undefined) issue.featureIndex = extra.featureIndex;
  if (extra && extra.otherIndex !== undefined) issue.otherIndex = extra.otherIndex;
  out.push(issue);
  return issue;
}

/**
 * Zone-only checks: no geometry needed, cheap enough to run on every drag.
 * Used by validateTrack and by the feature palette's snapping.
 * @param {ReadonlyArray<FeatureZone>} zones
 * @param {number} totalLength
 * @param {{closed?: boolean}} [opts]
 * @returns {TrackIssue[]}
 */
export function validateFeatureZones(zones, totalLength, opts = {}) {
  const closed = opts.closed !== false;
  const R = VALIDATION_RULES;
  /** @type {TrackIssue[]} */
  const issues = [];

  for (let i = 0; i < zones.length; i++) {
    const z = zones[i];
    const len = z.endS - z.startS;
    const rule = FEATURE_LENGTH_RULES[z.type];
    const at = { featureIndex: i };
    const name = z.label ? `${z.type} "${z.label}"` : z.type;

    if (z.startS < 0 || z.endS > totalLength) {
      push(issues, 'error', 'FEATURE_OUT_OF_RANGE',
        `${name} (${fmt(z.startS)}–${fmt(z.endS)} m) runs past the end of the ${fmt(totalLength)} m track`, z.startS, at);
    }
    if (z.startS < R.GRID_LENGTH) {
      push(issues, 'error', 'FEATURE_IN_GRID',
        `${name} starts at ${fmt(z.startS)} m, inside the ${R.GRID_LENGTH} m launch grid where features are disabled`, z.startS, at);
    }
    if (rule && (len < rule.min || len > rule.max)) {
      push(issues, 'error', 'FEATURE_LENGTH',
        `${name} is ${fmt(len)} m long; ${z.type} must be ${rule.min}–${rule.max} m`, z.startS, at);
    }
    if (closed && z.endS > totalLength - R.FINISH_CLEAR && z.endS <= totalLength) {
      if (z.type === 'ramp' || z.type === 'split' || z.type === 'pit' || z.type === 'gap') {
        push(issues, 'error', 'FINISH_OBSTRUCTED',
          `${name} ends within ${R.FINISH_CLEAR} m of the finish line`, z.endS, at);
      } else if (z.type === 'tunnel') {
        push(issues, 'warning', 'FINISH_IN_TUNNEL', `the finish line sits inside ${name}`, z.endS, at);
      }
    }
    if (z.type === 'ramp') {
      const landEnd = z.endS + rampLandingLength(z);
      if (landEnd > totalLength) {
        if (closed) {
          push(issues, 'warning', 'RAMP_LANDS_PAST_FINISH',
            `${name} lands across the finish line (landing ends at ${fmt(landEnd)} m)`, z.endS, at);
        } else {
          push(issues, 'error', 'RAMP_LANDING_BLOCKED',
            `${name} lands beyond the end of the track`, z.endS, at);
        }
      }
    }
  }

  for (let i = 0; i < zones.length; i++) {
    const a = zones[i];
    for (let j = i + 1; j < zones.length; j++) {
      const b = zones[j];
      const overlap = Math.min(a.endS, b.endS) - Math.max(a.startS, b.startS);
      const rule = overlapRule(a.type, b.type);
      const pair = { featureIndex: i, otherIndex: j };
      if (overlap > 0) {
        if (rule === 'ok') continue;
        const code = a.type === b.type ? 'FEATURE_OVERLAP' : 'FEATURE_CONFLICT';
        const inner = a.endS - a.startS <= b.endS - b.startS ? a : b;
        const outer = inner === a ? b : a;
        const how = overlap >= inner.endS - inner.startS - 1e-6 ? 'inside' : 'overlapping';
        push(issues, rule, rule === 'warning' ? 'FEATURE_OVERLAP_RISKY' : code,
          `${inner.type} at ${fmt(inner.startS)} m is ${how} a ${outer.type} (${fmt(outer.startS)}–${fmt(outer.endS)} m)`,
          Math.max(a.startS, b.startS), pair);
      } else if (rule === 'error' && -overlap < R.FEATURE_MIN_GAP) {
        push(issues, 'warning', 'FEATURE_TOO_CLOSE',
          `${a.type} and ${b.type} are only ${fmt(-overlap)} m apart (minimum ${R.FEATURE_MIN_GAP} m)`,
          Math.min(a.endS, b.endS), pair);
      }
    }
  }

  for (let i = 0; i < zones.length; i++) {
    const r = zones[i];
    if (r.type !== 'ramp') continue;
    const landStart = r.endS;
    const landEnd = r.endS + rampLandingLength(r);
    for (let j = 0; j < zones.length; j++) {
      if (j === i) continue;
      const z = zones[j];
      if (!LANDING_BLOCKERS.has(z.type)) continue;
      const hit = z.startS < landEnd && z.endS > landStart;
      const wrapHit = closed && landEnd > totalLength && z.startS < landEnd - totalLength;
      if (hit || wrapHit) {
        push(issues, 'error', 'RAMP_LANDING_BLOCKED',
          `ramp at ${fmt(r.startS)} m lands on a ${z.type} (landing ${fmt(landStart)}–${fmt(landEnd)} m)`,
          r.endS, { featureIndex: i, otherIndex: j });
      }
    }
  }
  checkGaps(zones, totalLength, closed, issues);
  return issues;
}

/**
 * Every gap needs road to jump from and to land on, also across the finish line of a loop.
 * @param {ReadonlyArray<FeatureZone>} zones
 * @param {number} totalLength
 * @param {boolean} closed
 * @param {TrackIssue[]} issues
 */
function checkGaps(zones, totalLength, closed, issues) {
  const { GAP_TAKEOFF, GAP_LANDING, GAP_SPACING } = VALIDATION_RULES;
  /** Road from the end of `a` to the start of `b`, driving forwards. @param {FeatureZone} a @param {FeatureZone} b */
  const road = (a, b) => (b.startS >= a.endS || !closed ? b.startS - a.endS : b.startS - a.endS + totalLength);
  zones.forEach((gap, i) => {
    if (gap.type !== 'gap') return;
    zones.forEach((z, j) => {
      if (j === i || (z.startS < gap.endS && z.endS > gap.startS)) return; // overlaps are reported above
      const at = { featureIndex: i, otherIndex: j };
      const after = road(gap, z);
      if (z.type === 'gap') {
        if (after >= 0 && after < GAP_SPACING) {
          push(issues, 'error', 'GAP_TOO_CLOSE',
            `the gap at ${fmt(z.startS)} m comes ${fmt(after)} m after another (minimum ${GAP_SPACING} m)`, z.startS, at);
        }
        return;
      }
      const before = road(z, gap);
      if (TAKEOFF_BLOCKERS.has(z.type) && before >= 0 && before < GAP_TAKEOFF) {
        push(issues, 'error', 'GAP_TAKEOFF_BLOCKED',
          `the gap at ${fmt(gap.startS)} m has ${fmt(before)} m of road after the ${z.type} to jump from (minimum ${GAP_TAKEOFF} m)`, gap.startS, at);
      }
      if (LANDING_BLOCKERS.has(z.type) && after >= 0 && after < GAP_LANDING) {
        push(issues, 'error', 'GAP_LANDING_BLOCKED',
          `the gap at ${fmt(gap.startS)} m lands on a ${z.type} (needs ${GAP_LANDING} m of road behind it)`, gap.endS, at);
      }
    });
  });
}

/**
 * Emit one issue per contiguous run of samples that violate a threshold (at its worst point).
 */
class RunCollector {
  /**
   * @param {TrackIssue[]} issues
   * @param {Severity} severity
   * @param {string} code
   * @param {(worst: number) => string} describe
   * @param {boolean} lowerIsWorse
   * @param {RunCollector} [stronger] When this collector is active during a run, the run is not reported.
   */
  constructor(issues, severity, code, describe, lowerIsWorse, stronger) {
    this.issues = issues;
    this.severity = severity;
    this.code = code;
    this.describe = describe;
    this.lowerIsWorse = lowerIsWorse;
    this.active = false;
    this.worst = 0;
    this.worstS = 0;
    this.stronger = stronger || null;
    this.suppressed = false;
    /** @type {number | null} */
    this.firstS = null;
    this.runStartS = 0;
    /** @type {TrackIssue | null} Issue of a run that began on the very first sample. */
    this.firstRunIssue = null;
    this.firstRunWorst = 0;
  }

  /** @param {boolean} violating @param {number} value @param {number} s */
  feed(violating, value, s) {
    if (this.firstS === null) this.firstS = s;
    if (violating) {
      if (!this.active) this.runStartS = s;
      const worse = this.lowerIsWorse ? value < this.worst : value > this.worst;
      if (!this.active || worse) {
        this.worst = value;
        this.worstS = s;
      }
      this.active = true;
      if (this.stronger && this.stronger.active) this.suppressed = true;
    } else {
      this.flush();
    }
  }

  /**
   * @param {boolean} [closingSeam] Final flush of a closed loop: a run still open here continues
   *   into the run that began at s = 0, so it is merged into that issue rather than reported twice.
   */
  flush(closingSeam = false) {
    if (!this.active) return;
    const lowerIsWorse = this.lowerIsWorse;
    const first = this.firstRunIssue;
    if (closingSeam && first) {
      if (lowerIsWorse ? this.worst < this.firstRunWorst : this.worst > this.firstRunWorst) {
        first.message = this.describe(this.worst);
        first.s = Math.round(this.worstS * 10) / 10;
      }
    } else if (!this.suppressed) {
      const issue = push(this.issues, this.severity, this.code, this.describe(this.worst), this.worstS);
      if (this.runStartS === this.firstS) {
        this.firstRunIssue = issue;
        this.firstRunWorst = this.worst;
      }
    }
    this.active = false;
    this.suppressed = false;
  }
}

/**
 * @param {TrackSampler} sampler
 * @param {TrackIssue[]} issues
 */
function checkSelfIntersection(sampler, issues) {
  const R = VALIDATION_RULES;
  const L = sampler.totalLength;
  const step = R.SAMPLE_STEP;
  const n = Math.max(8, Math.ceil(L / step));
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const zs = new Float64Array(n);
  const ss = new Float64Array(n);
  const p = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < n; i++) {
    const s = sampler.closed ? (i / n) * L : (i / (n - 1)) * L;
    sampler.pointAt(s, p);
    xs[i] = p.x;
    ys[i] = p.y;
    zs[i] = p.z;
    ss[i] = s;
  }

  // Uniform XZ spatial hash. TrackSpatialGrid (obbCollider.js) buckets by arc coordinate s,
  // which cannot see two distant parts of the track crossing in space, so this uses its own.
  const reach = R.ROAD_HALF_WIDTH * 2;
  const cell = reach;
  /** @type {Map<number, number[]>} */
  const grid = new Map();
  const key = (/** @type {number} */ cx, /** @type {number} */ cz) => (cx + 4096) * 8192 + (cz + 4096);
  for (let i = 0; i < n; i++) {
    const k = key(Math.floor(xs[i] / cell), Math.floor(zs[i] / cell));
    const bucket = grid.get(k);
    if (bucket) bucket.push(i);
    else grid.set(k, [i]);
  }

  // Neighbours along the track are always close; only compare samples far apart in s.
  const skip = reach * 2.5;
  /** @type {{si: number, sj: number, severity: Severity}[]} */
  const reported = [];
  const count = { error: 0, warning: 0, info: 0 };
  for (let i = 0; i < n && count.error < MAX_CROSSINGS; i++) {
    const cx = Math.floor(xs[i] / cell);
    const cz = Math.floor(zs[i] / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const bucket = grid.get(key(cx + dx, cz + dz));
        if (!bucket) continue;
        for (let b = 0; b < bucket.length; b++) {
          const j = bucket[b];
          if (j <= i) continue;
          let arc = ss[j] - ss[i];
          if (sampler.closed) arc = Math.min(arc, L - arc);
          if (arc < skip) continue;
          const horiz = Math.hypot(xs[j] - xs[i], zs[j] - zs[i]);
          if (horiz >= reach) continue;
          const clearance = Math.abs(ys[j] - ys[i]);
          /** @type {Severity} */
          const severity = clearance < R.OVERPASS_CLEARANCE ? 'error' : 'info';
          if (count[severity] >= MAX_CROSSINGS) continue;
          const dup = reported.some((r) => r.severity === severity &&
            Math.abs(r.si - ss[i]) < skip && Math.abs(r.sj - ss[j]) < skip);
          if (dup) continue;
          reported.push({ si: ss[i], sj: ss[j], severity });
          count[severity]++;
          if (severity === 'error') {
            push(issues, 'error', 'SELF_INTERSECTION',
              `track at ${fmt(ss[i])} m crosses itself at ${fmt(ss[j])} m with ${fmt(clearance)} m vertical clearance (needs ${R.OVERPASS_CLEARANCE} m)`,
              ss[i]);
          } else {
            push(issues, 'info', 'OVERPASS',
              `track at ${fmt(ss[i])} m passes over/under ${fmt(ss[j])} m with ${fmt(clearance)} m clearance`, ss[i]);
          }
        }
      }
    }
  }
}

/** @type {Record<Severity, number>} */
const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 };

/**
 * Validate a track definition. Never throws.
 * @param {unknown} track
 * @param {{requireClosed?: boolean}} [opts] requireClosed defaults to true (circuits).
 * @returns {ValidationReport}
 */
export function validateTrack(track, opts = {}) {
  /** @type {TrackIssue[]} */
  const issues = [];
  const clean = sanitizeTrackDef(track);
  if (!clean.ok) {
    push(issues, 'error', 'SCHEMA_INVALID', clean.error.message, null);
    return { valid: false, issues, stats: null };
  }
  const def = clean.value;
  const R = VALIDATION_RULES;
  const pts = def.controlPoints;
  const sampler = new TrackSampler(def);
  const L = sampler.totalLength;

  // --- Loop closure & degenerate control points ---------------------------------------
  if (!def.closed) {
    if (opts.requireClosed !== false) {
      push(issues, 'error', 'NOT_CLOSED', 'circuits must be closed loops (set closed: true)', null);
    }
    const a = pts[0];
    const b = pts[pts.length - 1];
    if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < R.ROAD_HALF_WIDTH * 2) {
      push(issues, 'warning', 'NEARLY_CLOSED', 'start and end almost touch; did you mean a closed loop?', L);
    }
  }
  const pairCount = def.closed ? pts.length : pts.length - 1;
  for (let i = 0; i < pairCount; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < R.MIN_POINT_SPACING) {
      const seam = def.closed && i === pts.length - 1;
      push(issues, 'error', 'DEGENERATE_SEGMENT',
        seam ? 'last control point duplicates the first; closed loops connect automatically, remove it'
          : `control points ${i} and ${i + 1} are less than ${R.MIN_POINT_SPACING} m apart`,
        sampler.sAtControlPoint(i));
    }
  }

  // --- Length ------------------------------------------------------------------------
  if (L < R.MIN_LENGTH) {
    push(issues, 'error', 'TRACK_TOO_SHORT', `track is ${fmt(L)} m; minimum is ${R.MIN_LENGTH} m`, null);
  } else if (L > R.MAX_LENGTH) {
    push(issues, 'error', 'TRACK_TOO_LONG', `track is ${fmt(L)} m; maximum is ${R.MAX_LENGTH} m`, null);
  }

  // --- Sampled radius / grade / bank -------------------------------------------------
  const radErr = new RunCollector(issues, 'error', 'RADIUS_TOO_TIGHT',
    (w) => `curve radius ${fmt(Math.floor(w * 10) / 10)} m is below the ${R.RADIUS_ERROR} m minimum`, true);
  const radWarn = new RunCollector(issues, 'warning', 'RADIUS_TIGHT',
    (w) => `tight curve: radius ${fmt(Math.floor(w * 10) / 10)} m (below ${R.RADIUS_WARN} m)`, true, radErr);
  const gradeErr = new RunCollector(issues, 'error', 'GRADE_TOO_STEEP',
    (w) => `slope of ${fmt(w * 100)}% exceeds the ${R.GRADE_ERROR * 100}% maximum`, false);
  const gradeWarn = new RunCollector(issues, 'warning', 'GRADE_STEEP',
    (w) => `steep slope of ${fmt(w * 100)}%`, false, gradeErr);
  const bankErr = new RunCollector(issues, 'error', 'BANK_TOO_STEEP',
    (w) => `banking of ${fmt((w * 180) / Math.PI)}° exceeds the ${fmt((R.BANK_ERROR * 180) / Math.PI)}° maximum`, false);
  const bankWarn = new RunCollector(issues, 'warning', 'BANK_STEEP',
    (w) => `steep banking of ${fmt((w * 180) / Math.PI)}°`, false, bankErr);

  let minRadius = Infinity;
  let maxGrade = 0;
  let maxBank = 0;
  const edge = def.closed ? 0 : 4; // open ends have no curvature information
  // A short share code can describe a road of thousands of kilometres. It is refused for its length
  // already, and walking along it would freeze the page.
  const walkable = L <= LIMITS.MAX_S;
  for (let s = edge; walkable && s <= L - edge; s += R.SAMPLE_STEP / 2) {
    const radius = sampler.radiusAt(s);
    const grade = Math.abs(sampler.gradeAt(s));
    const bank = Math.abs(sampler.bankAt(s));
    if (radius < minRadius) minRadius = radius;
    if (grade > maxGrade) maxGrade = grade;
    if (bank > maxBank) maxBank = bank;
    radErr.feed(radius < R.RADIUS_ERROR, radius, s);
    radWarn.feed(radius < R.RADIUS_WARN, radius, s);
    gradeErr.feed(grade > R.GRADE_ERROR, grade, s);
    gradeWarn.feed(grade > R.GRADE_WARN, grade, s);
    bankErr.feed(bank > R.BANK_ERROR, bank, s);
    bankWarn.feed(bank > R.BANK_WARN, bank, s);
  }
  for (const c of [radErr, radWarn, gradeErr, gradeWarn, bankErr, bankWarn]) c.flush(def.closed);

  // --- Self-intersection -------------------------------------------------------------
  if (walkable) checkSelfIntersection(sampler, issues);

  // --- Spawn grid --------------------------------------------------------------------
  let spawnRadius = Infinity;
  for (let s = 0; s <= R.SPAWN_STRAIGHT_LENGTH; s += R.SAMPLE_STEP) {
    spawnRadius = Math.min(spawnRadius, sampler.radiusAt(Math.max(s, def.closed ? s : 4)));
  }
  if (spawnRadius < R.SPAWN_MIN_RADIUS) {
    push(issues, 'warning', 'SPAWN_NOT_STRAIGHT',
      `the first ${R.SPAWN_STRAIGHT_LENGTH} m curve with radius ${fmt(spawnRadius)} m; the starting grid needs a straight (radius ≥ ${R.SPAWN_MIN_RADIUS} m)`, 0);
  }
  const spawnGrade = Math.abs(sampler.gradeAt(def.closed ? 0 : 2));
  if (spawnGrade > R.SPAWN_MAX_GRADE) {
    push(issues, 'warning', 'SPAWN_ON_SLOPE',
      `the starting grid sits on a ${fmt(spawnGrade * 100)}% slope (max ${R.SPAWN_MAX_GRADE * 100}%)`, 0);
  }

  // --- Feature zones -----------------------------------------------------------------
  const zoneIssues = validateFeatureZones(def.featureZones, L, { closed: def.closed });
  for (const zi of zoneIssues) issues.push(zi);

  issues.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || (a.s ?? -1) - (b.s ?? -1));
  return {
    valid: !issues.some((i) => i.severity === 'error'),
    issues,
    stats: { length: L, minRadius, maxGrade, maxBank }
  };
}
