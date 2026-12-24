/**
 * CYBERDRIVE 2099 — Leaderboards per circuit + mode + laps, all-time and per
 * ISO week. A board ranks each device's best verified time; ties go to the
 * earlier submission. Older runs that are neither a device's all-time best
 * nor its best of their week are pruned, so storage stays small.
 *
 * Times are only comparable under the same physics, so every SIM_VERSION has its own
 * boards. Older runs stay in the database but are neither ranked nor pruned.
 */

import { boardKey, isoWeekKey, Period } from '../shared/protocol.js';
import { SIM_VERSION } from '../shared/simCore.js';
import { InputTape } from '../shared/inputTape.js';
import { isCopy, tapeHolds } from './tapeCopy.js';

/** @param {{ circuitId: string, modeId: string, laps: number }} b */
const currentBoard = (b) => `${boardKey(b.circuitId, b.modeId, b.laps)}|sim${SIM_VERSION}`;

/** Stored runs a submission is compared with, newest first (bounds the work per submission). */
const COPY_SEARCH_RUNS = 1000;

/**
 * @typedef {Object} RecordInput
 * @property {string} deviceId
 * @property {string} circuitId
 * @property {string} modeId
 * @property {number} laps
 * @property {number} shipIndex
 * @property {number} timeMs        simulated time
 * @property {number} claimedMs
 * @property {string} simHash
 * @property {object} setup
 * @property {string} tape
 */

export class Leaderboards {
  /**
   * @param {import('node:sqlite').DatabaseSync} db
   * @param {{ now?: () => number }} [opts]
   */
  constructor(db, opts = {}) {
    this.db = db;
    this.now = opts.now || (() => Date.now());
    /** Decoded holds of stored runs by run id: decoding costs more than comparing. @type {Map<number, import('./tapeCopy.js').Holds>} */
    this._holds = new Map();
  }

  /**
   * Whether another device already stored this driving. Every board of this physics is searched,
   * because a copied tape can be sent with a faster car or for another circuit.
   * @param {string} deviceId
   * @param {string} tape  verified tape, base64url
   */
  isCopied(deviceId, tape) {
    const holds = tapeHolds(InputTape.fromBase64Url(tape));
    const others = this.db.prepare(`
      SELECT id, tape FROM runs WHERE device_id <> ? AND board LIKE ? ORDER BY id DESC LIMIT ?
    `).iterate(deviceId, `%|sim${SIM_VERSION}`, COPY_SEARCH_RUNS);
    for (const other of others) {
      if (isCopy(holds, this._holdsOf(Number(other.id), String(other.tape)))) return true;
    }
    return false;
  }

  /** @param {number} id @param {string} tape */
  _holdsOf(id, tape) {
    let holds = this._holds.get(id);
    if (!holds) {
      holds = tapeHolds(InputTape.fromBase64Url(tape));
      if (this._holds.size >= COPY_SEARCH_RUNS * 2) this._holds.clear(); // pruned runs leave entries behind
      this._holds.set(id, holds);
    }
    return holds;
  }

  /**
   * Store a verified run and report the device's standing.
   * @param {RecordInput} input
   */
  record(input) {
    const now = this.now();
    const week = isoWeekKey(now);
    const board = currentBoard(input);
    const before = this._deviceBest(board, null, input.deviceId);

