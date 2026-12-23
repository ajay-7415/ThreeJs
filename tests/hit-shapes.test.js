/** Crashes follow the shapes on the screen, not a ball around them. */
import { describe, it, expect } from 'vitest';
import { clearance } from '../src/systems/hitShapes.js';
import { obstacleManager, EntityType } from '../src/entities/obstacles.js';

const HALF_WIDTH = 1.15;
const find = (type) => obstacleManager.obstacles.find((o) => o.type === type);
const room = (type, x, y, z) => clearance(find(type), x, y, z, HALF_WIDTH);

describe('hit shapes', () => {
  it('lets the car pass beside a traffic car, but not through it', () => {
    expect(room(EntityType.RIVAL_CAR, 0, 0, 3)).toBe(0);
    expect(room(EntityType.RIVAL_CAR, 1.9, 0, 0)).toBe(0);
    expect(room(EntityType.RIVAL_CAR, 2.4, 0, 0)).toBeCloseTo(0.35, 5);
  });

  it('lets the car jump over traffic and roadblocks', () => {
    expect(room(EntityType.RIVAL_CAR, 0, 1.2, 0)).toBeGreaterThan(0);
    expect(room(EntityType.BARRICADE, 0, 0.9, 0)).toBe(0);
    expect(room(EntityType.BARRICADE, 0, 1.3, 0)).toBeGreaterThan(0);
  });

  it('turns the beam of a laser barrier: beside it is free while it stands upright', () => {
    const { beam, mesh } = find(EntityType.LASER_BARRIER);
    mesh.rotation.set(0, 0, 0);
    const ON_ROAD = -0.75; // a car on the road, below the middle of the beam
    beam.rotation.z = 0;
    expect(room(EntityType.LASER_BARRIER, 2, ON_ROAD, 0)).toBe(0);
    expect(room(EntityType.LASER_BARRIER, 2, 2, 0)).toBeGreaterThan(0); // over it
    beam.rotation.z = Math.PI / 2;
    expect(room(EntityType.LASER_BARRIER, 2, ON_ROAD, 0)).toBeGreaterThan(0);
    expect(room(EntityType.LASER_BARRIER, 0.8, ON_ROAD, 0)).toBe(0);
    expect(room(EntityType.LASER_BARRIER, 3.8, ON_ROAD, 0)).toBe(0); // a pylon
    beam.rotation.z = 0;
  });

  it('keeps the open lane beside every obstacle open', () => {
    const NEXT_LANE = 9 * 0.65;
    for (const type of [EntityType.RIVAL_CAR, EntityType.BARRICADE, EntityType.LASER_BARRIER, EntityType.CYBER_DRONE]) {
      expect(room(type, NEXT_LANE, 0, 0)).toBeGreaterThan(0.5);
    }
  });
});
