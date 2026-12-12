/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Rival AI Brain & Utility-Based Driver Simulator
 * GEMINI.md §1.2, §4.1 & §4.2 Standard:
 * - 11 Named AI Grand Prix Rivals with distinct personality attributes:
 *   - Skill, Aggression, Hazard Avoidance, Drafting Preference, and Radio Comms Quotes
 * - Full 3D Procedural Hypercar representation from vehicleCatalog
 * - Spline-space Track Navigation (s, d, h) with 3-lane utility evaluation
 * - Dynamic Tactical Nitrous Boost, Fair Rubber-Banding, and Slipstream Hunting
 * - Zero hot-path heap allocations
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';
import { trackSpline, createTrackFrame } from '../math/spline3d.js';
import { createHypercarMesh } from '../entities/vehicles/vehicleCatalog.js';
import { CAREER_AI_TUNING } from './careerGridTuning.js';

/** Rival cruise pace = BASE_SPEED * (RIVAL_PACE_BASE + skill * RIVAL_PACE_SKILL). */
export const RIVAL_PACE_BASE = 1.12;
export const RIVAL_PACE_SKILL = 0.3;
/** Rivals start an attack boost once their tank is this full. */
export const RIVAL_ATTACK_BOOST_ENERGY = 70;

// Pre-allocated module scratch objects (§1.2)
const _trackFrame = createTrackFrame();
const _vInterpPos = new THREE.Vector3();
const _qInterpRot = new THREE.Quaternion();
const _mBasis = new THREE.Matrix4();
const _vFwd = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vRight = new THREE.Vector3();

export class RivalDriver {
  constructor(rivalDef, gridIndex = 0) {
    this.def = rivalDef;
    this.id = rivalDef.id;
    this.name = rivalDef.name;
    this.callsign = rivalDef.callsign;
    this.team = rivalDef.team;
    this.color = rivalDef.color;
    this.skill = rivalDef.skill || 0.85;
    this.aggression = rivalDef.aggression || 0.75;
    this.draftPreference = rivalDef.draftPreference || 0.85;
    this.hazardAvoidance = rivalDef.hazardAvoidance || 0.88;
    this.quotes = rivalDef.quotes || ['Out of my way, rookie!'];
    // Defaults restored by clearTuning() (Quick Race and non-career modes)
    this.baseSkill = this.skill;
    this.baseAggression = this.aggression;
    /** Career radio (seeded persona lines); null = classic quotes. @type {import('./careerGridTuning.js').CareerRadio|null} */
    this.radio = null;
    /** Aggression-driven tactics (lane hunting, wider boost window), career events only. */
    this.tactics = false;

    this.gridIndex = gridIndex;
    this.positionRank = gridIndex + 1;

    // Track-Space State
    this.s = 0;
    this.d = 0;
    this.h = 0;
    this.prevS = 0;
    this.prevD = 0;
    this.prevH = 0;

    this.speed = CONFIG.PHYSICS.BASE_SPEED;
    this.latVel = 0;
    this.targetD = 0;
    this.currentLap = 1;
    this.isFinished = false;
    this.finishTime = 0;

    // Combat & Health
    this.maxShield = 100;
    this.shield = 100;
    this.boostEnergy = 80;
    this.isBoosting = false;
    this.hitStunTimer = 0;
    this.quoteCooldown = 15.0;

    // Physical Body Dimensions for Collisions
    this.halfWidth = 1.15;
    this.halfLength = 2.25;
    this.mass = 1.1;

    // Visual Mesh Group
    this.root = new THREE.Group();
    this.hypercarAssembly = null;
    this.wheelSpin = 0;

    this._buildRivalVehicle();
  }

  _buildRivalVehicle() {
    this.hypercarAssembly = createHypercarMesh(this.def.shipIndex, {
      simplified: true,
      neonHex: `#${this.color.toString(16).padStart(6, '0')}`,
      liveryId: 'factory'
    });
    this.root.add(this.hypercarAssembly.group);
  }

  /**
   * Apply career event tuning (skill, aggression, seeded radio).
   * @param {import('./careerGridTuning.js').RivalTuning} tuning
   */
  applyTuning(tuning) {
    this.skill = tuning.skill;
    this.aggression = tuning.aggression;
    this.radio = tuning.radio;
    this.tactics = true;
  }

  /** Back to the CONFIG.AI_RIVALS defaults. */
  clearTuning() {
    this.skill = this.baseSkill;
    this.aggression = this.baseAggression;
    this.radio = null;
    this.tactics = false;
  }

