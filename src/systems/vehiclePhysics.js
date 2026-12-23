/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — 6-DOF Spline Vehicle Physics & Stunt Engine
 * GEMINI.md §1.2, §4.1 & §4.2 Standard:
 * - Zero hot-path allocations: all vectors, matrices, quaternions, and frames are pre-allocated
 * - Full 6-DOF Frenet Spline Track-Space physics:
 *   - Longitudinal (s), Lateral (d), and Vertical (h) degrees of freedom
 *   - Pitch, Yaw, and Roll body dynamics with chassis inertia
 * - 4-Corner Spring-Damper Suspension with terrain conform & landing squash
 * - Dynamic Drift Mechanics with slip-angle calculation, 3-tier charge & release turbo
 * - Airborne Ballistic Trajectories with pitch authority & mid-air Barrel Roll stunts
 * - Elastic Guardrail Collision & Scrape sparks
 * - Sideways dodge with a cooldown, and a jump with a fixed arc
 * - Gaps in the road: fall, then respawn on the road behind them
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';
import { trackSpline, createTrackFrame } from '../math/spline3d.js';

/** Lateral speed into a guardrail (m/s) that counts as an impact rather than a slide. */
export const WALL_IMPACT_SPEED = 8;

/** Distance from the middle of the car to its wheels (m): how far one side drops when it leans. */
const HALF_TRACK = 0.95;
/** Lateral distance at which a car is clear of the skyway's sides. */
const CLEAR_OF_SKYWAY = CONFIG.PHYSICS.SKYWAY_HALF_WIDTH + 1.15;
/** Speed (m/s) and head start (s) with which a car is steered out from under a descending skyway. */
const YIELD_SPEED = 24;
const YIELD_AHEAD_S = 0.4;
/** Distance from the middle of the car to its nose (m). */
const NOSE = 2.2;
/** Depth below the road from which a fall can no longer be saved (m). */
const FALLING_DEPTH = 0.3;

// Pre-allocated module scratch objects (§1.2)
const _vWorldPos = new THREE.Vector3();
const _vForward = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vRight = new THREE.Vector3();
const _qRot = new THREE.Quaternion();
const _qTemp = new THREE.Quaternion();
const _mRot = new THREE.Matrix4();
const _trackFrame = createTrackFrame();
const _nextFrame = createTrackFrame();
const _aheadFrame = createTrackFrame();
const _eTemp = new THREE.Euler(0, 0, 0, 'YXZ');

/** Share of the speed above cruising that still counts over one second without boost. */
const COASTING_SHARE = 0.46;

/** Distance (m) a jump covers at least, even if the boost runs out in the air. @param {number} speed */
export function jumpReach(speed) {
  const { BASE_SPEED, JUMP_VELOCITY, GRAVITY } = CONFIG.PHYSICS;
  const mean = speed > BASE_SPEED ? BASE_SPEED + (speed - BASE_SPEED) * COASTING_SHARE : speed;
  return mean * 0.92 * (2 * JUMP_VELOCITY / GRAVITY); // a little in reserve
}

/** Shortest signed angle from a to b, in (-PI, PI]. */
export function angleDelta(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  else if (d <= -Math.PI) d += Math.PI * 2;
  return d;
}

