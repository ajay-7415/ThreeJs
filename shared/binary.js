// @ts-check
/**
 * CYBERDRIVE 2099 — Binary helpers shared by every compact format (input tapes,
 * ghosts, share codes, network snapshots). Runs unchanged in browsers and Node 20+.
 *
 * - ByteWriter / ByteReader: growable little-endian buffer with LEB128 varints,
 *   zig-zag signed varints, fixed-width ints/floats and length-prefixed UTF-8.
 * - crc32: IEEE 802.3 checksum for corruption detection (not security).
 * - base64url encode/decode without padding, safe in URLs and chat messages.
 *
 * Readers never throw on hostile input in a way that can hang: every read is
 * bounds-checked and raises a BinaryFormatError the caller can turn into a message.
 */

export class BinaryFormatError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'BinaryFormatError';
  }
}

const _textEncoder = new TextEncoder();
const _textDecoder = new TextDecoder('utf-8', { fatal: true });

export class ByteWriter {
  /** @param {number} [initialCapacity] */
  constructor(initialCapacity = 256) {
    this.buf = new Uint8Array(Math.max(16, initialCapacity));
    this.view = new DataView(this.buf.buffer);
    this.length = 0;
  }

  /** @param {number} extra */
  _ensure(extra) {
    if (this.length + extra <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.length + extra) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  /** @param {number} v 0..255 */
  u8(v) {
    this._ensure(1);
    this.buf[this.length++] = v & 0xff;
    return this;
  }

  /** @param {number} v -128..127 */
  i8(v) {
    this._ensure(1);
    this.view.setInt8(this.length, v);
    this.length += 1;
    return this;
  }

  /** @param {number} v */
  u16(v) {
    this._ensure(2);
    this.view.setUint16(this.length, v, true);
    this.length += 2;
    return this;
  }

  /** @param {number} v */
  u32(v) {
    this._ensure(4);
    this.view.setUint32(this.length, v >>> 0, true);
    this.length += 4;
    return this;
  }

  /** @param {number} v */
  f32(v) {
    this._ensure(4);
    this.view.setFloat32(this.length, v, true);
    this.length += 4;
    return this;
  }

  /** @param {number} v */
  f64(v) {
    this._ensure(8);
    this.view.setFloat64(this.length, v, true);
    this.length += 8;
    return this;
  }

  /**
   * Unsigned LEB128 varint (safe up to 2^53).
   * @param {number} v
   */
  varuint(v) {
    if (!Number.isSafeInteger(v) || v < 0) throw new RangeError(`varuint out of range: ${v}`);
    while (v >= 0x80) {
      this.u8((v % 0x80) | 0x80);
      v = Math.floor(v / 0x80);
    }
    return this.u8(v);
  }

  /**
   * Zig-zag signed varint.
   * @param {number} v
   */
  varint(v) {
    if (!Number.isSafeInteger(v)) throw new RangeError(`varint out of range: ${v}`);
    return this.varuint(v >= 0 ? v * 2 : -v * 2 - 1);
  }

  /** @param {Uint8Array} bytes */
  bytes(bytes) {
    this._ensure(bytes.length);
    this.buf.set(bytes, this.length);
    this.length += bytes.length;
    return this;
  }

  /** Length-prefixed UTF-8 string. @param {string} s */
  string(s) {
    const enc = _textEncoder.encode(s);
    this.varuint(enc.length);
    return this.bytes(enc);
  }

  /** @returns {Uint8Array} a copy of the written bytes */
  finish() {
    return this.buf.slice(0, this.length);
  }
}

export class ByteReader {
  /** @param {Uint8Array} bytes */
  constructor(bytes) {
    this.buf = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.offset = 0;
  }

  get remaining() {
    return this.buf.length - this.offset;
  }

  /** @param {number} n */
  _need(n) {
    if (this.offset + n > this.buf.length) {
      throw new BinaryFormatError(`truncated data: need ${n} byte(s) at offset ${this.offset}`);
    }
  }

  u8() {
    this._need(1);
    return this.buf[this.offset++];
  }

  i8() {
    this._need(1);
    const v = this.view.getInt8(this.offset);
    this.offset += 1;
    return v;
  }

  u16() {
    this._need(2);
    const v = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return v;
  }

