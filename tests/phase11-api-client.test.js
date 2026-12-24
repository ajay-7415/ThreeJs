/**
 * Expansion Phase 3b — leaderboard API client: timeouts, retry/backoff,
 * offline fallback, and a round trip against the real local server.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { ApiClient, ApiError, LocalLeaderboard, generateDeviceId, DEVICE_ID_KEY, resolveApiBase, DEFAULT_API_BASE } from '../src/net/apiClient.js';
import { startServer } from '../server/index.js';
import { TimeTrialSim, SIM_VERSION, withMutedEvents } from '../shared/simCore.js';
import { InputTape, packFlags, createStepInput } from '../shared/inputTape.js';
import { RaceEvent } from '../shared/raceRules.js';
import { CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';

class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
}

const SETUP = { simVersion: SIM_VERSION, circuitIndex: 2, laps: 1, shipIndex: 0, wingId: 'stock_gt', shieldsLevel: 1, overdriveLevel: 1 };

function recordRun() {
  const sim = new TimeTrialSim(SETUP);
  const tape = new InputTape();
  const a = createStepInput();
  withMutedEvents(() => {
    for (let i = 0; i < 60 * 120; i++) {
      const p = sim.physics;
      a.steer = tape.push(Math.max(-1, Math.min(1, -p.d * 0.15 - p.lateralVelocity * 0.05)), packFlags({ ...a, boost: sim.car.boostEnergy > 30, brake: false, pitchUp: false, pitchDown: false }));
      a.boost = sim.car.boostEnergy > 30;
      if (sim.step(a) & RaceEvent.FINISH) break;
    }
  });
  return { setup: { ...SETUP }, tape: tape.toBase64Url(), finishMs: sim.result().finishMs };
}

/** Fake fetch returning queued responses (or throwing). */
function fakeFetch(queue) {
  const calls = [];
  const fn = vi.fn(async (url, init) => {
    calls.push({ url, init });
    const next = queue.shift();
    if (next instanceof Error) throw next;
    if (typeof next === 'function') return next(url, init);
    return {
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      headers: { get: (h) => (next.headers || {})[h] ?? null },
      json: async () => next.body
    };
  });
  fn.calls = calls;
  return fn;
}

const client = (fetchImpl, extra = {}) => new ApiClient({
  baseUrl: 'http://server.test/', fetchImpl, storage: new MemoryStorage(), sleep: vi.fn(async () => {}), random: () => 1, now: () => Date.UTC(2026, 11, 10), ...extra
});

