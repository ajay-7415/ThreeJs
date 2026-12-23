/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Phase 1 Automated Unit & Math Verification Suite
 * Verifies EventBus, StateMachine, SeededRNG, SaveSystem v2 Migration,
 * FrenetTrackSpline 3D Continuity & Round-Trip Projection, OBB/Swept Colliders, and GhostRecorder.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { EventBus, Events } from '../src/core/eventBus.js';
import { StateMachine, GameState } from '../src/core/state.js';
import { SeededRNG } from '../src/core/rng.js';
import { SaveSystem } from '../src/core/save.js';
import { FrenetTrackSpline, createTrackFrame, createTrackCoords } from '../src/math/spline3d.js';
import {
  TrackSpatialGrid,
  testSphereSphere,
  testOBB2D,
  testSweptSegmentSphere,
  segmentToSegmentDistSq,
  resolveVehicleBumperImpulse
} from '../src/math/obbCollider.js';
import { GhostRecorder } from '../src/core/ghostRecorder.js';

describe('Phase 1 Core Engine, 3D Spline Math & Spatial Physics', () => {
  describe('EventBus', () => {
    it('dispatches events in priority order and honors once() listeners', () => {
      const bus = new EventBus();
      const order = [];
      bus.on(Events.SCORE_UPDATE, () => order.push('low'), 1);
      bus.on(Events.SCORE_UPDATE, () => order.push('high'), 10);
      bus.once(Events.SCORE_UPDATE, () => order.push('once'), 5);

      bus.emit(Events.SCORE_UPDATE, 100);
      expect(order).toEqual(['high', 'once', 'low']);

      bus.emit(Events.SCORE_UPDATE, 200);
      expect(order).toEqual(['high', 'once', 'low', 'high', 'low']);
      expect(bus.getRecentHistory(2).length).toBe(2);
    });
  });

  describe('EventBus listeners changed while an event is running', () => {
    it('skips nobody when a handler unsubscribes, and never calls a removed one', () => {
      const bus = new EventBus();
      const calls = [];
      const offA = bus.on('E', () => { calls.push('a'); offA(); });
      bus.on('E', () => { calls.push('b'); offC(); });
      const offC = bus.on('E', () => calls.push('c'));
      bus.on('E', () => calls.push('d'));
      bus.emit('E');
      expect(calls).toEqual(['a', 'b', 'd']);
      bus.emit('E');
      expect(calls).toEqual(['a', 'b', 'd', 'b', 'd']);
    });

    it('runs a one-shot handler once even when it emits the same event', () => {
      const bus = new EventBus();
      let n = 0;
      bus.once('E', () => { n++; bus.emit('E'); });
      bus.on('E', () => bus.clear());
      bus.once('E', () => {});
      expect(() => bus.emit('E')).not.toThrow();
      expect(n).toBe(1);
    });
  });

  describe('StateMachine', () => {
    it('executes enter and exit hooks cleanly and tracks transitions', () => {
      const sm = new StateMachine();
      const log = [];
      sm.onExit(GameState.BOOT, (next) => log.push(`exit:BOOT->${next}`));
      sm.on(GameState.LOADING, (payload, from) => log.push(`enter:LOADING<-${from}:${payload?.step}`));

      sm.transitionTo(GameState.LOADING, { step: 1 });
      expect(sm.is(GameState.LOADING)).toBe(true);
      expect(log).toEqual(['exit:BOOT->LOADING', 'enter:LOADING<-BOOT:1']);
    });
  });

  describe('SeededRNG & Procedural Noise', () => {
    it('produces identical deterministic sequences for identical seeds', () => {
      const rngA = new SeededRNG();
      const rngB = new SeededRNG();
      rngA.setSeed('APEX-2099');
      rngB.setSeed('APEX-2099');

      for (let i = 0; i < 25; i++) {
        expect(rngA.next()).toBe(rngB.next());
      }
      expect(rngA.fbm1D(12.34, 4)).toBeCloseTo(rngB.fbm1D(12.34, 4), 8);
    });
  });

  describe('SaveSystem v2 Schema & Garage Loadout Persistence', () => {
    beforeEach(() => {
      if (typeof localStorage !== 'undefined') {
        localStorage.clear();
      }
    });

    it('unlocks hypercars, parts, and records circuit lap records safely', () => {
      const save = new SaveSystem();
      save.resetAll();
      save.addCredits(2000);
      expect(save.unlockShip(3, 600)).toBe(true);
      expect(save.isShipUnlocked(3)).toBe(true);
      expect(save.recordCircuitLapTime('neo_tokyo', 48.254)).toBe(true);
      expect(save.recordCircuitLapTime('neo_tokyo', 51.0)).toBe(false);
      expect(save.getCircuitBestLap('neo_tokyo')).toBe(48.254);
    });
  });

  describe('FrenetTrackSpline 3D Continuity & Coordinate Projection', () => {
    it('maintains orthonormal Tangent, Normal, and Binormal frames across curved segments', () => {
      const spline = new FrenetTrackSpline();
      spline.configureCircuit(0);
      const frame = createTrackFrame();

      for (let s = 0; s <= 1500; s += 75) {
        spline.evaluateFrame(s, frame);
        expect(frame.tangent.length()).toBeCloseTo(1.0, 4);
        expect(frame.normal.length()).toBeCloseTo(1.0, 4);
        expect(frame.binormal.length()).toBeCloseTo(1.0, 4);
        expect(Math.abs(frame.tangent.dot(frame.binormal))).toBeLessThan(1e-4);
        expect(Math.abs(frame.tangent.dot(frame.normal))).toBeLessThan(1e-4);
      }
    });

    it('accurately projects Track-Space (s, d, h) to World XYZ and back', () => {
      const spline = new FrenetTrackSpline();
      spline.configureCircuit(2);
      const worldPos = new THREE.Vector3();
      const coords = createTrackCoords();

      const targetS = 340;
      const targetD = -6.5;
      const targetH = 1.2;

      spline.trackToWorldSpace(targetS, targetD, targetH, worldPos);
      spline.worldToTrackSpace(worldPos, targetS - 4, coords);

      expect(coords.s).toBeCloseTo(targetS, 1);
      expect(coords.d).toBeCloseTo(targetD, 1);
      expect(coords.h).toBeCloseTo(targetH, 1);
    });
  });

  describe('Analytic OBB, Swept Sphere & Spatial Grid Colliders', () => {
    it('detects swept high-speed projectile hits and resolves car-to-car bumper impulses', () => {
      expect(testSphereSphere(0, 0, 0, 1.5, 2.0, 0, 0, 1.0)).toBe(true);
      const hitT = testSweptSegmentSphere(0, 0, 0, 0, 0, -50, 0, 0, -25, 1.2);
      expect(hitT).toBeGreaterThan(0.4);
      expect(hitT).toBeLessThan(0.6);

      expect(testOBB2D(0, 100, 1.0, 2.0, 0, 1.5, 100, 1.0, 2.0, 0)).toBe(true);
      expect(segmentToSegmentDistSq(0, 1, 0, 0, 1, -10, -4, 1, -5, 4, 1, -5)).toBeCloseTo(0, 5);

      const carA = { d: 0, s: 100, latVel: 8, speed: 60, halfWidth: 1.1, halfLength: 2.1, mass: 1 };
      const carB = { d: 1.6, s: 100, latVel: -4, speed: 58, halfWidth: 1.1, halfLength: 2.1, mass: 1 };
      expect(resolveVehicleBumperImpulse(carA, carB, 0.7)).toBe(true);
      expect(carA.latVel).toBeLessThan(8);
      expect(carB.latVel).toBeGreaterThan(-4);

      const grid = new TrackSpatialGrid(20, 64);
      grid.insert({ id: 1 }, 125, 2);
      expect(grid.queryRange(120, 15).length).toBe(1);
    });
  });

  describe('GhostRecorder Telemetry Interpolation', () => {
    it('records frames and interpolates playback smoothly', () => {
      const rec = new GhostRecorder();
      rec.startSession(0);
      for (let i = 0; i <= 10; i++) {
        rec.recordFrame(0.1, i * 10, 1.5, 0.45, 0.05, 0, 0, 100);
      }
      expect(rec.commitIfBest(1.0)).toBe(true);
      const sample = rec.samplePlayback(0.55);
      expect(sample.valid).toBe(true);
      expect(sample.s).toBeGreaterThan(40);
    });
  });
});

