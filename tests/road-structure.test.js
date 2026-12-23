import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { SplineRibbonBuilder } from '../src/track/splineRibbonBuilder.js';
import { CONFIG } from '../src/config/constants.js';
import { ROAD_THICKNESS } from '../src/track/roadStructure.js';
import { CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';
import { trackSpline } from '../src/math/spline3d.js';

const mat = new THREE.MeshBasicMaterial();
const builder = new SplineRibbonBuilder(12);
const chunk = builder.createDeformableChunk({ roadMat: mat, structureMat: mat });

/** Height above the road (without ramps) and offset of every structure vertex near `s`. */
function profileAt(s, geometry = chunk.structureGeo) {
  const frame = trackSpline.evaluateFrame(s);
  const pos = geometry.attributes.position;
  const v = new THREE.Vector3();
  const out = [];
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).sub(frame.position);
    if (Math.abs(v.dot(frame.tangent)) < 0.2) out.push({ h: v.dot(frame.normal), d: v.dot(frame.binormal) });
  }
  return out;
}

describe('road structure', () => {
  it('gives the road a slab below and rails above its edges', () => {
    trackSpline.clearCustomTrack();
    trackSpline.configureCircuit(0, null, [{ type: 'pit', startS: 2000, endS: 2050, side: 1 }]);
    builder.deformChunk(chunk, 200, trackSpline);
    const half = trackSpline.evaluateFrame(225).halfWidth;
    const profile = profileAt(225);
    expect(Math.min(...profile.map((p) => p.h))).toBeCloseTo(-ROAD_THICKNESS, 3);
    expect(Math.max(...profile.map((p) => p.h))).toBeGreaterThan(0.4);
    // nothing solid stands on the driving surface
    for (const p of profile) if (p.h > 0.01) expect(Math.abs(p.d)).toBeGreaterThan(half - 0.01);
  });

  it('keeps ramps solid down to the bottom of the slab', () => {
    trackSpline.configureCircuit(0, null, [{ type: 'ramp', startS: 200, endS: 260, height: 5 }]);
    builder.deformChunk(chunk, 200, trackSpline);
    const profile = profileAt(250);
    const ramp = trackSpline.evaluateFrame(250).rampHeight;
    expect(ramp).toBeGreaterThan(3);
    expect(Math.min(...profile.map((p) => p.h))).toBeCloseTo(-ROAD_THICKNESS, 3);
    expect(Math.max(...profile.map((p) => p.h))).toBeGreaterThan(ramp);
  });

  it('gives the skyway a slab and kerbs exactly where the car drives and hits it', () => {
    const { SKYWAY_HALF_WIDTH, SKYWAY_THICKNESS } = CONFIG.PHYSICS;
    trackSpline.configureCircuit(0, null, [{ type: 'split', startS: 200, endS: 500, upperY: 6 }]);
    builder.deformChunk(chunk, 300, trackSpline);
    expect(chunk.deckMesh.visible).toBe(true);
    const deck = trackSpline.evaluateFrame(325).splitUpperY;
    const profile = profileAt(325, chunk.deckGeo);
    expect(Math.min(...profile.map((p) => p.h))).toBeCloseTo(deck - SKYWAY_THICKNESS, 3);
    expect(Math.max(...profile.map((p) => p.h))).toBeLessThan(deck + 0.4);
    for (const p of profile) if (p.h > deck + 0.01) expect(Math.abs(p.d)).toBeGreaterThanOrEqual(SKYWAY_HALF_WIDTH - 0.001);

    // at the fork, nothing of the deck is drawn over the road before it
    builder.deformChunk(chunk, 175, trackSpline);
    const perRow = chunk.deckGeo.index.count / builder.rowsPerChunk;
    expect(chunk.deckGeo.drawRange.start).toBe(6 * perRow);
    builder.deformChunk(chunk, 500, trackSpline);
    expect(chunk.deckMesh.visible).toBe(false);
  });

  it('ends every ramp exactly at the lip cars leave it from', () => {
    for (const circuit of CIRCUIT_REGISTRY) {
      trackSpline.configureCircuit(circuit.index, null, circuit.featureZones);
      for (const ramp of circuit.featureZones.filter((f) => f.type === 'ramp')) {
        for (const lap of [0, 2]) { // later laps carry rounding errors
          const lip = ramp.endS + lap * trackSpline.lapLength;
          for (const start of new Set([Math.floor((lip - 0.01) / 50) * 50, Math.floor(lip / 50) * 50])) {
            builder.deformChunk(chunk, start, trackSpline);
            const pos = chunk.roadGeo.attributes.position;
            const v = new THREE.Vector3();
            for (let row = 0; row <= builder.rowsPerChunk; row++) {
              const s = start + builder.rowAt[row];
              const frame = trackSpline.evaluateFrame(s);
              const h = v.fromBufferAttribute(pos, row * 3 + 1).sub(frame.position).dot(frame.normal);
              if (s > lip + 0.01) expect(h).toBeCloseTo(0, 3);
              else if (s < lip - 0.01) expect(h).toBeCloseTo(frame.rampHeight, 3);
            }
            // nothing slopes: right before and right after the lip there is a row each
            const near = Array.from(builder.rowAt, (r) => start + r - lip);
            if (lip > start) expect(near.some((d) => d <= 0 && d > -0.01)).toBe(true);
            if (lip < start + 50) expect(near.some((d) => d > 0 && d < 0.01)).toBe(true);
          }
        }
      }
    }
  });

  it('leaves a hole exactly where cars fall, closed off at both ends', () => {
    const gap = { type: 'gap', startS: 215, endS: 236 };
    trackSpline.configureCircuit(0, null, [gap]);
    const L = trackSpline.lapLength;
    const [a, b, c, v] = [0, 1, 2, 3].map(() => new THREE.Vector3());
    for (const lap of [0, 3]) {
      builder.deformChunk(chunk, 200 + lap * L, trackSpline);
      for (const geometry of [chunk.roadGeo, chunk.structureGeo]) {
        const pos = geometry.attributes.position;
        const mid = trackSpline.evaluateFrame(225.5 + lap * L);
        const along = (p) => 225.5 + v.copy(p).sub(mid.position).dot(mid.tangent);
        let before = 0;
        let after = Infinity;
        for (let i = 0; i < geometry.index.count; i += 3) {
          [a, b, c].forEach((p, k) => p.fromBufferAttribute(pos, geometry.index.getX(i + k)));
          const area = v.copy(b).sub(a).cross(c.clone().sub(a)).length() / 2;
          if (area < 1e-3) continue;
          const [near, far] = [Math.min(along(a), along(b), along(c)), Math.max(along(a), along(b), along(c))];
          // a slight curve moves the outer edges a little along the road
          expect(far < gap.startS + 1 || near > gap.endS - 1).toBe(true);
          before = Math.max(before, far < gap.endS - 1 ? far : 0);
          after = Math.min(after, near > gap.startS + 1 ? near : Infinity);
        }
        expect(Math.abs(before - gap.startS)).toBeLessThan(1);
        expect(Math.abs(after - gap.endS)).toBeLessThan(1);
      }
    }
    trackSpline.configureCircuit(0, null, [{ type: 'tunnel', startS: 200, endS: 300 }]);
    builder.deformChunk(chunk, 200, trackSpline);
    const pos = chunk.roadGeo.attributes.position;
    for (let r = 0; r <= builder.rowsPerChunk; r++) {
      a.fromBufferAttribute(pos, r * 3); b.fromBufferAttribute(pos, r * 3 + 2);
      expect(a.distanceTo(b)).toBeGreaterThan(30); // a recycled chunk is whole again
    }
  });
});
