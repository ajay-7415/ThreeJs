// @ts-check
/**
 * CYBERDRIVE 2099 — Input tape: the player's inputs for every fixed simulation step.
 *
 * Together with the race setup (circuit, car, upgrades, seed) a tape fully
 * determines a deterministic run, so it is what gets uploaded for leaderboard
 * verification and what drives replays. Per step we store:
 *   steer  quantized to an int8 (-127..127)   — the client feeds the *quantized*
 *                                                value into physics, so the live
 *                                                run and any replay are identical
 *   flags  bit mask: boost | brake | pitchUp | pitchDown | jump | dodge
 *
 * Encoding: run-length (steer, flags, runLength) triples as varints inside a
 * CRC-checked frame. Holding a direction for 2 s costs ~3 bytes instead of 120.
 */

import { ByteWriter, ByteReader, BinaryFormatError, frame, unframe, toBase64Url, fromBase64Url } from './binary.js';

export const TAPE_MAGIC = 'CDTP';
export const TAPE_VERSION = 2; // 2: jump and dodge

export const InputFlag = Object.freeze({
  BOOST: 1,
  BRAKE: 2,
  PITCH_UP: 4,
  PITCH_DOWN: 8,
  JUMP: 16,
  DODGE: 32
});
const FLAG_MASK = 63;
/** Flags a tape of each version may hold. @type {Record<number, number>} */
const FLAG_MASK_BY_VERSION = { 1: 15, 2: FLAG_MASK };

/** Hard cap: 20 minutes at 60 Hz. Anything longer is rejected as hostile. */
export const MAX_TAPE_STEPS = 20 * 60 * 60;

/**
 * Quantize a steer axis (-1..1) to the int8 grid used on tape.
 * @param {number} steer
 * @returns {number} -127..127
 */
export function quantizeSteer(steer) {
  if (!Number.isFinite(steer)) return 0;
  return Math.max(-127, Math.min(127, Math.round(steer * 127)));
}

/** @param {number} q @returns {number} */
export function dequantizeSteer(q) {
  return q / 127;
}

/**
 * @param {{ boost?: boolean, brake?: boolean, pitchUp?: boolean, pitchDown?: boolean, jump?: boolean, dodge?: boolean }} a
 * @returns {number}
 */
export function packFlags(a) {
  return (a.boost ? InputFlag.BOOST : 0)
    | (a.brake ? InputFlag.BRAKE : 0)
    | (a.pitchUp ? InputFlag.PITCH_UP : 0)
    | (a.pitchDown ? InputFlag.PITCH_DOWN : 0)
    | (a.jump ? InputFlag.JUMP : 0)
    | (a.dodge ? InputFlag.DODGE : 0);
}

/**
 * Reusable decoded action for one step (no allocation while replaying).
 * @typedef {{ steer: number, boost: boolean, brake: boolean, pitchUp: boolean, pitchDown: boolean, jump: boolean, dodge: boolean }} StepInput
 */

/** @returns {StepInput} */
export function createStepInput() {
  return { steer: 0, boost: false, brake: false, pitchUp: false, pitchDown: false, jump: false, dodge: false };
}

/**
 * @param {number} steerQ
 * @param {number} flags
 * @param {StepInput} out
 * @returns {StepInput}
 */
export function unpackInto(steerQ, flags, out) {
  out.steer = dequantizeSteer(steerQ);
  out.boost = (flags & InputFlag.BOOST) !== 0;
  out.brake = (flags & InputFlag.BRAKE) !== 0;
  out.pitchUp = (flags & InputFlag.PITCH_UP) !== 0;
  out.pitchDown = (flags & InputFlag.PITCH_DOWN) !== 0;
  out.jump = (flags & InputFlag.JUMP) !== 0;
  out.dodge = (flags & InputFlag.DODGE) !== 0;
  return out;
}

