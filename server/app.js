/**
 * CYBERDRIVE 2099 — Leaderboard API routes.
 *
 *   GET  /api/v1/health
 *   POST /api/v1/runs                submit a Time Trial (re-simulated, simulated time stored)
 *   GET  /api/v1/leaderboard         ?circuitId&laps&period=all|week&week&limit&deviceId
 *   GET  /api/v1/ghosts/:entryId     ghost package for "race the ghost"
 */

import {
  PROTOCOL_VERSION, LIMITS, validateSubmitRun, validateLeaderboardQuery, validateGhostFetch, errorBody
} from '../shared/protocol.js';
import { CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';
import { Router, HttpError, createHandler } from './http.js';
import { MIGRATIONS } from './db.js';
import { sanitizeDisplayName, upsertDevice } from './identity.js';
import { createLimits } from './rateLimit.js';
import { Leaderboards } from './leaderboards.js';
import { GhostStore } from './ghostStore.js';
import { verifySubmission } from './replayVerifier.js';

/**
 * @param {{ ok: boolean, retryAfterMs: number }} res
 * @param {string} what
 */
function enforce(res, what) {
  if (res.ok) return;
  const seconds = Math.max(1, Math.ceil(res.retryAfterMs / 1000));
  throw new HttpError(429, 'RATE_LIMITED', `too many ${what}; retry in ${seconds} s`, { headers: { 'Retry-After': String(seconds) } });
}

/**
 * @param {{
 *   db: import('node:sqlite').DatabaseSync,
 *   now?: () => number,
 *   limits?: ReturnType<typeof createLimits>,
 *   verify?: typeof verifySubmission,
 *   log?: (msg: string) => void
 * }} deps
 */
export function createApp(deps) {
  const now = deps.now || (() => Date.now());
  const limits = deps.limits || createLimits({ now });
  const verify = deps.verify || verifySubmission;
  const boards = new Leaderboards(deps.db, { now });
  const ghosts = new GhostStore(deps.db);
  const router = new Router();

  router.add('GET', '/api/v1/health', (ctx) => {
    enforce(limits.readPerIp.take(ctx.ip), 'requests');
    return { body: { v: PROTOCOL_VERSION, ok: true, service: 'cyberdrive-leaderboard', schema: MIGRATIONS.length, time: now() } };
  });

  router.add('POST', '/api/v1/runs', async (ctx) => {
    enforce(limits.submitPerIp.take(ctx.ip), 'submissions');
    const checked = validateSubmitRun(await ctx.json());
    if (!checked.ok) throw new HttpError(400, 'BAD_REQUEST', checked.error);
    const msg = checked.value;
    enforce(limits.submitPerDevice.take(msg.deviceId), 'submissions from this device');

    const name = sanitizeDisplayName(msg.name);
    if (!name.ok) throw new HttpError(422, 'NAME_REJECTED', name.error);

    const v = verify(msg.run, msg.checkpoints);
    if (!v.ok || !v.setup || !v.circuitId) throw new HttpError(422, 'RUN_REJECTED', 'run could not be verified', { reasons: v.reasons });

    if (boards.isCopied(msg.deviceId, msg.run.tape)) {
      throw new HttpError(422, 'RUN_REJECTED', 'run could not be verified', { reasons: ["the input tape is a copy of another driver's run"] });
    }

    upsertDevice(deps.db, msg.deviceId, name.value, now());
    const rec = boards.record({
      deviceId: msg.deviceId,
      circuitId: v.circuitId,
      modeId: 'TIME_TRIAL',
      laps: v.setup.laps,
      shipIndex: v.setup.shipIndex,
      timeMs: v.simulatedMs,
      claimedMs: v.claimedMs,
      simHash: v.simHash,
      setup: v.setup,
      tape: msg.run.tape
    });
    return {
      status: 201,
      body: {
        v: PROTOCOL_VERSION,
        ok: true,
        entryId: rec.entryId,
        timeMs: rec.timeMs,
        claimedMs: v.claimedMs,
        name: name.value,
        circuitId: v.circuitId,
        laps: v.setup.laps,
        rank: rec.rank,
        personalBest: rec.personalBest,
        week: rec.week
      }
    };
  });

  router.add('GET', '/api/v1/leaderboard', (ctx) => {
    enforce(limits.readPerIp.take(ctx.ip), 'requests');
    const checked = validateLeaderboardQuery(ctx.query, now());
    if (!checked.ok) throw new HttpError(400, 'BAD_REQUEST', checked.error);
    if (!CIRCUIT_REGISTRY.some((c) => c.id === checked.value.circuitId)) throw new HttpError(404, 'UNKNOWN_CIRCUIT', 'no such circuit');
    const res = boards.query(checked.value);
    return { body: { v: PROTOCOL_VERSION, ok: true, query: checked.value, ...res } };
  });

  router.add('GET', '/api/v1/ghosts/:entryId', (ctx) => {
    enforce(limits.readPerIp.take(ctx.ip), 'requests');
    const checked = validateGhostFetch({ entryId: ctx.params.entryId });
    if (!checked.ok) throw new HttpError(400, 'BAD_REQUEST', checked.error);
    const ghost = ghosts.get(checked.value.entryId);
    if (!ghost) throw new HttpError(404, 'GHOST_NOT_FOUND', 'no ghost for that entry');
    return { body: { v: PROTOCOL_VERSION, ok: true, ghost } };
  });

  const handler = createHandler(router, { maxBodyBytes: LIMITS.BODY_MAX_BYTES, errorBody, log: deps.log });
  return { handler, router, boards, ghosts, limits };
}
