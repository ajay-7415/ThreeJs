// @ts-check
/**
 * CYBERDRIVE 2099 — Custom Track Schema (editor data model)
 * GEMINI.md §2 Standard: versioned, validated data. Never trust parsed input.
 *
 * Single source of truth for the custom-track data model shared by the codec,
 * validator, feature palette and library:
 * - representational limits (what the binary format can hold)
 * - quantization scales (so JSON, binary and in-memory forms round-trip exactly)
 * - per-feature parameter ranges and length rules
 * - `sanitizeTrackDef`: turns untrusted input into a normalized, quantized TrackDef
 * - `toRuntimeTrack`: shapes a TrackDef for FrenetTrackSpline.setControlPoints/configureCircuit
 *
 * Pure logic: no DOM, no Three.js.
 */

import { CONFIG, WeatherType } from '../config/constants.js';
import { jumpReach } from '../systems/jumpReach.js';

export const TRACK_FORMAT_VERSION = 1;
export const TRACK_JSON_FORMAT = 'cyberdrive-track';

/**
 * @typedef {'ramp'|'tunnel'|'split'|'pit'|'ice'|'boost'|'gap'} FeatureType
 *
 * @typedef {object} ControlPoint
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} bank Authored roll in radians (0 when absent).
 *
 * @typedef {object} FeatureZone
 * @property {FeatureType} type
 * @property {number} startS Arc coordinate in meters.
 * @property {number} endS Arc coordinate in meters, > startS.
 * @property {number} [height] ramp only
 * @property {boolean} [mega] ramp only
 * @property {number} [upperY] split only
 * @property {number} [side] pit only: -1 left, +1 right
 * @property {number} [grip] ice only
 * @property {number} [strength] boost only
 * @property {string} [label]
 *
 * @typedef {object} TrackDef
 * @property {number} version
 * @property {string} name
 * @property {string} author
 * @property {boolean} closed
 * @property {number} paletteId Index into CONFIG.PROGRESSION.SECTOR_PALETTES.
 * @property {string} weather A WeatherType id.
 * @property {number} bankGain
 * @property {ControlPoint[]} controlPoints
 * @property {FeatureZone[]} featureZones
 *
 * @typedef {{code: string, message: string, path?: string}} TrackError
 */

/**
 * @template T
 * @typedef {{ok: true, value: T} | {ok: false, error: TrackError}} Result
 */

/** Hard representational limits. Gameplay rules (radius, banking, overlaps) live in trackValidator. */
export const LIMITS = Object.freeze({
  NAME_MAX: 32,
  AUTHOR_MAX: 24,
  LABEL_MAX: 32,
  MIN_POINTS: 4,
  MAX_POINTS: 256,
  COORD_MAX: 8000,
  BANK_MAX: 1.2,
  BANK_GAIN_MAX: 2.0,
  MAX_FEATURES: 48,
  MAX_S: 20000
});

/** Quantization scales: value is stored as Math.round(value * scale). */
export const QUANT = Object.freeze({
  POS: 100,      // 1 cm
  BANK: 1000,    // 1 mrad
  BANK_GAIN: 100,
  S: 10,         // 10 cm along the track
  HEIGHT: 10,    // ramp height / split upperY, 10 cm
  UNIT: 100      // grip / strength, 0.01
});

/** Wire ids: index in this list. Append only, never reorder. */
/** @type {ReadonlyArray<FeatureType>} */
export const FEATURE_TYPES = Object.freeze(['ramp', 'tunnel', 'split', 'pit', 'ice', 'boost', 'gap']);

/** Wire ids for weather: index in this list. Append only, never reorder. */
export const WEATHER_IDS = Object.freeze([
  WeatherType.CLEAR_NEON,
  WeatherType.VOLCANIC_ASH,
  WeatherType.MATRIX_CODE,
  WeatherType.HYPER_PLASMA,
  WeatherType.HEAVY_RAINSTORM,
  WeatherType.SOLAR_VACUUM,
  WeatherType.CRYO_BLIZZARD,
  WeatherType.GRAVITY_DISTORTION
]);

export const PALETTE_COUNT = CONFIG.PROGRESSION.SECTOR_PALETTES.length;

/**
 * Per-type numeric parameter ranges. `scale` is the quantization scale for that parameter.
 * @type {Readonly<Record<FeatureType, Record<string, {min: number, max: number, scale: number, default: number}>>>}
 */
