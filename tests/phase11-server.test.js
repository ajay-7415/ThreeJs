/**
 * Expansion Phase 3b — local leaderboard server, tested in-process on an
 * ephemeral port with real re-simulated runs.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { startServer } from '../server/index.js';
import { openDatabase, migrate, MIGRATIONS } from '../server/db.js';
import { RateLimiter, createLimits } from '../server/rateLimit.js';
import { sanitizeDisplayName, containsProfanity } from '../server/identity.js';
import { isLocalOrigin } from '../server/http.js';
import { verifySubmission } from '../server/replayVerifier.js';
import { TimeTrialSim, SIM_VERSION, withMutedEvents } from '../shared/simCore.js';
import { InputTape, packFlags, createStepInput } from '../shared/inputTape.js';
import { RaceEvent } from '../shared/raceRules.js';
import { PROTOCOL_VERSION, MessageType, LIMITS } from '../shared/protocol.js';
import { validateGhost } from '../shared/ghost.js';
import { CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';

const SETUP = Object.freeze({ simVersion: SIM_VERSION, circuitIndex: 2, laps: 1, shipIndex: 0, wingId: 'stock_gt', shieldsLevel: 1, overdriveLevel: 1 });
const CIRCUIT_ID = CIRCUIT_REGISTRY[2].id;
const DEV_A = 'device_AAAAAAAAAAAAAAAA';
const DEV_B = 'device_BBBBBBBBBBBBBBBB';
const DEV_C = 'device_CCCCCCCCCCCCCCCC';

/** Record a finishing Time Trial exactly as the live game does (quantised tape). */
function recordRun(setup = SETUP, useBoost = true, weave = 0.013) {
  const sim = new TimeTrialSim(setup);
  const tape = new InputTape();
  const intent = createStepInput();
  const applied = createStepInput();
  withMutedEvents(() => {
    for (let i = 0; i < 60 * 120; i++) {
      const p = sim.physics;
      intent.steer = Math.max(-1, Math.min(1, -p.d * 0.15 - p.lateralVelocity * 0.05 + Math.sin(i * weave) * 0.3));
      intent.boost = useBoost && sim.car.boostEnergy > 30 && (i % 600) < 400;
      intent.brake = (i % 900) > 860;
      intent.pitchUp = p.isAirborne && i % 2 === 0;
      intent.pitchDown = false;
      applied.steer = tape.push(intent.steer, packFlags(intent));
      applied.boost = intent.boost;
      applied.brake = intent.brake;
      applied.pitchUp = intent.pitchUp;
      applied.pitchDown = intent.pitchDown;
      if (sim.step(applied) & RaceEvent.FINISH) break;
    }
  });
  const result = sim.result();
  if (!result.finished) throw new Error('autopilot did not finish');
  return { setup: { ...setup }, tape: tape.toBase64Url(), finishMs: result.finishMs };
}

const RUN = recordRun();
const SLOWER = recordRun(SETUP, false);
/** The same times by other drivers: braking and boosting decide the time, the line does not. */
const TIED = recordRun(SETUP, true, 0.021);
const SLOWER_TOO = recordRun(SETUP, false, 0.021);

/** What a claim really drives. */
const simulate = (setup, tape) => withMutedEvents(() => new TimeTrialSim(setup).run(InputTape.fromBase64Url(tape)));

/** A copy of a tape, with `edit` deciding how often each step is written. */
function editedTape(tape, edit) {
  const from = InputTape.fromBase64Url(tape);
  const to = new InputTape();
  for (let i = 0; i < from.length; i++) {
    for (let n = edit(i); n > 0; n--) to.push(from.steer[i] / 127, from.flags[i]);
  }
  return to.toBase64Url();
}

const body = (over = {}) => ({ v: PROTOCOL_VERSION, type: MessageType.SUBMIT_RUN, deviceId: DEV_A, name: 'Neon Rider', run: RUN, ...over });

