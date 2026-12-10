/**
 * Phase 7 (Expansion Phase 0) — Foundation & hardening suite.
 * Covers legacy save-id remapping, and is extended by the lifecycle,
 * error-overlay, scene-router and track-feature wiring tests.
 */

import { describe, it, expect, vi } from 'vitest';
import { remapLegacySaveIds, LEGACY_ID_MAP } from '../src/core/save.js';
import { getCircuitById, getCircuitByIndex } from '../src/track/circuitRegistry.js';
import { SynthwaveSequencer, SYNTHWAVE_TRACKS } from '../src/audio/synthwaveSequencer.js';
import { TrackFeatureSystem } from '../src/track/trackFeatures.js';
import { FrenetTrackSpline } from '../src/math/spline3d.js';
import { Events, eventBus } from '../src/core/eventBus.js';
import { FakeAudioContext } from './helpers/fakeAudio.js';
import { VehiclePhysics } from '../src/systems/vehiclePhysics.js';
import { CONFIG } from '../src/config/constants.js';
import { physicsSystem } from '../src/systems/physics.js';
import { playerVessel } from '../src/entities/player.js';
import { weaponSystem } from '../src/systems/weaponSystem.js';
import { raceDirector } from '../src/systems/raceDirector.js';
import { obstacleManager } from '../src/entities/obstacles.js';

describe('Legacy content id remapping', () => {
  it('maps renamed circuit and livery ids inside a parsed save', () => {
    const parsed = {
      unlockedLiveries: ['factory', 'arasaka_corp'],
      loadout: { liveryId: 'arasaka_corp', wingId: 'twin_fin_lemans' },
      unlockedWings: ['stock_gt', 'twin_fin_lemans'],
      circuitRecords: { arasaka_orbital: 61.2, neo_tokyo: 48.0 }
    };
    remapLegacySaveIds(parsed);
    expect(parsed.unlockedLiveries).toEqual(['factory', 'helios_redline']);
    expect(parsed.loadout.liveryId).toBe('helios_redline');
    expect(parsed.loadout.wingId).toBe('twin_fin_endurance');
    expect(parsed.unlockedWings).toEqual(['stock_gt', 'twin_fin_endurance']);
    expect(parsed.circuitRecords).toEqual({ helios_orbital: 61.2, neo_tokyo: 48.0 });
  });

  it('never overwrites a record that already exists under the new id', () => {
    const parsed = { circuitRecords: { arasaka_orbital: 70, helios_orbital: 55 } };
    remapLegacySaveIds(parsed);
    expect(parsed.circuitRecords).toEqual({ helios_orbital: 55 });
  });

  it('tolerates garbage input', () => {
    expect(remapLegacySaveIds(null)).toBe(null);
    expect(remapLegacySaveIds({ loadout: 5, circuitRecords: 'x' })).toEqual({ loadout: 5, circuitRecords: 'x' });
  });

  it('the renamed circuit id resolves to a real registry entry', () => {
    // getCircuitById falls back to circuit 0, so compare ids explicitly.
    expect(getCircuitById(LEGACY_ID_MAP.arasaka_orbital).id).toBe('helios_orbital');
  });
});

describe('SynthwaveSequencer voice gate & graph hygiene', () => {
  function makeGate(limit) {
    const gate = {
      live: 0,
      peak: 0,
      denied: 0,
      acquire() {
        if (gate.live >= limit) { gate.denied++; return false; }
        gate.live++;
        gate.peak = Math.max(gate.peak, gate.live);
        return true;
      },
      release() { gate.live--; }
    };
    return gate;
  }

  it('asks the gate for every voice and releases it when the voice ends', () => {
    const ctx = new FakeAudioContext();
    const out = ctx.createGain();
    const gate = makeGate(64);
    const seq = new SynthwaveSequencer(ctx, out, gate);
    seq.setTrack(1);
    seq.setAdaptiveVelocity(1.0, true, true); // every stem active

    for (let step = 0; step < 16; step++) seq._playStep(step, ctx.currentTime + step * seq.stepDuration);
    expect(gate.peak).toBeGreaterThan(16);

    ctx.advance(10);
    expect(gate.live).toBe(0);
  });

  it('drops notes instead of exceeding the cap', () => {
    const ctx = new FakeAudioContext();
    const gate = makeGate(3);
    const seq = new SynthwaveSequencer(ctx, ctx.createGain(), gate);
    seq.setAdaptiveVelocity(1.0, true, true);
    for (let step = 0; step < 16; step++) seq._playStep(step, 0);
    expect(gate.peak).toBe(3);
    expect(gate.denied).toBeGreaterThan(0);
  });

  it('disconnects every one-shot node after it ends (no graph growth)', () => {
    const ctx = new FakeAudioContext();
    const seq = new SynthwaveSequencer(ctx, ctx.createGain());
    const before = ctx.created.length;
    seq.setAdaptiveVelocity(0.8, false, false);
    for (let step = 0; step < 16; step++) seq._playStep(step, 0);
    ctx.advance(5);
    const voiceNodes = ctx.created.slice(before);
    expect(voiceNodes.length).toBeGreaterThan(0);
    expect(voiceNodes.every((n) => n.disconnected)).toBe(true);
  });

  it('derives 16th-note timing from each composition BPM', () => {
    const ctx = new FakeAudioContext();
    const seq = new SynthwaveSequencer(ctx, ctx.createGain());
    SYNTHWAVE_TRACKS.forEach((t, i) => {
      seq.setTrack(i);
      expect(seq.stepDuration).toBeCloseTo(60 / (t.bpm * 4), 6);
    });
    seq.setTrack(99);
    expect(seq.trackIndex).toBe(SYNTHWAVE_TRACKS.length - 1);
  });
});

