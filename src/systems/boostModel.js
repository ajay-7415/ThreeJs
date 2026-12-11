// @ts-check
/**
 * CYBERDRIVE 2099 — Boost energy model.
 *
 * Single source of truth for how the boost capacitor drains, recharges and gates
 * boosting and braking. The live player (entities/player.js) and the headless,
 * deterministic simulation (shared/simCore.js, used for replays and leaderboard
 * verification) both step through this function, so they can never drift apart.
 *
 * Pure and allocation-free: it mutates the state object it is given.
 */

/** Boost can only engage above this energy (prevents flicker at empty). */
export const BOOST_MIN_ENERGY = 4;
export const BOOST_DRAIN_PER_SEC = 26;
export const BOOST_RECHARGE_PER_SEC = 14;
export const BOOST_MAX = 100;
/**
 * After running the tank dry, boost re-arms only once it has refilled this far.
 * Without it, holding boost at empty flickered on/off every step and kept the car
 * near boost speed indefinitely.
 */
export const BOOST_REARM_ENERGY = 25;

/**
 * @typedef {object} BoostState
 * @property {number} boostEnergy  0..100
 * @property {boolean} isBoosting
 * @property {boolean} isBraking
 * @property {boolean} [boostDepleted]  latched when the tank ran dry; cleared at BOOST_REARM_ENERGY
 */

/**
 * Drain multiplier from the Overdrive Cooler upgrade (level 1..3): -15% per level, floor 0.65.
 * @param {number} overdriveLevel
 */
export function boostDrainMultiplier(overdriveLevel) {
  return Math.max(0.65, 1 - (overdriveLevel - 1) * 0.15);
}

/**
 * Recharge multiplier from the Overdrive Cooler upgrade: +25% per level.
 * @param {number} overdriveLevel
 */
export function boostRechargeMultiplier(overdriveLevel) {
  return 1 + (overdriveLevel - 1) * 0.25;
}

/**
 * Advance the boost capacitor by one step and resolve the boost/brake intent.
 * Boost wins over brake when both are held.
 * @param {BoostState} state
 * @param {boolean} wantBoost
 * @param {boolean} wantBrake
 * @param {number} dt
 * @param {number} overdriveLevel  1..3
 * @returns {BoostState} the same object
 */
export function stepBoost(state, wantBoost, wantBrake, dt, overdriveLevel) {
  if (state.boostDepleted && state.boostEnergy >= BOOST_REARM_ENERGY) state.boostDepleted = false;
  state.isBoosting = !!wantBoost && !state.boostDepleted && state.boostEnergy > BOOST_MIN_ENERGY;
  state.isBraking = !!wantBrake && !state.isBoosting;

  if (state.isBoosting) {
    state.boostEnergy = Math.max(0, state.boostEnergy - dt * BOOST_DRAIN_PER_SEC * boostDrainMultiplier(overdriveLevel));
    if (state.boostEnergy <= BOOST_MIN_ENERGY) state.boostDepleted = true;
  } else {
    state.boostEnergy = Math.min(BOOST_MAX, state.boostEnergy + dt * BOOST_RECHARGE_PER_SEC * boostRechargeMultiplier(overdriveLevel));
  }
  return state;
}

/**
 * Add earned boost (drift turbo, stunt landings, pit lanes), clamped to the cap.
 * @param {BoostState} state
 * @param {number} amount
 */
export function addBoost(state, amount) {
  if (amount > 0) state.boostEnergy = Math.min(BOOST_MAX, state.boostEnergy + amount);
  return state;
}