export const FEATURE_PARAM_RANGES = Object.freeze({
  ramp: { height: { min: 1.0, max: 12.0, scale: QUANT.HEIGHT, default: 4.8 } },
  tunnel: {},
  split: { upperY: { min: 3.0, max: 12.0, scale: QUANT.HEIGHT, default: 6.2 } },
  pit: {},
  ice: { grip: { min: 0.4, max: 1.0, scale: QUANT.UNIT, default: 0.72 } },
  boost: { strength: { min: 0.1, max: 2.0, scale: QUANT.UNIT, default: 1.0 } },
  gap: {}
});

/** Least time (s) in which a jump at cruising speed clears a gap: the longest gap leaves this much to react. */
const GAP_TAKEOFF_TIME = 0.4;
const MAX_GAP = Math.floor(jumpReach(CONFIG.PHYSICS.BASE_SPEED) - CONFIG.PHYSICS.BASE_SPEED * GAP_TAKEOFF_TIME);

/**
 * Length rules per feature type (meters). Used by the validator and the palette.
 * @type {Readonly<Record<FeatureType, {min: number, max: number, default: number}>>}
 */
export const FEATURE_LENGTH_RULES = Object.freeze({
  ramp: { min: 30, max: 120, default: 60 },
  tunnel: { min: 80, max: 600, default: 250 },
  split: { min: 150, max: 600, default: 300 },
  pit: { min: 100, max: 300, default: 150 },
  ice: { min: 60, max: 600, default: 250 },
  boost: { min: 8, max: 40, default: 15 },
  gap: { min: 15, max: MAX_GAP, default: 21 }
});

/**
 * Quantize to a fixed scale; normalizes -0 to 0 so equality checks are stable.
 * @param {number} v
 * @param {number} scale
 */
export function quantize(v, scale) {
  return Math.round(v * scale) / scale + 0;
}

/**
 * @param {string} code
 * @param {string} message
 * @param {string} [path]
 * @returns {{ok: false, error: TrackError}}
 */
export function fail(code, message, path) {
  /** @type {TrackError} */
  const error = { code, message };
  if (path) error.path = path;
  return { ok: false, error };
}

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

/**
 * @param {unknown} v
 * @param {string} path
 * @param {number} max
 * @param {string} fallback
 * @returns {Result<string>}
 */
function cleanString(v, path, max, fallback) {
  if (v === undefined || v === null) return { ok: true, value: fallback };
  if (typeof v !== 'string') return fail('BAD_TYPE', `${path} must be a string`, path);
  const s = v.replace(CONTROL_CHARS, '').trim();
  if (Array.from(s).length > max) {
    return fail('OUT_OF_RANGE', `${path} is longer than ${max} characters`, path);
  }
  return { ok: true, value: s.length > 0 ? s : fallback };
}

/**
 * @param {unknown} v
 * @param {string} path
 * @param {number} min
 * @param {number} max
 * @param {number} scale
 * @returns {Result<number>}
 */
function cleanNumber(v, path, min, max, scale) {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    return fail('BAD_TYPE', `${path} must be a finite number`, path);
  }
  const q = quantize(v, scale);
  if (q < min || q > max) {
    return fail('OUT_OF_RANGE', `${path} = ${v} is outside [${min}, ${max}]`, path);
  }
  return { ok: true, value: q };
}

/**
 * @param {unknown} raw
 * @param {number} i
 * @returns {Result<ControlPoint>}
 */
function cleanPoint(raw, i) {
  const path = `controlPoints[${i}]`;
  if (!raw || typeof raw !== 'object') return fail('BAD_TYPE', `${path} must be an object`, path);
  const p = /** @type {Record<string, unknown>} */ (raw);
  const C = LIMITS.COORD_MAX;
  const x = cleanNumber(p.x, `${path}.x`, -C, C, QUANT.POS);
  if (!x.ok) return x;
  const y = cleanNumber(p.y, `${path}.y`, -C, C, QUANT.POS);
  if (!y.ok) return y;
  const z = cleanNumber(p.z, `${path}.z`, -C, C, QUANT.POS);
  if (!z.ok) return z;
  const bank = p.bank === undefined ? { ok: true, value: 0 } :
    cleanNumber(p.bank, `${path}.bank`, -LIMITS.BANK_MAX, LIMITS.BANK_MAX, QUANT.BANK);
  if (!bank.ok) return /** @type {{ok: false, error: TrackError}} */ (bank);
  return { ok: true, value: { x: x.value, y: y.value, z: z.value, bank: /** @type {number} */ (bank.value) } };
}

