/** Rivals use ramps and the skyway like the player: no driving through the deck, no drops at a lip. */
import { describe, it, expect } from 'vitest';
import { RivalDriver } from '../src/ai/rivalBrain.js';
import { trackSpline } from '../src/math/spline3d.js';
import { CONFIG } from '../src/config/constants.js';
import { getCircuitByIndex, CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';

const P = CONFIG.PHYSICS;

function drive(rival, until, eachStep) {
  for (let i = 0; i < 4000 && rival.s < until; i++) {
    rival.savePrevState();
    rival.update(P.STEP, rival.s, [], 1e9);
    eachStep(rival);
  }
}

describe('rivals on raised roads', () => {
  it.each(CIRCUIT_REGISTRY)('stay on or beside the deck and never jump in height on $name', (circuit) => {
    trackSpline.clearCustomTrack();
    trackSpline.configureCircuit(circuit.index, null, circuit.featureZones);
    const routes = new Set();
    for (const [i, d] of [-6, -2, 0, 3, 7].entries()) {
      const rival = new RivalDriver(CONFIG.AI_RIVALS[i], i);
      rival.resetToGrid(i);
      rival.s = 130;
      rival.d = rival.targetD = d;
      let last = 0;
      drive(rival, 2400, (r) => {
        const frame = trackSpline.evaluateFrame(r.s);
        const elevation = r.h + frame.rampHeight;
        expect(Math.abs(elevation - last)).toBeLessThan(0.65); // m per step, about 39 m/s
        last = elevation;
        if (frame.splitUpperY > 1.9 && !r.isAirborne) {
          routes.add(r.onSkyway);
          if (r.onSkyway) expect(Math.abs(r.d)).toBeLessThan(P.SKYWAY_HALF_WIDTH);
          else expect(Math.abs(r.d)).toBeGreaterThan(P.SKYWAY_HALF_WIDTH);
        }
      });
    }
    if (circuit.featureZones.some((f) => f.type === 'split')) expect(routes.size).toBe(2);
  });

  it('fly off a ramp lip and land again', () => {
    const circuit = getCircuitByIndex(0);
    trackSpline.configureCircuit(0, null, circuit.featureZones);
    const ramp = circuit.featureZones.find((f) => f.type === 'ramp');
    const rival = new RivalDriver(CONFIG.AI_RIVALS[0], 0);
    rival.resetToGrid(0);
    rival.s = ramp.startS - 5;
    let apex = 0;
    drive(rival, ramp.endS + 140, (r) => { apex = Math.max(apex, r.h); });
    expect(apex).toBeGreaterThan(ramp.height + 2);
    expect(rival.isAirborne).toBe(false);
    expect(rival.h).toBe(rival.onSkyway ? trackSpline.evaluateFrame(rival.s).splitUpperY : 0);
  });
});

describe('featureAhead', () => {
  it('finds the zone at or ahead of a position, across the lap line too', () => {
    trackSpline.configureCircuit(0, null, [
      { type: 'split', startS: 200, endS: 300, upperY: 6 },
      { type: 'split', startS: 2300, endS: 2390, upperY: 6 }
    ]);
    expect(trackSpline.featureAhead('split', 150, 40)).toBe(null);
    expect(trackSpline.featureAhead('split', 170, 40).startS).toBe(200);
    expect(trackSpline.featureAhead('split', 250, 10).startS).toBe(200);
    expect(trackSpline.featureAhead('split', 2395, 250).startS).toBe(200);
    expect(trackSpline.featureAhead('ramp', 250, 2000)).toBe(null);
  });
});

describe('rivals at a gap', () => {
  it.each([5, 40, 75, 120])('hop over it at %i m/s, straight or while spinning out', (speed) => {
    trackSpline.configureCircuit(0, null, [{ type: 'gap', startS: 465, endS: 486 }]);
    for (const stunned of [false, true]) {
      const rival = new RivalDriver(CONFIG.AI_RIVALS[0], 0);
      rival.resetToGrid(0);
      rival.s = 455;
      rival.speed = speed;
      let apex = 0;
      drive(rival, 500, (r) => {
        if (stunned) r.hitStunTimer = 0.1;
        r.speed = speed;
        expect(r.h).toBeGreaterThanOrEqual(0);
        if (trackSpline.evaluateFrame(r.s).gap > 0) expect(r.isAirborne).toBe(true);
        apex = Math.max(apex, r.h);
      });
      expect(rival.s).toBeGreaterThanOrEqual(500);
      expect(apex).toBeGreaterThan(0.1);
      expect(apex).toBeLessThan(4.5);
    }
  });
});

describe('rivals far away', () => {
  it('are drawn as one mesh of the same size, and in full when close', async () => {
    const THREE = await import('three');
    const { RivalDriver } = await import('../src/ai/rivalBrain.js');
    const { CONFIG } = await import('../src/config/constants.js');
    const rival = new RivalDriver(CONFIG.AI_RIVALS[0], 0);
    const [lod] = rival.root.children;
    const camera = new THREE.PerspectiveCamera();
    const meshesAt = (metres) => {
      camera.position.set(0, 0, metres);
      camera.updateMatrixWorld();
      rival.root.updateMatrixWorld(true);
      lod.update(camera);
      let n = 0;
      lod.traverseVisible((o) => { if (o.isMesh) n++; });
      return n;
    };
    expect(meshesAt(10)).toBeGreaterThan(rival.hypercarAssembly.wheels.length + 1); // body, wing, each wheel by itself
    expect(meshesAt(60)).toBe(1);

    rival.hypercarAssembly.underglowMesh.removeFromParent(); // light on the road, not part of the car
    const [near, far] = lod.levels.map(({ object }) => new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3()));
    expect(far.x).toBeCloseTo(near.x, 0);
    expect(Math.abs(far.z - near.z)).toBeLessThan(1.6); // without the flames
  });
});

describe('rivals behind traffic', () => {
  it('leave its lane, and only its lane, where the road is off the world axis', () => {
    trackSpline.clearCustomTrack();
    trackSpline.configureCircuit(0, null, []);
    let s = 200;
    while (Math.abs(trackSpline.evaluateFrame(s + 40).position.x) < 12) s += 5;
    const rival = new RivalDriver(CONFIG.AI_RIVALS[0], 0);
    const laneBehind = (lane) => {
      rival.resetToGrid(0);
      Object.assign(rival, { s, d: 0 });
      const car = { active: true, type: 'TRAFFIC', laneOffset: lane, x: trackSpline.evaluateFrame(s + 40).position.x + lane, z: -(s + 40) };
      rival.update(P.STEP, s - 500, [car], 2400);
      return rival.targetD;
    };
    expect(laneBehind(0)).not.toBe(0);
    expect(laneBehind(5)).toBe(0);
    expect(laneBehind(-5)).toBe(0);
  });
});
