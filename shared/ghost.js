// @ts-check
/**
 * CYBERDRIVE 2099 — Ghost package.
 *
 * A ghost is not a recorded trajectory: it is the run package a finished Time
 * Trial exports (raceSession.exportRun() = { setup, tape, finishMs }), and the
 * client re-simulates the tape with shared/simCore.js TimeTrialSim to get the
 * car's path. This module only adds a small envelope (who, when, which board)
 * and validates it, so ghosts from storage or the network are safe to load.
 */

import { checkRunPackage, describeVersion, LIMITS } from './protocol.js';

export const GHOST_FORMAT = 'cyberdrive-ghost';
export const GHOST_VERSION = 1;

/**
 * @typedef {Object} GhostPackage
 * @property {string} format          GHOST_FORMAT
 * @property {number} v               GHOST_VERSION
 * @property {string} name            driver display name
 * @property {number} createdAt       ms since epoch
 * @property {string} source          'pb' (your own) | 'leaderboard'
 * @property {number|null} entryId    leaderboard entry, when downloaded
 * @property {number} timeMs          verified (simulated) time for leaderboard ghosts, else the run's finishMs
 * @property {import('./protocol.js').RunPackage} run
 */

/**
 * @param {import('./protocol.js').RunPackage} run
 * @param {{ name?: string, createdAt?: number, source?: string, entryId?: number|null, timeMs?: number }} [meta]
 * @returns {GhostPackage}
 */
export function makeGhost(run, meta = {}) {
  return {
    format: GHOST_FORMAT,
    v: GHOST_VERSION,
    name: cleanName(meta.name),
    createdAt: Number.isFinite(meta.createdAt) ? /** @type {number} */ (meta.createdAt) : Date.now(),
    source: meta.source === 'leaderboard' ? 'leaderboard' : 'pb',
    entryId: Number.isInteger(meta.entryId) ? /** @type {number} */ (meta.entryId) : null,
    timeMs: Number.isFinite(meta.timeMs) && /** @type {number} */ (meta.timeMs) > 0 ? Math.round(/** @type {number} */ (meta.timeMs)) : run.finishMs,
    run: { setup: { ...run.setup }, tape: run.tape, finishMs: run.finishMs }
  };
}

/**
 * Validate a ghost from storage or the network.
 * @param {unknown} raw
 * @returns {{ ok: true, value: GhostPackage } | { ok: false, error: string }}
 */
export function validateGhost(raw) {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, error: 'ghost must be an object' };
  const g = /** @type {Record<string, any>} */ (raw);
  if (g.format !== GHOST_FORMAT) return { ok: false, error: 'not a ghost package' };
  if (g.v !== GHOST_VERSION) return { ok: false, error: `unsupported ghost version ${describeVersion(g.v)}` };
  const run = checkRunPackage(g.run);
  if (!run.ok) return run;
  if (typeof g.name !== 'string' || g.name.length > LIMITS.NAME_MAX) return { ok: false, error: 'bad ghost name' };
  if (!Number.isFinite(g.createdAt)) return { ok: false, error: 'bad ghost createdAt' };
  if (g.entryId !== null && g.entryId !== undefined && !Number.isInteger(g.entryId)) return { ok: false, error: 'bad ghost entryId' };
  if (g.timeMs !== undefined && !(Number.isFinite(g.timeMs) && g.timeMs > 0 && g.timeMs <= LIMITS.FINISH_MS_MAX)) return { ok: false, error: 'bad ghost timeMs' };
  return { ok: true, value: makeGhost(run.value, g) };
}

/** @param {unknown} name */
function cleanName(name) {
  return typeof name === 'string' ? name.slice(0, LIMITS.NAME_MAX) : '';
}

/**
 * Whether a ghost can race on a configured Time Trial (same circuit and laps).
 * @param {GhostPackage|null} ghost
 * @param {{ modeId: string, circuitIndex: number, laps: number, customTrack?: unknown }} raceConfig
 */
export function ghostMatchesRace(ghost, raceConfig) {
  if (!ghost || !raceConfig || raceConfig.modeId !== 'TIME_TRIAL' || raceConfig.customTrack) return false;
  return ghost.run.setup.circuitIndex === raceConfig.circuitIndex && ghost.run.setup.laps === raceConfig.laps;
}