/**
 * @param {unknown} raw
 * @param {number} i
 * @returns {Result<FeatureZone>}
 */
function cleanZone(raw, i) {
  const path = `featureZones[${i}]`;
  if (!raw || typeof raw !== 'object') return fail('BAD_TYPE', `${path} must be an object`, path);
  const z = /** @type {Record<string, unknown>} */ (raw);
  const type = /** @type {FeatureType} */ (z.type);
  if (typeof type !== 'string' || !FEATURE_TYPES.includes(type)) {
    return fail('OUT_OF_RANGE', `${path}.type "${typeof type === 'string' ? type : typeof type}" is not one of ${FEATURE_TYPES.join(', ')}`, `${path}.type`);
  }
  const startS = cleanNumber(z.startS, `${path}.startS`, 0, LIMITS.MAX_S, QUANT.S);
  if (!startS.ok) return startS;
  const endS = cleanNumber(z.endS, `${path}.endS`, 0, LIMITS.MAX_S, QUANT.S);
  if (!endS.ok) return endS;
  if (endS.value <= startS.value) {
    return fail('OUT_OF_RANGE', `${path}.endS must be greater than startS`, `${path}.endS`);
  }
  /** @type {FeatureZone} */
  const out = { type, startS: startS.value, endS: endS.value };

  const ranges = FEATURE_PARAM_RANGES[type];
  for (const key of Object.keys(ranges)) {
    const r = ranges[key];
    const v = z[key] === undefined ? r.default : z[key];
    const n = cleanNumber(v, `${path}.${key}`, r.min, r.max, r.scale);
    if (!n.ok) return n;
    /** @type {Record<string, unknown>} */ (out)[key] = n.value;
  }
  if (type === 'ramp') {
    if (z.mega !== undefined && typeof z.mega !== 'boolean') {
      return fail('BAD_TYPE', `${path}.mega must be a boolean`, `${path}.mega`);
    }
    out.mega = z.mega === true;
  }
  if (type === 'pit') {
    const side = z.side === undefined ? 1 : z.side;
    if (side !== 1 && side !== -1) {
      return fail('OUT_OF_RANGE', `${path}.side must be -1 or 1`, `${path}.side`);
    }
    out.side = side;
  }
  const label = cleanString(z.label, `${path}.label`, LIMITS.LABEL_MAX, '');
  if (!label.ok) return label;
  if (label.value) out.label = label.value;
  return { ok: true, value: out };
}

/**
 * Validate structure and representational ranges of untrusted input and return a
 * normalized, quantized copy. Never throws. Gameplay legality is trackValidator's job.
 * @param {unknown} raw
 * @returns {Result<TrackDef>}
 */
