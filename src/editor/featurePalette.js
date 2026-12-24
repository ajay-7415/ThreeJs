// @ts-check
/**
 * CYBERDRIVE 2099 — Editor Feature Palette
 *
 * Data definitions for the placeable track features (ramp, tunnel, split, pit, boost pad, gap,
 * plus ice from the shipped circuits) and placement helpers:
 *  - createFeature: a new zone with default size and parameters
 *  - clampFeature: force a zone's length and parameters into the legal ranges
 *  - snapFeature: move a zone to the nearest position the validator accepts
 *
 * Legality comes from trackValidator.validateFeatureZones, so the palette can never place
 * something the validator would reject. Pure logic: no DOM, no Three.js.
 */

import { FEATURE_TYPES, FEATURE_LENGTH_RULES, FEATURE_PARAM_RANGES, QUANT, quantize } from './trackSchema.js';
import { validateFeatureZones } from './trackValidator.js';

/** @typedef {import('./trackSchema.js').FeatureZone} FeatureZone */
/** @typedef {import('./trackSchema.js').FeatureType} FeatureType */
/** @typedef {import('./trackValidator.js').TrackIssue} TrackIssue */

/**
 * @typedef {object} PaletteEntry
 * @property {FeatureType} type
 * @property {string} label
 * @property {string} description
 * @property {string} icon Short glyph shown beside the label (never the only cue, §8).
 * @property {{min: number, max: number, default: number}} length
 * @property {Record<string, {min: number, max: number, default: number, step: number}>} numericParams
 * @property {Record<string, boolean | number>} flagParams Non-numeric parameters with their defaults.
 */

/** @type {Record<FeatureType, {label: string, description: string, icon: string, flags: Record<string, boolean | number>}>} */
const META = {
  ramp: {
    label: 'LAUNCH RAMP',
    description: 'Parabolic kicker; launches at the lip. Mega ramps fly further.',
    icon: '⤴',
    flags: { mega: false }
  },
  tunnel: { label: 'NEON TUNNEL', description: 'Enclosed tube with fade-in/out lighting.', icon: '◠', flags: {} },
  split: {
    label: 'SPLIT ROUTE',
    description: 'Upper skyway arches over the main deck, then rejoins.',
    icon: '⑂',
    flags: {}
  },
  pit: { label: 'PIT LANE', description: 'Shield repair strip on one shoulder; widens the road.', icon: '✚', flags: { side: 1 } },
  ice: { label: 'ICE PATCH', description: 'Reduced grip surface.', icon: '❄', flags: {} },
  boost: { label: 'BOOST PAD', description: 'Short speed pad on the deck.', icon: '»', flags: {} },
  gap: { label: 'ROAD GAP', description: 'Missing road: jump it, or fall and lose time.', icon: '⌴', flags: {} }
};

/** @type {Readonly<Record<FeatureType, PaletteEntry>>} */
export const FEATURE_PALETTE = Object.freeze(
  /** @type {Record<FeatureType, PaletteEntry>} */ (Object.fromEntries(
    FEATURE_TYPES.map((type) => {
      const ranges = FEATURE_PARAM_RANGES[type];
      /** @type {Record<string, {min: number, max: number, default: number, step: number}>} */
      const numericParams = {};
      for (const key of Object.keys(ranges)) {
        const r = ranges[key];
        numericParams[key] = { min: r.min, max: r.max, default: r.default, step: 1 / r.scale };
      }
      const meta = META[type];
      return [type, Object.freeze({
        type,
        label: meta.label,
        description: meta.description,
        icon: meta.icon,
        length: { ...FEATURE_LENGTH_RULES[type] },
        numericParams,
        flagParams: { ...meta.flags }
      })];
    })
  ))
);

/** Default snapping grid along s, meters. */
export const SNAP_GRID = 5;

/**
 * @param {number} v
 * @param {number} lo
 * @param {number} hi
 */
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Clamp a zone's length and parameters into the legal ranges for its type (new object).
 * startS is kept; endS moves to satisfy the length rule.
 * @param {FeatureZone} zone
 * @returns {FeatureZone}
 */
export function clampFeature(zone) {
  const entry = FEATURE_PALETTE[zone.type];
  if (!entry) throw new TypeError(`unknown feature type "${zone.type}"`);
  const startS = quantize(Math.max(0, zone.startS), QUANT.S);
  const len = clamp(Number.isFinite(zone.endS - zone.startS) ? zone.endS - zone.startS : entry.length.default,
    entry.length.min, entry.length.max);
  /** @type {FeatureZone} */
  const out = { type: zone.type, startS, endS: quantize(startS + len, QUANT.S) };
  const z = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (zone));
  const o = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (out));
  for (const key of Object.keys(entry.numericParams)) {
    const p = entry.numericParams[key];
    const v = typeof z[key] === 'number' && Number.isFinite(z[key]) ? /** @type {number} */ (z[key]) : p.default;
    o[key] = quantize(clamp(v, p.min, p.max), 1 / p.step);
  }
  if (zone.type === 'ramp') out.mega = zone.mega === true;
  if (zone.type === 'pit') out.side = zone.side === -1 ? -1 : 1;
  if (zone.label) out.label = zone.label;
  return out;
}

