/** The player starts last, with every rival ahead, and still at s = 0. */
import { describe, it, expect } from 'vitest';
import { GrandPrixGrid } from '../src/ai/grandPrixGrid.js';
import { RaceSession } from '../src/race/raceSession.js';
import { EventBus } from '../src/core/eventBus.js';
import { CONFIG, GameModeId } from '../src/config/constants.js';
import { trackSpline } from '../src/math/spline3d.js';

const LAP = 2400;
const car = () => ({ physics: { s: 0, d: 0, h: 0 }, forwardVelocity: 52, lateralVelocity: 0, rechargeBoost() {}, rechargeEmp() {} });

describe('starting grid', () => {
  it.each([[3, 'Grand Prix'], [0, 'endless run']])('puts all rivals ahead of the player (%i laps, %s)', (laps) => {
    const grid = new GrandPrixGrid();
    grid.reset(11, LAP, laps);
    expect(grid.playerSlot.s).toBe(0);
    const s = grid.rivals.map((r) => r.s);
    expect(Math.min(...s)).toBeGreaterThan(5); // a car length of road
    expect(Math.max(...s)).toBeLessThan(120);
    expect(new Set(s).size).toBe(11);
    grid.update(1 / 60, car(), []);
    expect(grid.playerSlot.rank).toBe(12);
    expect(grid.playerOvertakes).toBe(0);
  });

  it('puts rivals on both sides when the player starts further up', () => {
    const grid = new GrandPrixGrid();
    grid.reset(4, LAP);
    grid.update(1 / 60, car(), []);
    expect(grid.playerSlot.rank).toBe(5);
  });

  it('leaves the lane of the player free', () => {
    const grid = new GrandPrixGrid();
    grid.reset(11, LAP);
    for (const r of grid.rivals) expect(Math.abs(r.d)).toBeGreaterThan(2 * r.halfWidth);
  });

  it('gives no rival a faster first lap for starting ahead of the line', () => {
    const grid = new GrandPrixGrid();
    grid.reset(11, LAP);
    const session = new RaceSession({ bus: new EventBus() }).attach({ grid });
    session.configure({ modeId: GameModeId.GRAND_PRIX, laps: 3 });
    session.begin({ lapLength: LAP });
    session._trackRivalLaps();
    session.tracker.time = 30;
    const [first] = grid.competitors.filter((c) => !c.isPlayer);
    const driven = LAP - first.s;
    first.s = LAP;
    session._trackRivalLaps();
    expect(session._rivalFastestId).toBe(first.id);
    expect(session._rivalFastestSec).toBeCloseTo(30 * LAP / driven, 5);
  });
});

describe('pace of the rivals', () => {
  /** Seconds each rival needs for three laps while the player drives at a steady `speed`. */
  function finishTimes(speed, skillScale = 1) {
    trackSpline.clearCustomTrack();
    trackSpline.configureCircuit(0);
    const grid = new GrandPrixGrid();
    grid.reset(11, LAP, 3);
    for (const r of grid.rivals) r.skill = r.baseSkill * skillScale;
    const player = car();
    player.forwardVelocity = speed;
    const times = new Map();
    const { STEP } = CONFIG.PHYSICS;
    for (let t = 0; t < 140 && times.size < 11; t += STEP) {
      player.physics.s += speed * STEP;
      grid.update(STEP, player, []);
      player.forwardVelocity = speed;
      for (const r of grid.rivals) if (r.isFinished && !times.has(r.id)) times.set(r.id, t);
    }
    expect(times.size).toBe(11);
    return grid.rivals.map((r) => times.get(r.id)).sort((a, b) => a - b);
  }
  const placeAt = (speed, scale) => finishTimes(speed, scale).filter((t) => t < 3 * LAP / speed).length + 1;

  it('beats a driver who never boosts, and leaves the win to a very fast one', () => {
    expect(placeAt(CONFIG.PHYSICS.BASE_SPEED)).toBe(12);
    expect(placeAt(114)).toBe(1);
  });

  it('spreads the field, so that a careless driver still passes someone', () => {
    expect(placeAt(102)).toBeGreaterThan(4);
    expect(placeAt(102)).toBeLessThan(12);
  });

  it('stays beatable for boosting cars in the last cup', () => {
    expect(finishTimes(110, 1.75)[0]).toBeGreaterThan(3 * LAP / CONFIG.PHYSICS.BOOST_SPEED);
  });
});