export function sanitizeTrackDef(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return fail('BAD_TYPE', 'track definition must be an object');
  }
  const r = /** @type {Record<string, unknown>} */ (raw);

  if (r.version !== undefined) {
    if (typeof r.version !== 'number' || !Number.isInteger(r.version) || r.version < 1) {
      return fail('BAD_VERSION', 'version must be a positive integer', 'version');
    }
    if (r.version > TRACK_FORMAT_VERSION) {
      return fail('BAD_VERSION', `track version ${r.version} is newer than supported version ${TRACK_FORMAT_VERSION}`, 'version');
    }
  }

  const name = cleanString(r.name, 'name', LIMITS.NAME_MAX, 'UNTITLED TRACK');
  if (!name.ok) return name;
  const author = cleanString(r.author, 'author', LIMITS.AUTHOR_MAX, 'ANONYMOUS');
  if (!author.ok) return author;

  if (r.closed !== undefined && typeof r.closed !== 'boolean') {
    return fail('BAD_TYPE', 'closed must be a boolean', 'closed');
  }
  const closed = r.closed !== false;

  const paletteId = r.paletteId === undefined ? 0 : r.paletteId;
  if (typeof paletteId !== 'number' || !Number.isInteger(paletteId) || paletteId < 0 || paletteId >= PALETTE_COUNT) {
    return fail('OUT_OF_RANGE', `paletteId must be an integer in [0, ${PALETTE_COUNT - 1}]`, 'paletteId');
  }

  const weather = r.weather === undefined ? WEATHER_IDS[0] : r.weather;
  if (typeof weather !== 'string' || !WEATHER_IDS.includes(weather)) {
    return fail('OUT_OF_RANGE', `weather "${typeof weather === 'string' ? weather : typeof weather}" is not a known weather id`, 'weather');
  }

  const bankGain = cleanNumber(r.bankGain === undefined ? 0.8 : r.bankGain, 'bankGain', 0, LIMITS.BANK_GAIN_MAX, QUANT.BANK_GAIN);
  if (!bankGain.ok) return bankGain;

  if (!Array.isArray(r.controlPoints)) return fail('BAD_TYPE', 'controlPoints must be an array', 'controlPoints');
  if (r.controlPoints.length < LIMITS.MIN_POINTS || r.controlPoints.length > LIMITS.MAX_POINTS) {
    return fail('OUT_OF_RANGE', `controlPoints must have ${LIMITS.MIN_POINTS}..${LIMITS.MAX_POINTS} entries (got ${r.controlPoints.length})`, 'controlPoints');
  }
  /** @type {ControlPoint[]} */
  const controlPoints = [];
  for (let i = 0; i < r.controlPoints.length; i++) {
    const p = cleanPoint(r.controlPoints[i], i);
    if (!p.ok) return p;
    controlPoints.push(p.value);
  }

  const rawZones = r.featureZones === undefined ? [] : r.featureZones;
  if (!Array.isArray(rawZones)) return fail('BAD_TYPE', 'featureZones must be an array', 'featureZones');
  if (rawZones.length > LIMITS.MAX_FEATURES) {
    return fail('OUT_OF_RANGE', `featureZones may hold at most ${LIMITS.MAX_FEATURES} entries (got ${rawZones.length})`, 'featureZones');
  }
  /** @type {FeatureZone[]} */
  const featureZones = [];
  for (let i = 0; i < rawZones.length; i++) {
    const z = cleanZone(rawZones[i], i);
    if (!z.ok) return z;
    featureZones.push(z.value);
  }

  return {
    ok: true,
    value: {
      version: TRACK_FORMAT_VERSION,
      name: name.value,
      author: author.value,
      closed,
      paletteId,
      weather,
      bankGain: bankGain.value,
      controlPoints,
      featureZones
    }
  };
}

/**
 * Catmull-Rom control list in the shape FrenetTrackSpline.setControlPoints expects
 * (it treats the first and last entries as ghost points). Closed loops are wrapped
 * so the curve passes through every point and back to the first; open tracks get
 * mirrored ghost points so the curve still starts and ends on the authored points.
 * @param {TrackDef} def
 * @returns {{x: number, y: number, z: number, bank: number}[]}
 */
export function buildSplinePoints(def) {
  const pts = def.controlPoints;
  const n = pts.length;
  /** @type {{x: number, y: number, z: number, bank: number}[]} */
  const out = [];
  const copy = (/** @type {ControlPoint} */ p) => ({ x: p.x, y: p.y, z: p.z, bank: p.bank || 0 });
  if (def.closed) {
    out.push(copy(pts[n - 1]));
    for (let i = 0; i < n; i++) out.push(copy(pts[i]));
    out.push(copy(pts[0]), copy(pts[1]));
  } else {
    const a = pts[0];
    const b = pts[1];
    out.push({ x: 2 * a.x - b.x, y: 2 * a.y - b.y, z: 2 * a.z - b.z, bank: a.bank || 0 });
    for (let i = 0; i < n; i++) out.push(copy(pts[i]));
    const y = pts[n - 1];
    const w = pts[n - 2];
    out.push({ x: 2 * y.x - w.x, y: 2 * y.y - w.y, z: 2 * y.z - w.z, bank: y.bank || 0 });
  }
  return out;
}

/**
 * Shape a sanitized TrackDef for the runtime:
 *   spline.setControlPoints(rt.controlPoints.map((p) => new THREE.Vector3(p.x, p.y, p.z)));
 *   spline.configureCircuit(rt.paletteIndex, null, rt.featureZones);
 * featureZones use the same field names as circuitRegistry (startS/endS/height/mega/upperY/side/grip).
 * @param {TrackDef} def
 */
export function toRuntimeTrack(def) {
  return {
    name: def.name,
    closed: def.closed,
    paletteIndex: def.paletteId,
    weather: def.weather,
    bankGain: def.bankGain,
    controlPoints: buildSplinePoints(def).map((p) => ({ x: p.x, y: p.y, z: p.z })),
    featureZones: def.featureZones.map((z) => ({ ...z }))
  };
}
