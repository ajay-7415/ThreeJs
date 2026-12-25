// @vitest-environment jsdom
/**
 * Expansion Phase 3b — race the ghost: tape re-simulation into a path,
 * playback at the race clock, live delta, PB ghost storage and the HUD.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as THREE from 'three';
import { GhostRunner, GhostDeltaHud, PbGhostStore, simulateGhost, PB_GHOSTS_KEY } from '../src/race/ghostRunner.js';
import { makeGhost } from '../shared/ghost.js';
import { TimeTrialSim, SIM_STEP, SIM_VERSION, withMutedEvents } from '../shared/simCore.js';
import { InputTape, packFlags, createStepInput } from '../shared/inputTape.js';
import { RaceEvent } from '../shared/raceRules.js';
import { EventBus, Events } from '../src/core/eventBus.js';

class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
}

const SETUP = { simVersion: SIM_VERSION, circuitIndex: 2, laps: 1, shipIndex: 1, wingId: 'stock_gt', shieldsLevel: 1, overdriveLevel: 1 };
const TT = { modeId: 'TIME_TRIAL', circuitIndex: 2, laps: 1 };

function recordRun(useBoost = true) {
  const sim = new TimeTrialSim(SETUP);
  const tape = new InputTape();
  const a = createStepInput();
  withMutedEvents(() => {
    for (let i = 0; i < 60 * 120; i++) {
      const p = sim.physics;
      a.boost = useBoost && sim.car.boostEnergy > 30;
      a.steer = tape.push(Math.max(-1, Math.min(1, -p.d * 0.15 - p.lateralVelocity * 0.05)), packFlags(a));
      if (sim.step(a) & RaceEvent.FINISH) break;
    }
  });
  return { setup: { ...SETUP }, tape: tape.toBase64Url(), finishMs: sim.result().finishMs };
}

const RUN = recordRun();
const SLOW = recordRun(false);
const GHOST = makeGhost(RUN, { name: 'NEON', createdAt: 1, source: 'leaderboard', entryId: 3 });

/** Straight-line stand-in for the track spline: world = (d, h, -s). */
const flatSpline = {
  trackToWorldSpace: (s, d, h, out) => out.set(d, h, -s),
  evaluateFrame: (s, f) => {
    f.normal.set(0, 1, 0);
    f.tangent.set(0, 0, -1);
    f.binormal.set(1, 0, 0);
    return f;
  }
};

function makeRunner(extra = {}) {
  const scene = new THREE.Group();
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  const createMesh = vi.fn(() => ({ group: new THREE.Group() }));
  const bus = new EventBus();
  const runner = new GhostRunner({
    scene,
    createMesh,
    spline: flatSpline,
    pbStore: new PbGhostStore(new MemoryStorage()),
    hud: new GhostDeltaHud({ doc: document, host: () => host }),
    bus,
    ...extra
  });
  return { runner, scene, host, createMesh, bus };
}

describe('simulateGhost', () => {
  it('rebuilds the path from the tape and finishes at the run time', () => {
    const traj = simulateGhost(GHOST);
    expect(traj.finishMs).toBe(RUN.finishMs);
    // the path ends on the finishing step
    expect(Math.abs(traj.length * SIM_STEP * 1000 - RUN.finishMs)).toBeLessThanOrEqual(SIM_STEP * 1000);
    expect(traj.length).toBeGreaterThan(600);
    expect(traj.s[traj.length - 1]).toBeGreaterThan(traj.s[0]);
    for (let i = 1; i < traj.length; i++) expect(traj.s[i]).toBeGreaterThanOrEqual(traj.s[i - 1] - 1e-3);
    expect(traj.s).toBeInstanceOf(Float32Array);
  });
});