export class VehiclePhysics {
  constructor() {
    // Track-Space Coordinate State
    this.s = 0;              // Longitudinal distance along spline (meters)
    this.d = 0;              // Lateral offset from centerline (meters, + right, - left)
    this.h = 0;              // Height above road surface (meters)

    this.prevS = 0;
    this.prevD = 0;
    this.prevH = 0;
    this.onSkyway = false;
    this.rampHeight = 0;
    this.prevRampHeight = 0;

    // Velocities
    this.forwardVelocity = CONFIG.PHYSICS.BASE_SPEED; // m/s along tangent
    this.lateralVelocity = 0;                          // m/s along binormal
    this.verticalVelocity = 0;                         // m/s along normal

    // Angular Dynamics (radians)
    this.pitch = 0;
    this.yaw = 0;
    this.roll = 0;

    this.prevPitch = 0;
    this.prevYaw = 0;
    this.prevRoll = 0;

    // Stunt & Airborne State
    this.isAirborne = false;
    this.airTime = 0;
    this.isBarrelRolling = false;
    this.barrelRollProgress = 0;
    this.barrelRollDir = 1;     // +1 clockwise, -1 counter-clockwise
    this.barrelRollCount = 0;
    this.pendingBoostAward = 0; // boost % earned this step (drift turbo, barrel roll); consumed by the owner

    // Double-Tap Detection for Barrel Roll
    this.lastTapDir = 0;
    this.lastTapTime = -1;
    this.wasHardSteer = false;  // edge detection: a tap is a press, not a held key
    this.simTime = 0;           // seconds of simulated time (deterministic, replay-safe)
    this.tapWindow = 0.28;      // Seconds within which second tap triggers roll

    /** What put the car in the air: 'ramp', 'jump' or 'fall' (an edge). Only ramps allow barrel rolls. */
    this.airSource = '';
    this.isFalling = false;     // below the road in a gap
    this.respawnProtection = 0; // seconds without damage after a respawn
    this.jumpBuffer = 0;        // seconds an early press is still remembered
    this.wasJumpHeld = false;

    // Dodge
    this.dodgeTimer = 0;        // seconds of dash left; > 0 while dodging
    this.dodgeDir = 0;          // -1 left, +1 right
    this.dodgeCooldown = 0;     // seconds until the next dodge is ready
    this.dodgeBuffer = 0;       // seconds an early press is still remembered
    this.wasDodgeHeld = false;

    // Drift & Slip Angle State
    this.isDrifting = false;
    this.driftCharge = 0;       // 0 to 100%
    this.driftTier = 0;         // 0: none, 1: blue, 2: amber, 3: magenta
    this.slipAngle = 0;         // Radians difference between heading and trajectory
    this.driftDir = 0;          // -1 left, +1 right

    // 4-Corner Spring-Damper Suspension [FL, FR, RL, RR]
    // Values represent spring displacement: 0 = equilibrium, > 0 = compressed
    this.suspensionCompression = new Float32Array(4);
    this.suspensionVelocity = new Float32Array(4);
    this.suspensionRestLength = 0.32;
    this.landingSquashImpulse = 0;

    // Wall Collision & Guardrail Feedback
    this.wallScrapeTimer = 0;
    this.wallScrapeSide = 0;

    // External Modifiers
    this.gripMultiplier = 1.0;
    this.topSpeedBonus = 0;
    this.accelMultiplier = 1.0;
  }

  reset(startS = 0, startD = 0) {
    this.s = startS;
    this.d = startD;
    this.h = 0;
    this.prevS = startS;
    this.prevD = startD;
    this.prevH = 0;

    this.forwardVelocity = CONFIG.PHYSICS.BASE_SPEED;
    this.lateralVelocity = 0;
    this.verticalVelocity = 0;

    // Start aligned with the track: custom loops can start on any heading, and a
    // body yaw of 0 would make the car swing round during the first seconds.
    trackSpline.evaluateFrame(startS, _trackFrame);
    this.onSkyway = _trackFrame.splitFactor > 0 && Math.abs(startD) <= CONFIG.PHYSICS.SKYWAY_HALF_WIDTH;
    this.h = this.prevH = this.onSkyway ? _trackFrame.splitUpperY : 0;
    this.rampHeight = this.prevRampHeight = _trackFrame.rampHeight;
    this.pitch = _trackFrame.pitch;
    this.yaw = _trackFrame.yaw;
    this.roll = _trackFrame.roll;
    this.prevPitch = this.pitch;
    this.prevYaw = this.yaw;
    this.prevRoll = this.roll;

    this.isAirborne = false;
    this.airTime = 0;
    this.isBarrelRolling = false;
    this.barrelRollProgress = 0;
    this.barrelRollCount = 0;
    this.pendingBoostAward = 0; // boost % earned this step (drift turbo, barrel roll); consumed by the owner

    this.lastTapDir = 0;
    this.lastTapTime = -1;
    this.wasHardSteer = false;
    this.simTime = 0;

    this.airSource = '';
    this.isFalling = false;
    this.respawnProtection = 0;
    this.jumpBuffer = 0;
    this.wasJumpHeld = false;

    this.dodgeTimer = 0;
    this.dodgeDir = 0;
    this.dodgeCooldown = 0;
    this.dodgeBuffer = 0;
    this.wasDodgeHeld = false;

    this.isDrifting = false;
    this.driftCharge = 0;
    this.driftTier = 0;
    this.slipAngle = 0;
    this.driftDir = 0;

    this.suspensionCompression.fill(0);
    this.suspensionVelocity.fill(0);
    this.landingSquashImpulse = 0;

    this.wallScrapeTimer = 0;
    this.wallScrapeSide = 0;

    this.gripMultiplier = 1.0;
    this.topSpeedBonus = 0;
    this.accelMultiplier = 1.0;
  }

  get isDodging() {
    return this.dodgeTimer > 0;
  }

  /** Dashing, or just out of a dash: a near miss now is thanks to the dodge. */
  get isEvading() {
    return this.dodgeCooldown > CONFIG.PHYSICS.DODGE_COOLDOWN - CONFIG.PHYSICS.DODGE_DURATION - 0.25;
  }

  /** How far the car is below the road (m). */
  get fallDepth() {
    return Math.max(0, -(this.h + this.rampHeight));
  }

