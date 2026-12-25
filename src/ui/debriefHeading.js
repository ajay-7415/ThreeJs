// @ts-check
/** Debrief card heading: what the results screen says about how the run ended. */
import { isLapRace } from '../systems/runRewards.js';
import { GAME_MODE_SPECS } from '../modes/gameModes.js';

export const ordinal = (n) => {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
};

/**
 * Debrief card heading from how the run ended.
 * @param {{ totalLaps?: number, dnf?: boolean, finished?: boolean, position?: number, finishOrder?: string[], circuitName?: string }|null} race
 * @returns {{ title: string, subtitle: string, alert: boolean }}
 */
export function debriefHeading(race) {
  if (race?.totalLaps === 0 && race.finished) return { title: 'VICTORY', subtitle: 'ALL BOSSES DEFEATED', alert: false };
  if (race?.totalLaps === 0 && race.dnf) return { title: 'DID NOT FINISH', subtitle: 'RUN ENDED EARLY', alert: true };
  if (!race || race.totalLaps === 0) return { title: 'HYPERCAR WRECKED', subtitle: 'YOUR SHIELD RAN OUT', alert: true };
  const where = race.circuitName ? String(race.circuitName).toUpperCase() : 'CIRCUIT';
  if (race.dnf || !race.finished) return { title: 'DID NOT FINISH', subtitle: where, alert: true };
  if (!Array.isArray(race.finishOrder)) return { title: 'RACE COMPLETE', subtitle: where, alert: false };
  const pos = race.position || 1;
  const title = pos === 1 ? 'VICTORY' : pos <= 3 ? `PODIUM · ${ordinal(pos)}` : `FINISHED ${ordinal(pos)}`;
  return { title, subtitle: where, alert: false };
}

/**
 * Cars passed and, against rivals, the place that was held. Traffic alone gives no place.
 * @param {{ overtakes?: number, racePosition?: number }} run
 * @param {{ modeId?: string }|null} race
 */
export function overtakesText(run, race) {
  const spec = race?.modeId ? GAME_MODE_SPECS[race.modeId] : null;
  const count = String(run.overtakes || 0);
  return spec?.hasRivals ? `${count} (${ordinal(run.racePosition || 12)})` : count;
}

/**
 * The record a run set, or '' for none: the best lap of a finished race, or the score of an endless run.
 * @param {{ isNewHighScore: boolean }} run
 * @param {{ totalLaps?: number, finished?: boolean, newPersonalBest?: boolean }|null} race
 */
export function recordBadge(run, race) {
  if (isLapRace(race)) return race.finished && race.newPersonalBest ? 'NEW TRACK RECORD' : '';
  return run.isNewHighScore ? 'NEW HIGH SCORE' : '';
}
