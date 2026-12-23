import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { SplineRibbonBuilder } from '../src/track/splineRibbonBuilder.js';
import { ROAD_THICKNESS } from '../src/track/roadStructure.js';
import { trackSpline } from '../src/math/spline3d.js';

const mat = new THREE.MeshBasicMaterial();
const builder = new SplineRibbonBuilder(12);
const chunk = builder.createDeformableChunk({ roadMat: mat, structureMat: mat });

/** Height above the road (without ramps) and offset of every structure vertex near `s`. */
export function profileAt(s) {
  const frame = trackSpline.evaluateFrame(s);
  const pos = chunk.structureGeo.attributes.position;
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
});
