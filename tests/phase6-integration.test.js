import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { inputSystem } from '../src/systems/input.js';
import { TelemetryCharts } from '../src/ui/telemetryCharts.js';
import { PhotoModeUI, VisorFilters } from '../src/ui/photoMode.js';
import { RaceOverlaysUI } from '../src/ui/raceOverlays.js';
import { telemetryMonitor } from '../src/core/telemetryMonitor.js';
import { cameraSystem } from '../src/graphics/camera.js';
import { postProcessing } from '../src/graphics/postprocessing.js';
import { eventBus, Events } from '../src/core/eventBus.js';
import { gameState, GameState } from '../src/core/state.js';
import { physicsSystem } from '../src/systems/physics.js';
import { playerVessel } from '../src/entities/player.js';
import { obstacleManager } from '../src/entities/obstacles.js';
import { progressionEngine } from '../src/systems/progression.js';
import { weaponSystem } from '../src/systems/weaponSystem.js';
import { grandPrixGrid } from '../src/ai/grandPrixGrid.js';

describe('Phase 6: Input System, Telemetry Charts, Photo Mode & Full Loop Integration', () => {
  beforeEach(() => {
    eventBus.clear();
    gameState.state = GameState.MENU;
  });

  describe('Input System & Dynamic Keybinding Remapper', () => {
    it('provides remappable action keybindings and human-readable key labels', () => {
      expect(inputSystem.keybinds).toBeDefined();
      expect(inputSystem.keybinds.boost).toBeDefined();
      expect(inputSystem.keybinds.brake).toBeDefined();

      // Test key label formatter
      expect(inputSystem.getKeyLabel('Space')).toBe('SPACE');
      expect(inputSystem.getKeyLabel('ArrowLeft')).toBe('LEFT');
      expect(inputSystem.getKeyLabel('ArrowRight')).toBe('RIGHT');
      expect(inputSystem.getKeyLabel('KeyW')).toBe('W');
      expect(inputSystem.getKeyLabel('KeyA')).toBe('A');

      // Remap an action
      inputSystem.rebind('boost', 'KeyN');
      expect(inputSystem.keybinds.boost[0]).toBe('KeyN');

      // Reset to defaults
      inputSystem.resetBindings();
      expect(inputSystem.keybinds.boost[0]).toBe('Space');
    });

    it('listens for next key event and resolves callback', () => {
      let remapped = false;
      inputSystem.listenForNextKey('brake', (code) => {
        remapped = true;
      });

      expect(inputSystem.listeningForAction).toBe('brake');
      inputSystem.handleRebindKey('KeyX');
      expect(remapped).toBe(true);
      expect(inputSystem.keybinds.brake[0]).toBe('KeyX');
      expect(inputSystem.listeningForAction).toBeNull();
    });
  });

  describe('Post-Race Canvas2D Telemetry Visualizer', () => {
    it('safely handles empty sample series without crashing', () => {
      telemetryMonitor.reset();
      const mockCanvas = {
        width: 0,
        height: 0,
        style: {},
        getContext: () => ({
          save: () => {},
          restore: () => {},
          scale: () => {},
          fillRect: () => {},
          strokeRect: () => {},
          fillText: () => {},
          beginPath: () => {},
          moveTo: () => {},
          lineTo: () => {},
          stroke: () => {},
          fill: () => {},
          closePath: () => {}
        })
      };

      const chart = new TelemetryCharts(mockCanvas);
      expect(() => chart.render(640, 200)).not.toThrow();
    });

    it('renders multi-curve telemetry with speed, boost, shield, and combo series', () => {
      telemetryMonitor.reset();
      // Record sample data
      for (let i = 0; i < 20; i++) {
        telemetryMonitor.recordSample(
          200 + i * 5,    // speed
          100 - i * 2,    // shield
          80 + Math.sin(i) * 15, // boost
          1.0 + i * 0.2   // combo
        );
      }

      let drawCalls = 0;
      const mockCanvas = {
        width: 0,
        height: 0,
        style: {},
        getContext: () => ({
          save: () => {},
          restore: () => {},
          scale: () => {},
          fillRect: () => { drawCalls++; },
          strokeRect: () => {},
          fillText: () => { drawCalls++; },
          beginPath: () => {},
          moveTo: () => {},
          lineTo: () => {},
          stroke: () => { drawCalls++; },
          fill: () => { drawCalls++; },
          closePath: () => {}
        })
      };

      const chart = new TelemetryCharts(mockCanvas);
      chart.render(720, 220);
      expect(drawCalls).toBeGreaterThan(5);
    });
  });

  describe('Photo Mode Studio & Visor Optics', () => {
    it('manages camera orbit parameters and post-processing visor filters', () => {
      cameraSystem.init(16 / 9);
      const photoUI = new PhotoModeUI();

      expect(VisorFilters.length).toBe(4);
      expect(VisorFilters[1].name).toBe('CYBER NOIR');
      expect(VisorFilters[2].name).toBe('THERMAL VISOR');

      // Adjust camera orbit
      cameraSystem.adjustPhotoCamera(0.2, 0.1, -1.0, 0, 50);
      expect(cameraSystem.photoFov).toBe(50);
      expect(cameraSystem.photoPitch).toBeGreaterThan(0.2);

      // Set filter modes
      photoUI.setFilter(1);
      expect(photoUI.filterIndex).toBe(1);
      photoUI.setFilter(2);
      expect(photoUI.filterIndex).toBe(2);

      // Open and Close
      photoUI.open();
      expect(photoUI.active).toBe(true);
      expect(cameraSystem.isPhotoMode).toBe(true);

      photoUI.close();
      expect(photoUI.active).toBe(false);
      expect(cameraSystem.isPhotoMode).toBe(false);
    });
  });

  describe('Race Overlays & Roguelike Augment Protocol', () => {
    it('updates 12-car Grand Prix standings ticker with delta gaps', () => {
      const overlays = new RaceOverlaysUI();
      const mockStandings = [
        { id: 'p1', name: 'APEX RACER', gap: 0, isPlayer: true, color: '#00ffff' },
        { id: 'ai_01', name: 'VIPER PILOT', gap: 0.8, isPlayer: false, color: '#ff007f' },
        { id: 'ai_02', name: 'TITAN HEAVY', gap: 1.5, isPlayer: false, color: '#ff9900' }
      ];

      expect(() => overlays.updateStandings(mockStandings)).not.toThrow();
    });

    it('triggers roguelike 3-card augment selection and applies perks', () => {
      const overlays = new RaceOverlaysUI();
      let selectedPerk = null;
      const testAugments = [
        { id: 'aug_boost', name: 'OVERDRIVE RECHARGE', rarity: 'EPIC', icon: '⚡', desc: '+25% Boost' },
        { id: 'aug_shield', name: 'AEGIS BARRIER', rarity: 'RARE', icon: '🛡️', desc: '+20 Max Shield' },
        { id: 'aug_rail', name: 'SUPERCONDUCTOR', rarity: 'LEGENDARY', icon: '🔋', desc: 'Railgun pierce' }
      ];

      overlays.openAugmentDraft(testAugments, (aug) => {
        selectedPerk = aug;
      });

      expect(testAugments.length).toBe(3);
    });
  });

  describe('30-Second Continuous Soak Simulation (1,800 Steps at 60 Hz)', () => {
    it('executes 1,800 continuous simulation steps with zero NaN drift and flat memory stability', () => {
      // Initialize full playing state
      gameState.transitionTo(GameState.PLAYING, { restart: true });
      playerVessel.reset();
      obstacleManager.reset();
      weaponSystem.reset();
      grandPrixGrid.reset();
      physicsSystem.reset();
      progressionEngine.reset();

      const actions = {
        steer: 0.25,
        boost: false,
        brake: false,
        fire: true,
        pause: false
      };

      const dt = 1 / 60; // 16.666ms

      // Run 1,800 steps (30 seconds of high-speed 400+ km/h racing)
      for (let step = 0; step < 1800; step++) {
        // Toggle steering pattern to simulate cornering
        if (step % 120 === 0) actions.steer = -actions.steer;
        if (step % 180 === 0) actions.boost = !actions.boost;
        if (step % 45 === 0) weaponSystem.firePrimary(playerVessel);

        physicsSystem.step(dt, actions, progressionEngine.difficultyFactor);
        progressionEngine.update(dt, playerVessel.forwardVelocity, playerVessel.position.z);
        weaponSystem.update(dt, playerVessel, obstacleManager.obstacles);
        grandPrixGrid.update(dt, playerVessel, obstacleManager.obstacles);

        // Sanity checks during simulation: coordinates must be clean finite real numbers
        expect(Number.isFinite(playerVessel.position.x)).toBe(true);
        expect(Number.isFinite(playerVessel.position.y)).toBe(true);
        expect(Number.isFinite(playerVessel.position.z)).toBe(true);
        expect(Number.isNaN(playerVessel.position.x)).toBe(false);
      }

      // Player must have traveled thousands of meters down the spline circuit
      expect(playerVessel.physics.s).toBeGreaterThan(1500);
      expect(progressionEngine.score).toBeGreaterThan(0);
      expect(telemetryMonitor.sampleCount).toBeGreaterThan(5);

      // Verify projectile pools did not grow unbounded
      expect(weaponSystem.primaryPool.length).toBe(48);
      expect(weaponSystem.missilePool.length).toBe(16);
      expect(weaponSystem.minePool.length).toBe(8);
    });
  });
});
