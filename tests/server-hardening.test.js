/**
 * Leaderboard server under hostile or broken clients: oversize streamed bodies, malformed
 * request targets, rebound hosts, dropped uploads, clock changes and a port in use.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { request } from 'node:http';
import { connect } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../server/index.js';
import { RateLimiter } from '../server/rateLimit.js';
import { containsProfanity, sanitizeDisplayName } from '../server/identity.js';
import { isDirectHost } from '../server/http.js';
import { LIMITS } from '../shared/protocol.js';

let srv;
/** @type {string[]} */
let logs;

beforeEach(async () => {
  logs = [];
  srv = await startServer({ port: 0, dbPath: ':memory:', log: (m) => logs.push(m) });
});
afterEach(() => srv.close());

/** Raw HTTP so the test controls the request line, Host header and chunking. */
function send({ method = 'GET', path = '/api/v1/health', headers = {}, chunks = [] }) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: srv.port, method, path, headers }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
    });
    req.on('error', reject);
    for (const c of chunks) req.write(c);
    req.end();
  });
}

describe('hostile requests', () => {
  it('answers 413 to a streamed body with no declared length', async () => {
    const chunk = Buffer.alloc(64 * 1024, 'x');
    const chunks = Array.from({ length: Math.ceil(LIMITS.BODY_MAX_BYTES / chunk.length) + 2 }, () => chunk);
    const res = await send({ method: 'POST', path: '/api/v1/runs', headers: { 'Content-Type': 'application/json' }, chunks });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('BODY_TOO_LARGE');
  });

  it('answers 400 to a malformed request target without logging a server fault', async () => {
    const res = await send({ path: '//' });
    expect(res.status).toBe(400);
    expect(logs).toEqual([]);
  });

  it('refuses a rebound domain name but accepts localhost and IP hosts', async () => {
    const evil = await send({ headers: { Host: 'evil.example:8787' } });
    expect(evil.status).toBe(403);
    expect(evil.body.error.code).toBe('HOST_NOT_ALLOWED');
    expect((await send({ headers: { Host: 'localhost:8787' } })).status).toBe(200);

    for (const ok of ['127.0.0.1', '192.168.1.20:8787', '[::1]:8787', 'LOCALHOST', undefined]) expect(isDirectHost(ok), String(ok)).toBe(true);
    for (const bad of ['localhost.evil.example', '127.0.0.1.evil.example', 'evil.example', '']) expect(isDirectHost(bad), bad).toBe(false);
  });

  it('does not report a dropped upload as a server fault', async () => {
    const received = new Promise((resolve) => srv.server.once('request', (req) => req.once('close', resolve)));
    const socket = connect(srv.port, '127.0.0.1');
    socket.on('error', () => {});
    socket.write('POST /api/v1/runs HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"v":');
    await new Promise((resolve) => srv.server.once('request', resolve));
    socket.destroy();
    await received;
    await new Promise((resolve) => setImmediate(resolve));
    expect(logs).toEqual([]);
    expect((await send({})).status).toBe(200);
  });
});

describe('operational edges', () => {
  it('a wall clock that steps back does not lock clients out', () => {
    let t = 3_600_000;
    const rl = new RateLimiter({ capacity: 5, refillPerSec: 1, now: () => t });
    expect(rl.take('a').ok).toBe(true);
    t = 0; // an hour earlier
    expect(rl.take('a')).toMatchObject({ ok: true, remaining: 3 });
  });

  it('releases the database file when the port is taken', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cyberdrive-db-'));
    await expect(startServer({ port: srv.port, dbPath: join(dir, 'board.db') })).rejects.toThrow(/EADDRINUSE/);
    // Windows refuses to delete an open file; elsewhere SQLite leaves its WAL files behind.
    rmSync(dir, { recursive: true });
  });

  it('allows names that only resemble a slur once repeats are folded', () => {
    for (const fine of ['NIGHT RIDER', 'KNIGHT', 'MIDNIGHT', 'NIGEL']) expect(sanitizeDisplayName(fine).ok, fine).toBe(true);
    for (const bad of ['NIGGXX', 'n.1.g.g', 'NIIGGG']) expect(containsProfanity(bad), bad).toBe(true);
  });
});