  resetToGrid(gridSlot, lapLength = CONFIG.PROGRESSION.LAP_LENGTH_METERS) {
    // 2x6 Staggered Formula 1 Starting Grid
    const row = Math.floor(gridSlot / 2);
    const col = gridSlot % 2; // 0: left, 1: right

    this.s = -row * 12.0 - 15.0; // Staggered rows behind start line
    this.d = col === 0 ? -4.5 : 4.5;
    this.h = 0;

    this.prevS = this.s;
    this.prevD = this.d;
    this.prevH = this.h;

    this.speed = CONFIG.PHYSICS.BASE_SPEED * (0.92 + this.skill * 0.12); // launch speed; race pace builds up
    this.latVel = 0;
    this.targetD = this.d;
    this.currentLap = 1;
    this.isFinished = false;
    this.finishTime = 0;

    this.shield = this.maxShield;
    // Staggered tanks (by grid slot) so the field does not boost in lockstep.
    this.boostEnergy = 30 + ((gridSlot * 37) % 60);
    this.isBoosting = false;
    this.hitStunTimer = 0;
    this.quoteCooldown = this.radio ? this.radio.startDelay() : 8.0 + Math.random() * 12.0;

    this.root.visible = true;
    this.interpolate(1, 0);
  }

  savePrevState() {
    this.prevS = this.s;
    this.prevD = this.d;
    this.prevH = this.h;
  }

  /**
   * Fixed-Step AI Steering & Decision Simulation (60 Hz)
   * @param {number} dt Timestep
   * @param {number} playerS Player longitudinal position
   * @param {Array<object>} obstacles Active obstacles on track
   * @param {number} lapLength
   * @param {number} [playerD] Player lateral offset (used by career tactics)
   */
  update(dt, playerS, obstacles, lapLength, playerD = 0) {
    if (this.isFinished) {
      // Coasting to stop after finish line
      this.speed *= Math.exp(-2.0 * dt);
      this.s += this.speed * dt;
      return;
    }

    if (this.quoteCooldown > 0) {
      this.quoteCooldown -= dt;
    }

    // 1. Process Hit Stun
    if (this.hitStunTimer > 0) {
      this.hitStunTimer -= dt;
      this.speed *= Math.exp(-3.5 * dt);
      this.s += this.speed * dt;
      return;
    }

    // 2. Evaluate Lane Utility (Left: -5, Center: 0, Right: +5)
    this._evaluateTargetLane(obstacles, playerS, playerD);

    // 3. Lateral Steering towards Target Lane
    const steerSpeed = CONFIG.PHYSICS.STEER_SPEED * 0.85 * this.skill;
    const errorD = this.targetD - this.d;
    const desiredLatVel = Math.sign(errorD) * Math.min(Math.abs(errorD) * 4.5, steerSpeed);
    this.latVel += (desiredLatVel - this.latVel) * (1 - Math.exp(-12.0 * dt));
    this.d += this.latVel * dt;

    // Clamp inside track half-width
    trackSpline.evaluateFrame(this.s, _trackFrame);
    const maxD = (_trackFrame.halfWidth || CONFIG.PHYSICS.MAX_LANE_X) - 1.5;
    this.d = Math.max(-maxD, Math.min(maxD, this.d));

    // 4. Longitudinal Speed Control & Fair Rubber-Banding
    this._updateSpeed(dt, playerS);

    // 5. Advance Distance & Lap Progression
    this.s += this.speed * dt;
    if (this.s >= this.currentLap * lapLength) {
      this.currentLap++;
      if (this.currentLap > CONFIG.PROGRESSION.GRAND_PRIX_LAPS) {
        this.isFinished = true;
      }
    }
  }

  _evaluateTargetLane(obstacles, playerS = 0, playerD = 0) {
    // Career tactics: aggressive rivals near the player go for the player's lane
    // (blocking from ahead, hunting the bumper from behind).
    const huntDs = playerS - this.s;
    const hunting = this.tactics && Math.abs(huntDs) < CAREER_AI_TUNING.HUNT_RANGE;
    const huntWeight = hunting ? CAREER_AI_TUNING.HUNT_WEIGHT * this.aggression * (1 - Math.abs(huntDs) / CAREER_AI_TUNING.HUNT_RANGE) : 0;

    const candidateLanes = [-5.0, 0.0, 5.0];
    let bestLane = this.targetD;
    let highestScore = -Infinity;

    for (let l = 0; l < candidateLanes.length; l++) {
      const laneX = candidateLanes[l];
      let laneScore = 10.0;

      // Penalize lane switching slightly for smooth driving
      laneScore -= Math.abs(laneX - this.d) * 0.45;
      if (huntWeight > 0) laneScore += huntWeight * Math.max(0, 1 - Math.abs(laneX - playerD) / 10);

      // Lookahead window: 15m to 75m ahead
      if (Array.isArray(obstacles)) {
        for (let i = 0; i < obstacles.length; i++) {
          const obs = obstacles[i];
          if (!obs || !obs.active) continue;

          const ds = obs.z !== undefined ? -obs.z - this.s : obs.s - this.s;
          if (ds > 12 && ds < 70) {
            const laneDiff = Math.abs(laneX - (obs.x || obs.d || 0));
            if (laneDiff < 2.8) {
              // Approaching hazard
              const hazardWeight = obs.type === 'BOOST_PAD' ? 25.0 : -35.0 * this.hazardAvoidance;
              laneScore += hazardWeight * (1.0 - ds / 70);
            }
          }
        }
      }

      if (laneScore > highestScore) {
        highestScore = laneScore;
        bestLane = laneX;
      }
    }

    this.targetD = bestLane;
  }

