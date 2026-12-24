import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import {
  createHypercarMesh,
  createGhostHypercarMesh,
  disposeHypercar,
  computeEffectiveShipStats,
  getWingSpec,
  getRimSpec
} from '../src/entities/vehicles/vehicleCatalog.js';
import { shaderRegistry } from '../src/graphics/shaders/shaderLibrary.js';
import { CockpitInterior } from '../src/entities/vehicles/cockpitBuilder.js';
import { VehiclePhysics } from '../src/systems/vehiclePhysics.js';
import { RivalDriver } from '../src/ai/rivalBrain.js';
import { GrandPrixGrid } from '../src/ai/grandPrixGrid.js';
import { CONFIG } from '../src/config/constants.js';
import { eventBus, Events } from '../src/core/eventBus.js';

describe('Phase 4: 8 Hypercars, 3D Cockpit, 6-DOF Physics & 12-Car Grand Prix AI', () => {
  beforeEach(() => {
    eventBus.clear();
  });

  describe('Vehicle Catalog & Procedural Hypercars', () => {
    it('procedurally builds all 8 distinct hypercars with wheels, thrusters, and active DRS flaps', () => {
      for (let i = 0; i < 8; i++) {
        const car = createHypercarMesh(i, {
          wingId: 'stock_gt',
          rimId: 'cyber_spoke',
          liveryId: 'factory'
        });

        expect(car.group).toBeInstanceOf(THREE.Group);
        expect(car.wheels.length).toBeGreaterThanOrEqual(4);
        expect(car.frontPivots.length).toBeGreaterThanOrEqual(2);
        expect(car.thrusterFlames.length).toBeGreaterThanOrEqual(1);
        expect(car.drsFlaps.length).toBeGreaterThanOrEqual(1);
        expect(car.shipDef).toBeDefined();
        expect(car.shipDef.name).toBe(CONFIG.SHIPS[i].name);
      }
    });

    it('supports 5 modular rim styles and 6 aero wing styles', () => {
      const rims = ['cyber_spoke', 'turbo_fan', 'deep_dish_hex', 'formula_carbon', 'plasma_orbital'];
      const wings = ['stock_gt', 'swan_neck_drs', 'twin_fin_endurance', 'bosozoku_high', 'stealth_delta', 'antimatter_halo'];

      for (const rim of rims) {
        expect(getRimSpec(rim).id).toBe(rim);
        const car = createHypercarMesh(0, { rimId: rim });
        expect(car.wheels.length).toBe(4);
      }

      for (const wing of wings) {
        expect(getWingSpec(wing).id).toBe(wing);
        const car = createHypercarMesh(3, { wingId: wing });
        expect(car.drsFlaps.length).toBeGreaterThanOrEqual(1);
      }
    });

    it('disposing a car frees all of its geometry and materials and stops animating them', () => {
      for (let i = 0; i < CONFIG.SHIPS.length; i++) {
        const registered = shaderRegistry.materials.length;
        const car = createHypercarMesh(i, {});
        const pending = new Set(Object.values(car.materials));
        car.group.traverse((o) => { if (o.isMesh) pending.add(o.geometry).add(o.material); });
        for (const resource of pending) resource.addEventListener('dispose', () => pending.delete(resource));
        disposeHypercar(car);
        expect(pending.size, CONFIG.SHIPS[i].name).toBe(0);
        expect(shaderRegistry.materials.length).toBe(registered);
      }
    });

    it('creates translucent Ghost Hypercar hologram with GhostCarShader', () => {
      const ghost = createGhostHypercarMesh(0, 0x00ffff);
      expect(ghost.group).toBeInstanceOf(THREE.Group);
      expect(ghost.ghostMaterial).toBeDefined();
      expect(ghost.ghostMaterial.uniforms.uOpacity).toBeDefined();
    });

    it('computes effective vehicle stats combining ship base, wing bonus, and shields tech level', () => {
      const stats = computeEffectiveShipStats(0, 'stealth_delta', { shields: 3 });
      expect(stats.speed).toBeGreaterThan(CONFIG.SHIPS[0].speed);
      expect(stats.agility).toBeGreaterThan(CONFIG.SHIPS[0].agility);
      expect(stats.shield).toBeGreaterThan(CONFIG.SHIPS[0].shield);
    });
  });

  describe('Procedural 3D Interior Cockpit', () => {
    it('creates cockpit interior, animates steering yoke, shift LEDs, and HUD gauges', () => {
      const cockpit = new CockpitInterior();
      expect(cockpit.root).toBeInstanceOf(THREE.Group);
      expect(cockpit.yokeGroup).toBeInstanceOf(THREE.Group);
      expect(cockpit.shiftLedMaterials.length).toBe(10);
      expect(cockpit.rpmBarMaterials.length).toBe(12);

      cockpit.setVisible(true);
      expect(cockpit.root.visible).toBe(true);

      // Telemetry update step
      cockpit.update(0.016, 0.35, 0.75, 80, 60, 100, true);
      expect(cockpit.yokeGroup.rotation.z).toBeCloseTo(0.35 * 2.35, 2);
    });
  });

  describe('6-DOF Spline Vehicle Physics & Stunt Engine', () => {
    it('simulates longitudinal acceleration, top speed, and braking', () => {
      const physics = new VehiclePhysics();
      physics.reset(0, 0);

      const shipConfig = CONFIG.SHIPS[0];
      const initialSpeed = physics.forwardVelocity;

      // Accelerate with Boost
      physics.update(0.1, { steer: 0, boost: true, brake: false }, shipConfig);
      expect(physics.forwardVelocity).toBeGreaterThan(initialSpeed);

      // Decelerate with Air Brakes
      physics.update(0.5, { steer: 0, boost: false, brake: true }, shipConfig);
      physics.update(0.5, { steer: 0, boost: false, brake: true }, shipConfig);
      expect(physics.forwardVelocity).toBeLessThan(CONFIG.PHYSICS.BOOST_SPEED);
    });

    it('accumulates drift charge through tiers and releases turbo burst', () => {
      const physics = new VehiclePhysics();
      physics.reset(100, 0);

      const shipConfig = CONFIG.SHIPS[4]; // Kitsune Drift-R (drift specialist)

      // Enter Drift: brake + hard steer
      for (let i = 0; i < 20; i++) {
        physics.update(0.05, { steer: 0.8, boost: false, brake: true }, shipConfig);
      }

      expect(physics.isDrifting).toBe(true);
      expect(physics.driftCharge).toBeGreaterThan(20);
      expect(physics.driftTier).toBeGreaterThanOrEqual(1);

      // Release Drift
      let releasedBoost = 0;
      eventBus.on(Events.DRIFT_RELEASE, (tier, boost) => {
        releasedBoost = boost;
      });

      physics.update(0.05, { steer: 0, boost: false, brake: false }, shipConfig);
      expect(physics.isDrifting).toBe(false);
      expect(releasedBoost).toBeGreaterThan(0);
    });

    it('launches airborne, performs mid-air barrel roll on double-tap, and lands with compression squash', () => {
      const physics = new VehiclePhysics();
      physics.reset(500, 0);

      let launched = false;
      let landed = false;
      let rollCompleted = false;

      eventBus.on(Events.AIRBORNE_LAUNCH, () => { launched = true; });
      eventBus.on(Events.AIRBORNE_LANDING, () => { landed = true; });
      eventBus.on(Events.BARREL_ROLL_COMPLETE, () => { rollCompleted = true; });

      // Launch
      physics.launchAirborne(20.0, true);
      expect(physics.isAirborne).toBe(true);
      expect(launched).toBe(true);

      // Double-tap steer to trigger barrel roll
      physics.update(0.016, { steer: 0.8, boost: false, brake: false }, CONFIG.SHIPS[0]);
      physics.update(0.05, { steer: 0.0, boost: false, brake: false }, CONFIG.SHIPS[0]);
      physics.update(0.016, { steer: 0.8, boost: false, brake: false }, CONFIG.SHIPS[0]);

      expect(physics.isBarrelRolling).toBe(true);

      // Advance barrel roll in air
      for (let i = 0; i < 40; i++) {
        physics.update(0.02, { steer: 0, boost: false, brake: false }, CONFIG.SHIPS[0]);
      }
      expect(rollCompleted).toBe(true);

      // Let gravity pull down to landing (h <= 0)
      for (let i = 0; i < 60; i++) {
        if (!physics.isAirborne) break;
        physics.update(0.02, { steer: 0, boost: false, brake: false }, CONFIG.SHIPS[0]);
      }

      expect(physics.isAirborne).toBe(false);
      expect(landed).toBe(true);
      expect(physics.suspensionCompression[0]).toBeGreaterThan(0); // Landing squash
    });

    it('handles guardrail collision, wall bounce restitution, and emits scrape event', () => {
      const physics = new VehiclePhysics();
      physics.reset(200, 0);

      let scraped = false;
      eventBus.on(Events.WALL_SCRAPE, () => { scraped = true; });

      // Steer hard into wall
      for (let i = 0; i < 40; i++) {
        physics.update(0.05, { steer: 1.0, boost: false, brake: false }, CONFIG.SHIPS[0]);
      }

      expect(scraped).toBe(true);
      expect(Math.abs(physics.d)).toBeLessThanOrEqual(CONFIG.PHYSICS.MAX_LANE_X + 2);
    });
  });

  describe('12-Car Grand Prix Grid & AI Rivals', () => {
    it('initializes 11 named AI drivers with distinct stats and procedural hypercars', () => {
      const rivals = CONFIG.AI_RIVALS;
      expect(rivals.length).toBe(11);

      const driver = new RivalDriver(rivals[0], 0);
      expect(driver.name).toBe(rivals[0].name);
      expect(driver.callsign).toBe(rivals[0].callsign);
      expect(driver.root.children.length).toBeGreaterThan(0);
    });

    it('sets up 12-car grid and computes in-place standings, gaps, and overtakes', () => {
      const grid = new GrandPrixGrid();
      grid.setupRace(11, 2400); // Player starts at P12 (back of grid)

      expect(grid.competitors.length).toBe(12);
      expect(grid.rivals.length).toBe(11);

      // Simulate a mock player vessel
      const mockPlayer = {
        physics: { s: 0, d: 0, h: 0, lateralVelocity: 0 },
        forwardVelocity: 110,
        lateralVelocity: 0,
        rechargeBoost: () => {},
        rechargeEmp: () => {}
      };

      // Step grid
      grid.update(0.05, mockPlayer, []);

      // Check competitors standings structure
      expect(grid.competitors[0].rank).toBe(1);
      expect(grid.competitors[11].rank).toBe(12);

      // Finish race awards championship points
      const results = grid.finishRace();
      expect(results.length).toBe(12);
      expect(results[0].pointsAwarded).toBe(25); // P1 gets 25 pts
      expect(results[1].pointsAwarded).toBe(18); // P2 gets 18 pts
    });
  });
});

describe('car paint', () => {
  it('reflects the studio lights without blooming, in every car and livery', () => {
    const brightestLight = 2 * 0.9; // renderer.js: ENV_PANEL_MAX and the scene's environmentIntensity
    const bloomThreshold = 0.78; // postprocessing.js
    for (let ship = 0; ship < CONFIG.SHIPS.length; ship++) {
      for (const livery of CONFIG.GARAGE_PARTS.LIVERIES) {
        const car = createHypercarMesh(ship, { liveryId: livery.id });
        for (const { color } of [car.materials.paintMat, car.materials.secondaryPaintMat]) {
          expect(Math.max(color.r, color.g, color.b) * brightestLight, `${ship} ${livery.id}`).toBeLessThan(bloomThreshold);
        }
        disposeHypercar(car);
      }
    }
  });
});