  savePrevState() {
    this.prevS = this.s;
    this.prevD = this.d;
    this.prevH = this.h;
    this.prevRampHeight = this.rampHeight;
    this.prevPitch = this.pitch;
    this.prevYaw = this.yaw;
    this.prevRoll = this.roll;
  }

  /**
   * Primary Fixed-Step Simulation (60 Hz)
   * @param {number} dt Fixed timestep (e.g. 1/60)
   * @param {object} inputs { steer, boost, brake, pitchUp, pitchDown, jump, dodge }
   * @param {object} shipConfig Vehicle handling constants
   */
  update(dt, inputs, shipConfig) {
    this.simTime += dt;
    this.respawnProtection = Math.max(0, this.respawnProtection - dt);
    trackSpline.evaluateFrame(this.s, _trackFrame);
    const halfWidth = _trackFrame.halfWidth || CONFIG.PHYSICS.MAX_LANE_X;
    this.gripMultiplier = _trackFrame.gripMultiplier || 1.0;

    // 1. Process Double-Tap Barrel Roll Input while Airborne
    this._processBarrelRollInput(inputs.steer);

    // 2. Longitudinal Dynamics (Throttle, Nitro Boost, Air Brake, Drag)
    this._updateLongitudinal(dt, inputs.boost, inputs.brake, shipConfig);
    if (_trackFrame.boostPad > 0 && !this.isAirborne) this._applyBoostPad(dt, _trackFrame.boostPad);

    // 3. Lateral Steering & Drift Dynamics
    this._updateDodge(dt, inputs, shipConfig);
    this._updateLateral(dt, inputs.steer, inputs.brake, shipConfig,
      this.onSkyway ? CONFIG.PHYSICS.SKYWAY_HALF_WIDTH : halfWidth);

    // 4. Sample both ends of this step. At the start of the live tick prevS === s.
    this.s += this.forwardVelocity * dt;
    trackSpline.evaluateFrame(this.s, _nextFrame);
    this.rampHeight = _nextFrame.rampHeight;
    this._updateVertical(dt, inputs);
    if (!this.onSkyway && _nextFrame.splitFactor > 0) this._yieldToLowDeck(dt);

    // 5. Angular Body Dynamics (Pitch, Yaw, Roll, Banking, Suspension Lean)
    this._updateOrientation(dt, inputs.steer, shipConfig);

    // 6. 4-Corner Suspension Simulation
    this._updateSuspension(dt);

  }

  /**
   * Editor boost strip: pull speed up toward a boosted target while on it (never slows).
   * @param {number} dt
   * @param {number} strength 0.1..2
   */
  _applyBoostPad(dt, strength) {
    const target = Math.min(CONFIG.PHYSICS.MAX_SPEED, CONFIG.PHYSICS.BOOST_SPEED * (1 + 0.1 * strength));
    if (this.forwardVelocity < target) {
      this.forwardVelocity += (target - this.forwardVelocity) * Math.min(1, 5 * strength * dt);
    }
  }

  _updateLongitudinal(dt, isBoosting, isBraking, shipConfig) {
    const baseSpeed = CONFIG.PHYSICS.BASE_SPEED * ((shipConfig.speed || 85) / 85);
    let targetSpeed = baseSpeed + this.topSpeedBonus;

    if (isBoosting) {
      const boostTarget = CONFIG.PHYSICS.BOOST_SPEED * ((shipConfig.speed || 85) / 80) + this.topSpeedBonus;
      targetSpeed = Math.min(CONFIG.PHYSICS.MAX_SPEED, boostTarget);
      const accel = CONFIG.PHYSICS.BOOST_ACCEL * this.accelMultiplier;
      this.forwardVelocity += (targetSpeed - this.forwardVelocity) * Math.min(1.0, accel * dt * 0.12);
    } else if (isBraking && !this.isDrifting) {
      targetSpeed = baseSpeed * 0.58;
      const decel = CONFIG.PHYSICS.BRAKE_DECEL;
      this.forwardVelocity += (targetSpeed - this.forwardVelocity) * Math.min(1.0, decel * dt * 0.15);
    } else {
      // Natural cruising recovery / engine braking
      const recoverRate = this.forwardVelocity > targetSpeed ? 1.8 : 3.2;
      this.forwardVelocity += (targetSpeed - this.forwardVelocity) * Math.min(1.0, recoverRate * dt);
    }
  }