describe('PbGhostStore', () => {
  it('keeps only faster runs per circuit and lap count', () => {
    const store = new PbGhostStore(new MemoryStorage());
    expect(store.get(2, 1)).toBe(null);
    expect(store.offer(SLOW, { name: 'ME', now: 1 })).toBe(true);
    expect(store.offer(RUN, { now: 2 })).toBe(true);
    expect(store.offer(SLOW, { now: 3 })).toBe(false);
    expect(store.get(2, 1).run.finishMs).toBe(RUN.finishMs);
    expect(store.get(2, 1).source).toBe('pb');
    expect(store.get(2, 2)).toBe(null);
  });

  it('ignores a ghost of older physics, and replaces it even when it was faster', () => {
    const s = new MemoryStorage();
    const old = makeGhost({ ...RUN, finishMs: 1000, setup: { ...SETUP, simVersion: SIM_VERSION - 1 } });
    s.setItem(PB_GHOSTS_KEY, JSON.stringify({ '2:1': old }));
    const store = new PbGhostStore(s);
    expect(store.get(2, 1)).toBe(null);
    expect(store.offer(RUN, { now: 2 })).toBe(true);
    expect(store.get(2, 1).run.finishMs).toBe(RUN.finishMs);
  });

  it('ignores corrupt or mislabelled storage', () => {
    const s = new MemoryStorage();
    s.setItem(PB_GHOSTS_KEY, '{oops');
    expect(new PbGhostStore(s).get(2, 1)).toBe(null);
    s.setItem(PB_GHOSTS_KEY, JSON.stringify({ '5:1': makeGhost(RUN), '2:1': { format: 'nope' } }));
    expect(new PbGhostStore(s).get(2, 1)).toBe(null);
    expect(new PbGhostStore(s).get(5, 1)).toBe(null);
  });
});

