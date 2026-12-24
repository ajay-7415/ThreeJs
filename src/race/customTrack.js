// @ts-check
/**
 * CYBERDRIVE 2099 — Playing editor tracks.
 *
 * Bridges a sanitized TrackDef (editor/trackSchema.js) to the runtime spline and
 * gives each track a stable content id, so personal bests and ghosts follow the
 * geometry rather than the (editable) name.
 */

import { FEATURE_TYPES, buildSplinePoints, sanitizeTrackDef } from '../editor/trackSchema.js';
import { TrackSampler } from '../editor/trackGeometry.js';
import { validateFeatureZones } from '../editor/trackValidator.js';

/** Prefix that marks circuit ids of custom tracks ('custom:1a2b3c4d'). */
export const CUSTOM_ID_PREFIX = 'custom:';

/**
 * FNV-1a over the geometry and features (name, author, palette and weather excluded:
 * renaming or recolouring a track keeps its records).
 * @param {import('../editor/trackSchema.js').TrackDef} def
 */
export function customTrackId(def) {
  let h = 0x811c9dc5;
  const mix = (/** @type {number} */ v) => {
    const q = Math.round(v * 100) | 0;
    for (let k = 0; k < 4; k++) {
      h ^= (q >>> (k * 8)) & 0xff;
      h = Math.imul(h, 0x01000193);
    }
  };
  mix(def.closed ? 1 : 0);
  mix(def.bankGain);
  for (const p of def.controlPoints) {
    mix(p.x);
    mix(p.y);
    mix(p.z);
    mix(p.bank || 0);
  }
  for (const z of def.featureZones) {
    mix(FEATURE_TYPES.indexOf(z.type));
    mix(z.startS);
    mix(z.endS);
    mix(z.height ?? z.upperY ?? z.side ?? z.grip ?? z.strength ?? 0);
  }
  return CUSTOM_ID_PREFIX + (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Shape for FrenetTrackSpline.applyCustomTrack.
 * @param {import('../editor/trackSchema.js').TrackDef} def  sanitized
 */
export function toSplineTrack(def) {
  return {
    points: buildSplinePoints(def),
    closed: def.closed,
    bankGain: def.bankGain,
    featureZones: def.featureZones.map((z) => ({ ...z }))
  };
}

/**
 * Validate an untrusted track (share code import, library entry) for racing.
 * Open tracks are editor sketches; only closed loops can be raced for laps.
 * @param {unknown} raw
 * @returns {{ ok: true, def: import('../editor/trackSchema.js').TrackDef, id: string } | { ok: false, error: string }}
 */
export function prepareCustomTrack(raw) {
  const res = sanitizeTrackDef(raw);
  if (!res.ok) return { ok: false, error: res.error.message };
  if (!res.value.closed) return { ok: false, error: 'Only closed loops can be raced. Close the track in the editor first.' };
  // Share codes and stored tracks may never have been through the editor's checks.
  const zones = res.value.featureZones;
  const badGap = validateFeatureZones(zones, new TrackSampler(res.value).totalLength)
    .find((i) => i.severity === 'error' && [i.featureIndex, i.otherIndex].some((k) => k !== undefined && zones[k].type === 'gap'));
  if (badGap) return { ok: false, error: `This track has a gap that cannot be raced: ${badGap.message}.` };
  return { ok: true, def: res.value, id: customTrackId(res.value) };
}