  /**
   * Start a dodge in the step that sees the press. Without steering it goes towards the
   * middle of the road, where there is always room.
   */
  _updateDodge(dt, inputs, shipConfig) {
    if (this.dodgeTimer > 0) {
      this.dodgeTimer -= dt;
      if (this.dodgeTimer <= 1e-9) {
        this.dodgeTimer = 0;
        // Hand over to normal steering without gliding on.
        this.lateralVelocity = this.dodgeDir * Math.min(Math.abs(this.lateralVelocity), CONFIG.PHYSICS.STEER_SPEED);
      }
    }
    this.dodgeCooldown = Math.max(0, this.dodgeCooldown - dt);
    this.dodgeBuffer = Math.max(0, this.dodgeBuffer - dt);

    const held = !!inputs.dodge;
    if (held && !this.wasDodgeHeld) this.dodgeBuffer = CONFIG.PHYSICS.INPUT_BUFFER;
    this.wasDodgeHeld = held;
    if (this.dodgeBuffer <= 0 || this.dodgeCooldown > 0 || this.isBarrelRolling) return;

    if (Math.abs(inputs.steer) > 0.15) this.dodgeDir = inputs.steer > 0 ? 1 : -1;
    else this.dodgeDir = this.d > 0 ? -1 : 1;
    if (this.isDrifting) this._releaseDrift(shipConfig);
    this.dodgeBuffer = 0;
    this.dodgeTimer = CONFIG.PHYSICS.DODGE_DURATION;
    this.dodgeCooldown = CONFIG.PHYSICS.DODGE_COOLDOWN;
    eventBus.emit(Events.DODGE_START, this.dodgeDir);
  }

  _updateLateral(dt, steerInput, isBraking, shipConfig, halfWidth) {
    const agility = shipConfig.agility || 85;
    const steerBase = CONFIG.PHYSICS.STEER_SPEED * (agility / 85);

    // Check drift entry
    const isSteeringHard = Math.abs(steerInput) > CONFIG.PHYSICS.DRIFT_SLIP_THRESHOLD;
    const wantsDrift = isBraking && isSteeringHard && !this.isAirborne && !this.isDodging;

    if (wantsDrift && !this.isDrifting) {
      this.isDrifting = true;
      this.driftDir = steerInput > 0 ? 1 : -1;
      eventBus.emit(Events.DRIFT_CHARGE, 0);
    } else if (this.isDrifting && (!isBraking || Math.abs(steerInput) < 0.15 || this.isAirborne)) {
      // Drift Release Burst
      this._releaseDrift(shipConfig);
    }

    if (this.isDodging) {
      this.slipAngle = 0;
      this.lateralVelocity = this.dodgeDir * CONFIG.PHYSICS.DODGE_SPEED;
    } else if (this.isDrifting) {
      // Charge drift turbo meter
      const driftBonus = shipConfig.driftBonus || 1.0;
      this.driftCharge = Math.min(100, this.driftCharge + CONFIG.PHYSICS.DRIFT_CHARGE_RATE * driftBonus * dt);

      // Determine Drift Tier
      const prevTier = this.driftTier;
      if (this.driftCharge >= 90) this.driftTier = 3;
      else if (this.driftCharge >= 55) this.driftTier = 2;
      else if (this.driftCharge >= 25) this.driftTier = 1;
      else this.driftTier = 0;

      if (this.driftTier !== prevTier && this.driftTier > 0) {
        eventBus.emit(Events.DRIFT_CHARGE, this.driftCharge, this.driftTier);
      }

      // Smooth slip angle
      const targetSlip = -this.driftDir * 0.42;
      this.slipAngle += (targetSlip - this.slipAngle) * (1 - Math.exp(-9.0 * dt));

      // Controlled drift lateral velocity
      const driftLatVel = steerInput * steerBase * 1.15 * this.gripMultiplier;
      this.lateralVelocity += (driftLatVel - this.lateralVelocity) * (1 - Math.exp(-7.5 * dt));
    } else {
      this.slipAngle *= Math.exp(-12.0 * dt);
      const targetLatVel = steerInput * steerBase * this.gripMultiplier;
      const gripLambda = 15.0 * this.gripMultiplier;
      this.lateralVelocity += (targetLatVel - this.lateralVelocity) * (1 - Math.exp(-gripLambda * dt));
    }

    // Apply lateral displacement
    this.d += this.lateralVelocity * dt;

    // Guardrail Wall Bounce & Scrape Detection
    const boundary = halfWidth - (shipConfig.hitboxRadius || 1.35) * 0.9;
    if (Math.abs(this.d) > boundary) {
      const side = this.d > 0 ? 1 : -1;
      this.d = side * boundary;

      const into = this.lateralVelocity * side;
      if (into > WALL_IMPACT_SPEED && this.wallScrapeTimer <= 0 && !this.isDodging) {
        // Real impact: bounce off with restitution, shake once.
        this.lateralVelocity = -this.lateralVelocity * CONFIG.PHYSICS.WALL_BOUNCE_RESTITUTION;
        this.wallScrapeSide = side;
        this.wallScrapeTimer = 0.25;
        eventBus.emit(Events.WALL_SCRAPE, side, Math.abs(this.forwardVelocity));
        eventBus.emit(Events.SHAKE_CAMERA, 0.35);
      } else if (into > 0) {
        // Steering into the rail: slide along it. Bouncing here every few steps (the
        // steering pushes straight back) shook the camera continuously while held.
        this.lateralVelocity = 0;
        this.wallScrapeSide = side;
        if (this.wallScrapeTimer <= 0) {
          this.wallScrapeTimer = 0.25; // scrape sparks at most 4x per second, no shake
          eventBus.emit(Events.WALL_SCRAPE, side, Math.abs(this.forwardVelocity));
        } else {
          this.wallScrapeTimer -= dt;
        }
      }
    } else if (this.wallScrapeTimer > 0) {
      this.wallScrapeTimer -= dt;
    }
  }