export class InputTape {
  /** @param {number} [capacitySteps] */
  constructor(capacitySteps = 60 * 60 * 5) {
    this.steer = new Int8Array(capacitySteps);
    this.flags = new Uint8Array(capacitySteps);
    this.length = 0;
    this.overflowed = false;
  }

  clear() {
    this.length = 0;
    this.overflowed = false;
  }

  /**
   * Record one step. Returns the quantized steer the simulation must use, so the
   * live run matches any replay of this tape bit for bit. Allocation-free.
   * @param {number} steer
   * @param {number} flags   from packFlags
   * @returns {number} steer value (-1..1) after quantization
   */
  push(steer, flags) {
    const q = quantizeSteer(steer);
    if (this.length >= this.steer.length) {
      if (this.length >= MAX_TAPE_STEPS) {
        this.overflowed = true;
        return dequantizeSteer(q);
      }
      this._grow();
    }
    this.steer[this.length] = q;
    this.flags[this.length] = flags & FLAG_MASK;
    this.length++;
    return dequantizeSteer(q);
  }

  _grow() {
    const cap = Math.min(MAX_TAPE_STEPS, this.steer.length * 2);
    const s = new Int8Array(cap);
    const f = new Uint8Array(cap);
    s.set(this.steer);
    f.set(this.flags);
    this.steer = s;
    this.flags = f;
  }

  /**
   * Decode step `i` into `out` (allocation-free).
   * @param {number} i
   * @param {StepInput} out
   */
  read(i, out) {
    return unpackInto(this.steer[i], this.flags[i], out);
  }

  /** Number of (value, run) pairs — a quick complexity measure for anti-cheat heuristics. */
  countRuns() {
    let runs = 0;
    for (let i = 0; i < this.length; i++) {
      if (i === 0 || this.steer[i] !== this.steer[i - 1] || this.flags[i] !== this.flags[i - 1]) runs++;
    }
    return runs;
  }

  /** @returns {Uint8Array} framed, CRC-checked bytes */
  encode() {
    const w = new ByteWriter(64 + this.length);
    w.varuint(this.length);
    let i = 0;
    while (i < this.length) {
      const s = this.steer[i];
      const f = this.flags[i];
      let run = 1;
      while (i + run < this.length && this.steer[i + run] === s && this.flags[i + run] === f) run++;
      w.varint(s);
      w.u8(f);
      w.varuint(run);
      i += run;
    }
    return frame(TAPE_MAGIC, TAPE_VERSION, w.finish());
  }

  /** @returns {string} */
  toBase64Url() {
    return toBase64Url(this.encode());
  }

  /**
   * @param {Uint8Array} bytes
   * @returns {InputTape}
   * @throws {BinaryFormatError}
   */
  static decode(bytes) {
    const { version, payload } = unframe(TAPE_MAGIC, bytes);
    const flagMask = FLAG_MASK_BY_VERSION[version];
    if (!flagMask) throw new BinaryFormatError(`unsupported tape version ${version}`);
    const r = new ByteReader(payload);
    const total = r.varuint();
    if (total > MAX_TAPE_STEPS) throw new BinaryFormatError(`tape too long (${total} steps)`);
    const tape = new InputTape(Math.max(1, total));
    while (tape.length < total) {
      const s = r.varint();
      const f = r.u8();
      const run = r.varuint();
      if (s < -127 || s > 127) throw new BinaryFormatError(`steer out of range: ${s}`);
      if ((f & ~flagMask) !== 0) throw new BinaryFormatError(`unknown input flags: ${f}`);
      if (run < 1 || tape.length + run > total) throw new BinaryFormatError('run length exceeds tape length');
      tape.steer.fill(s, tape.length, tape.length + run);
      tape.flags.fill(f, tape.length, tape.length + run);
      tape.length += run;
    }
    if (r.remaining !== 0) throw new BinaryFormatError('trailing bytes after tape');
    return tape;
  }

  /** @param {string} text */
  static fromBase64Url(text) {
    return InputTape.decode(fromBase64Url(text));
  }
}
