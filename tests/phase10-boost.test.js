/**
 * Expansion Phase 3 — boost energy model shared by player and headless sim,
 * and boost awards that the physics announces actually reaching the player.
 */

import { describe, it, expect } from 'vitest';
import {
  stepBoost, addBoost, boostDrainMultiplier, boostRechargeMultiplier, BOOST_MIN_ENERGY
} from '../src/systems/boostModel.js';
import { VehiclePhysics } from '../src/systems/vehiclePhysics.js';
import { CONFIG } from '../src/config/constants.js';

describe('boostModel', () => {
  it('drains while boosting and recharges otherwise, scaled by the cooler upgrade', () => {
    const s = { boostEnergy: 50, isBoosting: false, isBraking: false };
    stepBoost(s, true, false, 1, 1);
    expect(s.isBoosting).toBe(true);
    expect(s.boostEnergy).toBeCloseTo(24, 6);
    stepBoost(s, false, false, 1, 3);
    expect(s.boostEnergy).toBeCloseTo(24 + 14 * 1.5, 6);
    expect(boostDrainMultiplier(3)).toBeCloseTo(0.7, 6);
    expect(boostDrainMultiplier(9)).toBe(0.65);
    expect(boostRechargeMultiplier(1)).toBe(1);
  });

  it('cannot boost on an empty capacitor and boost beats brake', () => {
    const s = { boostEnergy: BOOST_MIN_ENERGY, isBoosting: false, isBraking: false };
    stepBoost(s, true, true, 1 / 60, 1);
    expect(s.isBoosting).toBe(false);
    expect(s.isBraking).toBe(true);
    s.boostEnergy = 80;
    stepBoost(s, true, true, 1 / 60, 1);
    expect(s.isBoosting).toBe(true);
    expect(s.isBraking).toBe(false);
  });

  it('clamps to 0..100 and ignores non-positive awards', () => {
    const s = { boostEnergy: 99, isBoosting: false, isBraking: false };
    addBoost(s, 50);
    expect(s.boostEnergy).toBe(100);
    addBoost(s, -30);
    expect(s.boostEnergy).toBe(100);
    s.boostEnergy = 1;
    stepBoost(s, true, false, 10, 1);
    expect(s.isBoosting).toBe(false);
    expect(s.boostEnergy).toBe(100); // could not boost at 1%, so it recharged (capped)...
    s.boostEnergy = 10;
    stepBoost(s, true, false, 10, 1);
    expect(s.boostEnergy).toBe(0); // ...and drains floor at zero
  });
});

describe('VehiclePhysics boost awards', () => {
  const SHIP = CONFIG.SHIPS[0];

  it('a released drift turbo queues its announced boost award', () => {
    const p = new VehiclePhysics();
    p.reset(200, 0);
    p.isDrifting = true;
    p.driftTier = 2;
    p._releaseDrift(SHIP);
    expect(p.pendingBoostAward).toBeCloseTo(18 * 1.0 * (SHIP.driftBonus || 1), 6);
  });

  it('landing after barrel rolls queues the stunt reward once', () => {
    const p = new VehiclePhysics();
    p.reset(500, 0);
    p.launchAirborne(20, true);
    p.barrelRollCount = 2;
    p.verticalVelocity = -5;
    p._landOnTrack();
    expect(p.pendingBoostAward).toBe(CONFIG.PHYSICS.BARREL_ROLL_BOOST_REWARD * 2);
    expect(p.barrelRollCount).toBe(0);
  });
});

describe('boost re-arm hysteresis', () => {
  it('holding boost at empty does not flicker it back on until the tank refills', async () => {
    const { BOOST_REARM_ENERGY } = await import('../src/systems/boostModel.js');
    const s = { boostEnergy: 10, isBoosting: false, isBraking: false, boostDepleted: false };
    let onSteps = 0;
    for (let i = 0; i < 84; i++) { // 1.4 s: before the tank could refill to the re-arm level
      stepBoost(s, true, false, 1 / 60, 1);
      if (s.isBoosting) onSteps++;
    }
    // ran dry within ~0.25 s, then stayed off while refilling toward the re-arm level
    expect(onSteps).toBeLessThan(20);
    expect(s.boostDepleted).toBe(true);
    for (let i = 0; i < 60 * 2; i++) stepBoost(s, false, false, 1 / 60, 1);
    expect(s.boostEnergy).toBeGreaterThanOrEqual(BOOST_REARM_ENERGY);
    stepBoost(s, true, false, 1 / 60, 1);
    expect(s.isBoosting).toBe(true);
  });
});
