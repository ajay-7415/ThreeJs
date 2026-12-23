import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { WeaponSystem } from '../src/systems/weaponSystem.js';
import { BossManager, BossState } from '../src/entities/boss.js';
import { BossFleetFactory } from '../src/entities/bosses/bossFleet.js';
import { GameModeDirector } from '../src/modes/gameModes.js';
import { RaceDirector } from '../src/systems/raceDirector.js';
import { WeaponId, BossId, GameModeId } from '../src/config/constants.js';
import { eventBus } from '../src/core/eventBus.js';

describe('Phase 5: Tactical Weapons, 4 Mega-Bosses & Game Mode Systems', () => {
  beforeEach(() => {
    eventBus.clear();
  });

  describe('Tactical Weapons & Ordnance Ballistics', () => {
    it('fires primary weapons, accumulates heat, and enforces 2.2s overheat lockdown', () => {
      const ws = new WeaponSystem();
      ws.reset();

      const mockPlayer = {
        physics: { s: 100, d: 0, h: 0 },
        position: new THREE.Vector3(0, 0, -100),
        cannonsLevel: 1
      };

      expect(ws.heat).toBe(0);
      expect(ws.isOverheated).toBe(false);

      // Fire multiple times
      for (let i = 0; i < 15; i++) {
        ws.primaryCooldown = 0; // Bypass rapid fire cooldown for test
        ws.firePrimary(mockPlayer);
      }

      expect(ws.heat).toBe(100);
      expect(ws.isOverheated).toBe(true);

      // Cannot fire while overheated
      ws.primaryCooldown = 0;
      const firedWhileLocked = ws.firePrimary(mockPlayer);
      expect(firedWhileLocked).toBe(false);

      // Simulate overheat cooldown recovery
      ws.update(2.5, mockPlayer, []);
      expect(ws.isOverheated).toBe(false);
      expect(ws.heat).toBe(0);
    });

    it('launches secondary ordnance (Missiles, Pulse Mines, Phase Lance) and consumes ammo', () => {
      const ws = new WeaponSystem();
      ws.reset();

      const mockPlayer = {
        physics: { s: 150, d: 0, h: 0 },
        position: new THREE.Vector3(0, 0, -150),
        meshGroup: new THREE.Group()
      };

      // 1. Swarm Missiles
      ws.setSecondaryWeapon(WeaponId.SWARM_MISSILES);
      expect(ws.secondaryAmmo).toBe(6);
      ws.fireSecondary(mockPlayer);
      expect(ws.secondaryAmmo).toBe(5);

      // Check active missile in pool
      const activeMissile = ws.missilePool.find(m => m.active);
      expect(activeMissile).toBeDefined();
      expect(activeMissile.s).toBeCloseTo(152, 1);

      // 2. Pulse Mines
      ws.setSecondaryWeapon(WeaponId.PULSE_MINES);
      ws.secondaryCooldown = 0;
      ws.fireSecondary(mockPlayer);
      expect(ws.secondaryAmmo).toBe(4);

      const activeMine = ws.minePool.find(m => m.active);
      expect(activeMine).toBeDefined();

      // 3. Quantum Phase Lance
      ws.setSecondaryWeapon(WeaponId.PHASE_LANCE);
      ws.secondaryCooldown = 0;
      ws.fireSecondary(mockPlayer);
      expect(ws.secondaryAmmo).toBe(2); // Costs 2 ammo
      expect(ws.lanceActiveTimer).toBeGreaterThan(0);
      expect(ws.lanceMesh.visible).toBe(true);
    });

    it('tracks lock-on targets ahead along track spline', () => {
      const ws = new WeaponSystem();
      ws.reset();

      const mockPlayer = {
        physics: { s: 200, d: 0, h: 0 },
        position: new THREE.Vector3(0, 0, -200)
      };

      const candidateTargets = [
        { s: 235, d: 0.5, active: true },
        { s: 350, d: 0.0, active: true } // Too far (> 55m)
      ];

      ws.update(0.1, mockPlayer, candidateTargets);
      expect(ws.lockedTarget).toBe(candidateTargets[0]);
      expect(ws.lockProgress).toBeGreaterThan(0);
    });
  });

  describe('4 Sector Mega-Boss Fleet', () => {
    it('procedurally builds 3D models for all 4 Sector Mega-Bosses', () => {
      const bossIds = [
        BossId.OMEGA_DREADNOUGHT,
        BossId.VALKYRIE_MECH,
        BossId.CERBERUS_TRAIN,
        BossId.CHRONOS_CORE
      ];

      for (const id of bossIds) {
        const model = BossFleetFactory.createBossModel(id);
        expect(model.root).toBeInstanceOf(THREE.Group);
        expect(model.bossId).toBe(id);
        expect(model.coreMesh).toBeDefined();
        expect(model.maxGenHealth).toBeGreaterThan(10);
        expect(model.maxCoreHealth).toBeGreaterThan(30);
      }
    });

    it('warps a boss in at the same speed at every frame rate', () => {
      const zAfterHalfSecond = (fps) => {
        const boss = new BossManager();
        boss.spawn(-100);
        boss.position.y += 500; // stay in the warp-in state for the whole test
        for (let i = 0; i < fps / 2; i++) boss.update(1 / fps, 0, 0, -100);
        expect(boss.state).toBe(BossState.WARPING_IN);
        return boss.position.z;
      };
      expect(Math.abs(zAfterHalfSecond(144) - zAfterHalfSecond(60))).toBeLessThan(0.5);
      expect(Math.abs(zAfterHalfSecond(30) - zAfterHalfSecond(60))).toBeLessThan(0.5);
    });

    it('manages boss state, exposes get active, and handles multi-phase combat', () => {
      const bm = new BossManager();
      expect(bm.active).toBe(false);

      bm.spawn(-50, BossId.OMEGA_DREADNOUGHT);
      expect(bm.active).toBe(true);
      expect(bm.state).toBe(BossState.WARPING_IN);

      // Complete warp-in
      for (let i = 0; i < 50; i++) {
        bm.update(0.05, 0, 0, -50);
      }
      expect(bm.state).toBe(BossState.PHASE_1);

      // Cannot damage core while generators are alive
      const initialCoreHealth = bm.coreHealth;
      bm.takeDamage('core', 5);
      expect(bm.coreHealth).toBe(initialCoreHealth);

      // Destroy Generators
      bm.takeDamage('left_gen', 25);
      expect(bm.leftGenHealth).toBe(0);
      bm.takeDamage('right_gen', 25);
      expect(bm.rightGenHealth).toBe(0);

      // Triggers Phase 2
      expect(bm.state).toBe(BossState.PHASE_2);

      // Now core can be damaged
      bm.takeDamage('core', 20);
      expect(bm.coreHealth).toBeLessThan(initialCoreHealth);

      // Deplete core health to trigger death sequence
      bm.takeDamage('core', 40);
      expect(bm.state).toBe(BossState.DYING);
    });
  });

  describe('Game Modes & Race Director', () => {
    it('initializes 4 dedicated game mode rulesets and sequences boss gauntlet', () => {
      const gmd = new GameModeDirector();
      gmd.startSession(GameModeId.GRAND_PRIX);
      expect(gmd.spec.hasLaps).toBe(true);
      expect(gmd.spec.hasRivals).toBe(true);

      gmd.startSession(GameModeId.BOSS_GAUNTLET);
      expect(gmd.spec.hasBoss).toBe(true);
      expect(gmd.getNextGauntletBoss()).toBe(BossId.OMEGA_DREADNOUGHT);
      expect(gmd.getNextGauntletBoss()).toBe(BossId.VALKYRIE_MECH);
      expect(gmd.getNextGauntletBoss()).toBe(BossId.CERBERUS_TRAIN);
      expect(gmd.getNextGauntletBoss()).toBe(BossId.CHRONOS_CORE);
      expect(gmd.getNextGauntletBoss()).toBeNull();
    });

    it('generates dynamic race contracts, tracks progress, and executes augment drafts', () => {
      const rd = new RaceDirector();
      rd.startRaceSession(0);

      expect(rd.activeContracts.length).toBe(3);
      const contract = rd.activeContracts[0];

      rd.incrementContract(contract.id, contract.target);
      expect(contract.completed).toBe(true);

      // Mid-Run Augment Draft
      const draft = rd.generateAugmentDraft();
      expect(draft.length).toBe(3);

      rd.selectAugment(draft[0].id);
      expect(rd.hasAugment(draft[0].id)).toBe(true);

      // Sector Split Timing
      rd.sectorTimer = 29.4;
      const split = rd.recordSectorSplit(0);
      expect(split.splitTime).toBe(29.4);
      expect(rd.sectorTimer).toBe(0);
    });
  });
});
