/**
 * CYBERDRIVE 2099 - Progression Engine & 30-Minute Escalation Curve
 * GEMINI.md §4.3 Standard
 * - 4-Phase 30-minute difficulty progression curve
 * - Dynamic combo multipliers (x1 -> x2 -> x4 -> x8 -> x10)
 * - Near-miss graze tracking, orb harvesting, drone destruction
 * - Persistent high-score recording and statistics
 */

import { CONFIG } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';
import { saveSystem } from '../core/save.js';
import { telemetryMonitor } from '../core/telemetryMonitor.js';
import { trackManager } from '../entities/track.js';
import { obstacleManager } from '../entities/obstacles.js';
import { bossManager, BossState } from '../entities/boss.js';
import { gameModeDirector } from '../modes/gameModes.js';
import { isLapRace, runCredits, runRating } from './runRewards.js';

/** A new race starts with a row of traffic every 60 m or so; 1 means every 22 m. */
const OPENING_DIFFICULTY = 0.36;
/** Boss Gauntlet: seconds on the open road before each boss. */
const GAUNTLET_BREAK_SECONDS = 4;

class ProgressionEngine {
  constructor() {
    /** Lap races stay on their circuit; endless runs rotate through sectors. */
    this.rotateCircuits = true;
    /** Bosses on the way: by distance in endless runs, one after another in the gauntlet. */
    this.spawnBosses = true;
    /** Rival modes: grandPrixGrid owns race position and overtakes. */
    this.gridAuthority = false;
    this.score = 0;
    /** Part of a point earned by driving that is not in the score yet. */
    this._scoreFraction = 0;
    this.distance = 0;
    this.elapsedFlightTime = 0;
    this.topSpeed = 0;
    this.orbsCollected = 0;
    this.dronesDestroyed = 0;
    this.carsOvertaken = 0;
    this.gridOvertakes = 0;
    this.racePosition = 12;
    this.totalRacers = 12;
    this.grazesCount = 0;
    this.maxComboReached = 1.0;

    // Combo Chain System
    this.combo = 1.0;
    this.comboTimer = 0;
    this.currentSector = 1;
    this.difficultyFactor = OPENING_DIFFICULTY;

    // Sector Boss Encounter Flags
    this.bossFoughtSector1 = false;
    this.bossFoughtSector3 = false;
    /** Seconds without a boss in the gauntlet. */
    this._gauntletBreak = 0;

    this._bindEvents();
  }

  _checkAchievement(id) {
    if (saveSystem.isAchievementUnlocked(id)) return;
    const def = CONFIG.ACHIEVEMENTS.find((a) => a.id === id);
    if (!def) return;
    if (saveSystem.unlockAchievement(id, def.reward)) {
      eventBus.emit(Events.ACHIEVEMENT_UNLOCKED, def);
    }
  }

  _bindEvents() {
    eventBus.on(Events.ORB_COLLECTED, () => {
      this.orbsCollected++;
      this._addScore(CONFIG.SCORING.ORB_POINTS);
      this._incrementCombo(0.25);
    });

    eventBus.on(Events.GRAZE_TRIGGER, () => {
      this.grazesCount++;
      this._addScore(CONFIG.SCORING.GRAZE_POINTS);
      this._incrementCombo(0.5);
      if (this.grazesCount >= 8) {
        this._checkAchievement('graze_master');
      }
    });

    eventBus.on(Events.DRONE_DESTROYED, (pts = CONFIG.SCORING.DRONE_POINTS) => {
      this.dronesDestroyed++;
      this._addScore(pts);
      this._incrementCombo(0.75);
      if (this.dronesDestroyed >= 10) {
        this._checkAchievement('first_blood');
      }
    });

    // Rammed / EMP-cleared hazards score but are not drone kills (Drone Hunter medal).
    eventBus.on(Events.HAZARD_SMASHED, (pts = 0) => {
      this._addScore(pts);
      this._incrementCombo(0.25);
    });

    eventBus.on(Events.CAR_OVERTAKEN, (count, source) => {
      const n = Number.isFinite(count) && count > 0 ? count : 1;
      this._addScore(CONFIG.SCORING.OVERTAKE_POINTS * n);
      this._incrementCombo(0.5 * n);
      if (source === 'grid') {
        this.gridOvertakes += n;
        return; // the grid owns position updates
      }
      this.carsOvertaken += n;
      if (this.gridAuthority) return;
      this.racePosition = Math.max(1, this.totalRacers - Math.floor(this.carsOvertaken / 2));
      eventBus.emit(Events.RACE_POSITION_UPDATE, this.racePosition, this.totalRacers, this.carsOvertaken);
    });

    // Grid position (rival modes) feeds the run summary.
    eventBus.on(Events.RACE_POSITION_UPDATE, (pos) => {
      if (this.gridAuthority && Number.isFinite(pos)) this.racePosition = pos;
    });

    eventBus.on(Events.BOSS_DEFEATED, (data) => {
      this._addScore(data.scoreBonus || 10000);
      saveSystem.addCredits(data.creditsBonus || 150);
      this._incrementCombo(3.0);
      this._checkAchievement('boss_slayer');
    });
  }

