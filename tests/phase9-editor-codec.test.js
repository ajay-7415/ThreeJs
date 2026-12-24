/**
 * CYBERDRIVE 2099 — Phase 9 Track Editor: schema + share codec
 * Round trips (compressed and raw), JSON import/export, and fuzzed / corrupted input
 * that must always produce a typed error and never throw.
 */

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  encodeTrack,
  decodeTrack,
  exportTrackJson,
  importTrackJson,
  crc32,
  toBase64Url,
  fromBase64Url,
  CODEC_ERRORS
} from '../src/editor/trackCodec.js';
import { sanitizeTrackDef, toRuntimeTrack, FEATURE_TYPES } from '../src/editor/trackSchema.js';
import { FrenetTrackSpline, createTrackFrame } from '../src/math/spline3d.js';
import { makeOvalTrack, makeRng } from './helpers/editorFixtures.js';

/** Replace the CRC trailer so a deliberately edited payload passes the checksum. */
function resign(bytes) {
  const n = bytes.length;
  const crc = crc32(bytes, n - 4);
  bytes[n - 4] = crc & 0xff;
  bytes[n - 3] = (crc >>> 8) & 0xff;
  bytes[n - 2] = (crc >>> 16) & 0xff;
  bytes[n - 1] = (crc >>> 24) & 0xff;
  return bytes;
}

async function rawBytes(track = makeOvalTrack()) {
  const enc = await encodeTrack(track, { compression: null });
  expect(enc.ok).toBe(true);
  return fromBase64Url(enc.value).slice();
}

const ALL_CODES = new Set(Object.values(CODEC_ERRORS));

describe('Phase 9 editor — schema', () => {
  it('sanitizes, fills defaults and quantizes', () => {
    const r = sanitizeTrackDef({
      controlPoints: [
        { x: 0.123456, y: -0.0001, z: 0 },
        { x: 10, y: 0, z: -10 },
        { x: 20, y: 0, z: 0 },
        { x: 10, y: 0, z: 10 }
      ]
    });
    expect(r.ok).toBe(true);
    expect(r.value.name).toBe('UNTITLED TRACK');
    expect(r.value.closed).toBe(true);
    expect(r.value.controlPoints[0].x).toBe(0.12);
    expect(Object.is(r.value.controlPoints[0].y, 0)).toBe(true); // -0 normalized
    expect(r.value.controlPoints[0].bank).toBe(0);
  });

  it('rejects bad structure and out-of-range values with a path', () => {
    expect(sanitizeTrackDef(null).ok).toBe(false);
    expect(sanitizeTrackDef({ controlPoints: [] }).error.code).toBe('OUT_OF_RANGE');
    const t = makeOvalTrack();
    t.controlPoints[3].x = 99999;
    const r = sanitizeTrackDef(t);
    expect(r.error.code).toBe('OUT_OF_RANGE');
    expect(r.error.path).toBe('controlPoints[3].x');
    const nan = makeOvalTrack();
    nan.controlPoints[0].z = NaN;
    expect(sanitizeTrackDef(nan).error.code).toBe('BAD_TYPE');
    const zone = makeOvalTrack();
    zone.featureZones[1].height = 50;
    expect(sanitizeTrackDef(zone).error.path).toBe('featureZones[1].height');
    const future = makeOvalTrack();
    future.version = 99;
    expect(sanitizeTrackDef(future).error.code).toBe('BAD_VERSION');
  });
});

