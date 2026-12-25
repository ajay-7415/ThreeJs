// @ts-check
/**
 * Quick-race / endless run rewards: credits and the debrief driver rating.
 *
 * Credits used to be score / 50 with no cap. Score multiplies by a combo of up to x10,
 * so one Quick Race paid ~27,000 CR while career unlocks cost 600-2,500 CR, and the
 * rating rewarded raw score, so a wrecked (DNF) race could still rate S+.
 * Career events pay through career/careerState.js and are not affected.
 */

import { CONFIG } from '../config/constants.js';

/** Score points per credit, and the most credits one run's score can pay. */
export const SCORE_PER_CREDIT = 400;
export const SCORE_CREDIT_CAP = 400;
/** Share of the Grand Prix prize table paid for a quick-race finishing position. */
export const PLACEMENT_SHARE = 0.5;

/**
 * @typedef {{ dnf?: boolean, finished?: boolean, position?: number, finishOrder?: string[], totalLaps?: number, newPersonalBest?: boolean }} RaceOutcome
 */

/**
 * Lap races only: endless runs also leave a race snapshot, with totalLaps 0.
 * @param {RaceOutcome|null|undefined} race
 * @returns {race is RaceOutcome}
 */
export function isLapRace(race) {
  return !!race && (race.totalLaps === undefined || race.totalLaps > 0);
}

/**
 * @param {number} score
 * @param {RaceOutcome|null} race  raceSession snapshot for lap races, null for endless runs
 * @returns {number} whole credits
 */
export function runCredits(score, race) {
  let credits = Math.min(SCORE_CREDIT_CAP, Math.floor(Math.max(0, score) / SCORE_PER_CREDIT));
  if (isLapRace(race) && race.finished && !race.dnf && Array.isArray(race.finishOrder)) {
    const table = CONFIG.SCORING.GRAND_PRIX_CREDIT_REWARDS;
    const pos = Math.max(1, Math.min(table.length, race.position || table.length));
    credits += Math.floor(table[pos - 1] * PLACEMENT_SHARE);
  }
  return credits;
}

/**
 * Driver rating. A DNF is C whatever the score; lap races rate the result, endless runs and a
 * beaten gauntlet the score.
 * @param {number} score
 * @param {RaceOutcome|null} race
 * @returns {'S+'|'S'|'A'|'B'|'C'}
 */
export function runRating(score, race) {
  if (race?.dnf) return 'C';
  if (isLapRace(race)) {
    if (!race.finished) return 'C';
    const pos = Array.isArray(race.finishOrder) ? race.position || 12 : 1;
    if (pos === 1) return score > 120000 ? 'S+' : 'S';
    if (pos <= 3) return 'A';
    if (pos <= 6) return 'B';
    return 'C';
  }
  if (score > 120000) return 'S+';
  if (score > 70000) return 'S';
  if (score > 35000) return 'A';
  if (score > 15000) return 'B';
  return 'C';
}