  _updateSpeed(dt, playerS) {
    // Race pace sits between the player's cruise and boost speeds: a player who only
    // cruises falls back, one who manages nitrous well can win (QA: rivals at cruise
    // pace were passed by simply holding boost).
    const baseSpeed = CONFIG.PHYSICS.BASE_SPEED * (RIVAL_PACE_BASE + this.skill * RIVAL_PACE_SKILL);
    let targetSpeed = baseSpeed;

    // Tactical Boost Decision
    const distToPlayer = this.s - playerS;
    const defendWindow = this.tactics ? 25 + CAREER_AI_TUNING.BOOST_WINDOW_BONUS * this.aggression : 25;
    const tactical = this.boostEnergy > 25 && (distToPlayer < -20 || (distToPlayer > 0 && distToPlayer < defendWindow));
    // Rivals also spend a full tank on their own, not only when duelling the player.
    const attack = this.isBoosting ? this.boostEnergy > 8 : this.boostEnergy > RIVAL_ATTACK_BOOST_ENERGY;
    if (tactical || attack) {
      this.isBoosting = true;
      this.boostEnergy = Math.max(0, this.boostEnergy - 30 * dt);
      targetSpeed = CONFIG.PHYSICS.BOOST_SPEED * (0.94 + this.skill * 0.12);
    } else {
      this.isBoosting = false;
      this.boostEnergy = Math.min(100, this.boostEnergy + 12 * dt);
    }

    // Fair Rubber-Banding (§4.3 Grand Prix Balancing)
    // If far behind player (> 90m), receive catch-up speed bonus (capped at +14%)
    // If far ahead of player (> 80m), ease lead slightly (capped at -8%)
    if (distToPlayer < -90) {
      const catchup = Math.min(0.14, Math.abs(distToPlayer + 90) * 0.001);
      targetSpeed *= (1.0 + catchup);
    } else if (distToPlayer > 80) {
      const ease = Math.min(0.08, (distToPlayer - 80) * 0.0008);
      targetSpeed *= (1.0 - ease);
    }

    const accel = this.isBoosting ? 55.0 : 25.0;
    this.speed += (targetSpeed - this.speed) * Math.min(1.0, accel * dt * 0.08);
  }

  triggerRadioQuote() {
    if (this.quoteCooldown > 0) return;
    let quote = null;
    if (this.radio) {
      // Career: persona contact lines from the race's seeded stream
      quote = this.radio.line(this.id);
      if (quote) this.quoteCooldown = this.radio.cooldown(this.aggression);
    } else if (this.quotes.length > 0) {
      this.quoteCooldown = 22.0 + Math.random() * 15.0;
      quote = this.quotes[Math.floor(Math.random() * this.quotes.length)];
    }
    if (quote) {
      eventBus.emit(Events.RADIO_COMMS, {
        sender: this.callsign,
        name: this.name,
        team: this.team,
        quote,
        color: this.color
      });
    }
  }

  takeDamage(amount) {
    this.shield = Math.max(0, this.shield - amount);
    if (this.shield <= 0) {
      this.hitStunTimer = 1.6; // Spin-out recovery
      this.shield = 40;        // Emergency shield reboot
      eventBus.emit(Events.FLOATING_TEXT, `${this.callsign} HIT!`, '#ff0055');
    }
  }

  /**
   * Render Interpolation
   */
  interpolate(alpha, rawDt) {
    const sInterp = this.prevS + (this.s - this.prevS) * alpha;
    const dInterp = this.prevD + (this.d - this.prevD) * alpha;
    const hInterp = this.prevH + (this.h - this.prevH) * alpha;

    trackSpline.trackToWorldSpace(sInterp, dInterp, hInterp, _vInterpPos);
    // Open circuits clamp negative spline positions to zero. Extend the straight
    // behind the grid so the starting pack does not pile up at the origin.
    if (sInterp < 0 && !trackSpline.closedLoop) _vInterpPos.z = -sInterp;
    _vInterpPos.y += 0.45;
    this.root.position.copy(_vInterpPos);

    // Compute Spline Orientation
    trackSpline.evaluateFrame(sInterp, _trackFrame);
    _vFwd.copy(_trackFrame.tangent);
    _vUp.copy(_trackFrame.normal);
    _vRight.copy(_trackFrame.binormal);

    _mBasis.makeBasis(_vRight, _vUp, _vFwd.negate());
    this.root.quaternion.setFromRotationMatrix(_mBasis);

    // Wheel spin & steer animation
    this.wheelSpin -= this.speed * rawDt * 1.5;
    if (this.hypercarAssembly) {
      for (let i = 0; i < this.hypercarAssembly.wheels.length; i++) {
        this.hypercarAssembly.wheels[i].rotation.x = this.wheelSpin;
      }
      for (let i = 0; i < this.hypercarAssembly.frontPivots.length; i++) {
        this.hypercarAssembly.frontPivots[i].rotation.y = -this.latVel * 0.04;
      }
    }
  }
}