  _releaseDrift(shipConfig) {
    if (this.driftTier > 0) {
      const tierMult = this.driftTier === 3 ? 1.4 : (this.driftTier === 2 ? 1.0 : 0.65);
      const burstSpeed = CONFIG.PHYSICS.DRIFT_RELEASE_BURST * tierMult;
      this.forwardVelocity = Math.max(this.forwardVelocity, burstSpeed);

      const boostAward = 18 * tierMult * (shipConfig.driftBonus || 1.0);
      this.pendingBoostAward += boostAward;
      eventBus.emit(Events.DRIFT_RELEASE, this.driftTier, boostAward);
      eventBus.emit(
        Events.FLOATING_TEXT,
        `DRIFT TURBO TIER ${this.driftTier}! +${Math.round(boostAward)}% BOOST`,
        this.driftTier === 3 ? '#ff00cc' : (this.driftTier === 2 ? '#ffaa00' : '#00ffff')
      );
      eventBus.emit(Events.SHAKE_CAMERA, 0.4);
    }
    this.isDrifting = false;
    this.driftCharge = 0;
    this.driftTier = 0;
  }

  _processBarrelRollInput(steerInput) {
    // Edge-detect hard steer presses so a held key is one tap, not a stream of taps.
    // Uses simulated time, never the wall clock, so replays and server verification
    // reproduce the same rolls.
    const isHardSteer = Math.abs(steerInput) > 0.65;
    const pressed = isHardSteer && !this.wasHardSteer;
    this.wasHardSteer = isHardSteer;

    if (!pressed || !this.isAirborne || this.airSource !== 'ramp' || this.isBarrelRolling) return;

    const now = this.simTime;
    const dir = steerInput > 0 ? 1 : -1;
    if (this.lastTapDir === dir && this.lastTapTime >= 0 && (now - this.lastTapTime) <= this.tapWindow) {
      // Trigger Barrel Roll!
      this.isBarrelRolling = true;
      this.barrelRollProgress = 0;
      this.barrelRollDir = dir;
      this.lastTapDir = 0;
      this.lastTapTime = -1;
      eventBus.emit(Events.FLOATING_TEXT, 'BARREL ROLL INITIATED!', '#00ffff');
    } else {
      this.lastTapDir = dir;
      this.lastTapTime = now;
    }
  }

