/**
 * Phase 7 (Expansion Phase 0) — Foundation & hardening suite.
 * Covers legacy save-id remapping, and is extended by the lifecycle,
 * error-overlay, scene-router and track-feature wiring tests.
 */

import { describe, it, expect } from 'vitest';
import { remapLegacySaveIds, LEGACY_ID_MAP } from '../src/core/save.js';
import { getCircuitById, getCircuitByIndex } from '../src/track/circuitRegistry.js';
import { SynthwaveSequencer, SYNTHWAVE_TRACKS } from '../src/audio/synthwaveSequencer.js';
import { TrackFeatureSystem } from '../src/track/trackFeatures.js';
import { FrenetTrackSpline } from '../src/math/spline3d.js';
import { Events, eventBus } from '../src/core/eventBus.js';
import { FakeAudioContext } from './helpers/fakeAudio.js';

describe('Legacy content id remapping', () => {
  it('maps renamed circuit and livery ids inside a parsed save', () => {
    const parsed = {
      unlockedLiveries: ['factory', 'arasaka_corp'],
      loadout: { liveryId: 'arasaka_corp', wingId: 'stock_gt' },
      circuitRecords: { arasaka_orbital: 61.2, neo_tokyo: 48.0 }
    };
    remapLegacySaveIds(parsed);
    expect(parsed.unlockedLiveries).toEqual(['factory', 'helios_redline']);
    expect(parsed.loadout.liveryId).toBe('helios_redline');
    expect(parsed.loadout.wingId).toBe('stock_gt');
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