describe('TrackFeatureSystem wiring', () => {
  it('emits tunnel enter/exit once per transition and closes the tunnel on reset', () => {
    const spline = new FrenetTrackSpline();
    const circuit = getCircuitByIndex(0);
    spline.configureCircuit(0, null, circuit.featureZones);
    const tunnel = circuit.featureZones.find((z) => z.type === 'tunnel');
    const mid = (tunnel.startS + tunnel.endS) / 2;

    const seen = [];
    const off = eventBus.on(Events.TUNNEL_STATE_CHANGE, (inside) => seen.push(inside));
    const sys = new TrackFeatureSystem();
    const player = { isAirborne: false, rechargeShield() {}, rechargeBoost() {} };

    sys.updatePlayerFeatures(0.016, mid - 1, mid, 0, 0, spline, player);
    sys.updatePlayerFeatures(0.016, mid, mid + 1, 0, 0, spline, player);
    expect(seen).toEqual([true]);

    sys.reset();
    expect(seen).toEqual([true, false]);
    off();
  });
});

describe('VehiclePhysics barrel-roll taps (deterministic, edge-detected)', () => {
  const SHIP = CONFIG.SHIPS[0];
  const air = () => {
    const p = new VehiclePhysics();
    p.reset(500, 0);
    p.launchAirborne(30.0, true);
    return p;
  };
  const steer = (p, v, dt = 1 / 60) => p.update(dt, { steer: v, boost: false, brake: false }, SHIP);

  it('a held steer key is a single tap and never rolls', () => {
    const p = air();
    for (let i = 0; i < 30; i++) steer(p, 1.0);
    expect(p.isBarrelRolling).toBe(false);
  });

  it('two presses inside the window roll; outside the window they do not', () => {
    const quick = air();
    steer(quick, 1.0); steer(quick, 0); steer(quick, 0); steer(quick, 1.0);
    expect(quick.isBarrelRolling).toBe(true);

    const slow = air();
    steer(slow, 1.0);
    for (let i = 0; i < 30; i++) steer(slow, 0); // 0.5 s > 0.28 s window
    steer(slow, 1.0);
    expect(slow.isBarrelRolling).toBe(false);
  });

  it('uses simulated time, so wall-clock stalls do not change the outcome', () => {
    const run = () => {
      const p = air();
      steer(p, -1.0); steer(p, 0, 0.1); steer(p, -1.0);
      return p.isBarrelRolling;
    };
    const realNow = performance.now;
    let fake = 0;
    performance.now = () => (fake += 5000); // 5 s of "lag" between every call
    try {
      expect(run()).toBe(true);
    } finally {
      performance.now = realNow;
    }
  });

  it('the fixed step forwards pitch inputs to the player (was dropped before)', () => {
    const stubs = [
      vi.spyOn(weaponSystem, 'update').mockImplementation(() => {}),
      vi.spyOn(raceDirector, 'update').mockImplementation(() => {}),
      vi.spyOn(obstacleManager, 'update').mockImplementation(() => {}),
      vi.spyOn(physicsSystem, '_checkCollisions').mockImplementation(() => {})
    ];
    const spy = vi.spyOn(playerVessel, 'update').mockImplementation(() => {});
    const actions = { steer: 0, boost: false, brake: false, pitchUp: true, pitchDown: false };
    physicsSystem._fixedUpdate(1 / 60, actions, 0);
    expect(spy).toHaveBeenCalledOnce();
    expect(spy.mock.calls[0][4]).toBe(actions);
    spy.mockRestore();
    stubs.forEach((s) => s.mockRestore());
  });

  it('pitch inputs reach the physics (in-air pitch authority)', () => {
    const up = air();
    const flat = air();
    for (let i = 0; i < 10; i++) {
      up.update(1 / 60, { steer: 0, boost: false, brake: false, pitchUp: true }, SHIP);
      flat.update(1 / 60, { steer: 0, boost: false, brake: false }, SHIP);
    }
    expect(up.pitch).toBeGreaterThan(flat.pitch);
  });
});
