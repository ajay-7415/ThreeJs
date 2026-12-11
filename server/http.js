/**
 * CYBERDRIVE 2099 — Tiny HTTP layer on node:http.
 *
 * - Routes with :params, 404 for unknown paths, 405 for known paths with the wrong method
 * - JSON only: request bodies must be application/json and are size-limited;
 *   every response is JSON with no-store and nosniff headers
 * - CORS only for localhost origins; requests from any other Origin are refused
 */

/** Hosts a browser Origin may use (any port, http or https). */
const LOCAL_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/;

export class HttpError extends Error {
  /**
   * @param {number} status
   * @param {string} code
   * @param {string} message
   * @param {{ reasons?: string[], headers?: Record<string, string> }} [extra]
   */
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.reasons = extra.reasons || [];
    this.headers = extra.headers || {};
  }
}

/** @param {string|undefined} origin */
export function isLocalOrigin(origin) {
  return typeof origin === 'string' && LOCAL_ORIGIN_RE.test(origin);
}

/**
 * @typedef {Object} RequestContext
 * @property {import('node:http').IncomingMessage} req
 * @property {URL} url
 * @property {Record<string, string>} params
 * @property {Record<string, string>} query
 * @property {string} ip     for rate limiting only, never stored
 * @property {() => Promise<any>} json   parsed, size-limited body
 */

/** @typedef {(ctx: RequestContext) => Promise<{ status?: number, body: any, headers?: Record<string, string> }>|{ status?: number, body: any, headers?: Record<string, string> }} Handler */

export class Router {
  constructor() {
    /** @type {Array<{ method: string, parts: string[], handler: Handler }>} */
    this.routes = [];
  }

  /**
   * @param {'GET'|'POST'} method
   * @param {string} path  e.g. /api/v1/ghosts/:entryId
   * @param {Handler} handler
   */
  add(method, path, handler) {
    this.routes.push({ method, parts: path.split('/').filter(Boolean), handler });
    return this;
  }

  /**
   * @param {string} method
   * @param {string} pathname
   * @returns {{ handler: Handler, params: Record<string, string> } | { handler: null, pathKnown: boolean }}
   */
  match(method, pathname) {
    const parts = pathname.split('/').filter(Boolean);
    let pathKnown = false;
    for (const r of this.routes) {
      if (r.parts.length !== parts.length) continue;
      /** @type {Record<string, string>} */
      const params = {};
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        const p = r.parts[i];
        if (p.startsWith(':')) {
          try {
            params[p.slice(1)] = decodeURIComponent(parts[i]);
          } catch {
            ok = false;
            break;
          }
        } else if (p !== parts[i]) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      pathKnown = true;
      if (r.method === method) return { handler: r.handler, params };
    }
    return { handler: null, pathKnown };
  }
}

/**
 * Read and parse a JSON body, enforcing the content type and a byte limit.
 * @param {import('node:http').IncomingMessage} req
 * @param {number} maxBytes
 */
export async function readJsonBody(req, maxBytes) {
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'send application/json');
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > maxBytes) throw new HttpError(413, 'BODY_TOO_LARGE', `body over ${maxBytes} bytes`);
  /** @type {Buffer[]} */
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, 'BODY_TOO_LARGE', `body over ${maxBytes} bytes`);
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'BAD_JSON', 'body is not valid JSON');
  }
}

/**
 * @param {import('node:http').ServerResponse} res
 * @param {number} status
 * @param {any} body
 * @param {Record<string, string>} [headers]
 */
export function sendJson(res, status, body, headers = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers
  });
  res.end(text);
}

/**
 * Build the node:http request listener.
 * @param {Router} router
 * @param {{ maxBodyBytes: number, errorBody: (code: string, message: string, reasons?: string[]) => any, log?: (msg: string) => void }} opts
 */
export function createHandler(router, opts) {
  const log = opts.log || (() => {});
  return async (/** @type {import('node:http').IncomingMessage} */ req, /** @type {import('node:http').ServerResponse} */ res) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    /** @type {Record<string, string>} */
    const cors = {};
    if (origin !== undefined) {
      if (!isLocalOrigin(origin)) {
        sendJson(res, 403, opts.errorBody('ORIGIN_NOT_ALLOWED', 'this server only accepts localhost origins'));
        req.resume();
        return;
      }
      cors['Access-Control-Allow-Origin'] = origin;
      cors.Vary = 'Origin';
    }
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          ...cors,
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Max-Age': '600'
        });
        res.end();
        return;
      }
      const url = new URL(req.url || '/', 'http://localhost');
      const found = router.match(req.method || 'GET', url.pathname);
      if (!found.handler) {
        throw found.pathKnown
          ? new HttpError(405, 'METHOD_NOT_ALLOWED', `${req.method} is not supported here`)
          : new HttpError(404, 'NOT_FOUND', 'no such endpoint');
      }
      /** @type {Record<string, string>} */
      const query = {};
      for (const [k, v] of url.searchParams) if (!(k in query)) query[k] = v.slice(0, 200);
      const ctx = {
        req,
        url,
        params: found.params,
        query,
        ip: req.socket.remoteAddress || 'unknown',
        json: () => readJsonBody(req, opts.maxBodyBytes)
      };
      const out = await found.handler(ctx);
      sendJson(res, out.status || 200, out.body, { ...cors, ...(out.headers || {}) });
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.status, opts.errorBody(err.code, err.message, err.reasons), { ...cors, ...err.headers });
      } else {
        log(`[server] unexpected error: ${err instanceof Error ? err.stack : String(err)}`);
        sendJson(res, 500, opts.errorBody('INTERNAL', 'unexpected server error'), cors);
      }
      if (!req.readableEnded) req.resume();
    }
  };
}
