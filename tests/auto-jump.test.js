/** The car jumps gaps by itself if it is fast enough, on every circuit and at every frame rate. */
import { describe, it, expect, beforeEach } from 'vitest';
import { VehiclePhysics } from '../src/systems/vehiclePhysics.js';
import { shouldAutoJump } from '../src/systems/autoJump.js';
import { trackSpline } from '../src/math/spline3d.js';
import { CONFIG } from '../src/config/constants.js';
import { CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';
import { eventBus, Events } from '../src/core/eventBus.js';

const { STEP } = CONFIG.PHYSICS;
let falls = 0;
eventBus.on(Events.GAP_FALL, () => { falls++; });
beforeEach(() => { falls = 0; trackSpline.clearCustomTrack(); });

/** Drive past a gap; the input is read once per frame, like in the game. */
function pass(gap, speed, stepsPerFrame, auto = true) {
  const car = new VehiclePhysics();
  car.reset(gap.startS - 60);
  while (car.s < gap.endS + 5 && !falls) {
    const jump = auto && shouldAutoJump(car);
    for (let i = 0; i < stepsPerFrame; i++) {
      car.forwardVelocity = speed;
      car.savePrevState();
      car.update(STEP, { steer: 0, jump }, CONFIG.SHIPS[0]);
    }
  }
}

describe('automatic jump', () => {
  it.each([[1, '60 fps'], [2, '30 fps'], [6, '10 fps']])('clears every gap with %i steps per frame (%s)', (stepsPerFrame) => {
    CIRCUIT_REGISTRY.forEach((circuit, index) => {
      trackSpline.configureCircuit(index, null, circuit.featureZones);
      for (const gap of circuit.featureZones.filter((z) => z.type === 'gap')) {
        for (const speed of [40, 52, 90, 118, 148]) {
          pass(gap, speed, stepsPerFrame);
          expect(falls, `${gap.label} at ${speed} m/s`).toBe(0);
        }
      }
    });
  });

  it('leaves a car that is too slow, or a player who jumps alone, to fall', () => {
    const gap = { type: 'gap', startS: 465, endS: 486 };
    trackSpline.configureCircuit(0, null, [gap]);
    pass(gap, 18, 1);
    expect(falls).toBe(1);
    falls = 0;
    pass(gap, 118, 1, false);
    expect(falls).toBe(1);
  });
});
