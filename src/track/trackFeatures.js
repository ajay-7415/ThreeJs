/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Interactive Track Features, Jump Ramps, Tunnels & Pit Lanes
 * GEMINI.md §1.2 & §4.3 Standard:
 * - Evaluates player & rival interactions with continuous spline track features:
 *   1. Launch Ramps & Mega Skyway Jumps (triggers airborne trajectory + mid-air stunts)
 *   2. Enclosed Neon Tunnels (triggers audio acoustics & HUD tunnel indicator)
 *   3. Split-Route Skyways (tracks upper vs lower deck elevation & awards skyway explorer progress)
 *   4. Pit-Lane Shield Repair & Weapon Cooling Strips (restores hull shield & cools weapons)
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
    this.lastRampTriggerS = -999;
    this.skywayEntriesCount = 0;
  }

  reset() {
    this.wasInTunnel = false;
    this.wasOnSplitUpper = false;
    this.pitSoundCooldown = 0;
    this.lastRampTriggerS = -999;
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

    // 2. Launch Ramp Lip Detection -> Airborne Trajectory
    if (currS - this.lastRampTriggerS > 35) {
      const rampCheck = spline.checkRampLaunch(prevS, currS);
      if (rampCheck.triggered && !playerVessel.isAirborne) {
        this.lastRampTriggerS = currS;
        const launchVelY = rampCheck.isMega
          ? CONFIG.PHYSICS.MEGA_RAMP_VELOCITY_Y
          : CONFIG.PHYSICS.RAMP_LAUNCH_VELOCITY_Y;
        if (typeof playerVessel.launchAirborne === 'function') {
          playerVessel.launchAirborne(launchVelY, rampCheck.isMega);
        }
        eventBus.emit(Events.AIRBORNE_LAUNCH, rampCheck.isMega);
        eventBus.emit(
          Events.FLOATING_TEXT,
          rampCheck.isMega ? 'MEGA SKYWAY LAUNCH! [DOUBLE-TAP A/D TO ROLL]' : 'RAMP LAUNCH!',
          '#00ffff'
        );
      }
    }

    // 3. Split-Route Upper Skyway Deck Support
    if (_featFrame.splitFactor > 0.25) {
      const onUpper = heightH >= (_featFrame.splitUpperY - 1.8) && Math.abs(lateralD) <= 5.4;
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

    // 4. Pit-Lane Shield Repair & Weapon Heatsink Strip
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

