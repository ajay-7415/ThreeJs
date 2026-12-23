/**
 * CYBERDRIVE 2099 — Ghost downloads.
 *
 * A ghost is the verified run's setup + input tape (shared/ghost.js); the
 * client re-simulates it. The package carries the simulated time, so a
 * downloaded ghost always races at the time shown on the board. Runs made with
 * other physics cannot be re-simulated, so they are not served.
 */

import { makeGhost } from '../shared/ghost.js';
import { SIM_VERSION } from '../shared/simCore.js';

export class GhostStore {
  /** @param {import('node:sqlite').DatabaseSync} db */
  constructor(db) {
    this.db = db;
  }

  /**
   * @param {number} entryId
   * @returns {import('../shared/ghost.js').GhostPackage|null}
   */
  get(entryId) {
    const row = /** @type {any} */ (this.db.prepare(`
      SELECT r.id, r.time_ms, r.setup_json, r.tape, r.created_at, d.name
      FROM runs AS r JOIN devices AS d ON d.device_id = r.device_id
      WHERE r.id = ?
    `).get(entryId));
    if (!row) return null;
    let setup;
    try {
      setup = JSON.parse(row.setup_json);
    } catch {
      return null;
    }
    if (setup?.simVersion !== SIM_VERSION) return null;
    return makeGhost(
      { setup, tape: String(row.tape), finishMs: Number(row.time_ms) },
      { name: String(row.name), createdAt: Number(row.created_at), source: 'leaderboard', entryId: Number(row.id), timeMs: Number(row.time_ms) }
    );
  }
}