  _updateVertical(dt, inputs) {
    const insideDeck = Math.abs(this.d) <= CONFIG.PHYSICS.SKYWAY_HALF_WIDTH;
    const hasDeck = _nextFrame.splitFactor > 0;
    this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    if (inputs.jump && !this.wasJumpHeld) this.jumpBuffer = CONFIG.PHYSICS.INPUT_BUFFER;
    this.wasJumpHeld = !!inputs.jump;
    // Height above the road itself. `h` counts from the ramp surface, which ends at the lip.
    let elevation = this.h + _trackFrame.rampHeight;
    // Choose a route at the fork. Moving under an existing bridge must never teleport the car up.
    if (!hasDeck) this.onSkyway = false;
    else if (!this.isAirborne && !_trackFrame.splitFactor) this.onSkyway = insideDeck;

    if (!this.isAirborne && _trackFrame.rampHeight > 0 && !this.rampHeight) {
      const lip = trackSpline.checkRampLaunch(_trackFrame.s, this.s);
      if (lip.triggered) {
        elevation = lip.launchHeight;
        this.launchAirborne(lip.isMega ? CONFIG.PHYSICS.MEGA_RAMP_VELOCITY_Y
          : CONFIG.PHYSICS.RAMP_LAUNCH_VELOCITY_Y, lip.isMega);
      }
    }

    if (!this.isAirborne && _nextFrame.gap > 0) this._driveOffEdge();
    if (this.jumpBuffer > 0 && this.airSource === 'fall' && this.airTime < CONFIG.PHYSICS.LATE_JUMP) {
      elevation = 0;
      this._jump();
    } else if (!this.isAirborne && this.jumpBuffer > 0) {
      this._jump();
    }

    // 2. Airborne Ballistic Trajectory
    if (this.isAirborne) {
      this.airTime += dt;
      this.verticalVelocity -= CONFIG.PHYSICS.GRAVITY * dt;
      const before = elevation;
      elevation += this.verticalVelocity * dt;
      if (hasDeck && insideDeck && before < _trackFrame.splitUpperY) elevation = this._hitDeckFromBelow(elevation);
      if (_trackFrame.gap > 0 && before < -CONFIG.PHYSICS.GAP_LIP) this._hitFarEdge();
      this.h = elevation - this.rampHeight;
      if (_nextFrame.gap > 0) {
        if (elevation < -FALLING_DEPTH && !this.isFalling) {
          this.isFalling = true;
          eventBus.emit(Events.GAP_FALL);
        }
        if (elevation < -CONFIG.PHYSICS.FALL_DEPTH) {
          this._respawnBehindGap();
          return;
        }
      }

      // In-air pitch control authority
      if (inputs.pitchUp) {
        this.pitch += CONFIG.PHYSICS.AIR_PITCH_TORQUE * dt;
      } else if (inputs.pitchDown) {
        this.pitch -= CONFIG.PHYSICS.AIR_PITCH_TORQUE * dt;
      }

      // Progress Barrel Roll
      if (this.isBarrelRolling) {
        this.barrelRollProgress += dt / CONFIG.PHYSICS.BARREL_ROLL_DURATION;
        if (this.barrelRollProgress >= 1.0) {
          this.isBarrelRolling = false;
          this.barrelRollProgress = 0;
          this.barrelRollCount++;
          eventBus.emit(Events.BARREL_ROLL_COMPLETE, this.barrelRollCount);
          eventBus.emit(Events.FLOATING_TEXT, 'PERFECT BARREL ROLL! LAND IT FOR BOOST', '#ff00ff');
        }
      }

      // Check Landing on Track Deck
      if (hasDeck && insideDeck && before >= _trackFrame.splitUpperY && elevation <= _nextFrame.splitUpperY) {
        this.onSkyway = true;
        this._landOnTrack();
      } else if (this.h <= 0 && !_nextFrame.gap) {
        this._landOnTrack();
      }
    } else {
      // Ground-clamped to road surface
      this.h = this.onSkyway ? _nextFrame.splitUpperY : 0;
      this.verticalVelocity = 0;
      this.airTime = 0;
    }
  }

  /**
   * Near its ends the skyway is too low to drive under. Steer a car on the lower road out to
   * the side in time, instead of letting it pass through the slab.
   */
  _yieldToLowDeck(dt) {
    const gap = CLEAR_OF_SKYWAY - Math.abs(this.d);
    if (gap <= 0 || this.h >= _nextFrame.splitUpperY) return;
    const needed = CONFIG.PHYSICS.SKYWAY_THICKNESS + CONFIG.PHYSICS.CAR_HEIGHT;
    let deck = _nextFrame.splitUpperY;
    if (_nextFrame.splitSlope < 0) deck = trackSpline.evaluateFrame(this.s + this.forwardVelocity * YIELD_AHEAD_S, _aheadFrame).splitUpperY;
    if (deck >= needed) return;
    const side = this.d >= 0 ? 1 : -1;
    this.d += side * Math.min(gap, YIELD_SPEED * dt);
    if (this.lateralVelocity * side < 0) this.lateralVelocity = 0;
  }

  _driveOffEdge() {
    this.isAirborne = true;
    this.airSource = 'fall';
    this.airTime = 0;
    this.verticalVelocity = 0;
  }

  /** The road behind a gap is solid: a car that is too low stops at its edge. */
  _hitFarEdge() {
    const zone = trackSpline.featureAhead('gap', _trackFrame.s, 0);
    if (!zone) return;
    const wall = _trackFrame.s + this._toZoneEnd(zone) - NOSE;
    if (this.s <= wall) return;
    this.s = Math.max(_trackFrame.s, wall);
    this.forwardVelocity = 0;
    trackSpline.evaluateFrame(this.s, _nextFrame);
    this.rampHeight = _nextFrame.rampHeight;
  }

  /** Distance from the start of this step to the end of a zone the car is in. */
  _toZoneEnd(zone) {
    return zone.endS - (_trackFrame.s % trackSpline.lapLength);
  }

