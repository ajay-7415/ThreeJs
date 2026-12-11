/**
 * The chase camera on custom (editor) loops follows the track heading: it sits behind
 * the car and looks down the road whichever way the road points. Shipped circuits keep
 * the z-keyed camera.
 */

import { describe, it, expect, afterAll } from 'vitest';
import * as THREE from 'three';
import { cameraSystem } from '../src/graphics/camera.js';
import { trackManager } from '../src/entities/track.js';
import { createTrackFrame } from '../src/math/spline3d.js';
import { toSplineTrack } from '../src/race/customTrack.js';
import { createStarterTrack } from '../src/editor/editorDocument.js';

/** Run the damped camera to rest at arc position s on the current spline. */
function settleAt(s) {
  const frame = createTrackFrame();
  trackManager.spline.evaluateFrame(s, frame);
  const car = frame.position.clone().add(new THREE.Vector3(0, 0.5, 0));
  for (let i = 0; i < 240; i++) cameraSystem.update(1 / 60, car, 0, false, false, s);
  const forward = new THREE.Vector3();
  cameraSystem.camera.getWorldDirection(forward);
  return { car, tangent: frame.tangent.clone(), cam: cameraSystem.camera.position.clone(), forward };
}

describe('chase camera on custom loops', () => {
  cameraSystem.init(16 / 9);
  cameraSystem.setHangarMode(false);
  cameraSystem.reducedMotion = true;
  cameraSystem.trauma = 0;
  trackManager.spline.applyCustomTrack(toSplineTrack(createStarterTrack()));

  afterAll(() => trackManager.spline.clearCustomTrack());

  it('stays behind the car and looks along the road at every heading', () => {
    const L = trackManager.spline.lapLength;
    for (const f of [0.05, 0.3, 0.55, 0.8]) {
      const { car, tangent, cam, forward } = settleAt(f * L);
      const t = new THREE.Vector3(tangent.x, 0, tangent.z).normalize();
      const back = new THREE.Vector3().subVectors(cam, car);
      back.y = 0;
      // behind: the camera offset points against the tangent
      expect(back.dot(t)).toBeLessThan(-1);
      // looking ahead: the view direction agrees with the tangent
      const fwd = new THREE.Vector3(forward.x, 0, forward.z).normalize();
      expect(fwd.dot(t)).toBeGreaterThan(0.8);
    }
  });

  it('the rear-view mirror looks back down the road', () => {
    cameraSystem.isRearView = true;
    const { tangent, forward } = settleAt(0.4 * trackManager.spline.lapLength);
    cameraSystem.isRearView = false;
    const t = new THREE.Vector3(tangent.x, 0, tangent.z).normalize();
    expect(new THREE.Vector3(forward.x, 0, forward.z).normalize().dot(t)).toBeLessThan(-0.8);
  });

  it('shipped circuits ignore trackS and keep the z-keyed camera', () => {
    trackManager.spline.clearCustomTrack();
    const car = new THREE.Vector3(0, 0.5, -300);
    for (let i = 0; i < 240; i++) cameraSystem.update(1 / 60, car, 0, false, false, 9999);
    const a = cameraSystem.camera.position.clone();
    for (let i = 0; i < 240; i++) cameraSystem.update(1 / 60, car, 0, false, false, undefined);
    expect(cameraSystem.camera.position.distanceTo(a)).toBeLessThan(1e-9);
    expect(cameraSystem.camera.position.z).toBeGreaterThan(car.z); // behind = +z
  });
});
