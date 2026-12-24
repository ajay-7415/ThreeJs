/**
 * Regressions from the browser QA pass of the production build (commit 2534478).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EventBus, Events } from '../src/core/eventBus.js';
import { GrandPrixGrid } from '../src/ai/grandPrixGrid.js';

const src = (p) => readFileSync(resolve(process.cwd(), p), 'utf8');

describe('shield parry', () => {
  it('input requests a parry; only the request starts one (no SHIELD_PARRY feedback loop)', () => {
    expect(Events.SHIELD_PARRY_REQUEST).toBe('SHIELD_PARRY_REQUEST');
    expect(src('src/systems/input.js')).toMatch(/emit\(Events\.SHIELD_PARRY_REQUEST\)/);
    const main = src('src/main.js');
    const handler = main.slice(main.indexOf('Kinetic Shield Parry Trigger'), main.indexOf('triggerParry()'));
    expect(handler).toMatch(/Events\.SHIELD_PARRY_REQUEST/);
    // nothing may call triggerParry from a SHIELD_PARRY listener
    expect(main).not.toMatch(/on\(Events\.SHIELD_PARRY,[^;]*triggerParry/s);
  });

  it('the request/notification pair terminates on a real bus', () => {
    const bus = new EventBus();
    let parries = 0;
    const player = { triggerParry: () => bus.emit(Events.SHIELD_PARRY) };
    bus.on(Events.SHIELD_PARRY_REQUEST, () => player.triggerParry());
    bus.on(Events.SHIELD_PARRY, () => parries++);
    expect(() => bus.emit(Events.SHIELD_PARRY_REQUEST)).not.toThrow();
    expect(parries).toBe(1);
  });
});

describe('race position and overtakes (grid is authoritative)', () => {
  it('counts one overtake per real pass, ignores side-by-side jitter, and always sends the count', async () => {
    const { GrandPrixGrid } = await import('../src/ai/grandPrixGrid.js');
    const { eventBus } = await import('../src/core/eventBus.js');
    const grid = new GrandPrixGrid();
    grid.setupRace(11, 2400);
    const updates = [];
    const passes = [];
    const offPos = eventBus.on(Events.RACE_POSITION_UPDATE, (p, t, o) => updates.push([p, t, o]));
    const offPass = eventBus.on(Events.CAR_OVERTAKEN, (n, src) => passes.push([n, src]));
    const rival = grid.rivals[0];
    const others = grid.rivals.slice(1);
    for (const r of others) r.totalProgress = 1000;
    rival.totalProgress = 100;
    grid.playerSlot.totalProgress = 99;
    grid._updateStandings(null, 0.016); // seed: rival ahead
    // jitter around the rival: +-1 m for many frames
    for (let i = 0; i < 120; i++) {
      grid.playerSlot.totalProgress = 100 + (i % 2 ? 1 : -1);
      grid._updateStandings(null, 0.016);
    }
    expect(grid.playerOvertakes).toBe(0);
    grid.playerSlot.totalProgress = 110; // clear pass
    grid._updateStandings(null, 0.016);
    expect(grid.playerOvertakes).toBe(1);
    expect(passes).toEqual([[1, 'grid']]);
    for (const u of updates) {
      expect(Number.isFinite(u[2])).toBe(true);
      expect(u[1]).toBe(12);
    }
    expect(updates.at(-1)).toEqual([11, 12, 1]);
    offPos?.(); offPass?.();
  });

  it('progression does not fake positions in rival modes and reports grid overtakes', async () => {
    const { progressionEngine } = await import('../src/systems/progression.js');
    const { eventBus } = await import('../src/core/eventBus.js');
    progressionEngine.configureForMode({ rotateCircuits: false, spawnBosses: false, hasRivals: true });
    progressionEngine.reset();
    const seen = [];
    const off = eventBus.on(Events.RACE_POSITION_UPDATE, (p) => seen.push(p));
    for (let i = 0; i < 50; i++) eventBus.emit(Events.CAR_OVERTAKEN); // traffic passes
    expect(seen).toEqual([]);
    eventBus.emit(Events.CAR_OVERTAKEN, 2, 'grid');
    eventBus.emit(Events.RACE_POSITION_UPDATE, 4, 12, 2);
    expect(progressionEngine.racePosition).toBe(4);
    expect(progressionEngine.gridOvertakes).toBe(2);
    off?.();
    progressionEngine.configureForMode({ rotateCircuits: true, spawnBosses: true });
  });
});

describe('debrief heading', () => {
  it('names the outcome instead of always WRECKED', async () => {
    const { debriefHeading } = await import('../src/ui/debriefHeading.js');
    const order = ['a', 'player'];
    expect(debriefHeading(null).title).toBe('HYPERCAR WRECKED');
    expect(debriefHeading({ finished: true, position: 1, finishOrder: order, circuitName: 'Neon Bay' }))
      .toEqual({ title: 'VICTORY', subtitle: 'RACE TELEMETRY // NEON BAY', alert: false });
    expect(debriefHeading({ finished: true, position: 2, finishOrder: order }).title).toBe('PODIUM // 2nd');
    expect(debriefHeading({ finished: true, position: 11, finishOrder: order }).title).toBe('FINISHED 11th');
    expect(debriefHeading({ finished: true, position: 1 }).title).toBe('RACE COMPLETE');
    expect(debriefHeading({ dnf: true, finished: false }).alert).toBe(true);
    const html = src('index.html');
    expect(html).not.toMatch(/STREET CIRCUIT TERMINATED/);
  });

  it('names a record only for a finished race or an endless high score', async () => {
    const { recordBadge } = await import('../src/ui/debriefHeading.js');
    const best = { isNewHighScore: true };
    expect(recordBadge(best, { totalLaps: 3, dnf: true, finished: false, newPersonalBest: true })).toBe('');
    expect(recordBadge(best, { totalLaps: 3, finished: true, newPersonalBest: false })).toBe('');
    expect(recordBadge(best, { totalLaps: 3, finished: true, newPersonalBest: true })).toContain('TRACK RECORD');
    expect(recordBadge(best, { totalLaps: 0, finished: false })).toContain('HIGH SCORE');
    expect(recordBadge({ isNewHighScore: false }, null)).toBe('');
  });

  it('keeps the best score for endless runs', async () => {
    const { progressionEngine } = await import('../src/systems/progression.js');
    const { saveSystem } = await import('../src/core/save.js');
    const before = saveSystem.get('highScore');
    progressionEngine.score = before + 28753;
    expect(progressionEngine.finalizeRun({ totalLaps: 3, dnf: true, finished: false }).isNewHighScore).toBe(false);
    expect(saveSystem.get('highScore')).toBe(before);
    expect(progressionEngine.finalizeRun({ totalLaps: 0 }).isNewHighScore).toBe(true);
    expect(saveSystem.get('highScore')).toBe(before + 28753);
    progressionEngine.reset();
  });
});

describe('road surface faces up', () => {
  it('deformed road chunk normals point along the track up vector', async () => {
    const { SplineRibbonBuilder } = await import('../src/track/splineRibbonBuilder.js');
    const { trackSpline } = await import('../src/math/spline3d.js');
    const THREE = await import('three');
    const b = new SplineRibbonBuilder(12);
    const mat = new THREE.MeshBasicMaterial();
    const chunk = b.createDeformableChunk({ roadMat: mat, railMat: mat, archMat: mat, splitMat: mat, pitMat: mat, rampMat: mat }, 0);
    b.deformChunk(chunk, 300, trackSpline);
    const n = chunk.roadGeo.attributes.normal.array;
    for (let i = 1; i < n.length; i += 3) expect(n[i]).toBeGreaterThan(0.5);
  });
});

describe('custom-loop car pose and camera', () => {
  it('angleDelta takes the short way round', async () => {
    const { angleDelta } = await import('../src/systems/vehiclePhysics.js');
    expect(angleDelta(3.1, -3.1)).toBeCloseTo(2 * Math.PI - 6.2, 5);
    expect(angleDelta(-3.1, 3.1)).toBeCloseTo(-(2 * Math.PI - 6.2), 5);
    expect(angleDelta(0.2, 0.5)).toBeCloseTo(0.3, 5);
  });

  it('reset aligns body yaw with the track heading at the start', async () => {
    const { vehiclePhysics } = await import('../src/systems/vehiclePhysics.js');
    const { trackSpline } = await import('../src/math/spline3d.js');
    // a loop whose start runs along +x (heading 90 degrees off the shipped -z)
    const pts = [];
    for (let i = -1; i < 17; i++) {
      const a = (i / 16) * Math.PI * 2;
      pts.push({ x: Math.sin(a) * 200, y: 0, z: -Math.cos(a) * 200 + 200 });
    }
    trackSpline.applyCustomTrack({ points: pts, closed: true });
    try {
      vehiclePhysics.reset(0, 0);
      const frame = trackSpline.evaluateFrame(0);
      expect(Math.abs(frame.yaw)).toBeGreaterThan(1);
      expect(vehiclePhysics.yaw).toBeCloseTo(frame.yaw, 5);
      expect(vehiclePhysics.prevYaw).toBeCloseTo(frame.yaw, 5);
    } finally {
      trackSpline.clearCustomTrack();
    }
  });

  it('camera rolls about its view axis on custom loops (no Euler z overwrite)', () => {
    const cam = src('src/graphics/camera.js');
    expect(cam).toMatch(/this\.camera\.rotateZ\(this\.customRoll\)/);
  });
});

describe('distance readout', () => {
  it('uses arc length driven, not world z (custom loops double back)', async () => {
    const { progressionEngine } = await import('../src/systems/progression.js');
    progressionEngine.reset();
    progressionEngine.update(1 / 60, 50, 1500);
    expect(progressionEngine.distance).toBeCloseTo(1.5, 5);
    expect(src('src/main.js')).toMatch(/progressionEngine\.update\(rawDt, playerVessel\.forwardVelocity, playerVessel\.physics\.s\)/);
  });
});

describe('pooled particles stay hidden until spawned', () => {
  it('unspawned and expired particles are parked out of view', async () => {
    const { particleSystem, PARKED_Y } = await import('../src/entities/particles.js');
    const pos = particleSystem.expPos;
    for (let i = 1; i < pos.length; i += 3) expect(pos[i]).toBe(PARKED_Y);
    particleSystem.spawnExplosion(0, 1, 0, 5);
    particleSystem.update(1 / 60, 0, false);
    const live = [];
    for (let i = 0; i < particleSystem.expCount; i++) if (particleSystem.expLife[i] > 0) live.push(i);
    expect(live.length).toBeGreaterThan(0);
    for (let t = 0; t < 90; t++) particleSystem.update(1 / 60, 0, false); // 1.5 s > max life
    for (const i of live) expect(pos[i * 3 + 1]).toBe(PARKED_Y);
  });
});

describe('hangar showroom', () => {
  it('hides the rival grid and the shield dome, and orbits the car itself', () => {
    const main = src('src/main.js');
    expect(main).toMatch(/function setShowroom\(active\)[\s\S]*grandPrixGrid\.root\.visible = false/);
    expect(main).not.toMatch(/cameraSystem\.setHangarMode\(true\)/);
    expect(src('src/entities/player.js')).toMatch(/this\.shieldDome\.visible = this\.shield > 0 && !this\.showroom/);
    expect(src('src/graphics/camera.js')).toMatch(/const HANGAR_ORBIT_RADIUS = \d/);
  });

  it('clamps RoomEnvironment light panels before building reflections', () => {
    expect(src('src/graphics/renderer.js')).toMatch(/m\.color\.setScalar\(ENV_PANEL_MAX\)/);
  });
});

describe('audio mix', () => {
  it('strike() ramps from silence (no click) to the peak, then decays', async () => {
    const { strike, ATTACK_S } = await import('../src/audio/envelope.js');
    const calls = [];
    const param = {
      setValueAtTime: (v, t) => calls.push(['set', v, t]),
      linearRampToValueAtTime: (v, t) => calls.push(['lin', v, t]),
      exponentialRampToValueAtTime: (v, t) => calls.push(['exp', v, t]),
    };
    strike(/** @type {any} */ (param), 1, 0.5, 1.3);
    expect(calls).toEqual([['set', 0.0001, 1], ['lin', 0.5, 1 + ATTACK_S], ['exp', 0.001, 1.3]]);
  });

  it('no one-shot starts at full level, and the limiter is a safety net, not a squasher', () => {
    for (const f of ['src/audio/synthAudio.js', 'src/audio/synthwaveSequencer.js']) {
      const code = src(f);
      // a gain set straight to a level and then decayed is the clicking pattern
      expect(code).not.toMatch(/gain\.setValueAtTime\((?!0\.0001)[^;]+, (?:now|time)\);\s*\n\s*\w+\.gain\.exponentialRampToValueAtTime\(0\.001/);
    }
    const audio = src('src/audio/synthAudio.js');
    expect(audio).toMatch(/compressor\.ratio\.setValueAtTime\(4,/);
    expect(audio).toMatch(/BOOST_SFX_COOLDOWN_S/);
  });
});