describe('ApiClient transport', () => {
  it('retries network errors and 5xx with exponential backoff, then succeeds', async () => {
    const f = fakeFetch([new TypeError('fail'), { status: 503, body: {} }, { status: 200, body: { ok: true } }]);
    const c = client(f);
    expect(await c.health()).toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(3);
    expect(c.sleep.mock.calls.map((x) => x[0])).toEqual([300, 600]);
    expect(f.calls[0].url).toBe('http://server.test/api/v1/health');
    expect(c.online).toBe(true);
  });

  it('honours Retry-After on 429 and gives up after the retry budget', async () => {
    const limited = { status: 429, headers: { 'Retry-After': '3' }, body: { error: { code: 'RATE_LIMITED', message: 'slow down' } } };
    const f = fakeFetch([limited, limited, limited]);
    const c = client(f);
    await expect(c.health()).rejects.toMatchObject({ status: 429, code: 'RATE_LIMITED' });
    expect(c.sleep.mock.calls.map((x) => x[0])).toEqual([3000, 3000]);
  });

  it('does not retry client errors', async () => {
    const f = fakeFetch([{ status: 422, body: { error: { code: 'RUN_REJECTED', message: 'no', reasons: ['time mismatch'] } } }]);
    const err = await client(f).health().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 422, code: 'RUN_REJECTED', reasons: ['time mismatch'], network: false });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('times out a hanging request', async () => {
    const hang = (_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
    const c = client(fakeFetch([hang]), { timeoutMs: 20, retries: 0 });
    await expect(c.health()).rejects.toMatchObject({ network: true, message: 'leaderboard server timed out' });
    expect(c.online).toBe(false);
  });

  it('times out when the body stalls after the headers arrived', async () => {
    const stalled = (_url, init) => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: () => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      })
    });
    const c = client(fakeFetch([stalled]), { timeoutMs: 10, retries: 0 });
    await expect(c.health()).rejects.toMatchObject({ network: true, message: expect.stringContaining('timed out') });
  }, 3000);

  it('creates and keeps an anonymous device id', () => {
    const c = client(fakeFetch([]));
    const id = c.deviceId;
    expect(id).toMatch(/^d_[A-Za-z0-9_-]{22}$/);
    expect(c.deviceId).toBe(id);
    expect(c.storage.getItem(DEVICE_ID_KEY)).toBe(id);
    c.storage.setItem(DEVICE_ID_KEY, 'bad id!');
    expect(c.deviceId).not.toBe('bad id!');
    expect(generateDeviceId()).not.toBe(generateDeviceId());
    c.playerName = 'x'.repeat(40);
    expect(c.playerName).toHaveLength(16);
    expect(resolveApiBase()).toBe(DEFAULT_API_BASE);
  });

  it('takes the server URL from VITE_LEADERBOARD_URL', () => {
    vi.stubEnv('VITE_LEADERBOARD_URL', 'http://127.0.0.1:9999/');
    try {
      expect(resolveApiBase()).toBe('http://127.0.0.1:9999');
    } finally {
      vi.unstubAllEnvs();
    }
    expect(resolveApiBase()).toBe(DEFAULT_API_BASE);
    // Vitest resolves any form, but Vite in the browser only rewrites the literal
    // text `import.meta.env`; `(import.meta).env` read undefined there.
    const src = readFileSync(new URL('../src/net/apiClient.js', import.meta.url), 'utf8');
    expect(src).toMatch(/\(import\.meta\.env\)/);
    expect(src).not.toMatch(/\(import\.meta\)\.env/);
  });
});