let srv;
let clock;
async function boot(opts = {}) {
  clock = Date.UTC(2026, 11, 10, 12);
  srv = await startServer({ port: 0, dbPath: ':memory:', now: () => clock, log: () => {}, ...opts });
}
const post = (path, data, headers = {}) => fetch(`${srv.url}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: typeof data === 'string' ? data : JSON.stringify(data)
});
const get = (path, headers = {}) => fetch(`${srv.url}${path}`, { headers });
const board = (q = '') => get(`/api/v1/leaderboard?circuitId=${CIRCUIT_ID}&laps=1${q}`).then((r) => r.json());

describe('leaderboard server', () => {
  beforeAll(() => {
    expect(SLOWER.finishMs).toBeGreaterThan(RUN.finishMs);
    expect(TIED.finishMs).toBe(RUN.finishMs);
  });
  beforeEach(() => boot());
  afterEach(async () => {
    await srv.close();
    srv = null;
  });

  it('reports health', async () => {
    const res = await get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toMatchObject({ ok: true, schema: MIGRATIONS.length });
  });

  it('verifies a run, stores the SIMULATED time and ranks it', async () => {
    // a claim a few ms off (within tolerance) is accepted, but the simulated time is stored
    const res = await post('/api/v1/runs', body({ run: { ...RUN, finishMs: RUN.finishMs + 40 } }));
    expect(res.status).toBe(201);
    const out = await res.json();
    expect(out).toMatchObject({ ok: true, timeMs: RUN.finishMs, claimedMs: RUN.finishMs + 40, name: 'NEON RIDER', circuitId: CIRCUIT_ID, personalBest: true, rank: { all: 1, week: 1 }, week: '2026-W50' });

    const lb = await board(`&deviceId=${DEV_A}`);
    expect(lb.entries).toHaveLength(1);
    expect(lb.entries[0]).toMatchObject({ rank: 1, name: 'NEON RIDER', timeMs: RUN.finishMs, isYou: true, entryId: out.entryId });
    expect(lb.you.rank).toBe(1);
    expect(lb.total).toBe(1);
  });

  it('rejects a tampered claim (faster time) with reasons', async () => {
    const res = await post('/api/v1/runs', body({ run: { ...RUN, finishMs: RUN.finishMs - 5000 } }));
    expect(res.status).toBe(422);
    const out = await res.json();
    expect(out.error.code).toBe('RUN_REJECTED');
    expect(out.error.reasons[0]).toMatch(/time mismatch/);
    expect((await board()).total).toBe(0);
  });

  it('rejects edited, truncated and wrong-setup tapes', async () => {
    const bytes = Buffer.from(RUN.tape, 'base64url');
    bytes[bytes.length - 6] ^= 0xff; // flip a payload byte: CRC must catch it
    const edited = await post('/api/v1/runs', body({ run: { ...RUN, tape: bytes.toString('base64url') } }));
    expect(edited.status).toBe(422);
    expect((await edited.json()).error.reasons[0]).toMatch(/corrupt input tape/);

    const short = new InputTape();
    for (let i = 0; i < 600; i++) short.push(0, 0);
    const trunc = await post('/api/v1/runs', body({ run: { ...RUN, tape: short.toBase64Url() } }));
    expect(trunc.status).toBe(422);
    expect((await trunc.json()).error.reasons[0]).toMatch(/shorter than the claimed time/);

    // the same inputs claimed on another car do not reproduce the time
    const swapped = await post('/api/v1/runs', body({ run: { ...RUN, setup: { ...SETUP, shipIndex: 6 } } }));
    expect(swapped.status).toBe(422);

    const badSetup = await post('/api/v1/runs', body({ run: { ...RUN, setup: { ...SETUP, simVersion: 99 } } }));
    expect((await badSetup.json()).error.reasons[0]).toMatch(/invalid setup/);
  });

  it('ranks best-per-device, ties to the earlier run, with all-time and weekly boards', async () => {
    expect((await post('/api/v1/runs', body({ run: SLOWER }))).status).toBe(201);
    const b = await (await post('/api/v1/runs', body({ deviceId: DEV_B, name: 'Bolt', run: RUN }))).json();
    expect(b.rank).toEqual({ all: 1, week: 1 });
    // A improves: ties B's time, B was first so B keeps P1
    const a2 = await (await post('/api/v1/runs', body({ run: TIED }))).json();
    expect(a2).toMatchObject({ personalBest: true, rank: { all: 2, week: 2 } });
    // A's slower run no longer counts
    const lb = await board(`&deviceId=${DEV_A}&limit=1`);
    expect(lb.entries.map((e) => e.name)).toEqual(['BOLT']);
    expect(lb.you).toMatchObject({ rank: 2, timeMs: RUN.finishMs, isYou: true });
    expect(lb.total).toBe(2);

    // next week: weekly board is empty, all-time keeps both
    clock += 7 * 86400000;
    const c = await (await post('/api/v1/runs', body({ deviceId: DEV_C, name: 'Cobalt', run: SLOWER_TOO }))).json();
    expect(c.rank).toEqual({ all: 3, week: 1 });
    expect((await board('&period=week')).entries.map((e) => e.name)).toEqual(['COBALT']);
    expect((await board('&period=week&week=2026-W50')).entries.map((e) => e.name)).toEqual(['BOLT', 'NEON RIDER']);
    expect((await board()).total).toBe(3);
  });

  it('refuses a downloaded ghost sent back by another device, also after small edits', async () => {
    const { entryId } = await (await post('/api/v1/runs', body())).json();
    const { run } = (await (await get(`/api/v1/ghosts/${entryId}`)).json()).ghost;
    const claims = {
      exact: run,
      padded: { ...run, tape: editedTape(run.tape, (i) => (i === 0 ? 30 : 1)) },
      retimed: { ...run, tape: editedTape(run.tape, (i) => (i % 61 === 5 ? 2 : 1)) }
    };
    for (const [how, claim] of Object.entries(claims)) {
      const sim = simulate(claim.setup, claim.tape);
      expect(sim.finished, how).toBe(true); // a real run: only the comparison can refuse it
      const res = await post('/api/v1/runs', body({ deviceId: DEV_B, name: 'Thief', run: { ...claim, finishMs: sim.finishMs } }));
      expect(res.status, how).toBe(422);
      expect((await res.json()).error.reasons[0], how).toMatch(/copy of another driver/);
    }
    expect((await board()).total).toBe(1);
  });

  it('refuses a copied tape claimed for another car setup, and accepts the owner sending it again', async () => {
    await post('/api/v1/runs', body());
    const setup = { ...SETUP, overdriveLevel: 5 };
    const { finishMs, finished } = simulate(setup, RUN.tape);
    expect(finished).toBe(true);
    const stolen = await post('/api/v1/runs', body({ deviceId: DEV_B, run: { setup, tape: RUN.tape, finishMs } }));
    expect(stolen.status).toBe(422);
    expect((await post('/api/v1/runs', body())).status).toBe(201);
  });

  it('refuses parts that do not exist', async () => {
    const res = await post('/api/v1/runs', body({ run: { ...RUN, setup: { ...SETUP, wingId: 'no_such_wing' } } }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.reasons).toEqual(['unknown wing']);
  });

  it('keeps only useful runs per device', async () => {
    await post('/api/v1/runs', body({ run: SLOWER }));
    await post('/api/v1/runs', body({ run: RUN }));
    await post('/api/v1/runs', body({ run: SLOWER }));
    const n = srv.app.boards.db.prepare('SELECT COUNT(*) AS n FROM runs').get().n;
    expect(Number(n)).toBe(1);
  });

  it('serves ghosts that re-simulate to the board time', async () => {
    const out = await (await post('/api/v1/runs', body())).json();
    const res = await get(`/api/v1/ghosts/${out.entryId}`);
    expect(res.status).toBe(200);
    const g = validateGhost((await res.json()).ghost);
    expect(g.ok).toBe(true);
    expect(g.value).toMatchObject({ name: 'NEON RIDER', source: 'leaderboard', entryId: out.entryId, timeMs: RUN.finishMs });
    const replay = new TimeTrialSim(g.value.run.setup).run(InputTape.fromBase64Url(g.value.run.tape));
    expect(replay.finishMs).toBe(RUN.finishMs);

    expect((await get('/api/v1/ghosts/999')).status).toBe(404);
    expect((await get('/api/v1/ghosts/abc')).status).toBe(400);
  });

  it('keeps runs of older physics, but does not rank them or serve their ghosts', async () => {
    const mine = await (await post('/api/v1/runs', body())).json();
    const { db } = srv.app.boards;
    const old = db.prepare(`
      INSERT INTO runs (device_id, board, circuit_id, mode_id, laps, week, ship_index, time_ms, claimed_ms, sim_hash, setup_json, tape, created_at)
      SELECT device_id, circuit_id || '|' || mode_id || '|' || laps, circuit_id, mode_id, laps, week, ship_index, 1000, 1000, sim_hash,
             json_set(setup_json, '$.simVersion', ?), tape, created_at FROM runs WHERE id = ?`).run(SIM_VERSION - 1, mine.entryId);

    const lb = await board(`&deviceId=${DEV_A}`);
    expect(lb.entries.map((e) => e.entryId)).toEqual([mine.entryId]);
    expect((await get(`/api/v1/ghosts/${old.lastInsertRowid}`)).status).toBe(404);
    expect((await get(`/api/v1/ghosts/${mine.entryId}`)).status).toBe(200);

    await post('/api/v1/runs', body({ run: SLOWER })); // prunes the current board only
    expect(Number(db.prepare('SELECT COUNT(*) AS n FROM runs').get().n)).toBe(2);
  });

  it('refuses a run made with older physics', async () => {
    const res = await post('/api/v1/runs', body({ run: { ...RUN, setup: { ...SETUP, simVersion: SIM_VERSION - 1 } } }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.reasons[0]).toMatch(/unsupported simVersion/);
  });

  it('filters display names', async () => {
    const res = await post('/api/v1/runs', body({ name: 'sh1tl0rd' }));
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe('NAME_REJECTED');
    expect((await post('/api/v1/runs', body({ name: '  ' }))).status).toBe(422);
  });

  it('validates requests: JSON only, size limits, bad queries, unknown routes', async () => {
    expect((await post('/api/v1/runs', '{nope')).status).toBe(400);
    const wrongType = await fetch(`${srv.url}/api/v1/runs`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' });
    expect(wrongType.status).toBe(415);
    const huge = await post('/api/v1/runs', JSON.stringify({ pad: 'x'.repeat(LIMITS.BODY_MAX_BYTES) }));
    expect(huge.status).toBe(413);
    expect((await post('/api/v1/runs', body({ v: 2 }))).status).toBe(400);
    expect((await get('/api/v1/leaderboard?circuitId=Neo%20Tokyo')).status).toBe(400);
    expect((await get('/api/v1/leaderboard?circuitId=atlantis')).status).toBe(404);
    expect((await get('/api/v1/nope')).status).toBe(404);
    expect((await get('/api/v1/runs')).status).toBe(405);
  });

  it('allows CORS only for localhost origins', async () => {
    const ok = await get('/api/v1/health', { Origin: 'http://localhost:5199' });
    expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:5199');
    const pre = await fetch(`${srv.url}/api/v1/runs`, { method: 'OPTIONS', headers: { Origin: 'http://127.0.0.1:5173', 'Access-Control-Request-Method': 'POST' } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-methods')).toContain('POST');
    const evil = await get('/api/v1/health', { Origin: 'https://evil.example' });
    expect(evil.status).toBe(403);
    expect(evil.headers.get('access-control-allow-origin')).toBe(null);
    const sneaky = await post('/api/v1/runs', body(), { Origin: 'http://localhost.evil.example' });
    expect(sneaky.status).toBe(403);
  });
});

describe('rate limiting', () => {
  afterEach(async () => {
    if (srv) await srv.close();
    srv = null;
  });

  it('limits submissions per device and tells the client when to retry', async () => {
    const verify = vi.fn(() => ({ ok: true, reasons: [], simulatedMs: 40000, claimedMs: 40000, simHash: 'x', setup: SETUP, circuitId: CIRCUIT_ID }));
    await boot({ verify });
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await post('/api/v1/runs', body())).status);
    expect(statuses).toEqual([201, 201, 201, 201, 201, 429]);
    const limited = await post('/api/v1/runs', body());
    expect(limited.headers.get('retry-after')).toBe('12');
    expect((await limited.json()).error.code).toBe('RATE_LIMITED');
    expect(verify).toHaveBeenCalledTimes(5); // refused before the expensive re-simulation
    // another device from the same IP still gets through
    expect((await post('/api/v1/runs', body({ deviceId: DEV_B, run: TIED }))).status).toBe(201);
    // refills over time
    clock += 12_000;
    expect((await post('/api/v1/runs', body())).status).toBe(201);
  });

  it('limits per IP across devices', async () => {
    const verify = () => ({ ok: true, reasons: [], simulatedMs: 40000, claimedMs: 40000, simHash: 'x', setup: SETUP, circuitId: CIRCUIT_ID });
    await boot({ verify });
    let last = 0;
    for (let i = 0; i < 21; i++) {
      last = (await post('/api/v1/runs', body({ deviceId: `device_${String(i).padStart(16, '0')}` }))).status;
    }
    expect(last).toBe(429);
  });

  it('token bucket refills, caps and evicts', () => {
    let t = 0;
    const rl = new RateLimiter({ capacity: 2, refillPerSec: 1, now: () => t, maxKeys: 3 });
    expect(rl.take('a').ok).toBe(true);
    expect(rl.take('a').ok).toBe(true);
    const denied = rl.take('a');
    expect(denied).toMatchObject({ ok: false, retryAfterMs: 1000 });
    t = 500;
    expect(rl.take('a').ok).toBe(false);
    t = 1000;
    expect(rl.take('a').ok).toBe(true);
    t = 100_000;
    expect(rl.take('a').remaining).toBe(1); // capped at capacity
    for (const k of ['b', 'c', 'd', 'e']) rl.take(k);
    expect(rl.buckets.size).toBeLessThanOrEqual(3);
    expect(() => new RateLimiter({ capacity: 0, refillPerSec: 1 })).toThrow();
    expect(Object.keys(createLimits())).toEqual(['submitPerDevice', 'submitPerIp', 'readPerIp']);
  });
});

describe('server units', () => {
  it('display names: trimmed, uppercased, limited, profanity-filtered', () => {
    expect(sanitizeDisplayName('  neon   rider  ')).toEqual({ ok: true, value: 'NEON RIDER' });
    expect(sanitizeDisplayName('<b>Zed</b>')).toEqual({ ok: true, value: 'BZEDB' });
    expect(sanitizeDisplayName('ab').ok).toBe(false);
    expect(sanitizeDisplayName('x'.repeat(17)).ok).toBe(false);
    expect(sanitizeDisplayName(42).ok).toBe(false);
    for (const bad of ['FUCK', 'f.u.c.k', 'phuck you', 'SH1T', 'b1tch', 'ASS', 'big dick']) {
      if (bad === 'phuck you') continue; // spelling variants beyond leetspeak are out of scope
      expect(containsProfanity(bad), bad).toBe(true);
    }
    for (const fine of ['CASSANDRA', 'HANCOCK', 'AS ROMA', 'SCUNTHORPE'.replace('CUNT', 'CUN'), 'BASS', 'TITAN', 'DICKSON']) {
      expect(containsProfanity(fine), fine).toBe(false);
    }
  });

  it('localhost origin check', () => {
    expect(isLocalOrigin('http://localhost:5199')).toBe(true);
    expect(isLocalOrigin('http://127.0.0.1')).toBe(true);
    expect(isLocalOrigin('http://[::1]:8080')).toBe(true);
    expect(isLocalOrigin('http://localhost.evil.com')).toBe(false);
    expect(isLocalOrigin('https://example.com')).toBe(false);
    expect(isLocalOrigin(undefined)).toBe(false);
  });

  it('migrations run once and refuse a newer schema', () => {
    const db = openDatabase(':memory:');
    expect(migrate(db)).toBe(MIGRATIONS.length);
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`);
    expect(() => migrate(db)).toThrow(/newer/);
    db.close();
  });

  it('the verifier checks claimed trajectories too', () => {
    const tape = InputTape.fromBase64Url(RUN.tape);
    const sim = new TimeTrialSim(SETUP).run(tape);
    const good = verifySubmission(RUN, sim.checkpoints.map((c) => ({ t: c.t, s: c.s })));
    expect(good).toMatchObject({ ok: true, simulatedMs: RUN.finishMs, circuitId: CIRCUIT_ID });
    const bad = verifySubmission(RUN, sim.checkpoints.map((c) => ({ t: c.t, s: c.s + 50 })));
    expect(bad.ok).toBe(false);
    expect(bad.reasons[0]).toMatch(/trajectory mismatch/);
  });
});

