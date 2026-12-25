/** The player's car stays in sight: after a race, after a hit, and from inside. */
import { describe, it, expect, afterEach } from 'vitest';
import * as THREE from 'three';
import { playerVessel } from '../src/entities/player.js';
import { createHypercarMesh, disposeHypercar } from '../src/entities/vehicles/vehicleCatalog.js';
import { createDistantModel } from '../src/entities/vehicles/distantModel.js';
import { CONFIG } from '../src/config/constants.js';

afterEach(() => {
  playerVessel.setShowroom(false);
  playerVessel.reset();
});

describe('the car on display', () => {
  it('stays in the hangar when the last step of the race is drawn after it', () => {
    playerVessel.reset(900, 3);
    playerVessel.setShowroom(true);
    playerVessel.interpolate(1, 1 / 60);
    expect(playerVessel.root.position.toArray()).toEqual([0, 0.45, 0]);

    playerVessel.setShowroom(false);
    playerVessel.interpolate(1, 1 / 60);
    expect(playerVessel.root.position.z).toBeLessThan(-800);
  });
});

describe('the car from inside', () => {
  it('hides its body and shield, and shows them again in the hangar', () => {
    playerVessel.reset(900, 3);
    playerVessel.setCockpitVisible(true);
    playerVessel.interpolate(1, 1 / 60);
    expect(playerVessel.currentHypercar.group.visible).toBe(false);
    expect(playerVessel.shieldDome.visible).toBe(false);

    playerVessel.setShowroom(true);
    expect(playerVessel.currentHypercar.group.visible).toBe(true);
    expect(playerVessel.cockpit.root.visible).toBe(false);
  });
});

describe('the car after a hit', () => {
  it('stays visible, with a flaring shield that calms down again', () => {
    playerVessel.takeDamage(20);
    const { uImpact } = playerVessel.shieldMat.uniforms;
    expect(uImpact.value).toBe(1);
    for (let t = 0; t < 3; t += 1 / 60) {
      playerVessel.update(1 / 60, 0, false, false);
      playerVessel.interpolate(1, 1 / 60);
      expect(playerVessel.root.visible).toBe(true);
    }
    expect(playerVessel.isInvulnerable).toBe(false);
    expect(uImpact.value).toBeLessThan(0.01);
    expect(playerVessel.currentHypercar.materials.surfaceMat.uniforms.uFlash.value).toBe(0);
  });
});

describe('car models', () => {
  const sizeOf = (object) => new THREE.Box3().setFromObject(object, true);

  it('stand on the road and are as wide and long as a car, near and far', () => {
    for (let i = 0; i < CONFIG.SHIPS.length; i++) {
      const car = createHypercarMesh(i, { simplified: true, neonHex: '#ff6600' });
      car.underglowMesh.removeFromParent();
      for (const flame of car.thrusterFlames) flame.removeFromParent();
      const wheels = new THREE.Box3();
      for (const wheel of car.wheels) wheels.union(sizeOf(wheel));
      expect(wheels.min.y, `${i} wheels`).toBeGreaterThan(-0.48);
      expect(wheels.min.y, `${i} wheels`).toBeLessThan(-0.42);
      for (const model of [car.group, createDistantModel(car.group)]) {
        const size = sizeOf(model).getSize(new THREE.Vector3());
        expect(size.x, `${i} width`).toBeGreaterThan(1.9);
        expect(size.x, `${i} width`).toBeLessThan(2.7);
        expect(size.z, `${i} length`).toBeGreaterThan(4.1);
        expect(size.z, `${i} length`).toBeLessThan(5.4);
      }
      disposeHypercar(car);
    }
  });

  it('wear the team colour when they race against the player', () => {
    const paintOf = (options) => createHypercarMesh(0, options).materials.paintMat.color;
    const orange = paintOf({ simplified: true, neonHex: '#ff6600' });
    expect(orange.r).toBeGreaterThan(orange.b * 10);
    const own = paintOf({ neonHex: '#ff6600' });
    expect(own.b).toBeGreaterThan(own.r);
  });
});