describe('GhostRunner', () => {
  it('chooses the selected leaderboard ghost, else your best, else none', () => {
    const { runner } = makeRunner();
    expect(runner.ghostFor(TT)).toBe(null);
    runner.pbStore.offer(SLOW, { now: 1 });
    expect(runner.ghostFor(TT).source).toBe('pb');
    runner.select(GHOST);
    expect(runner.ghostFor(TT)).toBe(GHOST);
    expect(runner.ghostFor({ ...TT, laps: 2 })).toBe(null);
    expect(runner.ghostFor({ ...TT, modeId: 'GRAND_PRIX' })).toBe(null);
    expect(runner.ghostFor({ ...TT, customTrack: { id: 'x' } })).toBe(null);
    expect(runner.prepare({ ...TT, circuitIndex: 0 })).toBe(false);
  });

  it('drives the ghost car along its path at the race clock', () => {
    const { runner, scene, createMesh } = makeRunner();
    runner.select(GHOST);
    expect(runner.prepare(TT)).toBe(true);
    runner.begin();
    expect(createMesh).toHaveBeenCalledWith(1, expect.any(Number));
    const car = runner.mesh.group;
    expect(car.parent).toBe(scene);

    const traj = runner.trajectory;
    const i = 300;
    runner.sync(1 / 60, (i + 1) * SIM_STEP * 1000, 0);
    expect(car.position.x).toBeCloseTo(traj.d[i], 4);
    expect(car.position.z).toBeCloseTo(-traj.s[i], 3);
    expect(car.position.y).toBeCloseTo(traj.h[i] + 0.45, 4);
    // halfway between two steps interpolates
    runner.sync(1 / 60, (i + 1.5) * SIM_STEP * 1000, 0);
    expect(-car.position.z).toBeCloseTo((traj.s[i] + traj.s[i + 1]) / 2, 2);
    // vanishes shortly after the ghost's last step
    runner.sync(1 / 60, (traj.length + 40) * SIM_STEP * 1000, 0);
    expect(car.visible).toBe(false);
  });

  it('fades while it is inside the car of the player', () => {
    const uOpacity = { value: 1 };
    const { runner } = makeRunner({ createMesh: () => ({ group: new THREE.Group(), ghostMaterial: { uniforms: { uOpacity } } }) });
    runner.select(GHOST);
    runner.prepare(TT);
    runner.begin();
    const { s } = runner.trajectory;
    const at = (playerS) => { runner.sync(1 / 60, 301 * SIM_STEP * 1000, playerS); return uOpacity.value; };
    expect(at(s[300])).toBeLessThan(0.05);
    expect(at(s[300] - 20)).toBeCloseTo(0.42);
    expect(at(s[300] + 20)).toBeCloseTo(0.42);
  });

  it('computes the live delta against the ghost at the same track point', () => {
    const { runner, host, bus } = makeRunner();
    const deltas = [];
    bus.on(Events.GHOST_DELTA_UPDATE, (sec) => deltas.push(sec));
    runner.select(GHOST);
    runner.prepare(TT);
    runner.begin();
    const traj = runner.trajectory;
    const at = (i) => (i + 1) * SIM_STEP * 1000;

    runner.sync(0.2, at(600), traj.s[600]);
    expect(runner.deltaMs).toBeCloseTo(0, 6);
    // one second behind: the player is where the ghost was 60 steps earlier
    runner.sync(0.2, at(900), traj.s[840]);
    expect(runner.deltaMs).toBeCloseTo(1000, 0);
    expect(host.querySelector('.ghost-delta-value').textContent).toBe('+1.000');
    expect(host.querySelector('.ghost-delta').classList.contains('is-behind')).toBe(true);
    // ahead
    runner.sync(0.2, at(900), traj.s[960]);
    expect(runner.deltaMs).toBeCloseTo(-1000, 0);
    expect(host.querySelector('.ghost-delta').classList.contains('is-ahead')).toBe(true);
    // before GO the delta is not shown
    runner.sync(0.2, 0, 0);
    expect(runner.deltaValid).toBe(false);
    // past the ghost's finish: compared with its finish time
    runner.sync(0.2, RUN.finishMs + 2500, traj.s[traj.length - 1] + 10);
    expect(runner.deltaMs).toBe(2500);
    expect(deltas.length).toBeGreaterThan(2);
    expect(host.querySelector('.ghost-delta-name').textContent).toBe('GHOST // NEON');
  });

  it('cleans up on stop and reuses the mesh for the next race', () => {
    const { runner, scene, host, createMesh } = makeRunner();
    runner.select(GHOST);
    runner.prepare(TT);
    runner.begin();
    const mesh = runner.mesh;
    runner.stop();
    expect(mesh.group.parent).toBe(null);
    expect(host.querySelector('.ghost-delta')).toBe(null);
    runner.sync(0.1, 1000, 10); // ignored when stopped
    runner.prepare(TT);
    runner.begin();
    expect(createMesh).toHaveBeenCalledTimes(1);
    expect(runner.mesh).toBe(mesh);
    expect(mesh.group.parent).toBe(scene);
  });

  it('does nothing for races without a ghost and survives a bad tape', () => {
    const { runner, host } = makeRunner();
    expect(runner.prepare({ ...TT, modeId: 'GRAND_PRIX' })).toBe(false);
    runner.begin();
    expect(host.querySelector('.ghost-delta')).toBe(null);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    runner.select(makeGhost({ ...RUN, tape: 'AAAAAAAA' }));
    expect(runner.prepare(TT)).toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('saves a verifiable run as the PB ghost', () => {
    const { runner } = makeRunner();
    expect(runner.offerPersonalBest({ verifiable: false }, RUN)).toBe(false);
    expect(runner.offerPersonalBest({ verifiable: true }, null)).toBe(false);
    expect(runner.offerPersonalBest({ verifiable: true }, RUN, 'ME')).toBe(true);
    expect(runner.pbStore.get(2, 1).name).toBe('ME');
  });
});

describe('GhostDeltaHud', () => {
  let hud;
  let host;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.replaceChildren(host);
    hud = new GhostDeltaHud({ doc: document, host: () => host });
  });

  it('refreshes at most ten times a second', () => {
    hud.show('X');
    hud.tickDelta(0.016, 500, true);
    expect(host.querySelector('.ghost-delta-value').textContent).toBe('+0.500');
    hud.tickDelta(0.016, 900, true);
    expect(host.querySelector('.ghost-delta-value').textContent).toBe('+0.500');
    hud.tickDelta(0.1, 900, true);
    expect(host.querySelector('.ghost-delta-value').textContent).toBe('+0.900');
    hud.tickDelta(0.1, 0, false);
    expect(host.querySelector('.ghost-delta-value').textContent).toBe('--');
    hud.hide();
    expect(host.children).toHaveLength(0);
  });
});
