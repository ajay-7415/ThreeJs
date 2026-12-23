/**
 * CYBERDRIVE 2099 — Local leaderboard server.
 *
 *   npm run server            (from the repo root; listens on 127.0.0.1:8787)
 *
 * Environment: PORT (8787), HOST (127.0.0.1), CYBERDRIVE_DB (server/data/leaderboard.db).
 * Local development only: no accounts, no external services, nothing personal stored.
 */

import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDatabase } from './db.js';
import { createApp } from './app.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PORT = 8787;
export const DEFAULT_DB_PATH = join(HERE, 'data', 'leaderboard.db');

/**
 * Start the server. Pass port 0 for an ephemeral port (tests).
 * @param {{ port?: number, host?: string, dbPath?: string, now?: () => number, log?: (msg: string) => void, limits?: any, verify?: any }} [opts]
 * @returns {Promise<{ server: import('node:http').Server, url: string, port: number, app: ReturnType<typeof createApp>, close: () => Promise<void> }>}
 */
export async function startServer(opts = {}) {
  const db = openDatabase(opts.dbPath || DEFAULT_DB_PATH);
  const app = createApp({ db, now: opts.now, log: opts.log, limits: opts.limits, verify: opts.verify });
  const server = createServer(app.handler);
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  const host = opts.host || '127.0.0.1';
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(opts.port ?? DEFAULT_PORT, host, () => resolve(undefined));
    });
  } catch (err) {
    db.close(); // port in use, bad host: do not keep the database file locked
    throw err;
  }
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  const url = `http://${host}:${address.port}`;
  /** @type {Promise<void>|null} */
  let closing = null;
  return {
    server,
    url,
    port: address.port,
    app,
    close: () => {
      closing ??= new Promise((resolve) => {
        server.close(() => {
          db.close();
          resolve();
        });
        server.closeAllConnections?.();
      });
      return closing;
    }
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const host = process.env.HOST || '127.0.0.1';
  const dbPath = process.env.CYBERDRIVE_DB || DEFAULT_DB_PATH;
  startServer({ port, host, dbPath, log: (m) => console.error(m) })
    .then(({ url, close }) => {
      console.log(`[cyberdrive] leaderboard server on ${url} (db: ${dbPath})`);
      const stop = () => close().then(() => process.exit(0));
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
    })
    .catch((err) => {
      console.error('[cyberdrive] could not start:', err.message);
      process.exit(1);
    });
}
