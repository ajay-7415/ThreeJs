/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — 12-Car Grand Prix Grid, Standings & Collision Director
 * GEMINI.md §1.2, §4.1, §4.2 & §4.3 Standard:
 * - 12-Car Championship Grid: 1 Player Vessel + 11 AI Rivals
 * - Zero hot-path heap allocations during 60 Hz rank sorting & collision resolution
 * - Features:
 *   1. 2x6 Staggered Formula 1 Starting Grid
 *   2. In-place continuous race rank calculation & gap interval tracking (P1-P12)
 *   3. Car-to-Car OBB & bumper contact solver via resolveVehicleBumperImpulse
 *   4. Slipstream Drafting Pocket detection behind rival hypercars
 *   5. Grand Prix Championship points distribution table
 */

import * as THREE from 'three';
import { CONFIG } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';
import { RivalDriver } from './rivalBrain.js';
import { resolveVehicleBumperImpulse } from '../math/obbCollider.js';
import { careerGridTuning } from './careerGridTuning.js';

/** Metres a rival must be clearly ahead/behind before a pass is counted. */
const OVERTAKE_HYSTERESIS_M = 3;
/** A rival behind the finish line is placed as if it drove on at this speed (m/s), however far it rolls. */
const FINISHED_PACE = CONFIG.PHYSICS.BASE_SPEED;

export class GrandPrixGrid {
  constructor() {
    this.root = new THREE.Group();
    this.rivals = [];
    this.lapLength = CONFIG.PROGRESSION.LAP_LENGTH_METERS || 2400;
    this.totalLaps = CONFIG.PROGRESSION.GRAND_PRIX_LAPS || 3;

    // Pre-allocated Standings Structure (12 Competitors: Player + 11 Rivals)
    this.competitors = [];
    this.playerSlot = {
      id: 'player',
      isPlayer: true,
      name: 'YOU',
      callsign: 'PILOT-01',
      team: 'CYBER-APEX INDEPENDENT',
      color: 0x00ffff,
      s: 0,
      d: 0,
      h: 0,
      speed: CONFIG.PHYSICS.BASE_SPEED,
      latVel: 0,
      halfWidth: 1.15,
      halfLength: 2.25,
      mass: 1.0,
      currentLap: 1,
      totalProgress: 0,
      rank: 1,
      gapSeconds: 0
    };

    this.previousPlayerRank = 1;
    this.standingsUpdateTimer = 0;
    /** Rivals passed this race: a rival counts once it is clearly behind after being clearly ahead. */
    this.playerOvertakes = 0;
    /** @type {Map<object, boolean>} rival -> currently counted as ahead of the player */
    this._rivalAhead = new Map();

    // Championship Standings (Points accumulated across Cup)
    this.championshipPoints = new Map();

    /** Career event the grid is tuned for, or null for defaults. */
    this.careerEventId = null;

    this._initRivalDrivers();
  }

