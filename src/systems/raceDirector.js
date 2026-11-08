/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Race Director, Augment Drafting & Dynamic Contracts
 * GEMINI.md §1.2 & §4.3 Standard:
 * - Dynamic Mid-Run Cyber-Augment Drafting (3-Card Draft between Sectors)
 * - Procedural Race Contracts (Mini-Missions with Credit Rewards)
 * - Radio Comms Telemetry Dispatcher
 * - Live Sector Split Timing (Sector 1, 2, 3 Split Comparison)
 */

import { CONFIG } from '../config/constants.js';
import { eventBus, Events } from '../core/eventBus.js';
import { saveSystem } from '../core/save.js';

export const CONTRACT_TEMPLATES = [
  { id: 'barrel_rolls', title: 'AEROBATIC OVERDRIVE', desc: 'Perform 2 Barrel Rolls while airborne', target: 2, reward: 250 },
  { id: 'near_misses', title: 'EDGE OF EXTINCTION', desc: 'Execute 6 Near-Miss Grazes', target: 6, reward: 200 },
  { id: 'boost_overtakes', title: 'SUPERCHARGED PASS', desc: 'Overtake 3 Rivals while Boosting', target: 3, reward: 300 },
  { id: 'drift_time', title: 'DRIFT KINGPIN', desc: 'Maintain Drifting for 6.0 seconds', target: 6.0, reward: 220 },
  { id: 'perfect_parry', title: 'KINETIC DEFLECTION', desc: 'Execute 2 Perfect Shield Parries', target: 2, reward: 280 },
  { id: 'drone_kills', title: 'AIRSPACE PURGE', desc: 'Destroy 8 Cyber Drones with Weapons', target: 8, reward: 240 }
];

export class RaceDirector {
  constructor() {
    this.activeContracts = [];
    this.activeAugments = new Set();
    this.contractProgress = new Map();

    // Sector Split Timing
    this.sectorSplitTimes = [];
    this.bestSectorSplitTimes = [28.5, 31.2, 29.8];
    this.sectorTimer = 0;
    this.currentSectorIndex = 0;

    this._bindEvents();
  }

  _bindEvents() {
    eventBus.on(Events.BARREL_ROLL_COMPLETE, () => {
      this.incrementContract('barrel_rolls', 1);
    });

    eventBus.on(Events.GRAZE_TRIGGER, () => {
      this.incrementContract('near_misses', 1);
    });

    eventBus.on(Events.CAR_OVERTAKEN, () => {
      this.incrementContract('boost_overtakes', 1);
    });

    eventBus.on(Events.SHIELD_PARRY, () => {
      this.incrementContract('perfect_parry', 1);
    });

    eventBus.on(Events.DRONE_DESTROYED, () => {
      this.incrementContract('drone_kills', 1);
    });
  }

  startRaceSession(sectorIndex = 0) {
    this.currentSectorIndex = sectorIndex;
    this.sectorTimer = 0;
    this.sectorSplitTimes.length = 0;
    this.activeAugments.clear();

    // Generate 3 Random Race Contracts
    this.activeContracts.length = 0;
    this.contractProgress.clear();

    const shuffled = [...CONTRACT_TEMPLATES].sort(() => Math.random() - 0.5);
    for (let i = 0; i < 3; i++) {
      const c = { ...shuffled[i], completed: false, current: 0 };
      this.activeContracts.push(c);
      this.contractProgress.set(c.id, 0);
    }
  }

  incrementContract(contractId, amount = 1) {
    for (let i = 0; i < this.activeContracts.length; i++) {
      const c = this.activeContracts[i];
      if (c.id === contractId && !c.completed) {
        c.current = Math.min(c.target, c.current + amount);
        eventBus.emit(Events.CONTRACT_PROGRESS, c.id, c.current, c.target);

        if (c.current >= c.target) {
          c.completed = true;
          saveSystem.addCredits(c.reward);
          eventBus.emit(Events.CONTRACT_COMPLETED, c);
          eventBus.emit(
            Events.FLOATING_TEXT,
            `CONTRACT COMPLETE: ${c.title} +${c.reward} CREDITS!`,
            '#00ff88'
          );
        }
      }
    }
  }

  update(dt, isDrifting = false) {
    this.sectorTimer += dt;

    if (isDrifting) {
      this.incrementContract('drift_time', dt);
    }
  }

  /**
   * Complete Sector Split & Compare with Personal Best
   */
  recordSectorSplit(splitIndex) {
    const splitTime = this.sectorTimer;
    this.sectorSplitTimes.push(splitTime);
    this.sectorTimer = 0;

    const bestSplit = this.bestSectorSplitTimes[splitIndex] || 30.0;
    const deltaSeconds = splitTime - bestSplit;

    eventBus.emit(Events.SECTOR_SPLIT_TIME, splitIndex + 1, splitTime, deltaSeconds);
    return { splitTime, deltaSeconds };
  }

  /**
   * Generate 3 Random Cyber-Augment Cards for Mid-Run Draft
   * @returns {Array<object>} 3 Augment choices
   */
  generateAugmentDraft() {
    const augments = CONFIG.CYBER_AUGMENTS || [];
    const available = augments.filter(a => !this.activeAugments.has(a.id));
    const shuffled = [...available].sort(() => Math.random() - 0.5);
    const draftCards = shuffled.slice(0, 3);

    eventBus.emit(Events.AUGMENT_DRAFT_OPEN, draftCards);
    return draftCards;
  }

  /**
   * Apply Player Selected Augment
   * @param {string} augmentId
   */
  selectAugment(augmentId) {
    this.activeAugments.add(augmentId);
    eventBus.emit(Events.AUGMENT_SELECTED, augmentId);

    const aug = (CONFIG.CYBER_AUGMENTS || []).find(a => a.id === augmentId);
    if (aug) {
      eventBus.emit(
        Events.FLOATING_TEXT,
        `AUGMENT INSTALLED: ${aug.name}`,
        '#ff00ff'
      );
    }
  }

  hasAugment(augmentId) {
    return this.activeAugments.has(augmentId);
  }
}

export const raceDirector = new RaceDirector();
