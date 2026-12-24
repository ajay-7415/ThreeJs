// @ts-check
/**
 * CYBERDRIVE 2099 — Custom Track Share Codec
 * GEMINI.md §2 Standard: versioned, checksummed, validated. Never trust decoded data.
 *
 * Wire format (version 1), then base64url (no padding):
 *
 *   [0..1]  magic 'C','D'
 *   [2]     format version (u8)
 *   [3]     flags (bit0: body is deflated)
 *   [4..n-4] body (deflated when flag bit0 is set)
 *   [n-4..n] CRC32 (u32 little-endian) of bytes [0..n-4]
 *
 * Body (uncompressed):
 *   name, author        : u8 byteLength + UTF-8
 *   paletteId, weatherId: u8, u8 (weatherId indexes WEATHER_IDS)
 *   trackFlags          : u8 (bit0 closed, bit1 has per-point bank)
 *   bankGain            : u8 (x100)
 *   pointCount          : varint
 *   points              : x, y, z as zigzag varint deltas from the previous point (cm);
 *                         then, if bit1, bank per point as zigzag varint (mrad)
 *   featureCount        : varint
 *   feature             : type u8, startS varint (dm), length varint (dm), params, label (u8 len + UTF-8)
 *                         ramp: height u8 (dm), mega u8 | split: upperY u8 (dm) | pit: side u8 (0 = -1, 1 = +1)
 *                         ice: grip u8 (x100) | boost: strength u8 (x100) | tunnel, gap: none
 *
 * All decoded values pass through sanitizeTrackDef, so a decoded track always satisfies the schema.
 * Pure logic: no DOM, no Three.js. CompressionStream is used when present.
 */

import {
  TRACK_FORMAT_VERSION,
  TRACK_JSON_FORMAT,
  FEATURE_TYPES,
  WEATHER_IDS,
  QUANT,
  sanitizeTrackDef,
  fail
} from './trackSchema.js';

/** @typedef {import('./trackSchema.js').TrackDef} TrackDef */
/** @typedef {import('./trackSchema.js').TrackError} TrackError */
/**
 * @template T
 * @typedef {import('./trackSchema.js').Result<T>} Result
 */

/**
 * @typedef {object} CompressionAdapter
 * @property {(bytes: Uint8Array) => Promise<Uint8Array>} compress
 * @property {(bytes: Uint8Array, maxBytes: number) => Promise<Uint8Array>} decompress
 */

export const CODEC_ERRORS = Object.freeze({
  BAD_INPUT: 'BAD_INPUT',
  TOO_LARGE: 'TOO_LARGE',
  BAD_ENCODING: 'BAD_ENCODING',
  TRUNCATED: 'TRUNCATED',
  BAD_MAGIC: 'BAD_MAGIC',
  BAD_CHECKSUM: 'BAD_CHECKSUM',
  BAD_VERSION: 'BAD_VERSION',
  BAD_COMPRESSION: 'BAD_COMPRESSION',
  UNSUPPORTED_COMPRESSION: 'UNSUPPORTED_COMPRESSION',
  MALFORMED: 'MALFORMED',
  OUT_OF_RANGE: 'OUT_OF_RANGE',
  BAD_JSON: 'BAD_JSON',
  BAD_FORMAT: 'BAD_FORMAT'
});

const MAGIC_0 = 0x43; // 'C'
const MAGIC_1 = 0x44; // 'D'
const FLAG_DEFLATE = 1;
const HEADER_BYTES = 4;
const CRC_BYTES = 4;
/** Longest share string accepted (guards decode work on pasted junk). */
export const MAX_ENCODED_CHARS = 65536;
/** Longest decompressed body accepted (guards against decompression bombs). */
export const MAX_BODY_BYTES = 262144;
/** Longest JSON text accepted by importTrackJson. */
export const MAX_JSON_CHARS = 524288;

// ---------------------------------------------------------------------------
// CRC32 (IEEE 802.3), table built once
// ---------------------------------------------------------------------------
/** @type {Uint32Array | null} */
let _crcTable = null;

/** @param {Uint8Array} bytes @param {number} [end] */
export function crc32(bytes, end = bytes.length) {
  if (!_crcTable) {
    _crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      _crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < end; i++) crc = _crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------------------
// base64url (strict, no padding)
// ---------------------------------------------------------------------------
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < B64.length; i++) B64_LOOKUP[B64.charCodeAt(i)] = i;