/**
 * A new zone of `type` starting at `startS`, with default length and parameters.
 * @param {FeatureType} type
 * @param {number} startS
 * @param {Partial<FeatureZone>} [overrides]
 * @returns {FeatureZone}
 */
export function createFeature(type, startS, overrides = {}) {
  const entry = FEATURE_PALETTE[type];
  if (!entry) throw new TypeError(`unknown feature type "${type}"`);
  /** @type {Record<string, unknown>} */
  const base = { type, startS, endS: startS + entry.length.default, ...entry.flagParams };
  for (const key of Object.keys(entry.numericParams)) base[key] = entry.numericParams[key].default;
  const merged = { ...base, ...overrides, type };
  if (overrides.startS !== undefined && overrides.endS === undefined) {
    merged.endS = /** @type {number} */ (overrides.startS) + entry.length.default;
  }
  return clampFeature(/** @type {FeatureZone} */ (merged));
}

/**
 * Validator errors that involve the zone at `index` in `zones`.
 * @param {FeatureZone[]} zones
 * @param {number} index
 * @param {number} totalLength
 * @param {boolean} closed
 */
function issuesFor(zones, index, totalLength, closed) {
  return validateFeatureZones(zones, totalLength, { closed })
    .filter((i) => i.featureIndex === index || i.otherIndex === index);
}

/**
 * @typedef {object} SnapResult
 * @property {boolean} ok False when no legal position exists on this track.
 * @property {FeatureZone} zone The snapped zone (or the clamped candidate when !ok).
 * @property {boolean} moved True when the zone ended somewhere other than the requested start.
 * @property {TrackIssue[]} issues Issues for the returned zone (errors only when !ok). Indices refer
 *   to the caller's `zones`; the candidate is at `ignoreIndex`, or at `zones.length` when new.
 */

/**
 * Snap a candidate zone to the nearest legal position: clamp it, round its start to the grid,
 * then search outward (alternating later/earlier) for a start where the validator reports no
 * error involving it. If nothing fits at the requested length, retry at the type's minimum.
 * @param {ReadonlyArray<FeatureZone>} zones Existing zones (the candidate may be one of them).
 * @param {FeatureZone} candidate
 * @param {number} totalLength
 * @param {{ignoreIndex?: number, closed?: boolean, grid?: number}} [opts]
 *   ignoreIndex: index of the zone being moved inside `zones`, so it does not collide with itself.
 * @returns {SnapResult}
 */
export function snapFeature(zones, candidate, totalLength, opts = {}) {
  const closed = opts.closed !== false;
  const grid = opts.grid && opts.grid > 0 ? opts.grid : SNAP_GRID;
  const ignore = opts.ignoreIndex !== undefined && opts.ignoreIndex >= 0 && opts.ignoreIndex < zones.length
    ? opts.ignoreIndex : -1;
  const others = zones.filter((_, i) => i !== ignore);
  const index = others.length;
  // Report indices in the caller's array: the candidate takes the moved zone's slot (or is appended).
  const candidateIndex = ignore >= 0 ? ignore : zones.length;
  /** @param {number | undefined} i */
  const toCaller = (i) => (i === undefined ? undefined : i === index ? candidateIndex : ignore >= 0 && i >= ignore ? i + 1 : i);
  /** @param {TrackIssue[]} list */
  const remap = (list) => list.map((issue) => {
    const out = { ...issue };
    if (issue.featureIndex !== undefined) out.featureIndex = toCaller(issue.featureIndex);
    if (issue.otherIndex !== undefined) out.otherIndex = toCaller(issue.otherIndex);
    return out;
  });
  const requested = clampFeature(candidate);
  const entry = FEATURE_PALETTE[requested.type];

  const lengths = [requested.endS - requested.startS];
  if (lengths[0] > entry.length.min) lengths.push(entry.length.min);

  /** @type {FeatureZone[]} */
  const trial = others.slice();
  trial.push(requested);
  const base = Math.round(requested.startS / grid) * grid;
  const steps = Math.ceil(totalLength / grid);

  for (const len of lengths) {
    for (let k = 0; k <= steps; k++) {
      for (const dir of k === 0 ? [1] : [1, -1]) {
        const start = base + dir * k * grid;
        if (start < 0 || start + len > totalLength) continue;
        const zone = { ...requested, startS: quantize(start, QUANT.S), endS: quantize(start + len, QUANT.S) };
        trial[index] = zone;
        const issues = issuesFor(trial, index, totalLength, closed);
        if (!issues.some((i) => i.severity === 'error')) {
          return {
            ok: true,
            zone,
            moved: zone.startS !== requested.startS || zone.endS !== requested.endS,
            issues: remap(issues)
          };
        }
      }
    }
  }

  trial[index] = requested;
  const issues = issuesFor(trial, index, totalLength, closed).filter((i) => i.severity === 'error');
  return { ok: false, zone: requested, moved: false, issues: remap(issues) };
}