    this.db.exec('BEGIN');
    let insertedId;
    try {
      const info = this.db.prepare(`
        INSERT INTO runs (device_id, board, circuit_id, mode_id, laps, week, ship_index, time_ms, claimed_ms, sim_hash, setup_json, tape, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(input.deviceId, board, input.circuitId, input.modeId, input.laps, week, input.shipIndex,
        input.timeMs, input.claimedMs, input.simHash, JSON.stringify(input.setup), input.tape, now);
      insertedId = Number(info.lastInsertRowid);
      this._prune(board, input.deviceId);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    const best = /** @type {{ id: number, time_ms: number }} */ (this._deviceBest(board, null, input.deviceId));
    return {
      entryId: best.id,
      submittedId: insertedId,
      timeMs: input.timeMs,
      week,
      personalBest: !before || input.timeMs < before.time_ms,
      rank: {
        all: this.rankOf(board, null, input.deviceId),
        week: this.rankOf(board, week, input.deviceId)
      }
    };
  }

  /**
   * @param {import('../shared/protocol.js').LeaderboardQuery} q
   * @returns {{ entries: import('../shared/protocol.js').LeaderboardEntry[], you: import('../shared/protocol.js').LeaderboardEntry|null, total: number }}
   */
  query(q) {
    const board = currentBoard(q);
    const week = q.period === Period.WEEK ? q.week : null;
    const { sql, params } = rankedSql(board, week);
    const rows = /** @type {any[]} */ (this.db.prepare(`${sql} ORDER BY rank LIMIT ?`).all(...params, q.limit));
    const entries = rows.map((r) => toEntry(r, q.deviceId));
    let you = null;
    if (q.deviceId) {
      const mine = /** @type {any} */ (this.db.prepare(`SELECT * FROM (${sql}) WHERE device_id = ?`).get(...params, q.deviceId));
      you = mine ? toEntry(mine, q.deviceId) : null;
    }
    const total = Number(/** @type {any} */ (this.db.prepare(`SELECT COUNT(*) AS n FROM (${sql})`).get(...params)).n);
    return { entries, you, total };
  }

  /**
   * 1-based rank of a device's best on a board (0 when it has no entry).
   * @param {string} board
   * @param {string|null} week
   * @param {string} deviceId
   */
  rankOf(board, week, deviceId) {
    const { sql, params } = rankedSql(board, week);
    const row = /** @type {any} */ (this.db.prepare(`SELECT rank FROM (${sql}) WHERE device_id = ?`).get(...params, deviceId));
    return row ? Number(row.rank) : 0;
  }

  /**
   * @param {string} board
   * @param {string|null} week
   * @param {string} deviceId
   * @returns {{ id: number, time_ms: number }|null}
   */
  _deviceBest(board, week, deviceId) {
    const row = /** @type {any} */ (this.db.prepare(`
      SELECT id, time_ms FROM runs WHERE board = ? AND device_id = ? ${week ? 'AND week = ?' : ''}
      ORDER BY time_ms, id LIMIT 1
    `).get(...(week ? [board, deviceId, week] : [board, deviceId])));
    return row ? { id: Number(row.id), time_ms: Number(row.time_ms) } : null;
  }

  /** Keep only a device's all-time best and its best of each week on this board. */
  _prune(board, deviceId) {
    this.db.prepare(`
      DELETE FROM runs WHERE board = ? AND device_id = ? AND id NOT IN (
        SELECT id FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY time_ms, id) AS rn FROM runs WHERE board = ? AND device_id = ?) WHERE rn = 1
        UNION
        SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY week ORDER BY time_ms, id) AS rn FROM runs WHERE board = ? AND device_id = ?) WHERE rn = 1
      )
    `).run(board, deviceId, board, deviceId, board, deviceId);
  }
}

/**
 * Each device's best run on a board (optionally one week), ranked.
 * @param {string} board
 * @param {string|null} week
 */
function rankedSql(board, week) {
  const sql = `
    SELECT b.id, b.device_id, b.time_ms, b.ship_index, b.created_at, d.name,
           ROW_NUMBER() OVER (ORDER BY b.time_ms, b.id) AS rank
    FROM (
      SELECT id, device_id, time_ms, ship_index, created_at,
             ROW_NUMBER() OVER (PARTITION BY device_id ORDER BY time_ms, id) AS rn
      FROM runs WHERE board = ? ${week ? 'AND week = ?' : ''}
    ) AS b
    JOIN devices AS d ON d.device_id = b.device_id
    WHERE b.rn = 1`;
  return { sql, params: week ? [board, week] : [board] };
}

/**
 * @param {any} r
 * @param {string|null} deviceId
 * @returns {import('../shared/protocol.js').LeaderboardEntry}
 */
function toEntry(r, deviceId) {
  return {
    rank: Number(r.rank),
    entryId: Number(r.id),
    name: String(r.name),
    timeMs: Number(r.time_ms),
    shipIndex: Number(r.ship_index),
    createdAt: Number(r.created_at),
    isYou: deviceId !== null && r.device_id === deviceId
  };
}
