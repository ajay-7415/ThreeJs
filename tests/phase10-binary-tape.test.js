/**
 * Expansion Phase 3 — shared binary helpers and the input tape format.
 */

import { describe, it, expect } from 'vitest';
import {
  ByteWriter, ByteReader, BinaryFormatError, crc32, toBase64Url, fromBase64Url, frame, unframe
} from '../shared/binary.js';
import {
  InputTape, InputFlag, packFlags, quantizeSteer, dequantizeSteer, createStepInput, MAX_TAPE_STEPS, TAPE_VERSION
} from '../shared/inputTape.js';
import { SeededRNG } from '../src/core/rng.js';

describe('ByteWriter / ByteReader', () => {
  it('round-trips every primitive', () => {
    const w = new ByteWriter(4); // forces growth
    w.u8(255).i8(-128).u16(65535).u32(4294967295).f32(1.5).f64(-Math.PI)
      .varuint(0).varuint(127).varuint(128).varuint(2 ** 40)
      .varint(-1).varint(63).varint(-64).varint(-(2 ** 40))
      .string('NEO-TOKYO ✓');
    const r = new ByteReader(w.finish());
    expect([r.u8(), r.i8(), r.u16(), r.u32(), r.f32(), r.f64()]).toEqual([255, -128, 65535, 4294967295, 1.5, -Math.PI]);
    expect([r.varuint(), r.varuint(), r.varuint(), r.varuint()]).toEqual([0, 127, 128, 2 ** 40]);
    expect([r.varint(), r.varint(), r.varint(), r.varint()]).toEqual([-1, 63, -64, -(2 ** 40)]);
    expect(r.string()).toBe('NEO-TOKYO ✓');
    expect(r.remaining).toBe(0);
  });

  it('uses 1 byte for small varints', () => {
    expect(new ByteWriter().varuint(127).finish().length).toBe(1);
    expect(new ByteWriter().varint(-64).finish().length).toBe(1);
  });

  it('raises BinaryFormatError on truncation, bad varints and oversized strings', () => {
    expect(() => new ByteReader(new Uint8Array([1])).u32()).toThrow(BinaryFormatError);
    expect(() => new ByteReader(new Uint8Array(9).fill(0xff)).varuint()).toThrow(BinaryFormatError);
    const big = new ByteWriter().string('x'.repeat(100)).finish();
    expect(() => new ByteReader(big).string(10)).toThrow(/too long/);
    expect(() => new ByteReader(new Uint8Array([2, 0xc3, 0x28])).string()).toThrow(/UTF-8/);
  });

  it('rejects unsafe varints when writing', () => {
    expect(() => new ByteWriter().varuint(-1)).toThrow(RangeError);
    expect(() => new ByteWriter().varint(0.5)).toThrow(RangeError);
  });
});

describe('crc32 / base64url / frame', () => {
  it('matches the IEEE CRC32 check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('round-trips base64url for every length and matches Node', () => {
    const rng = new SeededRNG(7);
    for (let len = 0; len < 40; len++) {
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = Math.floor(rng.next() * 256);
      const text = toBase64Url(bytes);
      expect(text).toBe(Buffer.from(bytes).toString('base64url'));
      expect([...fromBase64Url(text)]).toEqual([...bytes]);
    }
    expect(() => fromBase64Url('ab$c')).toThrow(BinaryFormatError);
    expect(() => fromBase64Url('abcde')).toThrow(BinaryFormatError);
  });

  it('frames payloads and detects corruption, wrong magic and truncation', () => {
    const framed = frame('TEST', 3, new Uint8Array([1, 2, 3]));
    const { version, payload } = unframe('TEST', framed);
    expect(version).toBe(3);
    expect([...payload]).toEqual([1, 2, 3]);

    const flipped = framed.slice();
    flipped[6] ^= 1;
    expect(() => unframe('TEST', flipped)).toThrow(/checksum/);
    expect(() => unframe('NOPE', framed)).toThrow(/not a NOPE/);
    expect(() => unframe('TEST', framed.subarray(0, 5))).toThrow(/too short/);
  });
});

