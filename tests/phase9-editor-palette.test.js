/**
 * CYBERDRIVE 2099 — Phase 9 Track Editor: feature palette and snap-to-legal placement
 */

import { describe, it, expect } from 'vitest';
import { FEATURE_PALETTE, createFeature, clampFeature, snapFeature } from '../src/editor/featurePalette.js';
import { FEATURE_TYPES, sanitizeTrackDef } from '../src/editor/trackSchema.js';
import { validateFeatureZones } from '../src/editor/trackValidator.js';
import { CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';
import { makeOvalTrack, makeRng } from './helpers/editorFixtures.js';

const errorsFor = (zones, index, total = 2400) =>
  validateFeatureZones(zones, total).filter((i) => i.severity === 'error' && (i.featureIndex === index || i.otherIndex === index));

describe('Phase 9 editor — feature palette data', () => {
  it('defines every feature type with sizes and parameter ranges', () => {
    expect(Object.keys(FEATURE_PALETTE).sort()).toEqual([...FEATURE_TYPES].sort());
    for (const type of ['ramp', 'tunnel', 'split', 'pit', 'boost']) {
      const e = FEATURE_PALETTE[type];
      expect(e.label.length).toBeGreaterThan(0);
      expect(e.length.min).toBeLessThanOrEqual(e.length.default);
      expect(e.length.default).toBeLessThanOrEqual(e.length.max);
    }
    expect(FEATURE_PALETTE.ramp.numericParams.height.step).toBeCloseTo(0.1, 9);
    expect(FEATURE_PALETTE.pit.flagParams.side).toBe(1);
  });

  it('creates zones that pass the schema for every type', () => {
    const t = makeOvalTrack();
    t.featureZones = FEATURE_TYPES.map((type, i) => createFeature(type, 150 + i * 200));
    expect(sanitizeTrackDef(t).ok).toBe(true);
    const ramp = createFeature('ramp', 300, { mega: true, height: 7.25 });
    expect(ramp).toMatchObject({ type: 'ramp', startS: 300, endS: 360, mega: true, height: 7.3 });
    expect(() => createFeature('portal', 0)).toThrow(TypeError);
  });

  it('clamps lengths and parameters into legal ranges', () => {
    expect(clampFeature({ type: 'ramp', startS: 200, endS: 205, height: 99 })).toMatchObject({ endS: 230, height: 12, mega: false });
    expect(clampFeature({ type: 'tunnel', startS: 200, endS: 5000 }).endS).toBe(800);
    expect(clampFeature({ type: 'pit', startS: 200, endS: 350, side: 7 }).side).toBe(1);
    expect(clampFeature({ type: 'ice', startS: 200, endS: 300, grip: NaN }).grip).toBe(0.72);
  });
});

describe('Phase 9 editor — snap to legal position', () => {
  const tunnelOnly = [{ type: 'tunnel', startS: 300, endS: 600 }];

  it('keeps a legal placement where it is', () => {
    const r = snapFeature(tunnelOnly, createFeature('ramp', 800), 2400);
    expect(r.ok).toBe(true);
    expect(r.moved).toBe(false);
    expect(r.zone.startS).toBe(800);
  });

  it('moves a ramp out of a tunnel to the nearest legal spot', () => {
    const r = snapFeature(tunnelOnly, createFeature('ramp', 560), 2400);
    expect(r.ok).toBe(true);
    expect(r.moved).toBe(true);
    expect(r.zone.startS).toBeGreaterThanOrEqual(600);
    expect(errorsFor([...tunnelOnly, r.zone], 1)).toEqual([]);
  });

  it('pushes features out of the launch grid and away from the finish', () => {
    const early = snapFeature([], createFeature('split', 20), 2400);
    expect(early.zone.startS).toBeGreaterThanOrEqual(120);
    const late = snapFeature([], createFeature('split', 2300), 2400);
    expect(late.ok).toBe(true);
    expect(late.zone.endS).toBeLessThanOrEqual(2360);
  });

  it('ignores the zone being dragged and reports caller indices', () => {
    const zones = [{ type: 'tunnel', startS: 300, endS: 600 }, { type: 'pit', startS: 800, endS: 950, side: 1 }, { type: 'boost', startS: 1200, endS: 1215, strength: 1 }];
    const moved = snapFeature(zones, { ...zones[1], startS: 810, endS: 960 }, 2400, { ignoreIndex: 1 });
    expect(moved.ok).toBe(true);
    expect(moved.zone.startS).toBe(810);
    const crowd = snapFeature(zones, { ...zones[2], startS: 1100, endS: 1115 }, 2400, { ignoreIndex: 2, grid: 5 });
    expect(crowd.ok).toBe(true);
    // A tunnel may hold a pit, so a pit dragged into the tunnel stays put; warnings point at caller indices.
    const intoTunnel = snapFeature(zones, { ...zones[1], startS: 400, endS: 550 }, 2400, { ignoreIndex: 1 });
    expect(intoTunnel.zone.startS).toBe(400);
    for (const i of intoTunnel.issues) expect([0, 1, 2]).toContain(i.featureIndex);
  });

  it('falls back to the minimum length, then reports failure on a full track', () => {
    // Free gap of 170 m: a default 300 m split cannot fit, the 150 m minimum can.
    const zones = [{ type: 'tunnel', startS: 120, endS: 700 }, { type: 'tunnel', startS: 880, endS: 1350 }];
    const r = snapFeature(zones, createFeature('split', 700), 1400);
    expect(r.ok).toBe(true);
    expect(r.zone.endS - r.zone.startS).toBe(150);
    // The 70 m gap is shorter than a ramp plus its landing, and the rest is grid or finish.
    const full = snapFeature([{ type: 'tunnel', startS: 120, endS: 700 }, { type: 'tunnel', startS: 770, endS: 1370 }],
      createFeature('ramp', 500), 1400);
    expect(full.ok).toBe(false);
    expect(full.issues.length).toBeGreaterThan(0);
    expect(full.issues.every((i) => i.severity === 'error')).toBe(true);
  });

  it('fuzz: every successful snap is accepted by the validator', () => {
    const rng = makeRng(2026);
    for (let iter = 0; iter < 60; iter++) {
      const circuit = CIRCUIT_REGISTRY[iter % CIRCUIT_REGISTRY.length];
      const zones = circuit.featureZones.filter((z) => FEATURE_TYPES.includes(z.type));
      const type = FEATURE_TYPES[Math.floor(rng() * FEATURE_TYPES.length)];
      const cand = createFeature(type, rng() * 2400);
      const r = snapFeature(zones, cand, 2400);
      if (r.ok) expect(errorsFor([...zones, r.zone], zones.length)).toEqual([]);
      else expect(r.issues.length).toBeGreaterThan(0);
    }
  });
});
