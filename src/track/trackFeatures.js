/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Interactive Track Features, Jump Ramps, Tunnels & Pit Lanes
 * GEMINI.md §1.2 & §4.3 Standard:
 * - Evaluates player & rival interactions with continuous spline track features:
 *   1. Enclosed Neon Tunnels (triggers audio acoustics & HUD tunnel indicator)
 *   2. Split-Route Skyways (tracks upper vs lower deck elevation & awards skyway explorer progress)
 *   3. Pit-Lane Shield Repair & Weapon Cooling Strips (restores hull shield & cools weapons)
 * - Launch ramps are owned by VehiclePhysics._updateVertical (single source of truth),
 *   so this system never triggers airborne launches itself.
 */

import { CONFIG } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';
import { createTrackFrame } from '../math/spline3d.js';

const _featFrame = createTrackFrame();

export class TrackFeatureSystem {
  constructor() {
    this.wasInTunnel = false;
    this.wasOnSplitUpper = false;
    this.pitSoundCooldown = 0;
    this.skywayEntriesCount = 0;
  }

  reset() {
    // Close an open tunnel so listeners (audio reverb, HUD) don't stay stuck "inside".
    if (this.wasInTunnel) eventBus.emit(Events.TUNNEL_STATE_CHANGE, false);
    this.wasInTunnel = false;
    this.wasOnSplitUpper = false;
    this.pitSoundCooldown = 0;
    this.skywayEntriesCount = 0;
  }

  /**
   * Evaluate track features at player's longitudinal position `s`, lateral offset `d`, and height `h`.
   * Returns a shared status object without allocating.
   * @param {number} dt
   * @param {number} prevS
   * @param {number} currS
   * @param {number} lateralD
   * @param {number} heightH
   * @param {import('../math/spline3d.js').FrenetTrackSpline} spline
   * @param {object} playerVessel
   */
  updatePlayerFeatures(dt, prevS, currS, lateralD, heightH, spline, playerVessel) {
    if (this.pitSoundCooldown > 0) {
      this.pitSoundCooldown -= dt;
    }

    spline.evaluateFrame(currS, _featFrame);

    // 1. Tunnel Acoustics & Lighting State Transition
    const inTunnel = _featFrame.tunnelFactor > 0.35;
    if (inTunnel !== this.wasInTunnel) {
      this.wasInTunnel = inTunnel;
      eventBus.emit(Events.TUNNEL_STATE_CHANGE, inTunnel);
    }

    // 2. Split-Route Upper Skyway Deck Support
    if (_featFrame.splitFactor > 0.25) {
      const onUpper = !playerVessel.isAirborne && Math.abs(heightH - _featFrame.splitUpperY) < 0.05 &&
        Math.abs(lateralD) <= CONFIG.PHYSICS.SKYWAY_HALF_WIDTH;
      if (onUpper && !this.wasOnSplitUpper) {
        this.wasOnSplitUpper = true;
        this.skywayEntriesCount++;
        playerVessel.rechargeBoost(20);
        eventBus.emit(Events.SPLIT_ROUTE_ENTER, this.skywayEntriesCount);
        eventBus.emit(Events.FLOATING_TEXT, 'UPPER SKYWAY EXPRESS +BOOST', '#00ff88');
      } else if (!onUpper && this.wasOnSplitUpper && _featFrame.splitFactor < 0.3) {
        this.wasOnSplitUpper = false;
      }
    } else {
      this.wasOnSplitUpper = false;
    }

    // 3. Pit-Lane Shield Repair & Weapon Heatsink Strip
    if (_featFrame.pitLaneSide !== 0 && !playerVessel.isAirborne) {
      const pitCenterD = _featFrame.pitLaneSide * (_featFrame.halfWidth - 2.4);
      if (Math.abs(lateralD - pitCenterD) <= 2.4) {
        const repairAmt = CONFIG.PHYSICS.PIT_REPAIR_RATE * dt;
        playerVessel.rechargeShield(repairAmt);
        playerVessel.rechargeBoost(14 * dt);

        if (this.pitSoundCooldown <= 0) {
          this.pitSoundCooldown = 0.65;
          eventBus.emit(Events.PIT_REPAIR_TICK);
          eventBus.emit(Events.FLOATING_TEXT, 'PIT REPAIR +SHIELD', '#00ff88');
        }
      }
    }

    return _featFrame;
  }
}

export const trackFeatureSystem = new TrackFeatureSystem();