  /**
   * @param {{ rotateCircuits: boolean, spawnBosses: boolean }} rules
   */
  configureForMode(rules) {
    this.rotateCircuits = !!rules.rotateCircuits;
    this.spawnBosses = !!rules.spawnBosses;
    // With a rival grid, race position and overtakes come from grandPrixGrid; traffic
    // passes still score but no longer fake a position.
    this.gridAuthority = !!rules.hasRivals;
  }

  reset() {
    telemetryMonitor.reset();
    this.score = 0;
    this._scoreFraction = 0;
    this.distance = 0;
    this.elapsedFlightTime = 0;
    this.topSpeed = 0;
    this.orbsCollected = 0;
    this.dronesDestroyed = 0;
    this.carsOvertaken = 0;
    this.gridOvertakes = 0;
    this.racePosition = 12;
    this.grazesCount = 0;
    this.combo = 1.0;
    this.comboTimer = 0;
    this.currentSector = 1;
    this.difficultyFactor = OPENING_DIFFICULTY;
    this.maxComboReached = 1.0;
    this.bossFoughtSector1 = false;
    this.bossFoughtSector3 = false;
    this._gauntletBreak = 0;
    eventBus.emit(Events.COMBO_UPDATE, 1.0, 0); // the HUD still shows the one of the last run
    if (!this.gridAuthority) {
      eventBus.emit(Events.RACE_POSITION_UPDATE, this.racePosition, this.totalRacers, this.carsOvertaken);
    }
  }

  _addScore(basePoints) {
    const earned = Math.floor(basePoints * this.combo);
    this.score += earned;
    eventBus.emit(Events.SCORE_UPDATE, this.score);
  }

  _incrementCombo(amount) {
    this.combo = Math.min(CONFIG.SCORING.MAX_COMBO, Number((this.combo + amount).toFixed(1)));
    if (this.combo > this.maxComboReached) {
      this.maxComboReached = this.combo;
    }
    if (this.combo >= CONFIG.SCORING.MAX_COMBO) {
      this._checkAchievement('combo_king');
    }
    this.comboTimer = CONFIG.SCORING.COMBO_TIMEOUT;
    eventBus.emit(Events.COMBO_UPDATE, this.combo, 1.0);
  }

  /**
   * @param {number} dt
   * @param {number} currentSpeed m/s
   * @param {number} travelled metres driven along the track (arc length s; on shipped
   *   circuits this equals -z, on custom loops z doubles back and must not be used)
   */
  update(dt, currentSpeed, travelled) {
    this.elapsedFlightTime += dt;

    // Track distance in Kilometers
    this.distance = Math.abs(travelled) / 1000;

    const speedKmh = Math.floor(currentSpeed * 3.6);

    // The peak of the speed graph, so both show the same. currentSpeed is not used: a pickup pad
    // or a bump changes it for one step, without the car ever driving that fast.
    const topKmh = Math.round(telemetryMonitor.peakSpeedKmh);
    if (topKmh > this.topSpeed) {
      this.topSpeed = topKmh;
      if (this.topSpeed >= 380) {
        this._checkAchievement('mach_demon');
      }
    }

    // Passive flight score based on speed. Rounding every frame down would pay less at high frame rates.
    this._scoreFraction += currentSpeed * dt * 2 * this.combo;
    const points = Math.floor(this._scoreFraction);
    this._scoreFraction -= points;
    this.score += points;
    eventBus.emit(Events.SCORE_UPDATE, this.score);
    eventBus.emit(Events.SPEED_UPDATE, speedKmh, this.distance);

    // 1. Combo Decay Timer
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      const progress = Math.max(0, this.comboTimer / CONFIG.SCORING.COMBO_TIMEOUT);
      eventBus.emit(Events.COMBO_UPDATE, this.combo, progress);

      if (this.comboTimer <= 0) {
        this.combo = 1.0;
        eventBus.emit(Events.COMBO_UPDATE, 1.0, 0);
      }
    }