describe('nitrous economy', () => {
  it('slipstream does not refill boost while boosting', async () => {
    const { GrandPrixGrid } = await import('../src/ai/grandPrixGrid.js');
    const grid = new GrandPrixGrid();
    grid.setupRace(11, 2400);
    grid.playerSlot.s = 100;
    grid.playerSlot.d = 0;
    grid.rivals[0].s = 112; // 12 m ahead, same lane: in the draft
    grid.rivals[0].d = 0;
    let added = 0;
    const vessel = { isBoosting: true, rechargeBoost: (a) => { added += a; }, rechargeEmp: () => {} };
    grid._checkSlipstream(vessel, 1 / 60);
    expect(added).toBe(0);
    vessel.isBoosting = false;
    grid._checkSlipstream(vessel, 1 / 60);
    expect(added).toBeGreaterThan(0);
  });
});

describe('run rewards', () => {
  it('quick races pay a capped score share plus a placement prize; ratings follow the finish', async () => {
    const { runCredits, runRating, SCORE_CREDIT_CAP } = await import('../src/systems/runRewards.js');
    const win = { finished: true, dnf: false, position: 1, finishOrder: ['player'], totalLaps: 3 };
    const dnf = { finished: false, dnf: true, position: 0, totalLaps: 3 };
    const endless = { finished: false, dnf: false, position: 1, totalLaps: 0 };
    // the reported 27,454 CR run (score ~1.37M) now pays at most cap + P1 prize
    expect(runCredits(1_372_700, win)).toBe(SCORE_CREDIT_CAP + 600);
    expect(runCredits(1_372_700, dnf)).toBe(SCORE_CREDIT_CAP);
    expect(runCredits(8000, endless)).toBe(20);
    expect(runRating(500_000, dnf)).toBe('C');
    expect(runRating(500_000, win)).toBe('S+');
    expect(runRating(10_000, win)).toBe('S');
    expect(runRating(500_000, { ...win, position: 5, finishOrder: ['a'] })).toBe('B');
    expect(runRating(80_000, endless)).toBe('S');
  });

  it('ramming hazards and EMP clears are not drone kills (Drone Hunter needs weapon kills)', () => {
    const physics = src('src/systems/physics.js');
    expect(physics).not.toMatch(/emit\(Events\.DRONE_DESTROYED, 500\)/);
    expect(physics).not.toMatch(/emit\(Events\.DRONE_DESTROYED, clearedCount/);
    expect(physics).toMatch(/emit\(Events\.HAZARD_SMASHED/);
  });
});

describe('steering into a guardrail', () => {
  it('slides along the rail without repeated bounces or camera shake', async () => {
    const { vehiclePhysics } = await import('../src/systems/vehiclePhysics.js');
    const { eventBus } = await import('../src/core/eventBus.js');
    const { CONFIG } = await import('../src/config/constants.js');
    let shakes = 0;
    const off = eventBus.on(Events.SHAKE_CAMERA, () => shakes++);
    vehiclePhysics.reset(200, 0);
    const ship = CONFIG.SHIPS[0];
    const input = { steer: -1, boost: false, brake: false, pitchUp: false, pitchDown: false };
    for (let i = 0; i < 180; i++) vehiclePhysics.update(1 / 60, input, ship); // 3 s held left
    off?.();
    expect(shakes).toBeLessThanOrEqual(1); // at most the first real impact
    expect(Math.abs(vehiclePhysics.lateralVelocity)).toBeLessThan(0.5);
  });
});

describe('standings gaps', () => {
  it('gap to the leader never decreases down the order', () => {
    const g = new GrandPrixGrid();
    const field = [
      { totalProgress: 1000, speed: 60 }, { totalProgress: 990, speed: 120 },
      { totalProgress: 980, speed: 40 }, { totalProgress: 970, speed: 140 },
    ].map((c, i) => ({ id: 'r' + i, isPlayer: false, rank: 0, gapSeconds: 0, ...c }));
    g.competitors = field;
    g.playerSlot = field[3];
    g._updateStandings({ isBoosting: false, rechargeBoost() {} }, 1 / 60);
    for (let i = 1; i < field.length; i++) expect(g.competitors[i].gapSeconds).toBeGreaterThanOrEqual(g.competitors[i - 1].gapSeconds);
  });
});
