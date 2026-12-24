/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Game Mode State Machine & Rulesets
 * GEMINI.md §2 & §4.3 Standard:
 * - 4 Dedicated Game Modes:
 *   1. GRAND_PRIX: 12-Car Championship Circuit Racing with Laps, Grid Standings & Points
 *   2. OVERDRIVE_ENDLESS: Procedural Multi-Sector Survival with Boss Climax & Augment Drafts
 *   3. BOSS_GAUNTLET: Continuous Arena Rush facing all 4 Sector Mega-Bosses
 *   4. TIME_TRIAL: Ghost Car Pacemaker Racing with Live Delta Telemetry
 */

import { GameModeId, BossId } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';

/**
 * Career licence tests (career/licenceTests.js): a short solo drill, not a
 * selectable race mode, so it is not part of GameModeId (challenges and the
 * calendar enumerate GameModeId).
 */
export const LICENCE_MODE_ID = 'LICENCE_TEST';

export const GAME_MODE_SPECS = {
  [GameModeId.GRAND_PRIX]: {
    id: GameModeId.GRAND_PRIX,
    name: 'GRAND PRIX CHAMPIONSHIP',
    subtitle: '12-CAR GRID // 3 LAPS // CHAMPIONSHIP POINTS',
    hasLaps: true,
    totalLaps: 3,
    hasRivals: true,
    hasBoss: false,
    hasGhost: false,
    hasDrafts: false,
    hasTraffic: true,
    scoreMultiplier: 1.0,
    creditRewardBase: 650
  },
  [GameModeId.OVERDRIVE_ENDLESS]: {
    id: GameModeId.OVERDRIVE_ENDLESS,
    name: 'SECTOR OVERDRIVE',
    subtitle: 'INFINITE HIGHWAY // SECTOR BOSSES // MID-RUN AUGMENT DRAFTS',
    hasLaps: false,
    totalLaps: 0,
    hasRivals: true,
    hasBoss: true,
    hasGhost: false,
    hasDrafts: true,
    hasTraffic: true,
    scoreMultiplier: 1.25,
    creditRewardBase: 400,
    shieldRepair: { afterSeconds: 5, perSecond: 3 } // a long run is lost to hits in a row, not to three in total
  },
  [GameModeId.BOSS_GAUNTLET]: {
    id: GameModeId.BOSS_GAUNTLET,
    name: 'BOSS GAUNTLET ARENA',
    subtitle: '4 APEX TITANS // CONSECUTIVE COMBAT // TIME ATTACK',
    hasLaps: false,
    totalLaps: 0,
    hasRivals: false,
    hasBoss: true,
    hasGhost: false,
    hasDrafts: true,
    hasTraffic: true,
    scoreMultiplier: 1.5,
    creditRewardBase: 1200,
    bossOrder: [
      BossId.OMEGA_DREADNOUGHT,
      BossId.VALKYRIE_MECH,
      BossId.CERBERUS_TRAIN,
      BossId.CHRONOS_CORE
    ]
  },
  [GameModeId.TIME_TRIAL]: {
    id: GameModeId.TIME_TRIAL,
    name: 'TIME TRIAL TELEMETRY',
    subtitle: 'SOLO TIME ATTACK // GHOST PACEMAKER // SECTOR SPLITS',
    hasLaps: true,
    totalLaps: 2,
    hasRivals: false,
    hasBoss: false,
    hasGhost: true,
    hasDrafts: false,
    // No traffic or pickups: a Time Trial is pure driving, so shared/simCore.js can
    // re-simulate it from the input tape for leaderboard verification.
    hasTraffic: false,
    scoreMultiplier: 0.8,
    creditRewardBase: 300
  },
  [LICENCE_MODE_ID]: {
    id: LICENCE_MODE_ID,
    name: 'LICENCE TEST',
    subtitle: 'SOLO DRILL // 30 SECONDS // MEDAL THRESHOLDS',
    hidden: true,
    hasLaps: false,
    totalLaps: 0,
    hasRivals: false,
    hasBoss: false,
    hasGhost: false,
    hasDrafts: false,
    hasTraffic: false, // the weapons drill turns traffic on through the race config
    scoreMultiplier: 0,
    creditRewardBase: 0
  }
};

export class GameModeDirector {
  constructor() {
    this.currentMode = GameModeId.GRAND_PRIX;
    this.spec = GAME_MODE_SPECS[GameModeId.GRAND_PRIX];

    // Mode-specific state
    this.elapsedTime = 0;
    this.currentLap = 1;
    this.bossGauntletIndex = 0;
    this.isRaceOver = false;
  }

  setMode(modeId) {
    if (GAME_MODE_SPECS[modeId]) {
      this.currentMode = modeId;
      this.spec = GAME_MODE_SPECS[modeId];
      eventBus.emit(Events.GAME_MODE_CHANGED, modeId, this.spec);
    }
  }

  startSession(modeId = null) {
    if (modeId) this.setMode(modeId);
    this.elapsedTime = 0;
    this.currentLap = 1;
    this.bossGauntletIndex = 0;
    this.isRaceOver = false;
  }

  update(dt) {
    if (!this.isRaceOver) {
      this.elapsedTime += dt;
    }
  }

  onLapComplete() {
    if (!this.spec.hasLaps) return false;
    this.currentLap++;
    if (this.currentLap > this.spec.totalLaps) {
      this.isRaceOver = true;
      return true; // Race finished!
    }
    return false;
  }

  getNextGauntletBoss() {
    if (this.currentMode !== GameModeId.BOSS_GAUNTLET) return null;
    const list = this.spec.bossOrder || [];
    if (this.bossGauntletIndex < list.length) {
      const boss = list[this.bossGauntletIndex];
      this.bossGauntletIndex++;
      return boss;
    }
    return null; // All gauntlet bosses defeated!
  }
}

export const gameModeDirector = new GameModeDirector();