describe('Phase 9 editor — share codec', () => {
  it('round-trips a track through deflate + base64url', async () => {
    const track = makeOvalTrack();
    const enc = await encodeTrack(track);
    expect(enc.ok).toBe(true);
    expect(enc.value).toMatch(/^[A-Za-z0-9_-]+$/);
    const dec = await decodeTrack(enc.value);
    expect(dec.ok).toBe(true);
    expect(dec.value).toEqual(sanitizeTrackDef(track).value);
  });

  it('round-trips without CompressionStream (raw fallback) and compression actually shrinks', async () => {
    const track = makeOvalTrack();
    const raw = await encodeTrack(track, { compression: null });
    const packed = await encodeTrack(track);
    expect(raw.ok && packed.ok).toBe(true);
    expect(packed.value.length).toBeLessThan(raw.value.length);
    const dec = await decodeTrack(raw.value, { compression: null });
    expect(dec.value).toEqual(sanitizeTrackDef(track).value);
  });

  it('is stable: encode(decode(encode(x))) === encode(x), with per-point bank and every feature type', async () => {
    const track = makeOvalTrack();
    track.controlPoints[2].bank = 0.31;
    track.controlPoints[5].bank = -0.2;
    track.featureZones.push({ type: 'ice', startS: 1350, endS: 1450, grip: 0.7 }, { type: 'gap', startS: 1480, endS: 1501 });
    track.name = 'ネオン 東京 ⚡';
    const a = await encodeTrack(track);
    const d = await decodeTrack(a.value);
    expect(d.ok).toBe(true);
    expect(d.value.controlPoints[2].bank).toBe(0.31);
    expect(d.value.name).toBe('ネオン 東京 ⚡');
    expect(new Set(d.value.featureZones.map((z) => z.type))).toEqual(new Set(FEATURE_TYPES));
    const b = await encodeTrack(d.value);
    expect(b.value).toBe(a.value);
  });

  it('quantizes floats to the documented precision', async () => {
    const track = makeOvalTrack();
    track.controlPoints[1].x = 123.456789;
    track.featureZones[0].startS = 200.04;
    const d = await decodeTrack((await encodeTrack(track)).value);
    expect(d.value.controlPoints[1].x).toBe(123.46);
    expect(d.value.featureZones[0].startS).toBe(200);
  });

  it('rejects out-of-range tracks on encode', async () => {
    const t = makeOvalTrack();
    t.paletteId = 40;
    const r = await encodeTrack(t);
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe(CODEC_ERRORS.OUT_OF_RANGE);
  });

  it('reports each failure class with its own code', async () => {
    expect((await decodeTrack(42)).error.code).toBe(CODEC_ERRORS.BAD_INPUT);
    expect((await decodeTrack('   ')).error.code).toBe(CODEC_ERRORS.BAD_INPUT);
    expect((await decodeTrack('abc$def')).error.code).toBe(CODEC_ERRORS.BAD_ENCODING);
    expect((await decodeTrack('Q0QB')).error.code).toBe(CODEC_ERRORS.TRUNCATED);
    expect((await decodeTrack('A'.repeat(70000))).error.code).toBe(CODEC_ERRORS.TOO_LARGE);

    const bytes = await rawBytes();
    const wrongMagic = bytes.slice();
    wrongMagic[0] = 0x58;
    expect((await decodeTrack(toBase64Url(resign(wrongMagic)))).error.code).toBe(CODEC_ERRORS.BAD_MAGIC);

    const flipped = bytes.slice();
    flipped[10] ^= 0x20;
    expect((await decodeTrack(toBase64Url(flipped))).error.code).toBe(CODEC_ERRORS.BAD_CHECKSUM);

    const future = bytes.slice();
    future[2] = 2;
    const fv = await decodeTrack(toBase64Url(resign(future)));
    expect(fv.error.code).toBe(CODEC_ERRORS.BAD_VERSION);
    expect(fv.error.message).toMatch(/version 2/);

    // Weather byte: header(4) + name(1 + 9) + author(1 + 6) + palette(1).
    const badWeather = bytes.slice();
    badWeather[4 + 10 + 7 + 1] = 200;
    expect((await decodeTrack(toBase64Url(resign(badWeather)))).error.code).toBe(CODEC_ERRORS.OUT_OF_RANGE);

    // Body cut short but correctly signed: the reader must report truncation.
    const cut = new Uint8Array(30);
    cut.set(bytes.subarray(0, 26));
    expect((await decodeTrack(toBase64Url(resign(cut)))).error.code).toBe(CODEC_ERRORS.TRUNCATED);

    // Extra byte after a well-formed body.
    const padded = new Uint8Array(bytes.length + 1);
    padded.set(bytes.subarray(0, bytes.length - 4));
    expect((await decodeTrack(toBase64Url(resign(padded)))).error.code).toBe(CODEC_ERRORS.MALFORMED);
  });

  it('handles compressed codes without a decompressor, broken deflate, and decompression bombs', async () => {
    const enc = await encodeTrack(makeOvalTrack());
    expect((await decodeTrack(enc.value, { compression: null })).error.code).toBe(CODEC_ERRORS.UNSUPPORTED_COMPRESSION);

    const bytes = fromBase64Url(enc.value).slice();
    expect(bytes[3] & 1).toBe(1);
    for (let i = 6; i < bytes.length - 6; i++) bytes[i] ^= 0x5a;
    expect((await decodeTrack(toBase64Url(resign(bytes)))).error.code).toBe(CODEC_ERRORS.BAD_COMPRESSION);

    const bombBody = await new Response(
      new Blob([new Uint8Array(1 << 20)]).stream().pipeThrough(new CompressionStream('deflate'))
    ).arrayBuffer();
    const bomb = new Uint8Array(8 + bombBody.byteLength);
    bomb.set([0x43, 0x44, 1, 1]);
    bomb.set(new Uint8Array(bombBody), 4);
    expect((await decodeTrack(toBase64Url(resign(bomb)))).error.code).toBe(CODEC_ERRORS.TOO_LARGE);
  });

  it('fuzz: every single-byte corruption and every truncation is rejected, never thrown', async () => {
    const enc = await encodeTrack(makeOvalTrack());
    const bytes = fromBase64Url(enc.value);
    const rng = makeRng(1234);
    for (let i = 0; i < bytes.length; i++) {
      const c = bytes.slice();
      c[i] ^= 1 + Math.floor(rng() * 255);
      const r = await decodeTrack(toBase64Url(c));
      expect(r.ok).toBe(false);
      expect(ALL_CODES.has(r.error.code)).toBe(true);
    }
    for (let len = 0; len < enc.value.length; len++) {
      const r = await decodeTrack(enc.value.slice(0, len));
      expect(r.ok).toBe(false);
    }
  });

  it('fuzz: random correctly-signed payloads decode to a sanitized track or a typed error', async () => {
    const rng = makeRng(99);
    const base = await rawBytes();
    let accepted = 0;
    for (let iter = 0; iter < 400; iter++) {
      const c = base.slice();
      const edits = 1 + Math.floor(rng() * 4);
      for (let e = 0; e < edits; e++) {
        const at = 4 + Math.floor(rng() * (c.length - 8));
        c[at] = Math.floor(rng() * 256);
      }
      const r = await decodeTrack(toBase64Url(resign(c)), { compression: null });
      if (r.ok) {
        accepted++;
        expect(sanitizeTrackDef(r.value)).toEqual({ ok: true, value: r.value });
      } else {
        expect(ALL_CODES.has(r.error.code)).toBe(true);
      }
    }
    expect(accepted).toBeGreaterThan(0); // some edits only move points: still valid tracks
  });

  it('fuzz: random strings never throw', async () => {
    const rng = makeRng(7);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_+/=';
    for (let i = 0; i < 300; i++) {
      let s = 'Q0QB';
      const len = Math.floor(rng() * 80);
      for (let k = 0; k < len; k++) s += alphabet[Math.floor(rng() * alphabet.length)];
      const r = await decodeTrack(s);
      expect(r.ok).toBe(false);
    }
  });
});