    // 2. 30-Minute 4-Phase Escalation (§4.3)
    // Phase 1 (0-3m): Calibration (Difficulty up to 1.0 in the first two minutes, then up to 1.25)
    // Phase 2 (3-8m): Velocity Rush (Difficulty 1.25 - 1.6)
    // Phase 3 (8-15m): Hyper Speed (Difficulty 1.6 - 2.1)
    // Phase 4 (15-30m): Overdrive (Difficulty 2.1 - 2.8)
    const minutes = this.elapsedFlightTime / 60;
    let targetSector = 1;

    if (minutes < 3) {
      targetSector = 1;
      this.difficultyFactor = minutes < 2
        ? OPENING_DIFFICULTY + (minutes / 2) * (1 - OPENING_DIFFICULTY)
        : 1.0 + (minutes - 2) * 0.25;
    } else if (minutes < 8) {
      targetSector = 2;
      this.difficultyFactor = 1.25 + ((minutes - 3) / 5) * 0.35;
    } else if (minutes < 15) {
      targetSector = 3;
      this.difficultyFactor = 1.6 + ((minutes - 8) / 7) * 0.5;
    } else {
      targetSector = 4;
      this.difficultyFactor = 2.1 + Math.min(0.7, ((minutes - 15) / 15) * 0.7);
    }

    // Sector Transition Event (endless runs only; a lap race keeps its circuit)
    if (this.rotateCircuits && targetSector !== this.currentSector && trackManager.trySwitchSector(targetSector - 1, Math.abs(travelled))) {
      obstacleManager.realign();
      this.currentSector = targetSector;
      eventBus.emit(Events.SECTOR_CHANGE, this.currentSector, CONFIG.PROGRESSION.SECTOR_NAMES[targetSector - 1]);
      if (this.currentSector >= 3) {
        this._checkAchievement('sector_veteran');
      }
    }

    // 3. Sector Climax Dreadnought Boss Triggers (§4.3)
    if (!this.spawnBosses) return;
    if (gameModeDirector.spec.bossOrder) {
      this._updateGauntlet(dt, travelled);
      return;
    }
    if (this.distance >= 3.2 && !this.bossFoughtSector1 && bossManager.state === BossState.INACTIVE) {
      this.bossFoughtSector1 = true;
      bossManager.spawn(-Math.abs(travelled)); // bosses run on shipped circuits, where z = -s
    } else if (this.distance >= 8.5 && !this.bossFoughtSector3 && bossManager.state === BossState.INACTIVE) {
      this.bossFoughtSector3 = true;
      bossManager.spawn(-Math.abs(travelled)); // bosses run on shipped circuits, where z = -s
    }
  }

  /** Send the next gauntlet boss a moment after the last one is gone. raceSession ends the run. */
  _updateGauntlet(dt, travelled) {
    if (bossManager.state !== BossState.INACTIVE) {
      this._gauntletBreak = 0;
      return;
    }
    this._gauntletBreak += dt;
    if (this._gauntletBreak < GAUNTLET_BREAK_SECONDS) return;
    const bossId = gameModeDirector.getNextGauntletBoss();
    if (bossId) bossManager.spawn(-Math.abs(travelled), bossId);
  }

  /**
   * @param {import('./runRewards.js').RaceOutcome|null} [race] raceSession result for lap races
   */
  finalizeRun(race = null) {
    telemetryMonitor.finish();
    const creditsEarned = runCredits(this.score, race);
    // Record into persistent save storage (§2)
    const isNewHighScore = saveSystem.recordRunResult(
      this.score,
      this.distance,
      this.currentSector,
      this.elapsedFlightTime,
      null,
      creditsEarned,
      !isLapRace(race)
    );

    // Calculate Pilot Performance Rating (S+, S, A, B, C)
    const rank = runRating(this.score, race);

    return {
      score: this.score,
      distance: this.distance.toFixed(2),
      topSpeed: Math.round(telemetryMonitor.peakSpeedKmh),
      orbs: this.orbsCollected,
      drones: this.dronesDestroyed,
      overtakes: this.gridAuthority ? this.gridOvertakes : this.carsOvertaken,
      // Rivals can still pass while the car rolls out behind the finish line.
      racePosition: race?.finished && race.finishOrder ? race.position : this.racePosition,
      maxCombo: `x${this.maxComboReached.toFixed(1)}`,
      creditsEarned,
      rank,
      isNewHighScore,
    };
  }
}

export const progressionEngine = new ProgressionEngine();