  u32() {
    this._need(4);
    const v = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return v;
  }

  f32() {
    this._need(4);
    const v = this.view.getFloat32(this.offset, true);
    this.offset += 4;
    return v;
  }

  f64() {
    this._need(8);
    const v = this.view.getFloat64(this.offset, true);
    this.offset += 8;
    return v;
  }

  varuint() {
    let result = 0;
    let mul = 1;
    for (let i = 0; i < 8; i++) {
      const b = this.u8();
      result += (b & 0x7f) * mul;
      if ((b & 0x80) === 0) {
        if (!Number.isSafeInteger(result)) break;
        return result;
      }
      mul *= 0x80;
    }
    throw new BinaryFormatError(`malformed varint at offset ${this.offset}`);
  }

  varint() {
    const z = this.varuint();
    return z % 2 === 0 ? z / 2 : -(z + 1) / 2;
  }

  /** @param {number} n */
  bytes(n) {
    if (!Number.isInteger(n) || n < 0) throw new BinaryFormatError(`bad byte length ${n}`);
    this._need(n);
    const out = this.buf.subarray(this.offset, this.offset + n);
    this.offset += n;
    return out;
  }

  /** @param {number} [maxBytes] */
  string(maxBytes = 4096) {
    const n = this.varuint();
    if (n > maxBytes) throw new BinaryFormatError(`string too long (${n} > ${maxBytes})`);
    try {
      return _textDecoder.decode(this.bytes(n));
    } catch (err) {
      if (err instanceof BinaryFormatError) throw err;
      throw new BinaryFormatError('invalid UTF-8 string');
    }
  }
}

// ---------------------------------------------------------------------------
// CRC32 (IEEE)
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/**
 * @param {Uint8Array} bytes
 * @param {number} [start]
 * @param {number} [end]
 * @returns {number} unsigned 32-bit checksum
 */
export function crc32(bytes, start = 0, end = bytes.length) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------------------
// base64url (RFC 4648 §5, no padding)
// ---------------------------------------------------------------------------
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_LOOKUP = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
  return t;
})();

/** @param {Uint8Array} bytes @returns {string} */
export function toBase64Url(bytes) {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = bytes[i] << 16;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
  } else if (rest === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63];
  }
  return out;
}

/** @param {string} text @returns {Uint8Array} */
export function fromBase64Url(text) {
  const clean = text.replace(/[\s=]/g, '');
  if (clean.length % 4 === 1) throw new BinaryFormatError('invalid base64url length');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    const v = code < 128 ? B64_LOOKUP[code] : -1;
    if (v < 0) throw new BinaryFormatError(`invalid base64url character at ${i}`);
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return out.subarray(0, o);
}

/**
 * Wrap a payload as: magic(4) | version(u8) | payload | crc32(u32 over everything before it).
 * @param {string} magic        exactly 4 ASCII characters
 * @param {number} version
 * @param {Uint8Array} payload
 * @returns {Uint8Array}
 */
export function frame(magic, version, payload) {
  if (magic.length !== 4) throw new RangeError('magic must be 4 characters');
  const w = new ByteWriter(payload.length + 9);
  for (let i = 0; i < 4; i++) w.u8(magic.charCodeAt(i));
  w.u8(version);
  w.bytes(payload);
  const body = w.finish();
  const out = new Uint8Array(body.length + 4);
  out.set(body);
  new DataView(out.buffer).setUint32(body.length, crc32(body), true);
  return out;
}

/**
 * Verify and strip a frame written by `frame`.
 * @param {string} magic
 * @param {Uint8Array} bytes
 * @returns {{ version: number, payload: Uint8Array }}
 */
export function unframe(magic, bytes) {
  if (bytes.length < 9) throw new BinaryFormatError('data too short');
  for (let i = 0; i < 4; i++) {
    if (bytes[i] !== magic.charCodeAt(i)) throw new BinaryFormatError(`not a ${magic} record`);
  }
  const bodyLen = bytes.length - 4;
  const stored = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(bodyLen, true);
  if (crc32(bytes, 0, bodyLen) !== stored) throw new BinaryFormatError('checksum mismatch (corrupted data)');
  return { version: bytes[4], payload: bytes.subarray(5, bodyLen) };
}
