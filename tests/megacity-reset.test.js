// @vitest-environment jsdom
/**
 * A new race starts among buildings, on the circuit that is raced.
 */

import './helpers/noCanvas.js';
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { trackManager } from '../src/entities/track.js';
import { createTrackFrame } from '../src/math/spline3d.js';

const matrix = new THREE.Matrix4();
const frame = createTrackFrame();

/** Largest distance between a tower and where its track position says it should stand. */
function worstOffset() {
  let worst = 0;
  for (const t of trackManager.megacity.towers) {
    trackManager.megacity.towerInstanced.getMatrixAt(t.index, matrix);
    trackManager.spline.evaluateFrame(t.s, frame);
    const x = frame.position.x + frame.binormal.x * t.side * t.dist;
    const z = frame.position.z + frame.binormal.z * t.side * t.dist;
    worst = Math.max(worst, Math.hypot(matrix.elements[12] - x, matrix.elements[14] - z));
  }
  return worst;
}

describe('megacity between races', () => {
  it('returns to the start line and follows the new circuit', () => {
    trackManager.setSector(0, true);
    const nearStart = () => trackManager.megacity.towers.filter((t) => t.s < 600).length;
    const fresh = nearStart();
    expect(fresh).toBeGreaterThan(10);

    for (let s = 0; s <= 6000; s += 100) trackManager.update(-s, 1 / 60, 0, 0.5, s);
    expect(nearStart()).toBe(0);

    trackManager.setSector(3, true);
    expect(nearStart()).toBe(fresh);
    expect(worstOffset()).toBeLessThan(0.01);
  });
});
