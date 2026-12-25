import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { trackManager } from '../src/entities/track.js';
import { trackSpline } from '../src/math/spline3d.js';
import { CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';

const _m = new THREE.Matrix4();
/** World positions of the instances of a kind that are shown. */
export function shown(mesh) {
  const out = [];
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, _m);
    if (_m.elements[0] !== 0 || _m.elements[2] !== 0) out.push(new THREE.Vector3().setFromMatrixPosition(_m));
  }
  return out;
}
/** Draw calls of the visible road and what stands along it. */
function drawCalls() {
  let n = 0;
  trackManager.props.root.traverseVisible((o) => { if (o.isMesh) n++; });
  for (const chunk of trackManager.chunks) chunk.group.traverseVisible((o) => { if (o.isMesh) n++; });
  return n;
}

describe('objects along the road', () => {
  it('stand at the ramp lips and in the tunnels, with few draw calls on every circuit', () => {
    for (const circuit of CIRCUIT_REGISTRY) {
      trackManager.setSector(circuit.index, true);
      for (let s = 0; s < 2400; s += 50) {
        trackManager.update(-s, 1 / 60);
        const from = Math.min(...trackManager.chunks.map((c) => c.startS));
        const to = Math.max(...trackManager.chunks.map((c) => c.endS));
        const lips = circuit.featureZones.filter((f) => f.type === 'ramp').map((f) => f.endS).filter((e) => e >= from && e < to);
        const gates = shown(trackManager.props.rampGates);
        for (const lip of lips) {
          const at = trackSpline.evaluateFrame(lip).position;
          expect(gates.some((g) => Math.abs(g.z - at.z) < 1.5)).toBe(true);
        }
        expect(trackManager.props.rampGates.visible).toBe(gates.length > 0);
        expect(drawCalls()).toBeLessThan(56);
      }
    }
  });

  it('carry the road on upright pillars', () => {
    trackManager.setSector(0, true);
    const piers = shown(trackManager.props.piers);
    expect(piers.length).toBe(trackManager.chunks.length);
    const below = trackManager.props.piers.geometry;
    below.computeBoundingBox();
    expect(below.boundingBox.max.y).toBeLessThan(0); // nothing sticks through the road
  });

  it('hold up the skyway without standing in anyone\'s way', () => {
    trackManager.setSector(0, true);
    trackManager.update(-800, 1 / 60);
    const legs = shown(trackManager.props.portalLegs);
    expect(shown(trackManager.props.portals).length).toBeGreaterThan(4);
    for (const leg of legs) {
      const track = trackSpline.evaluateFrame(-leg.z);
      expect(track.splitUpperY).toBeGreaterThan(2);
      expect(leg.sub(track.position).dot(track.binormal) ** 2).toBeGreaterThan((track.halfWidth + 1) ** 2);
    }
  });

  it('announce a gap with signs, arrows and lit edges, and stand clear of it', () => {
    trackManager.spline.clearCustomTrack();
    trackManager.spline.configureCircuit(0, null, [{ type: 'gap', startS: 465, endS: 486 }]);
    trackManager.resetChunksAt(200);
    const { gapEdges, gapArrows, gapSigns, piers } = trackManager.props;
    const at = (mesh) => shown(mesh).map((p) => -p.z).sort((x, y) => x - y);
    expect(at(gapEdges)).toEqual([expect.closeTo(464.8, 0), expect.closeTo(486.2, 0)]);
    expect(at(gapArrows)).toHaveLength(7);
    expect(at(gapSigns)).toHaveLength(2);
    for (const s of [...at(gapArrows), ...at(gapSigns)]) expect(s).toBeLessThan(460);
    // a sign over the skyway leaves room for a jump on it
    trackManager.spline.configureCircuit(0, null, [{ type: 'gap', startS: 465, endS: 486 }, { type: 'split', startS: 150, endS: 440, upperY: 7 }]);
    trackManager.resetChunksAt(200);
    const sign = shown(gapSigns).find((p) => p.z > -400);
    const below = trackSpline.evaluateFrame(-sign.z);
    expect(below.splitUpperY).toBeGreaterThan(4);
    expect(sign.distanceTo(below.position)).toBeCloseTo(below.splitUpperY, 1);
    for (const s of at(piers)) expect(s < 465 || s > 486).toBe(true);
    trackManager.setSector(0, true);
  });

  it('lie under and behind the car at the start, without a step at the line', () => {
    for (const circuit of CIRCUIT_REGISTRY) {
      trackManager.setSector(circuit.index, true);
      const [behind, first] = [-50, 0].map((s) => trackManager.chunks.find((c) => c.startS === s).roadGeo.attributes.position);
      const last = behind.count - 3;
      for (let v = 0; v < 3; v++) {
        expect(behind.getZ(v)).toBeGreaterThan(40);
        for (const axis of ['getX', 'getY', 'getZ']) expect(behind[axis](last + v)).toBeCloseTo(first[axis](v), 3);
      }
    }
    trackManager.setSector(0, true);
  });

  it('are hidden in the showroom', () => {
    trackManager.setShowroom(true);
    expect(drawCalls()).toBe(0);
    trackManager.setShowroom(false);
    expect(drawCalls()).toBeGreaterThan(0);
  });
});
