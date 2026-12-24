/**
 * CYBERDRIVE 2099 — Phase 9 Track Editor: geometry sampler + validator
 * Edge cases for loop closure, length, radius, grade, banking, self-intersection,
 * feature-zone legality, finish line and ramp landings. The validator must never throw.
 */

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { validateTrack, validateFeatureZones, overlapRule, rampLandingLength, VALIDATION_RULES } from '../src/editor/trackValidator.js';
import { TrackSampler } from '../src/editor/trackGeometry.js';
import { sanitizeTrackDef, toRuntimeTrack } from '../src/editor/trackSchema.js';
import { FrenetTrackSpline } from '../src/math/spline3d.js';
import { CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';
import { makeOvalTrack, makeOvalPoints, makeFigureEight } from './helpers/editorFixtures.js';

const codes = (report, severity) =>
  report.issues.filter((i) => !severity || i.severity === severity).map((i) => i.code);

/** Feature-zone issues only, on a long straight-ish oval so geometry stays out of the way. */
const zoneCodes = (zones, total = 2400, closed = true) => validateFeatureZones(zones, total, { closed }).map((i) => i.code);

describe('Phase 9 editor — geometry sampler', () => {
  it('matches FrenetTrackSpline length and positions for the same control points', () => {
    const def = sanitizeTrackDef(makeOvalTrack()).value;
    const sampler = new TrackSampler(def);
    const spline = new FrenetTrackSpline();
    spline.setControlPoints(toRuntimeTrack(def).controlPoints.map((p) => new THREE.Vector3(p.x, p.y, p.z)));
    expect(sampler.totalLength).toBeCloseTo(spline.totalLength, 6);
    const a = { x: 0, y: 0, z: 0 };
    const b = new THREE.Vector3();
    for (const s of [0, 133.3, 700, 1500]) {
      sampler.pointAt(s, a);
      spline.sampleCenterline(s, b);
      expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(1e-9);
    }
  });

  it('wraps closed loops and clamps open tracks', () => {
    const def = sanitizeTrackDef(makeOvalTrack()).value;
    const s = new TrackSampler(def);
    expect(s.wrapS(-10)).toBeCloseTo(s.totalLength - 10, 9);
    expect(s.wrapS(s.totalLength + 5)).toBeCloseTo(5, 9);
    const open = new TrackSampler({ ...def, closed: false });
    expect(open.wrapS(-10)).toBe(0);
    expect(open.wrapS(1e9)).toBe(open.totalLength);
  });

  it('measures radius on a circle', () => {
    const pts = [];
    for (let i = 0; i < 32; i++) {
      const t = (i / 32) * Math.PI * 2;
      pts.push({ x: 150 * Math.cos(t), y: 0, z: 150 * Math.sin(t), bank: 0 });
    }
    const s = new TrackSampler(sanitizeTrackDef({ controlPoints: pts }).value);
    expect(s.radiusAt(300)).toBeGreaterThan(148);
    expect(s.radiusAt(300)).toBeLessThan(152);
  });
});

describe('Phase 9 editor — track validator', () => {
  it('accepts a legal circuit and reports stats', () => {
    const r = validateTrack(makeOvalTrack());
    expect(codes(r, 'error')).toEqual([]);
    expect(r.valid).toBe(true);
    expect(r.stats.length).toBeGreaterThan(1500);
    expect(r.stats.minRadius).toBeGreaterThan(100);
  });

  it('accepts the feature schedules of every shipped circuit', () => {
    for (const c of CIRCUIT_REGISTRY) {
      const issues = validateFeatureZones(c.featureZones, c.lengthMeters).filter((i) => i.severity === 'error');
      expect(issues, c.id).toEqual([]);
    }
  });

  it('never throws on garbage and reports SCHEMA_INVALID', () => {
    for (const junk of [null, undefined, 3, 'track', [], {}, { controlPoints: 'x' }, { controlPoints: [1, 2, 3, 4] }]) {
      const r = validateTrack(junk);
      expect(r.valid).toBe(false);
      expect(codes(r)).toEqual(['SCHEMA_INVALID']);
      expect(r.stats).toBeNull();
    }
  });

  it('requires a closed loop unless told otherwise, and spots nearly-closed open tracks', () => {
    const t = makeOvalTrack();
    t.closed = false;
    t.featureZones = [];
    t.controlPoints.push({ x: 196, y: 0, z: 8 }); // ends 9 m short of the start
    expect(codes(validateTrack(t), 'error')).toContain('NOT_CLOSED');
    expect(codes(validateTrack(t, { requireClosed: false }), 'error')).not.toContain('NOT_CLOSED');
    expect(codes(validateTrack(t, { requireClosed: false }))).toContain('NEARLY_CLOSED');
  });

  it('flags a duplicated seam point and stacked control points', () => {
    const t = makeOvalTrack();
    t.controlPoints.push({ ...t.controlPoints[0] });
    const r = validateTrack(t);
    const seam = r.issues.find((i) => i.code === 'DEGENERATE_SEGMENT');
    expect(seam.message).toMatch(/duplicates the first/);
    const u = makeOvalTrack();
    u.controlPoints.splice(5, 0, { ...u.controlPoints[5], x: u.controlPoints[5].x + 0.5 });
    expect(codes(validateTrack(u), 'error')).toContain('DEGENERATE_SEGMENT');
  });

  it('enforces lap length bounds', () => {
    const short = makeOvalTrack();
    short.controlPoints = makeOvalPoints({ a: 50, b: 60 });
    short.featureZones = [];
    expect(codes(validateTrack(short), 'error')).toContain('TRACK_TOO_SHORT');
    const long = makeOvalTrack();
    long.controlPoints = makeOvalPoints({ a: 2000, b: 2500, n: 64 });
    expect(codes(validateTrack(long), 'error')).toContain('TRACK_TOO_LONG');
  });

  it('flags curves tighter than the minimum radius with the worst point', () => {
    const t = makeOvalTrack();
    t.featureZones = [];
    t.controlPoints[6] = { x: 0, y: 0, z: -500 }; // spike
    const r = validateTrack(t);
    const tight = r.issues.filter((i) => i.code === 'RADIUS_TOO_TIGHT');
    expect(tight.length).toBeGreaterThan(0);
    expect(r.stats.minRadius).toBeLessThan(VALIDATION_RULES.RADIUS_ERROR);
    // Errors win over warnings for the same stretch of track.
    for (const w of r.issues.filter((i) => i.code === 'RADIUS_TIGHT')) {
      expect(tight.some((e) => Math.abs(e.s - w.s) < 4)).toBe(false);
    }
  });

  it('flags steep grades once per stretch, even across the start/finish seam', () => {
    const t = makeOvalTrack();
    t.featureZones = [];
    t.controlPoints = makeOvalPoints({ y: (a) => 120 * Math.sin(a) });
    const r = validateTrack(t);
    const steep = r.issues.filter((i) => i.code === 'GRADE_TOO_STEEP');
    expect(steep.length).toBe(2); // climbs at 0 and descends at L/2; the seam run is merged
    expect(codes(r)).toContain('SPAWN_ON_SLOPE');
  });

  it('checks authored banking', () => {
    const t = makeOvalTrack();
    t.controlPoints[8].bank = 0.8;
    expect(codes(validateTrack(t), 'error')).toContain('BANK_TOO_STEEP');
    t.controlPoints[8].bank = 0.5;
    const r = validateTrack(t);
    expect(codes(r, 'error')).not.toContain('BANK_TOO_STEEP');
    expect(codes(r, 'warning')).toContain('BANK_STEEP');
    expect(r.stats.maxBank).toBeGreaterThan(0.48); // sampled every 2 m
    expect(r.stats.maxBank).toBeLessThanOrEqual(0.5);
  });

  it('detects self-intersection, and accepts an overpass with enough clearance', () => {
    const flat = validateTrack(makeFigureEight(0));
    expect(codes(flat, 'error')).toEqual(['SELF_INTERSECTION']);
    const bridge = validateTrack(makeFigureEight(6));
    expect(codes(bridge, 'error')).toEqual([]);
    expect(codes(bridge, 'info')).toEqual(['OVERPASS']);
    const tooLow = validateTrack(makeFigureEight(3));
    expect(codes(tooLow, 'error')).toEqual(['SELF_INTERSECTION']);
  });

  it('warns when the spawn grid is not straight', () => {
    const t = makeOvalTrack();
    t.featureZones = [];
    // Rotate the loop so the grid starts on the tight end of the ellipse.
    t.controlPoints = makeOvalPoints({ a: 350, b: 150 });
    expect(codes(validateTrack(t))).toContain('SPAWN_NOT_STRAIGHT');
  });

  it('sorts errors first and anchors each issue to an s', () => {
    const t = makeOvalTrack();
    t.featureZones.push({ type: 'ramp', startS: 250, endS: 300, height: 5 });
    t.controlPoints[8].bank = 0.5;
    const r = validateTrack(t);
    const sev = r.issues.map((i) => i.severity);
    expect(sev.indexOf('warning')).toBeGreaterThan(sev.lastIndexOf('error'));
    for (const i of r.issues) expect(typeof i.s === 'number' || i.s === null).toBe(true);
  });
});

describe('Phase 9 editor — feature zone rules', () => {
  it('names the illegal combinations', () => {
    expect(overlapRule('ramp', 'tunnel')).toBe('error');
    expect(overlapRule('split', 'pit')).toBe('error');
    expect(overlapRule('pit', 'tunnel')).toBe('ok');
    expect(overlapRule('tunnel', 'tunnel')).toBe('error');
    expect(overlapRule('ramp', 'ice')).toBe('warning');
  });

  it('rejects a ramp inside a tunnel and a pit inside a split', () => {
    const ramp = validateFeatureZones([
      { type: 'tunnel', startS: 300, endS: 600 },
      { type: 'ramp', startS: 400, endS: 450, height: 5, mega: false }
    ], 2400);
    const conflict = ramp.find((i) => i.code === 'FEATURE_CONFLICT');
    expect(conflict.message).toMatch(/ramp at 400 m is inside a tunnel/);
    expect(conflict.featureIndex).toBe(0);
    expect(conflict.otherIndex).toBe(1);
    expect(zoneCodes([
      { type: 'split', startS: 300, endS: 600, upperY: 6 },
      { type: 'pit', startS: 350, endS: 500, side: 1 }
    ])).toContain('FEATURE_CONFLICT');
  });

  it('allows compatible overlaps and rejects same-type overlaps', () => {
    expect(zoneCodes([
      { type: 'tunnel', startS: 300, endS: 600 },
      { type: 'pit', startS: 350, endS: 500, side: 1 }
    ])).toEqual([]);
    expect(zoneCodes([
      { type: 'tunnel', startS: 300, endS: 600 },
      { type: 'tunnel', startS: 550, endS: 700 }
    ])).toContain('FEATURE_OVERLAP');
  });

  it('enforces grid, range, length, spacing and finish clearance', () => {
    expect(zoneCodes([{ type: 'tunnel', startS: 50, endS: 300 }])).toContain('FEATURE_IN_GRID');
    expect(zoneCodes([{ type: 'tunnel', startS: 2300, endS: 2500 }])).toContain('FEATURE_OUT_OF_RANGE');
    expect(zoneCodes([{ type: 'ramp', startS: 300, endS: 310, height: 5 }])).toContain('FEATURE_LENGTH');
    expect(zoneCodes([{ type: 'split', startS: 2100, endS: 2380, upperY: 6 }])).toContain('FINISH_OBSTRUCTED');
    expect(zoneCodes([{ type: 'tunnel', startS: 2200, endS: 2400 }])).toEqual(['FINISH_IN_TUNNEL']);
    expect(zoneCodes([
      { type: 'tunnel', startS: 300, endS: 600 },
      { type: 'split', startS: 605, endS: 900, upperY: 6 }
    ])).toEqual(['FEATURE_TOO_CLOSE']);
  });

  it('refuses gaps that cannot be jumped', () => {
    const gap = { type: 'gap', startS: 600, endS: 621 };
    const codes = (...zones) => validateFeatureZones([gap, ...zones], 2000).filter((i) => i.severity === 'error').map((i) => i.code);
    expect(codes()).toEqual([]);
    expect(codes({ type: 'gap', startS: 1000, endS: 1040 })).toEqual(['FEATURE_LENGTH']); // too wide
    expect(codes({ type: 'gap', startS: 1970, endS: 1991 })).toContain('FINISH_OBSTRUCTED');
    expect(codes({ type: 'split', startS: 400, endS: 580 })).toEqual(['GAP_TAKEOFF_BLOCKED']);
    expect(codes({ type: 'split', startS: 400, endS: 570 })).toEqual([]);
    expect(codes({ type: 'pit', startS: 630, endS: 760, side: 1 })).toEqual(['GAP_LANDING_BLOCKED']);
    expect(codes({ type: 'ramp', startS: 490, endS: 550 })).toEqual(['RAMP_LANDING_BLOCKED']);
    expect(codes({ type: 'gap', startS: 800, endS: 821 })).toEqual(['GAP_TOO_CLOSE']);
    expect(codes({ type: 'gap', startS: 821, endS: 842 })).toEqual([]);
    expect(codes({ type: 'tunnel', startS: 500, endS: 700 })).toEqual(['FEATURE_CONFLICT']);
    // around the finish line: 1939 to 125 is 186 m of road
    expect(validateFeatureZones([{ type: 'gap', startS: 125, endS: 146 }, { type: 'gap', startS: 1918, endS: 1939 }], 2000).map((i) => i.code))
      .toEqual(['GAP_TOO_CLOSE']);
  });

  it('keeps ramp landings clear, using the runtime ballistic model', () => {
    const std = rampLandingLength({ type: 'ramp', startS: 0, endS: 1, mega: false });
    const mega = rampLandingLength({ type: 'ramp', startS: 0, endS: 1, mega: true });
    expect(std).toBeCloseTo(52 * (2 * 16.5) / 32, 6);
    expect(mega).toBeGreaterThan(std);
    expect(zoneCodes([
      { type: 'ramp', startS: 300, endS: 360, height: 5, mega: false },
      { type: 'tunnel', startS: 380, endS: 600 }
    ])).toContain('RAMP_LANDING_BLOCKED');
    expect(zoneCodes([
      { type: 'ramp', startS: 300, endS: 360, height: 5, mega: false },
      { type: 'tunnel', startS: 360 + std + 1, endS: 700 }
    ])).toEqual([]);
    // Landing that wraps past the finish onto a zone near the start of the lap.
    expect(zoneCodes([
      { type: 'ramp', startS: 2280, endS: 2340, height: 5, mega: true },
      { type: 'tunnel', startS: 125, endS: 300 }
    ], 2400)).toEqual(['RAMP_LANDS_PAST_FINISH']);
    expect(zoneCodes([{ type: 'ramp', startS: 2300, endS: 2360, height: 5 }], 2400, false)).toContain('RAMP_LANDING_BLOCKED');
  });
});

describe('Phase 9 editor — absurd tracks', () => {
  it('refuses endless ones without walking along the whole road', () => {
    const controlPoints = Array.from({ length: 256 }, (_, i) => ({ x: i % 2 ? 8000 : -8000, y: 0, z: ((i * 7) % 256) * 62.5 - 8000 }));
    const report = validateTrack({ controlPoints });
    expect(report.valid).toBe(false);
    expect(report.stats.length).toBeGreaterThan(1e6);
    // one issue per crossing would be thousands
    expect(report.issues.filter((i) => i.severity === 'error').map((i) => i.code)).toEqual(['TRACK_TOO_LONG']);
  });

  it('lists a limited number of crossings of a tangled track', () => {
    const controlPoints = Array.from({ length: 64 }, (_, i) => ({ x: i % 2 ? 30 : -30, y: 0, z: ((i * 7) % 64) - 30 }));
    const crossings = validateTrack({ controlPoints }).issues.filter((i) => i.code === 'SELF_INTERSECTION');
    expect(crossings).toHaveLength(40);
  });
});