  /** Put a fallen car on the road behind the gap, standing straight and at a moderate speed. */
  _respawnBehindGap() {
    const zone = trackSpline.featureAhead('gap', _trackFrame.s, 0);
    this.s = _trackFrame.s + (zone ? this._toZoneEnd(zone) : 0) + CONFIG.PHYSICS.RESPAWN_AHEAD;
    this.d *= 0.5;
    trackSpline.evaluateFrame(this.s, _nextFrame);
    this.rampHeight = _nextFrame.rampHeight;
    this.onSkyway = false;
    this.h = 0;
    this.forwardVelocity = CONFIG.PHYSICS.BASE_SPEED * 0.6;
    this.lateralVelocity = 0;
    this.verticalVelocity = 0;
    this.isAirborne = false;
    this.isFalling = false;
    this.airSource = '';
    this.airTime = 0;
    this.isBarrelRolling = false;
    this.barrelRollProgress = 0;
    this.barrelRollCount = 0;
    this.dodgeTimer = 0;
    this.jumpBuffer = 0;
    this.suspensionCompression.fill(0);
    this.pitch = _nextFrame.pitch;
    this.yaw += angleDelta(this.yaw, _nextFrame.yaw);
    this.roll = _nextFrame.roll;
    this.savePrevState(); // no streak from the bottom of the gap to here
    this.respawnProtection = CONFIG.PHYSICS.RESPAWN_PROTECTION;
    eventBus.emit(Events.GAP_RESPAWN);
  }

  /** Jump off the surface under the wheels, keeping the climb of a ramp or bridge. */
  _jump() {
    const slope = this.onSkyway ? _trackFrame.splitSlope : _trackFrame.rampSlope;
    const climb = Math.max(0, slope * this.forwardVelocity);
    this.launchAirborne(Math.min(CONFIG.PHYSICS.JUMP_MAX_VELOCITY, CONFIG.PHYSICS.JUMP_VELOCITY + climb), false, 'jump');
  }

  /**
   * The skyway is solid from below too: a car under it bumps its roof, one beside it is held out.
   * @param {number} elevation
   * @returns {number}
   */
  _hitDeckFromBelow(elevation) {
    const headroom = _nextFrame.splitUpperY - CONFIG.PHYSICS.SKYWAY_THICKNESS - CONFIG.PHYSICS.CAR_HEIGHT;
    if (elevation <= headroom) return elevation;
    if (Math.abs(this.prevD) > CONFIG.PHYSICS.SKYWAY_HALF_WIDTH) {
      this.d = Math.sign(this.prevD) * (CONFIG.PHYSICS.SKYWAY_HALF_WIDTH + 0.01);
      this.lateralVelocity = 0;
      return elevation;
    }
    this.verticalVelocity = Math.min(0, this.verticalVelocity);
    return Math.max(this.rampHeight, headroom);
  }

  /**
   * @param {number} launchVelY
   * @param {boolean} isMega
   * @param {'ramp'|'jump'} source
   */
  launchAirborne(launchVelY = 16.5, isMega = false, source = 'ramp') {
    this.onSkyway = false;
    this.airSource = source;
    this.jumpBuffer = 0;
    this.isAirborne = true;
    this.verticalVelocity = launchVelY;
    this.airTime = 0;
    this.isBarrelRolling = false;
    this.barrelRollProgress = 0;

    // Slight nose-up impulse at launch
    if (source === 'jump') this.pitch += 0.07;
    else this.pitch = isMega ? 0.22 : 0.14;
    this.landingSquashImpulse = 0;
    eventBus.emit(Events.AIRBORNE_LAUNCH, isMega, source);
  }

  _landOnTrack() {
    this.isAirborne = false;
    this.h = this.onSkyway ? _nextFrame.splitUpperY : 0;

    // Calculate landing compression based on impact speed
    const impactSpeed = Math.abs(this.verticalVelocity);
    this.landingSquashImpulse = Math.min(0.45, impactSpeed * 0.022);
    this.suspensionCompression.fill(this.landingSquashImpulse);

    // Reward clean barrel rolls completed during airtime
    if (this.barrelRollCount > 0) {
      const rewardBoost = CONFIG.PHYSICS.BARREL_ROLL_BOOST_REWARD * this.barrelRollCount;
      const burstSpeed = CONFIG.PHYSICS.BARREL_ROLL_SPEED_BURST;
      this.forwardVelocity = Math.max(this.forwardVelocity, burstSpeed);
      this.pendingBoostAward += rewardBoost;
      eventBus.emit(
        Events.FLOATING_TEXT,
        `STUNT LANDING! +${Math.round(rewardBoost)}% BOOST & BURST`,
        '#00ffcc'
      );
      this.barrelRollCount = 0;
    }

    eventBus.emit(Events.AIRBORNE_LANDING, impactSpeed);
    eventBus.emit(Events.SHAKE_CAMERA, Math.min(0.85, impactSpeed * (this.airSource === 'jump' ? 0.018 : 0.038)));
    this.airSource = '';
    this.isFalling = false;
    this.verticalVelocity = 0;
  }