/** @param {Uint8Array} bytes */
export function toBase64Url(bytes) {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const v = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64[(v >> 18) & 63] + B64[(v >> 12) & 63] + B64[(v >> 6) & 63] + B64[v & 63];
  }
  const rem = bytes.length - i;
  if (rem === 1) {
    const v = bytes[i] << 16;
    out += B64[(v >> 18) & 63] + B64[(v >> 12) & 63];
  } else if (rem === 2) {
    const v = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += B64[(v >> 18) & 63] + B64[(v >> 12) & 63] + B64[(v >> 6) & 63];
  }
  return out;
}

/**
 * @param {string} text
 * @returns {Uint8Array | null} null when the text is not valid base64url
 */
export function fromBase64Url(text) {
  if (text.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const v = c < 128 ? B64_LOOKUP[c] : -1;
    if (v < 0) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
    acc &= 0xff;
  }
  // Leftover bits must be zero for a canonical encoding.
  if (bits > 0 && (acc & ((1 << bits) - 1)) !== 0) return null;
  return out.subarray(0, o);
}

// ---------------------------------------------------------------------------
// Byte writer / reader
// ---------------------------------------------------------------------------
class ByteWriter {
  constructor() {
    this.buf = new Uint8Array(256);
    this.len = 0;
  }

  /** @param {number} n */
  _ensure(n) {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  /** @param {number} v */
  u8(v) {
    this._ensure(1);
    this.buf[this.len++] = v & 0xff;
  }

  /** Unsigned LEB128; arithmetic (not bit ops) so values above 2^31 stay correct. @param {number} v */
  varint(v) {
    let n = v;
    while (n >= 0x80) {
      this.u8((n % 0x80) | 0x80);
      n = Math.floor(n / 0x80);
    }
    this.u8(n);
  }

  /** @param {number} v */
  zigzag(v) {
    this.varint(v >= 0 ? v * 2 : -v * 2 - 1);
  }

  /** @param {Uint8Array} bytes */
  bytes(bytes) {
    this._ensure(bytes.length);
    this.buf.set(bytes, this.len);
    this.len += bytes.length;
  }

  /** @param {string} s */
  str(s) {
    const b = new TextEncoder().encode(s);
    if (b.length > 255) throw new RangeError('string too long for u8 length prefix');
    this.u8(b.length);
    this.bytes(b);
  }

  result() {
    return this.buf.slice(0, this.len);
  }
}

class TruncatedError extends Error {}
class MalformedError extends Error {}

class ByteReader {
  /** @param {Uint8Array} buf */
  constructor(buf) {
    this.buf = buf;
    this.pos = 0;
    this.decoder = new TextDecoder('utf-8', { fatal: true });
  }

  u8() {
    if (this.pos >= this.buf.length) throw new TruncatedError('unexpected end of data');
    return this.buf[this.pos++];
  }

  varint() {
    let result = 0;
    let mul = 1;
    for (let i = 0; i < 8; i++) {
      const b = this.u8();
      result += (b & 0x7f) * mul;
      if ((b & 0x80) === 0) return result;
      mul *= 0x80;
    }
    throw new MalformedError('varint too long');
  }

  zigzag() {
    const v = this.varint();
    return v % 2 === 0 ? v / 2 : -(v + 1) / 2;
  }