  /**
   * Tune the rivals for a career event: skill scaled by aiSkillScale, aggression
   * from the career, seeded persona radio. Anything that is not a career event
   * restores the defaults.
   * @param {any} launch  CareerEventLaunch from the hub
   * @returns {boolean} true if tuning was applied
   */
  configureCareer(launch) {
    const tuning = careerGridTuning(launch, this.rivals.map((r) => r.id));
    if (!tuning) {
      this.clearCareerTuning();
      return false;
    }
    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      r.applyTuning(tuning.forRival(r.id, r.baseSkill, r.baseAggression));
    }
    this.careerEventId = launch.eventId || null;
    return true;
  }

  /** Back to CONFIG.AI_RIVALS skill and aggression and classic radio quotes. */
  clearCareerTuning() {
    for (let i = 0; i < this.rivals.length; i++) this.rivals[i].clearTuning();
    this.careerEventId = null;
  }

  _initRivalDrivers() {
    const list = CONFIG.AI_RIVALS || [];
    for (let i = 0; i < list.length; i++) {
      const driver = new RivalDriver(list[i], i);
      this.rivals.push(driver);
      this.root.add(driver.root);

      this.championshipPoints.set(driver.id, 0);
    }
    this.championshipPoints.set('player', 0);
  }

  /**
   * Reset grid for a new Grand Prix race
   * @param {number} playerStartGridSlot 0 = pole (P1), 1 = P2, etc. (Default: P12 for rookie back-of-the-grid charge!)
   * @param {number} [lapLength]
   * @param {number} [laps] 0 for a race without a finish line
   */
  reset(playerStartGridSlot = 11, lapLength = 2400, laps = CONFIG.PROGRESSION.GRAND_PRIX_LAPS) {
    this.setupRace(playerStartGridSlot, lapLength, laps);
  }

  setupRace(playerStartGridSlot = 11, lapLength = 2400, laps = CONFIG.PROGRESSION.GRAND_PRIX_LAPS) {
    this.lapLength = lapLength;
    this.totalLaps = laps;
    this.standingsUpdateTimer = 0;

    // Setup Rivals
    let rivalSlot = 0;
    for (let slot = 0; slot < 12; slot++) {
      if (slot === playerStartGridSlot) {
        // Player's starting grid position
        const row = Math.floor(slot / 2);
        const col = slot % 2;
        this.playerSlot.s = -row * 12.0 - 15.0;
        this.playerSlot.d = col === 0 ? -4.5 : 4.5;
        this.playerSlot.currentLap = 1;
        this.playerSlot.totalProgress = this.playerSlot.s;
        this.playerSlot.rank = slot + 1;
      } else if (rivalSlot < this.rivals.length) {
        const rival = this.rivals[rivalSlot];
        rival.resetToGrid(slot, lapLength, laps);
        rivalSlot++;
      }
    }

    this.previousPlayerRank = playerStartGridSlot + 1;
    this.playerOvertakes = 0;
    this._rivalAhead.clear();
    eventBus.emit(Events.RACE_POSITION_UPDATE, this.previousPlayerRank, this.rivals.length + 1, 0);

    // Populate competitors array for in-place sorting
    this.competitors.length = 0;
    this.competitors.push(this.playerSlot);
    for (let i = 0; i < this.rivals.length; i++) {
      this.competitors.push(this.rivals[i]);
    }
  }

  savePrevState() {
    for (let i = 0; i < this.rivals.length; i++) {
      this.rivals[i].savePrevState();
    }
  }

  /**
   * Fixed-Step Update (60 Hz)
   * @param {number} dt Timestep
   * @param {object} playerVessel Player vessel reference
   * @param {Array<object>} obstacles Active track hazards
   */
  update(dt, playerVessel, obstacles) {
    // 1. Sync Player Data
    this.playerSlot.s = playerVessel.physics.s;
    this.playerSlot.d = playerVessel.physics.d;
    this.playerSlot.h = playerVessel.physics.h;
    this.playerSlot.speed = playerVessel.forwardVelocity;
    this.playerSlot.latVel = playerVessel.lateralVelocity;
    this.playerSlot.currentLap = Math.max(1, Math.floor(this.playerSlot.s / this.lapLength) + 1);
    this.playerSlot.totalProgress = this.playerSlot.s;

    // 2. Update All AI Rivals
    for (let i = 0; i < this.rivals.length; i++) {
      const rival = this.rivals[i];
      rival.update(dt, this.playerSlot.s, obstacles, this.lapLength, this.playerSlot.d);
      rival.totalProgress = rival.isFinished ? this.totalLaps * this.lapLength + FINISHED_PACE * rival.sinceFinish : rival.s;
    }

    // 3. Resolve Car-to-Car Bumper & Side-Check Collisions
    this._resolveGridCollisions(playerVessel);

    // 4. Check Player Slipstream Drafting Pocket
    this._checkSlipstream(playerVessel, dt);

    // 5. In-Place Standings Sorting & Overtake Evaluation
    this._updateStandings(playerVessel, dt);
  }

  _resolveGridCollisions(playerVessel) {
    // Player vs Rivals
    for (let i = 0; i < this.rivals.length; i++) {
      const rival = this.rivals[i];
      const ds = Math.abs(rival.s - this.playerSlot.s);
      if (ds > 12.0) continue;

      const contact = resolveVehicleBumperImpulse(this.playerSlot, rival, CONFIG.PHYSICS.CAR_BUMPER_RESTITUTION);
      if (contact) {
        // Sync lateral velocity and displacement back to player physics
        playerVessel.physics.d = this.playerSlot.d;
        playerVessel.physics.lateralVelocity = this.playerSlot.latVel;
        playerVessel.forwardVelocity = this.playerSlot.speed;

        eventBus.emit(Events.COLLISION, 'RIVAL_BUMPER', rival.id);
        eventBus.emit(Events.SHAKE_CAMERA, 0.42);
        rival.triggerRadioQuote();
      }
    }

    // Rival vs Rival
    for (let i = 0; i < this.rivals.length; i++) {
      const rA = this.rivals[i];
      for (let j = i + 1; j < this.rivals.length; j++) {
        const rB = this.rivals[j];
        const ds = Math.abs(rB.s - rA.s);
        if (ds > 10.0) continue;

        resolveVehicleBumperImpulse(rA, rB, 0.55);
      }
    }
  }

  _checkSlipstream(playerVessel, dt) {
    let inDraft = false;
    for (let i = 0; i < this.rivals.length; i++) {
      const rival = this.rivals[i];
      const distAhead = rival.s - this.playerSlot.s;

      // Drafting pocket: 4m to 32m directly ahead, within 2.2m lateral lane
      if (distAhead > 4.0 && distAhead < CONFIG.SCORING.SLIPSTREAM_DISTANCE) {
        if (Math.abs(rival.d - this.playerSlot.d) < 2.4) {
          inDraft = true;
          // The draft fills the tank for the next attack; it must not refill it while the
          // nitrous is burning (with 11 rivals around, boost never ran out).
          if (!playerVessel.isBoosting) playerVessel.rechargeBoost(22 * dt);
          playerVessel.rechargeEmp(16 * dt);
          break;
        }
      }
    }

    if (inDraft) {
      eventBus.emit(Events.SLIPSTREAM_ACTIVE, true);
    }
  }

  _updateStandings(playerVessel, dt) {
    // Grid not populated yet (update before reset, or a mode without a field)
    if (this.competitors.length === 0) return;

    // Sort competitors in-place by total progress descending (P1 at index 0)
    this.competitors.sort((a, b) => b.totalProgress - a.totalProgress);

    // Assign rank positions and calculate time intervals
    const leaderProgress = this.competitors[0].totalProgress;
    // One reference speed for the whole field: dividing by each car's own speed let a
    // faster car further back show a smaller gap than the car ahead of it.
    const refSpeed = this.competitors[0].isFinished ? FINISHED_PACE : Math.max(35, this.competitors[0].speed || 60);
    for (let i = 0; i < this.competitors.length; i++) {
      const comp = this.competitors[i];
      comp.rank = i + 1;
      comp.gapSeconds = (leaderProgress - comp.totalProgress) / refSpeed;
    }

    const currentPlayerRank = this.playerSlot.rank;

    // Detect real passes with hysteresis: side-by-side running flips the sort order
    // every update and must not count as a stream of overtakes.
    const playerProgress = this.playerSlot.totalProgress;
    let passed = 0;
    for (let i = 0; i < this.competitors.length; i++) {
      const comp = this.competitors[i];
      if (comp === this.playerSlot) continue;
      const diff = comp.totalProgress - playerProgress;
      const wasAhead = this._rivalAhead.get(comp);
      if (wasAhead === undefined) {
        this._rivalAhead.set(comp, diff > 0);
      } else if (wasAhead && diff < -OVERTAKE_HYSTERESIS_M) {
        this._rivalAhead.set(comp, false);
        passed++;
      } else if (!wasAhead && diff > OVERTAKE_HYSTERESIS_M) {
        this._rivalAhead.set(comp, true);
      }
    }
    if (passed > 0) {
      this.playerOvertakes += passed;
      eventBus.emit(Events.CAR_OVERTAKEN, passed, 'grid');
      eventBus.emit(Events.FLOATING_TEXT, `P${currentPlayerRank} // OVERTAKE!`, '#00ffff');
    }
    if (passed > 0 || currentPlayerRank !== this.previousPlayerRank) {
      eventBus.emit(Events.RACE_POSITION_UPDATE, currentPlayerRank, this.competitors.length, this.playerOvertakes);
      this.previousPlayerRank = currentPlayerRank;
    }

    // Periodic Standings Broadcast (4 Hz for smooth UI HUD ticker)
    this.standingsUpdateTimer += dt;
    if (this.standingsUpdateTimer >= 0.25) {
      this.standingsUpdateTimer = 0;
      eventBus.emit(Events.GRAND_PRIX_STANDINGS, this.competitors);
    }
  }

  /**
   * Finalize Grand Prix Race and Distribute Championship Points
   * @returns {Array<object>} Final classification
   */
  finishRace() {
    const pointsTable = CONFIG.SCORING.GRAND_PRIX_POINTS_TABLE || [25, 18, 15, 12, 10, 8, 6, 4, 2, 1, 0, 0];
    const results = [];

    for (let i = 0; i < this.competitors.length; i++) {
      const c = this.competitors[i];
      const pts = pointsTable[i] || 0;
      const key = c.isPlayer ? 'player' : c.id;

      const prevPts = this.championshipPoints.get(key) || 0;
      this.championshipPoints.set(key, prevPts + pts);

      results.push({
        rank: i + 1,
        isPlayer: !!c.isPlayer,
        name: c.name,
        callsign: c.callsign,
        team: c.team,
        color: c.color,
        pointsAwarded: pts,
        totalPoints: prevPts + pts,
        gapSeconds: Number(c.gapSeconds.toFixed(2))
      });
    }

    eventBus.emit(Events.RACE_FINISHED, results);
    return results;
  }

  /**
   * Render Interpolation
   */
  interpolate(alpha, rawDt) {
    for (let i = 0; i < this.rivals.length; i++) {
      this.rivals[i].interpolate(alpha, rawDt);
    }
  }
}

export const grandPrixGrid = new GrandPrixGrid();
