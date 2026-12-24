/**
 * Expansion Phase 2b — racing editor tracks: closed-loop spline runtime, authored
 * banking, boost strips, stable track ids and lap timing on custom loop lengths.
 */

import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { FrenetTrackSpline, createTrackFrame, trackSpline } from '../src/math/spline3d.js';
import { VehiclePhysics } from '../src/systems/vehiclePhysics.js';
import { FEATURE_LENGTH_RULES, sanitizeTrackDef } from '../src/editor/trackSchema.js';
import { VALIDATION_RULES } from '../src/editor/trackValidator.js';
import { jumpReach } from '../src/systems/jumpReach.js';
import { SplineRibbonBuilder } from '../src/track/splineRibbonBuilder.js';
import { customTrackId, prepareCustomTrack, toSplineTrack, CUSTOM_ID_PREFIX } from '../src/race/customTrack.js';
import { RaceSession, RacePhase } from '../src/race/raceSession.js';
import { PersonalBestStore } from '../src/race/personalBests.js';
import { EventBus } from '../src/core/eventBus.js';
import { getCircuitByIndex, CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';
import { computeEffectiveShipStats } from '../src/entities/vehicles/vehicleCatalog.js';
import { CONFIG, GameModeId } from '../src/config/constants.js';
import { makeOvalTrack } from './helpers/editorFixtures.js';

const STEP = CONFIG.PHYSICS.STEP;
const oval = () => sanitizeTrackDef(makeOvalTrack()).value;

describe('FrenetTrackSpline custom tracks', () => {
  it('closed loops wrap: one lap = one loop, positions repeat and join seamlessly', () => {
    const spline = new FrenetTrackSpline();
    spline.applyCustomTrack(toSplineTrack(oval()));
    expect(spline.isCustomTrack).toBe(true);
    expect(spline.lapLength).toBe(spline.totalLength);
    const L = spline.totalLength;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    for (const s of [0, 37, 500, L - 1]) {
      spline.sampleCenterline(s, a);
      spline.sampleCenterline(s + L, b);
      expect(a.distanceTo(b)).toBeLessThan(1e-6);
      spline.sampleCenterline(s + 3 * L, b);
      expect(a.distanceTo(b)).toBeLessThan(1e-6);
    }
    // behind the start line is the end of the loop
    spline.sampleCenterline(-5, a);
    spline.sampleCenterline(L - 5, b);
    expect(a.distanceTo(b)).toBeLessThan(1e-6);
    // no kink across the seam: tangents just before and after s = L agree
    const f1 = createTrackFrame();
    const f2 = createTrackFrame();
    spline.evaluateFrame(L - 2, f1);
    spline.evaluateFrame(L + 0.5, f2);
    expect(f1.tangent.angleTo(f2.tangent)).toBeLessThan(0.05);
  });

  it('banks consistently into the turns whatever the heading', () => {
    const spline = new FrenetTrackSpline();
    spline.applyCustomTrack(toSplineTrack(oval()));
    const f = createTrackFrame();
    const signs = new Set();
    for (let s = 0; s < spline.totalLength; s += 25) {
      spline.evaluateFrame(s, f);
      if (Math.abs(f.bankAngle) > 0.02) signs.add(Math.sign(f.bankAngle));
      expect(Math.abs(f.bankAngle)).toBeLessThanOrEqual(0.7);
    }
    // an oval only turns one way, so it only banks one way
    expect(signs.size).toBe(1);
  });

  it('adds authored per-point bank', () => {
    const def = oval();
    const flat = new FrenetTrackSpline();
    flat.applyCustomTrack(toSplineTrack(def));
    const banked = new FrenetTrackSpline();
    banked.applyCustomTrack(toSplineTrack({ ...def, controlPoints: def.controlPoints.map((p) => ({ ...p, bank: 0.2 })) }));
    const a = createTrackFrame();
    const b = createTrackFrame();
    flat.evaluateFrame(300, a);
    banked.evaluateFrame(300, b);
    expect(b.bankAngle - a.bankAngle).toBeCloseTo(0.2, 3);
  });

  it('clearCustomTrack restores the shipped circuits exactly', () => {
    const fresh = new FrenetTrackSpline();
    const reused = new FrenetTrackSpline();
    reused.applyCustomTrack(toSplineTrack(oval()));
    reused.clearCustomTrack();
    expect(reused.lapLength).toBe(CONFIG.PROGRESSION.LAP_LENGTH_METERS);
    const a = createTrackFrame();
    const b = createTrackFrame();
    for (let c = 0; c < CIRCUIT_REGISTRY.length; c++) {
      fresh.configureCircuit(c, null, getCircuitByIndex(c).featureZones);
      reused.configureCircuit(c, null, getCircuitByIndex(c).featureZones);
      for (let s = 0; s < 5000; s += 97) {
        fresh.evaluateFrame(s, a);
        reused.evaluateFrame(s, b);
        expect(b.position.equals(a.position)).toBe(true);
        expect(b.bankAngle).toBe(a.bankAngle);
      }
    }
  });

  it('boost strips raise speed on the ground and never slow the car', () => {
    const def = oval();
    def.featureZones = [{ type: 'boost', startS: 150, endS: 180, strength: 1.5 }];
    const prev = { custom: trackSpline.isCustomTrack };
    trackSpline.applyCustomTrack(toSplineTrack(def));
    try {
      const f = createTrackFrame();
      trackSpline.evaluateFrame(160, f);
      expect(f.boostPad).toBe(1.5);
      trackSpline.evaluateFrame(200, f);
      expect(f.boostPad).toBe(0);

      const stats = computeEffectiveShipStats(0, 'stock_gt', { shields: 1 });
      const input = { steer: 0, boost: false, brake: false, pitchUp: false, pitchDown: false };
      const run = (zones) => {
        trackSpline.featureZones = zones;
        const p = new VehiclePhysics();
        p.reset(140, 0);
        let peak = 0;
        for (let i = 0; i < 60; i++) { p.update(STEP, input, stats); peak = Math.max(peak, p.forwardVelocity); }
        return peak;
      };
      const boosted = run([{ type: 'boost', startS: 150, endS: 180, strength: 1.5 }]);
      const plain = run([]);
      expect(boosted).toBeGreaterThan(plain + 5);
    } finally {
      trackSpline.clearCustomTrack();
      expect(prev.custom).toBe(false);
    }
  });

  it('a car drives laps of a custom loop without leaving the track', () => {
    trackSpline.applyCustomTrack(toSplineTrack(oval()));
    try {
      const stats = computeEffectiveShipStats(0, 'stock_gt', { shields: 1 });
      const p = new VehiclePhysics();
      p.reset(0, 0);
      const input = { steer: 0, boost: false, brake: false, pitchUp: false, pitchDown: false };
      const target = trackSpline.totalLength * 2.2;
      let steps = 0;
      while (p.s < target && steps < 60 * 120) {
        p.update(STEP, input, stats);
        expect(Number.isFinite(p.s) && Number.isFinite(p.d)).toBe(true);
        expect(Math.abs(p.d)).toBeLessThan(15);
        steps++;
      }
      expect(p.s).toBeGreaterThanOrEqual(target);
    } finally {
      trackSpline.clearCustomTrack();
    }
  });
});

describe('customTrack helpers', () => {
  it('ids follow geometry, not name or colours', () => {
    const def = oval();
    const id = customTrackId(def);
    expect(id.startsWith(CUSTOM_ID_PREFIX)).toBe(true);
    expect(customTrackId({ ...def, name: 'RENAMED', paletteId: 5, weather: 'CLEAR_NEON' })).toBe(id);
    const moved = { ...def, controlPoints: def.controlPoints.map((p, i) => (i === 3 ? { ...p, x: p.x + 1 } : p)) };
    expect(customTrackId(moved)).not.toBe(id);
    const featured = { ...def, featureZones: def.featureZones.slice(1) };
    expect(customTrackId(featured)).not.toBe(id);
  });

  it('prepareCustomTrack validates and refuses open tracks', () => {
    expect(prepareCustomTrack(makeOvalTrack())).toMatchObject({ ok: true });
    expect(prepareCustomTrack({ ...makeOvalTrack(), closed: false }).ok).toBe(false);
    expect(prepareCustomTrack({ nope: 1 }).ok).toBe(false);
  });

  it('prepareCustomTrack refuses gaps that cannot be jumped, wherever the track came from', () => {
    const withGap = (startS, endS) => prepareCustomTrack({ ...makeOvalTrack(), featureZones: [{ type: 'gap', startS, endS }] });
    expect(withGap(400, 421).ok).toBe(true);
    expect(withGap(400, 480)).toMatchObject({ ok: false, error: expect.stringMatching(/gap that cannot be raced.*80 m long/) });
  });
});

describe('gaps on a custom loop', () => {
  // As wide and as close together as the editor allows, on a loop that ends in the middle of a road chunk.
  const { max, min } = FEATURE_LENGTH_RULES.gap;
  const zones = [300, 300 + max + VALIDATION_RULES.GAP_SPACING, 1000].map((startS, i) => ({ type: 'gap', startS, endS: startS + (i === 2 ? min : max) }));
  const prep = prepareCustomTrack({ ...makeOvalTrack(), featureZones: zones });
  beforeEach(() => trackSpline.applyCustomTrack(toSplineTrack(prep.def)));
  afterEach(() => trackSpline.clearCustomTrack());

  it.each([['cruising', false], ['boosting', true]])('can all be cleared %s, also right after falling into the one before', (_, boost) => {
    for (const missed of [-1, 0, 1, 2]) {
      const stats = computeEffectiveShipStats(0, 'stock_gt', { shields: 1 });
      const p = new VehiclePhysics();
      p.reset(0, 0);
      const falls = [];
      let wasFalling = false;
      while (p.s < trackSpline.lapLength * 2) {
        const zone = trackSpline.featureAhead('gap', p.s, 150);
        const L = trackSpline.lapLength;
        const ahead = zone ? (zone.startS - (p.s % L) + L) % L : Infinity;
        const jump = !p.isAirborne && zones.indexOf(zones.find((z) => z.startS === zone?.startS)) !== missed
          && ahead + (zone ? zone.endS - zone.startS : 0) < jumpReach(p.forwardVelocity);
        p.update(STEP, { steer: 0, boost, brake: false, jump }, stats);
        if (p.isFalling && !wasFalling) falls.push(zones.findIndex((z) => (p.s % L) >= z.startS && (p.s % L) <= z.endS));
        wasFalling = p.isFalling;
      }
      expect(falls).toEqual(missed < 0 ? [] : [missed, missed]);
    }
  });

  it('are open and nothing else is, on every lap and wherever the road chunks begin', () => {
    const builder = new SplineRibbonBuilder(CONFIG.PHYSICS.SPLINE_SUBDIVISIONS);
    const mat = new THREE.MeshBasicMaterial();
    const chunk = builder.createDeformableChunk({ roadMat: mat, railMat: mat });
    const len = CONFIG.PHYSICS.TRACK_SEGMENT_LENGTH;
    const L = trackSpline.lapLength;
    const pos = chunk.roadGeo.attributes.position;
    const left = new THREE.Vector3();
    const right = new THREE.Vector3();
    for (let startS = 150; startS < L * 3; startS += len) {
      builder.deformChunk(chunk, startS, trackSpline);
      for (let r = 0; r <= builder.rowsPerChunk; r++) {
        const s = (startS + builder.rowAt[r]) % L;
        const open = zones.some((z) => s >= z.startS && s < z.endS - 1e-6 && s > z.startS + 1e-6);
        const width = left.fromBufferAttribute(pos, r * 3).distanceTo(right.fromBufferAttribute(pos, r * 3 + 2));
        if (open) expect(width, `row at ${s}`).toBeCloseTo(0, 3);
        else if (!zones.some((z) => Math.abs(s - z.startS) < 0.01 || Math.abs(s - z.endS) < 0.01)) expect(width, `row at ${s}`).toBeGreaterThan(10);
      }
    }
  });
});

describe('RaceSession on a custom loop', () => {
  it('times laps over the loop length and keeps its own personal bests', () => {
    const prep = prepareCustomTrack(makeOvalTrack());
    const spline = new FrenetTrackSpline();
    spline.applyCustomTrack(toSplineTrack(prep.def));
    const session = new RaceSession({ bus: new EventBus(), pbStore: new PersonalBestStore(null) });
    session.configure({ modeId: GameModeId.TIME_TRIAL, laps: 2, countdown: false, customTrack: { id: prep.id, def: prep.def } });
    session.begin({ lapLength: spline.lapLength });
    let s = 0;
    while (session.phase !== RacePhase.DONE) { s += 80 * STEP; session.afterStep(STEP, s); }
    const r = session.result;
    expect(r.circuitId).toBe(prep.id);
    expect(r.circuitName).toBe('TEST OVAL');
    expect(r.customTrack).toBe(true);
    expect(r.lapTimesMs).toHaveLength(2);
    expect(Math.abs(r.lapTimesMs[0] - (spline.lapLength / 80) * 1000)).toBeLessThanOrEqual(1);
    expect(r.verifiable).toBe(false);
    expect(session.pbStore.get(GameModeId.TIME_TRIAL, prep.id)).not.toBeNull();
  });

  it('ignores custom tracks for modes without laps', () => {
    const prep = prepareCustomTrack(makeOvalTrack());
    const session = new RaceSession({ bus: new EventBus(), pbStore: new PersonalBestStore(null) });
    expect(session.configure({ modeId: GameModeId.OVERDRIVE_ENDLESS, customTrack: { id: prep.id, def: prep.def } }).customTrack).toBeNull();
  });
});