describe('Phase 9 editor — JSON import/export', () => {
  it('round-trips through JSON with a format tag', () => {
    const out = exportTrackJson(makeOvalTrack());
    expect(out.ok).toBe(true);
    expect(JSON.parse(out.value).format).toBe('cyberdrive-track');
    const back = importTrackJson(out.value);
    expect(back.value).toEqual(sanitizeTrackDef(makeOvalTrack()).value);
  });

  it('rejects broken or foreign JSON with typed errors', () => {
    expect(importTrackJson('{nope').error.code).toBe(CODEC_ERRORS.BAD_JSON);
    expect(importTrackJson('[]').error.code).toBe(CODEC_ERRORS.BAD_FORMAT);
    expect(importTrackJson('{"format":"other","version":1}').error.code).toBe(CODEC_ERRORS.BAD_FORMAT);
    expect(importTrackJson('{"format":"cyberdrive-track"}').error.code).toBe(CODEC_ERRORS.BAD_VERSION);
    const future = JSON.parse(exportTrackJson(makeOvalTrack()).value);
    future.version = 2;
    expect(importTrackJson(JSON.stringify(future)).error.code).toBe(CODEC_ERRORS.BAD_VERSION);
    const bad = JSON.parse(exportTrackJson(makeOvalTrack()).value);
    bad.featureZones[0].type = 'portal';
    expect(importTrackJson(JSON.stringify(bad)).error.code).toBe(CODEC_ERRORS.OUT_OF_RANGE);
  });
});

describe('Phase 9 editor — runtime compatibility', () => {
  it('feeds FrenetTrackSpline directly: closed loop starts on point 0 and features evaluate', () => {
    const def = sanitizeTrackDef(makeOvalTrack()).value;
    const rt = toRuntimeTrack(def);
    expect(rt.controlPoints.length).toBe(def.controlPoints.length + 3);

    const spline = new FrenetTrackSpline();
    spline.setControlPoints(rt.controlPoints.map((p) => new THREE.Vector3(p.x, p.y, p.z)));
    spline.configureCircuit(rt.paletteIndex, null, rt.featureZones);
    spline.lapLength = spline.totalLength;

    const start = new THREE.Vector3();
    spline.sampleCenterline(0, start);
    expect(start.distanceTo(new THREE.Vector3(200, 0, 0))).toBeLessThan(1e-6);
    const end = new THREE.Vector3();
    spline.sampleCenterline(spline.totalLength, end);
    expect(end.distanceTo(start)).toBeLessThan(0.01);

    const frame = createTrackFrame();
    spline.evaluateFrame(300, frame);
    expect(frame.tunnelFactor).toBeGreaterThan(0.9);
    spline.evaluateFrame(800, frame);
    expect(frame.splitFactor).toBeGreaterThan(0);
  });
});