  str() {
    const len = this.u8();
    if (this.pos + len > this.buf.length) throw new TruncatedError('string runs past end of data');
    const slice = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    try {
      return this.decoder.decode(slice);
    } catch {
      throw new MalformedError('string is not valid UTF-8');
    }
  }
}

// ---------------------------------------------------------------------------
// Compression (CompressionStream when available)
// ---------------------------------------------------------------------------

/**
 * @param {ReadableStream<Uint8Array>} readable
 * @param {number} maxBytes
 */
async function readAll(readable, maxBytes) {
  const reader = readable.getReader();
  /** @type {Uint8Array[]} */
  const chunks = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new RangeError('decompressed data exceeds limit');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/**
 * @param {TransformStream<Uint8Array, Uint8Array>} stream
 * @param {Uint8Array} bytes
 * @param {number} maxBytes
 */
async function pipeBytes(stream, bytes, maxBytes) {
  const writer = stream.writable.getWriter();
  // Errors surface through the readable side; swallow here to avoid unhandled rejections.
  writer.write(bytes).catch(() => {});
  writer.close().catch(() => {});
  return readAll(stream.readable, maxBytes);
}

/**
 * The platform's deflate adapter, or null when CompressionStream is unavailable.
 * @returns {CompressionAdapter | null}
 */
export function getDefaultCompression() {
  const g = /** @type {any} */ (globalThis);
  if (typeof g.CompressionStream !== 'function' || typeof g.DecompressionStream !== 'function') return null;
  return {
    compress: (bytes) => pipeBytes(new g.CompressionStream('deflate'), bytes, Infinity),
    decompress: (bytes, maxBytes) => pipeBytes(new g.DecompressionStream('deflate'), bytes, maxBytes)
  };
}

// ---------------------------------------------------------------------------
// Body serialization
// ---------------------------------------------------------------------------

/** @param {TrackDef} def */
function writeBody(def) {
  const w = new ByteWriter();
  w.str(def.name);
  w.str(def.author);
  w.u8(def.paletteId);
  w.u8(WEATHER_IDS.indexOf(def.weather));
  const hasBank = def.controlPoints.some((p) => p.bank !== 0);
  w.u8((def.closed ? 1 : 0) | (hasBank ? 2 : 0));
  w.u8(Math.round(def.bankGain * QUANT.BANK_GAIN));

  const pts = def.controlPoints;
  w.varint(pts.length);
  let px = 0;
  let py = 0;
  let pz = 0;
  for (const p of pts) {
    const x = Math.round(p.x * QUANT.POS);
    const y = Math.round(p.y * QUANT.POS);
    const z = Math.round(p.z * QUANT.POS);
    w.zigzag(x - px);
    w.zigzag(y - py);
    w.zigzag(z - pz);
    px = x;
    py = y;
    pz = z;
  }
  if (hasBank) {
    for (const p of pts) w.zigzag(Math.round(p.bank * QUANT.BANK));
  }

  w.varint(def.featureZones.length);
  for (const f of def.featureZones) {
    w.u8(FEATURE_TYPES.indexOf(f.type));
    const start = Math.round(f.startS * QUANT.S);
    w.varint(start);
    w.varint(Math.round(f.endS * QUANT.S) - start);
    switch (f.type) {
      case 'ramp':
        w.u8(Math.round(/** @type {number} */ (f.height) * QUANT.HEIGHT));
        w.u8(f.mega ? 1 : 0);
        break;
      case 'split':
        w.u8(Math.round(/** @type {number} */ (f.upperY) * QUANT.HEIGHT));
        break;
      case 'pit':
        w.u8(f.side === -1 ? 0 : 1);
        break;
      case 'ice':
        w.u8(Math.round(/** @type {number} */ (f.grip) * QUANT.UNIT));
        break;
      case 'boost':
        w.u8(Math.round(/** @type {number} */ (f.strength) * QUANT.UNIT));
        break;
      default:
        break;
    }
    w.str(f.label || '');
  }
  return w.result();
}

/**
 * Parse the body into an untrusted plain object (ranges checked afterwards by sanitizeTrackDef).
 * @param {Uint8Array} body
 */
function readBody(body) {
  const r = new ByteReader(body);
  const name = r.str();
  const author = r.str();
  const paletteId = r.u8();
  const weatherIdx = r.u8();
  if (weatherIdx >= WEATHER_IDS.length) throw new RangeError(`weather id ${weatherIdx} is unknown`);
  const trackFlags = r.u8();
  if (trackFlags & ~3) throw new MalformedError('unknown track flag bits');
  const bankGain = r.u8() / QUANT.BANK_GAIN;

  const count = r.varint();
  // Cheap bound before allocating: every point needs at least 3 bytes.
  if (count * 3 > body.length) throw new TruncatedError('point count exceeds data');
  /** @type {{x: number, y: number, z: number, bank: number}[]} */
  const controlPoints = [];
  let px = 0;
  let py = 0;
  let pz = 0;
  for (let i = 0; i < count; i++) {
    px += r.zigzag();
    py += r.zigzag();
    pz += r.zigzag();
    controlPoints.push({ x: px / QUANT.POS + 0, y: py / QUANT.POS + 0, z: pz / QUANT.POS + 0, bank: 0 });
  }
  if (trackFlags & 2) {
    for (let i = 0; i < count; i++) controlPoints[i].bank = r.zigzag() / QUANT.BANK + 0;
  }

  const zoneCount = r.varint();
  if (zoneCount * 4 > body.length) throw new TruncatedError('feature count exceeds data');
  /** @type {Record<string, unknown>[]} */
  const featureZones = [];
  for (let i = 0; i < zoneCount; i++) {
    const typeId = r.u8();
    if (typeId >= FEATURE_TYPES.length) throw new RangeError(`feature type id ${typeId} is unknown`);
    const type = FEATURE_TYPES[typeId];
    const start = r.varint();
    const len = r.varint();
    /** @type {Record<string, unknown>} */
    const zone = { type, startS: start / QUANT.S, endS: (start + len) / QUANT.S };
    if (type === 'ramp') {
      zone.height = r.u8() / QUANT.HEIGHT;
      const mega = r.u8();
      if (mega > 1) throw new RangeError('ramp mega flag must be 0 or 1');
      zone.mega = mega === 1;
    } else if (type === 'split') {
      zone.upperY = r.u8() / QUANT.HEIGHT;
    } else if (type === 'pit') {
      const side = r.u8();
      if (side > 1) throw new RangeError('pit side must be 0 or 1');
      zone.side = side === 0 ? -1 : 1;
    } else if (type === 'ice') {
      zone.grip = r.u8() / QUANT.UNIT;
    } else if (type === 'boost') {
      zone.strength = r.u8() / QUANT.UNIT;
    }
    const label = r.str();
    if (label) zone.label = label;
    featureZones.push(zone);
  }
  if (r.pos !== body.length) throw new MalformedError(`${body.length - r.pos} unexpected trailing bytes`);

  return {
    version: TRACK_FORMAT_VERSION,
    name,
    author,
    closed: (trackFlags & 1) === 1,
    paletteId,
    weather: WEATHER_IDS[weatherIdx],
    bankGain,
    controlPoints,
    featureZones
  };
}

/**
 * Map a sanitize failure to the codec's error vocabulary: range/type problems are OUT_OF_RANGE.
 * @param {TrackError} e
 * @returns {{ok: false, error: TrackError}}
 */
function asRangeError(e) {
  const code = e.code === 'BAD_VERSION' ? CODEC_ERRORS.BAD_VERSION : CODEC_ERRORS.OUT_OF_RANGE;
  return fail(code, e.message, e.path);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Encode a track as a share string. The track is sanitized (and quantized) first.
 * @param {unknown} track
 * @param {{compression?: CompressionAdapter | null}} [options] Pass compression: null to force raw.
 * @returns {Promise<Result<string>>}
 */
export async function encodeTrack(track, options = {}) {
  const clean = sanitizeTrackDef(track);
  if (!clean.ok) return asRangeError(clean.error);

  let body;
  try {
    body = writeBody(clean.value);
  } catch (e) {
    return fail(CODEC_ERRORS.OUT_OF_RANGE, `track cannot be encoded: ${/** @type {Error} */ (e).message}`);
  }

  const compression = options.compression === undefined ? getDefaultCompression() : options.compression;
  let flags = 0;
  if (compression) {
    try {
      const deflated = await compression.compress(body);
      if (deflated.length < body.length) {
        body = deflated;
        flags |= FLAG_DEFLATE;
      }
    } catch {
      // Fall back to the raw body: compression is an optimization, never a requirement.
    }
  }

  const total = HEADER_BYTES + body.length + CRC_BYTES;
  const out = new Uint8Array(total);
  out[0] = MAGIC_0;
  out[1] = MAGIC_1;
  out[2] = TRACK_FORMAT_VERSION;
  out[3] = flags;
  out.set(body, HEADER_BYTES);
  const crc = crc32(out, total - CRC_BYTES);
  out[total - 4] = crc & 0xff;
  out[total - 3] = (crc >>> 8) & 0xff;
  out[total - 2] = (crc >>> 16) & 0xff;
  out[total - 1] = (crc >>> 24) & 0xff;
  const text = toBase64Url(out);
  if (text.length > MAX_ENCODED_CHARS) {
    return fail(CODEC_ERRORS.TOO_LARGE, `encoded track is ${text.length} characters (limit ${MAX_ENCODED_CHARS})`);
  }
  return { ok: true, value: text };
}

/**
 * Decode a share string. Never throws; every failure is a typed error.
 * @param {unknown} text
 * @param {{compression?: CompressionAdapter | null}} [options]
 * @returns {Promise<Result<TrackDef>>}
 */
export async function decodeTrack(text, options = {}) {
  if (typeof text !== 'string') return fail(CODEC_ERRORS.BAD_INPUT, 'track code must be a string');
  const trimmed = text.trim();
  if (trimmed.length === 0) return fail(CODEC_ERRORS.BAD_INPUT, 'track code is empty');
  if (trimmed.length > MAX_ENCODED_CHARS) {
    return fail(CODEC_ERRORS.TOO_LARGE, `track code is longer than ${MAX_ENCODED_CHARS} characters`);
  }

  const bytes = fromBase64Url(trimmed);
  if (!bytes) return fail(CODEC_ERRORS.BAD_ENCODING, 'track code contains characters outside base64url');
  if (bytes.length < HEADER_BYTES + CRC_BYTES) {
    return fail(CODEC_ERRORS.TRUNCATED, `track code is too short (${bytes.length} bytes)`);
  }
  if (bytes[0] !== MAGIC_0 || bytes[1] !== MAGIC_1) {
    return fail(CODEC_ERRORS.BAD_MAGIC, 'not a CyberDrive track code');
  }

  const n = bytes.length;
  const stored = (bytes[n - 4] | (bytes[n - 3] << 8) | (bytes[n - 2] << 16) | (bytes[n - 1] << 24)) >>> 0;
  if (crc32(bytes, n - CRC_BYTES) !== stored) {
    return fail(CODEC_ERRORS.BAD_CHECKSUM, 'track code is corrupted or incomplete (checksum mismatch)');
  }

  const version = bytes[2];
  if (version === 0 || version > TRACK_FORMAT_VERSION) {
    return fail(CODEC_ERRORS.BAD_VERSION, `track format version ${version} is not supported (max ${TRACK_FORMAT_VERSION})`);
  }
  const flags = bytes[3];
  if (flags & ~FLAG_DEFLATE) return fail(CODEC_ERRORS.MALFORMED, `unknown header flags 0x${flags.toString(16)}`);

  let body = bytes.subarray(HEADER_BYTES, n - CRC_BYTES);
  if (flags & FLAG_DEFLATE) {
    const compression = options.compression === undefined ? getDefaultCompression() : options.compression;
    if (!compression) {
      return fail(CODEC_ERRORS.UNSUPPORTED_COMPRESSION, 'this track code is compressed and this browser cannot decompress it');
    }
    try {
      body = await compression.decompress(body, MAX_BODY_BYTES);
    } catch (e) {
      if (e instanceof RangeError) return fail(CODEC_ERRORS.TOO_LARGE, `decompressed track data exceeds ${MAX_BODY_BYTES} bytes`);
      return fail(CODEC_ERRORS.BAD_COMPRESSION, `compressed data is invalid: ${/** @type {Error} */ (e).message}`);
    }
  }
  if (body.length > MAX_BODY_BYTES) return fail(CODEC_ERRORS.TOO_LARGE, 'track data is too large');

  let raw;
  try {
    raw = readBody(body);
  } catch (e) {
    if (e instanceof TruncatedError) return fail(CODEC_ERRORS.TRUNCATED, `track data ends early: ${e.message}`);
    if (e instanceof RangeError) return fail(CODEC_ERRORS.OUT_OF_RANGE, e.message);
    return fail(CODEC_ERRORS.MALFORMED, `track data is malformed: ${/** @type {Error} */ (e).message}`);
  }

  const clean = sanitizeTrackDef(raw);
  if (!clean.ok) return asRangeError(clean.error);
  return clean;
}

/**
 * Export a track as pretty JSON (sanitized and quantized).
 * @param {unknown} track
 * @returns {Result<string>}
 */
export function exportTrackJson(track) {
  const clean = sanitizeTrackDef(track);
  if (!clean.ok) return asRangeError(clean.error);
  const { version, ...rest } = clean.value;
  return { ok: true, value: JSON.stringify({ format: TRACK_JSON_FORMAT, version, ...rest }, null, 2) };
}

/**
 * Import a track from JSON text. Never throws.
 * @param {unknown} text
 * @returns {Result<TrackDef>}
 */
export function importTrackJson(text) {
  if (typeof text !== 'string') return fail(CODEC_ERRORS.BAD_INPUT, 'JSON input must be a string');
  if (text.length > MAX_JSON_CHARS) return fail(CODEC_ERRORS.TOO_LARGE, `JSON is longer than ${MAX_JSON_CHARS} characters`);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return fail(CODEC_ERRORS.BAD_JSON, `invalid JSON: ${/** @type {Error} */ (e).message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return fail(CODEC_ERRORS.BAD_FORMAT, 'JSON must be an object');
  }
  if (parsed.format !== TRACK_JSON_FORMAT) {
    return fail(CODEC_ERRORS.BAD_FORMAT, `JSON "format" must be "${TRACK_JSON_FORMAT}"`);
  }
  if (typeof parsed.version !== 'number') {
    return fail(CODEC_ERRORS.BAD_VERSION, 'JSON "version" is missing');
  }
  const { format: _format, ...def } = parsed; // the format tag is checked above, not part of a TrackDef
  const clean = sanitizeTrackDef(def);
  if (!clean.ok) return asRangeError(clean.error);
  return clean;
}
