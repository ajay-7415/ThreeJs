/**
 * CYBERDRIVE 2099 — Leaderboard database (node:sqlite, no native deps).
 *
 * Schema changes are numbered migrations tracked with PRAGMA user_version:
 * append to MIGRATIONS, never edit a shipped one.
 */

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/** @type {ReadonlyArray<string>} */
export const MIGRATIONS = Object.freeze([
  // 1: devices and verified runs (time_ms is always the simulated time)
  `
  CREATE TABLE devices (
    device_id   TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
  );
  CREATE TABLE runs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    device_id   TEXT NOT NULL REFERENCES devices(device_id),
    board       TEXT NOT NULL,
    circuit_id  TEXT NOT NULL,
    mode_id     TEXT NOT NULL,
    laps        INTEGER NOT NULL,
    week        TEXT NOT NULL,
    ship_index  INTEGER NOT NULL,
    time_ms     INTEGER NOT NULL,
    claimed_ms  INTEGER NOT NULL,
    sim_hash    TEXT NOT NULL,
    setup_json  TEXT NOT NULL,
    tape        TEXT NOT NULL,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX runs_board_time ON runs(board, time_ms, id);
  CREATE INDEX runs_board_week_time ON runs(board, week, time_ms, id);
  CREATE INDEX runs_device_board ON runs(device_id, board);
  `
]);

/**
 * Open (or create) the database and bring it up to date.
 * @param {string} [path] file path, or ':memory:' (tests)
 * @returns {DatabaseSync}
 */
export function openDatabase(path = ':memory:') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON;');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  migrate(db);
  return db;
}

/**
 * Apply pending migrations, each in its own transaction.
 * @param {DatabaseSync} db
 * @returns {number} schema version after migrating
 */
export function migrate(db) {
  const current = Number(/** @type {any} */ (db.prepare('PRAGMA user_version').get()).user_version) || 0;
  if (current > MIGRATIONS.length) {
    throw new Error(`database schema v${current} is newer than this server (v${MIGRATIONS.length})`);
  }
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  return MIGRATIONS.length;
}