describe('InputTape', () => {
  it('quantizes steer symmetrically and safely', () => {
    expect(quantizeSteer(1)).toBe(127);
    expect(quantizeSteer(-1)).toBe(-127);
    expect(quantizeSteer(5)).toBe(127);
    expect(quantizeSteer(NaN)).toBe(0);
    expect(dequantizeSteer(quantizeSteer(0.5))).toBeCloseTo(0.5, 2);
  });

  it('returns the quantized value the simulation must use', () => {
    const tape = new InputTape(4);
    const used = tape.push(0.3333, 0);
    expect(used).toBe(dequantizeSteer(quantizeSteer(0.3333)));
    const out = tape.read(0, createStepInput());
    expect(out.steer).toBe(used);
  });

  it('packs and unpacks flags', () => {
    const f = packFlags({ boost: true, pitchDown: true, dodge: true });
    expect(f).toBe(InputFlag.BOOST | InputFlag.PITCH_DOWN | InputFlag.DODGE);
    const tape = new InputTape(2);
    tape.push(0, f);
    expect(tape.read(0, createStepInput())).toEqual({ steer: 0, boost: true, brake: false, pitchUp: false, pitchDown: true, jump: false, dodge: true });
  });

  it('round-trips a realistic 2-lap tape compactly', () => {
    const rng = new SeededRNG(42);
    const tape = new InputTape(16); // grows
    let steer = 0;
    let flags = 0;
    for (let i = 0; i < 60 * 70; i++) {
      if (rng.next() < 0.05) steer = Math.round((rng.next() * 2 - 1) * 4) / 4; // keyboard-ish
      if (rng.next() < 0.02) flags = Math.floor(rng.next() * 64);
      tape.push(steer, flags);
    }
    const bytes = tape.encode();
    expect(bytes.length).toBeLessThan(tape.length / 3);
    const back = InputTape.fromBase64Url(tape.toBase64Url());
    expect(back.length).toBe(tape.length);
    expect([...back.steer.subarray(0, back.length)]).toEqual([...tape.steer.subarray(0, tape.length)]);
    expect([...back.flags.subarray(0, back.length)]).toEqual([...tape.flags.subarray(0, tape.length)]);
    expect(back.countRuns()).toBe(tape.countRuns());
  });

  it('still reads version 1 tapes, which had no jump or dodge', () => {
    const v1 = (flags) => {
      const w = new ByteWriter();
      w.varuint(3); w.varint(127); w.u8(flags); w.varuint(3);
      return frame('CDTP', 1, w.finish());
    };
    const tape = InputTape.decode(v1(InputFlag.BOOST));
    expect(tape.read(2, createStepInput())).toMatchObject({ steer: 1, boost: true, jump: false, dodge: false });
    expect(() => InputTape.decode(v1(InputFlag.JUMP))).toThrow(/flags/);
  });

  it('rejects hostile tapes', () => {
    const forge = (fn) => {
      const w = new ByteWriter();
      fn(w);
      return frame('CDTP', TAPE_VERSION, w.finish());
    };
    // claims more steps than the cap
    expect(() => InputTape.decode(forge((w) => w.varuint(MAX_TAPE_STEPS + 1)))).toThrow(/too long/);
    // run longer than the declared total
    expect(() => InputTape.decode(forge((w) => { w.varuint(5); w.varint(0); w.u8(0); w.varuint(6); }))).toThrow(/run length/);
    // zero-length run (would loop forever)
    expect(() => InputTape.decode(forge((w) => { w.varuint(5); w.varint(0); w.u8(0); w.varuint(0); }))).toThrow(/run length/);
    // steer out of int8 range
    expect(() => InputTape.decode(forge((w) => { w.varuint(1); w.varint(500); w.u8(0); w.varuint(1); }))).toThrow(/steer/);
    // unknown flag bits
    expect(() => InputTape.decode(forge((w) => { w.varuint(1); w.varint(0); w.u8(64); w.varuint(1); }))).toThrow(/flags/);
    // trailing garbage
    expect(() => InputTape.decode(forge((w) => { w.varuint(1); w.varint(0); w.u8(0); w.varuint(1); w.u8(9); }))).toThrow(/trailing/);
    // wrong version
    expect(() => InputTape.decode(frame('CDTP', 9, new Uint8Array([0])))).toThrow(/version/);
  });

  it('stops recording at the hard cap instead of growing forever', () => {
    const tape = new InputTape(MAX_TAPE_STEPS);
    tape.length = MAX_TAPE_STEPS;
    tape.push(1, 0);
    expect(tape.length).toBe(MAX_TAPE_STEPS);
    expect(tape.overflowed).toBe(true);
  });
});