describe('offline fallback', () => {
  const RUN = { setup: SETUP, tape: 'AAAA', finishMs: 50000 };

  it('stores runs locally and says so when the server is unreachable', async () => {
    const c = client(fakeFetch([new TypeError('x'), new TypeError('x'), new TypeError('x')]));
    const res = await c.submitRun(RUN, { name: 'neon' });
    expect(res).toMatchObject({ offline: true, timeMs: 50000, name: 'NEON', circuitId: CIRCUIT_REGISTRY[2].id, personalBest: true, rank: { all: 1, week: 1 } });
    expect(c.online).toBe(false);
  });

  it('serves the local board offline, in the server response shape', async () => {
    const c = client(fakeFetch(Array.from({ length: 12 }, () => new TypeError('x'))));
    await c.submitRun({ ...RUN, finishMs: 52000 }, { name: 'a' });
    const second = await c.submitRun({ ...RUN, finishMs: 48000 }, { name: 'a' });
    expect(second).toMatchObject({ personalBest: true, rank: { all: 1 } });
    const lb = await c.leaderboard({ circuitId: CIRCUIT_REGISTRY[2].id, laps: 1 });
    expect(lb.offline).toBe(true);
    expect(lb.entries.map((e) => e.timeMs)).toEqual([48000, 52000]);
    expect(lb.you.timeMs).toBe(48000);
    expect(lb.total).toBe(2);
  });

  it('does not hide server rejections behind the fallback', async () => {
    const c = client(fakeFetch([{ status: 422, body: { error: { code: 'NAME_REJECTED', message: 'name is not allowed' } } }]));
    await expect(c.submitRun(RUN, { name: 'x' })).rejects.toMatchObject({ code: 'NAME_REJECTED' });
    expect(c.local.query({ circuitId: CIRCUIT_REGISTRY[2].id, laps: 1, period: 'all', week: '', limit: 10 }).total).toBe(0);
  });

  it('a full local board keeps the best of every circuit, not only the short ones', () => {
    const board = new LocalLeaderboard(new MemoryStorage());
    const run = { laps: 1, shipIndex: 0, name: 'ACE', now: 1 };
    board.submit({ ...run, circuitId: 'long', timeMs: 300_000 });
    for (let i = 0; i < 250; i++) board.submit({ ...run, circuitId: 'short', timeMs: 40_000 + i });
    const q = { laps: 1, period: 'all', week: '', limit: 500 };
    expect(board.query({ ...q, circuitId: 'long' }).total).toBe(1);
    expect(board.query({ ...q, circuitId: 'short' }).total).toBe(199);
    expect(board.submit({ ...run, circuitId: 'long', timeMs: 290_000 }).rank.all).toBe(1);
  });

  it('ignores corrupt local data', () => {
    const s = new MemoryStorage();
    s.setItem('cyberdrive_local_leaderboard', '{not json');
    expect(new LocalLeaderboard(s).query({ circuitId: 'neo_tokyo', laps: 1, period: 'all', week: '', limit: 10 }).total).toBe(0);
    s.setItem('cyberdrive_local_leaderboard', JSON.stringify([{ circuitId: 'neo_tokyo', laps: 1, timeMs: -1 }, 5]));
    expect(new LocalLeaderboard(s).query({ circuitId: 'neo_tokyo', laps: 1, period: 'all', week: '', limit: 10 }).total).toBe(0);
  });

  it('rejects invalid queries before sending anything', async () => {
    const f = fakeFetch([]);
    await expect(client(f).leaderboard({ circuitId: 'Bad Id' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(f).not.toHaveBeenCalled();
  });
});

describe('production build without a server', () => {
  const RUN = { setup: SETUP, tape: 'AAAA', finishMs: 50000 };

  it('has no server unless VITE_LEADERBOARD_URL is set', () => {
    vi.stubEnv('PROD', true);
    try {
      expect(resolveApiBase()).toBe('');
      expect(new ApiClient({ storage: null }).hasServer).toBe(false);
      vi.stubEnv('VITE_LEADERBOARD_URL', 'https://times.test/');
      expect(resolveApiBase()).toBe('https://times.test');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('sends nothing, waits for nothing and keeps the times in this browser', async () => {
    const f = fakeFetch([]);
    const c = client(f, { baseUrl: '' });
    expect(await c.submitRun(RUN, { name: 'neon' })).toMatchObject({ offline: true, timeMs: 50000, name: 'NEON', rank: { all: 1, week: 1 } });
    const board = await c.leaderboard({ circuitId: CIRCUIT_REGISTRY[2].id, laps: 1 });
    expect(board).toMatchObject({ offline: true, total: 1 });
    await expect(c.health()).rejects.toMatchObject({ code: 'NO_SERVER', network: true });
    await expect(c.ghost(1)).rejects.toMatchObject({ code: 'NO_SERVER' });
    expect(f).not.toHaveBeenCalled();
    expect(c.sleep).not.toHaveBeenCalled();
    expect(c.storage.getItem(DEVICE_ID_KEY)).toBe(null);
  });
});

describe('against the real local server', () => {
  let srv;
  beforeAll(async () => {
    srv = await startServer({ port: 0, dbPath: ':memory:', log: () => {} });
  });
  afterAll(() => srv.close());

  it('submits, ranks, lists and downloads a ghost', async () => {
    const c = new ApiClient({ baseUrl: srv.url, storage: new MemoryStorage() });
    const run = recordRun();
    const sub = await c.submitRun(run, { name: 'Ghost Maker' });
    expect(sub).toMatchObject({ offline: false, timeMs: run.finishMs, name: 'GHOST MAKER', rank: { all: 1, week: 1 } });
    const lb = await c.leaderboard({ circuitId: CIRCUIT_REGISTRY[2].id, laps: 1 });
    expect(lb.offline).toBe(false);
    expect(lb.entries[0]).toMatchObject({ isYou: true, timeMs: run.finishMs });
    const g = await c.ghost(sub.entryId);
    expect(g.run.tape).toBe(run.tape);
    await expect(c.ghost(9999)).rejects.toMatchObject({ status: 404, code: 'GHOST_NOT_FOUND' });
    await expect(c.ghost(0)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});