  _updateOrientation(dt, steerInput, shipConfig) {
    // 1. Roll Dynamics: Track Banking + Lateral Suspension Lean + Barrel Roll
    let targetRoll = _trackFrame.roll;
    if (!this.isAirborne) {
      targetRoll += -this.lateralVelocity * 0.012;
    }

    if (this.isBarrelRolling) {
      // Full 360-degree rotation over duration
      const rollAngle = this.barrelRollProgress * Math.PI * 2 * this.barrelRollDir;
      this.roll = rollAngle;
    } else {
      const rollDamping = this.isAirborne ? 6.0 : 12.0;
      this.roll += (targetRoll - this.roll) * (1 - Math.exp(-rollDamping * dt));
    }

    // 2. Pitch Dynamics: Track Slope + Acceleration Squat / Brake Dive
    let targetPitch = _nextFrame.pitch;
    if (!this.isAirborne) {
      targetPitch += Math.atan(this.onSkyway ? _nextFrame.splitSlope : _nextFrame.rampSlope);
      if (this.forwardVelocity > CONFIG.PHYSICS.BOOST_SPEED) targetPitch += 0.032;
      else if (this.isDrifting) targetPitch -= 0.025;
    }
    const pitchDamping = this.isAirborne ? 4.5 : 10.0;
    this.pitch += (targetPitch - this.pitch) * (1 - Math.exp(-pitchDamping * dt));

    // 3. Yaw Dynamics: Track Curvature + Cornering & Drift Slip Angle
    let targetYaw = _trackFrame.yaw;
    if (this.isDrifting) {
      targetYaw += this.slipAngle;
    } else {
      targetYaw += -this.lateralVelocity * 0.014;
    }
    const yawDamping = this.isDrifting ? 8.0 : 14.0;
    // Wrapped error: the frame yaw jumps by 2*PI when the heading crosses +-PI (custom loops);
    // yaw itself stays continuous so prev/current interpolation never spins.
    this.yaw += angleDelta(this.yaw, targetYaw) * (1 - Math.exp(-yawDamping * dt));
  }

  _updateSuspension(dt) {
    // Unconditionally stable exponential relaxation towards equilibrium (0)
    const decay = 12.0;
    for (let i = 0; i < 4; i++) {
      this.suspensionCompression[i] *= Math.exp(-decay * dt);
      if (Math.abs(this.suspensionCompression[i]) < 0.0005) {
        this.suspensionCompression[i] = 0;
      }
    }
  }

  /**
   * Compute World Position and Orientation Matrix interpolated by alpha.
   * Zero heap allocations.
   * @param {number} alpha Frame interpolation factor [0, 1]
   * @param {THREE.Vector3} outPos Output world XYZ position
   * @param {THREE.Quaternion} outQuat Output world rotation quaternion
   */
  getInterpolatedTransform(alpha, outPos, outQuat) {
    const sInterp = this.prevS + (this.s - this.prevS) * alpha;
    const dInterp = this.prevD + (this.d - this.prevD) * alpha;
    // Interpolate the total elevation. At takeoff the ramp height becomes airborne height.
    const startHeight = this.prevH + this.prevRampHeight;
    let hInterp = startHeight + (this.h + this.rampHeight - startHeight) * alpha;
    trackSpline.evaluateFrame(sInterp, _trackFrame);
    const rollInterp = this.prevRoll + (this.roll - this.prevRoll) * alpha - _trackFrame.roll;
    // Lean on the low wheels instead of pushing them through the road.
    if (!this.isBarrelRolling) hInterp += Math.abs(Math.sin(rollInterp)) * HALF_TRACK;
    outPos.copy(_trackFrame.position).addScaledVector(_trackFrame.binormal, dInterp)
      .addScaledVector(_trackFrame.normal, hInterp);

    // Compute basis vectors
    _vForward.copy(_trackFrame.tangent);
    _vUp.copy(_trackFrame.normal);
    _vRight.copy(_trackFrame.binormal);

    _mRot.makeBasis(_vRight, _vUp, _vForward.negate());
    outQuat.setFromRotationMatrix(_mRot);

    // Apply vehicle body pitch, yaw, roll offsets
    const pitchInterp = this.prevPitch + (this.pitch - this.prevPitch) * alpha - _trackFrame.pitch;
    const yawInterp = this.prevYaw + (this.yaw - this.prevYaw) * alpha - _trackFrame.yaw;

    _qTemp.setFromEuler(_eTemp.set(pitchInterp, angleDelta(0, yawInterp), rollInterp, 'YXZ'));
    outQuat.multiply(_qTemp);
  }
}

export const vehiclePhysics = new VehiclePhysics();
