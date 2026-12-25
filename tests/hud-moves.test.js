// @vitest-environment jsdom
/** HUD readouts for the driving moves. */
import './helpers/noCanvas.js';
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { inputSystem } from '../src/systems/input.js';
import { saveSystem } from '../src/core/save.js';

let hud;
beforeAll(async () => {
  document.body.innerHTML = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html').body.innerHTML;
  hud = (await import('../src/ui/hud.js')).cockpitHUD;
});

describe('dodge gauge', () => {
  it('fills while recharging and marks the moment it is ready, on the touch button too', () => {
    const gauge = document.getElementById('hud-dodge');
    const touch = document.getElementById('touch-dodge-btn');
    hud.updateDodge(0.5);
    expect(document.getElementById('hud-dodge-fill').style.transform).toBe('scaleX(0.5)');
    expect(gauge.classList.contains('is-ready')).toBe(false);
    expect(touch.classList.contains('is-charging')).toBe(true);
    hud.updateDodge(1);
    expect(gauge.classList.contains('is-ready')).toBe(true);
    expect(touch.classList.contains('is-charging')).toBe(false);
  });

  it('names the key the player has bound', () => {
    inputSystem.rebind('dodge', 'KeyJ');
    hud.refreshKeyHints();
    expect(document.getElementById('hud-dodge-label').textContent).toBe('DODGE [J]');
    expect(document.getElementById('hud-dodge-label').querySelector('.key-hint').textContent).toBe(' [J]'); // hidden on touch screens
    inputSystem.resetBindings();
  });
});

describe('gap warning with automatic jump', () => {
  it('announces the gap, and asks for speed only if the car is too slow', async () => {
    const { trackSpline } = await import('../src/math/spline3d.js');
    trackSpline.configureCircuit(0, null, [{ type: 'gap', startS: 465, endS: 486 }]);
    const at = (s, forwardVelocity) => {
      hud.updateGapWarning({ s, forwardVelocity, isAirborne: false });
      return document.getElementById('hud-gap-now').classList.contains('hidden') && document.getElementById('hud-gap-soon').textContent;
    };
    expect(at(450, 60)).toBe('GAP AHEAD');
    expect(at(450, 20)).toBe('GAP AHEAD: BOOST');
    hud.updateGapWarning({ s: 1000, forwardVelocity: 60, isAirborne: true });
  });
});

describe('gap warning', () => {
  beforeAll(() => saveSystem.setSetting('autoJump', false));
  afterAll(() => saveSystem.setSetting('autoJump', true));

  it('appears in time, lights up when a jump will clear the gap, and goes away in the air', async () => {
    const { trackSpline } = await import('../src/math/spline3d.js');
    trackSpline.configureCircuit(0, null, [{ type: 'gap', startS: 465, endS: 486 }]);
    const warning = document.getElementById('hud-gap-warning');
    const at = (s, isAirborne = false) => {
      hud.updateGapWarning({ s, forwardVelocity: 60, isAirborne });
      if (warning.classList.contains('hidden')) return 'off';
      const [message] = [...warning.children].filter((el) => !el.classList.contains('hidden')).map((el) => el.textContent);
      return { 'GAP AHEAD': 'soon', 'JUMP NOW [V]': 'now' }[message];
    };
    hud.refreshKeyHints();
    expect(at(300)).toBe('off');
    expect(at(360)).toBe('soon');
    expect(at(425)).toBe('soon');
    expect(at(435)).toBe('now');
    expect(at(464)).toBe('now');
    expect(at(464, true)).toBe('off');
    expect(at(490)).toBe('off');
    expect(at(360 + trackSpline.lapLength)).toBe('soon');
  });

  describe.each([10, 20, 30, 60])('followed at %i frames per second', (fps) => {
    /** Race a circuit, pressing jump `delay` seconds after JUMP NOW shows, as a player would. */
    const race = async (circuitIndex, overdriveLevel, pedals, delay) => {
      const { TimeTrialSim, SIM_VERSION, withMutedEvents } = await import('../shared/simCore.js');
      const { createStepInput } = await import('../shared/inputTape.js');
      const sim = new TimeTrialSim({ simVersion: SIM_VERSION, circuitIndex, laps: 1, shipIndex: 0, wingId: 'stock_gt', shieldsLevel: 1, overdriveLevel });
      const car = sim.physics;
      const input = createStepInput();
      const now = document.getElementById('hud-gap-now');
      let falls = 0;
      let jumps = 0;
      let shown = 0;
      withMutedEvents(() => {
        for (let frame = 0; frame < fps * 240 && !sim.tracker.finished; frame++) {
          const jump = shown > delay;
          if (jump && !input.jump) jumps++;
          Object.assign(input, pedals(frame / fps), { jump });
          if (jump || car.isAirborne) input.brake = false; // nobody brakes over a gap
          for (let i = 0; i < 60 / fps; i++) {
            const wasFalling = car.isFalling;
            sim.step(input);
            if (car.isFalling && !wasFalling) falls++;
          }
          hud.updateGapWarning(car);
          const asked = !document.getElementById('hud-gap-warning').classList.contains('hidden') && !now.classList.contains('hidden');
          shown = asked ? shown + 1 / fps : 0;
        }
      });
      expect(sim.tracker.finished).toBe(true);
      return { falls, jumps };
    };

    it.each([
      ['cruising', 1, () => ({ boost: false, brake: false })],
      ['at full boost', 5, () => ({ boost: true, brake: false })],
      ['with the boost coming and going', 3, (t) => ({ boost: t % 1.7 < 0.9, brake: false })],
      ['braking now and then', 1, (t) => ({ boost: false, brake: t % 2.3 < 0.4 })]
    ])('clears every gap %s, at once and a quarter of a second later', async (_, overdriveLevel, pedals) => {
      const { CIRCUIT_REGISTRY } = await import('../src/track/circuitRegistry.js');
      for (const { index, featureZones } of CIRCUIT_REGISTRY) {
        const gaps = featureZones.filter((z) => z.type === 'gap').length;
        for (const delay of [0, 0.25]) {
          expect(await race(index, overdriveLevel, pedals, delay), `circuit ${index}, ${delay} s`).toEqual({ falls: 0, jumps: gaps });
        }
      }
    });
  });
});

describe('dodge hint', () => {
  it('teaches the key at traffic straight ahead until the player has used it three times', async () => {
    const { obstacleManager } = await import('../src/entities/obstacles.js');
    const { eventBus, Events } = await import('../src/core/eventBus.js');
    saveSystem.setSetting('dodgeLearned', false);
    hud.updateGapWarning({ s: 1000, forwardVelocity: 60, isAirborne: true });
    const hint = document.getElementById('hud-dodge-hint');
    const [o] = obstacleManager.obstacles;
    let now = 0;
    const shownAt = (x, metres) => {
      now += 2;
      Object.assign(o, { active: true, x, z: -metres, forwardSpeed: 0 });
      hud.updateDodgeHint({ simTime: now, forwardVelocity: 60 }, { x: 0, z: 0 });
      return !hint.classList.contains('hidden');
    };
    hud.refreshKeyHints();
    expect(hint.textContent).toContain('[Z]');
    expect(shownAt(0, 200)).toBe(false);
    expect(shownAt(0, 60)).toBe(true);
    expect(shownAt(9, 60)).toBe(false);
    for (let i = 0; i < 3; i++) eventBus.emit(Events.DODGE_START, 1);
    expect(shownAt(0, 60)).toBe(false);
    expect(saveSystem.getSetting('dodgeLearned')).toBe(true);
    o.active = false;
  });
});
