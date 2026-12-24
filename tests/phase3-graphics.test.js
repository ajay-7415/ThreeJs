import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import {
  HexShieldShader,
  GhostCarShader,
  BoostPortalShader,
  WetRoadOverlayShader,
  HoloBillboardShader,
  SingularityVortexShader,
  EnergyBeamShader,
  ExhaustFlameShader,
  createHexShieldMaterial,
  createGhostMaterial,
  createBoostPortalMaterial,
  createWetRoadMaterial,
  createHoloBillboardMaterial,
  createSingularityMaterial,
  createEnergyBeamMaterial,
  createExhaustFlameMaterial,
  shaderRegistry
} from '../src/graphics/shaders/shaderLibrary.js';
import { CyberWarpShader, PostProcessingEngine } from '../src/graphics/postprocessing.js';
import { CameraSystem } from '../src/graphics/camera.js';
import { RenderEngine } from '../src/graphics/renderer.js';
import { CameraModeId } from '../src/config/constants.js';
import { eventBus, Events } from '../src/core/eventBus.js';

describe('Phase 3: Graphics, Shaders, Post-Processing & 5-Mode Camera', () => {
  beforeEach(() => {
    shaderRegistry.clear();
  });

  it('creates isolated ShaderMaterial instances from all 8 custom GLSL shaders and updates uTime via ShaderUniformRegistry', () => {
    const materials = [
      createHexShieldMaterial(0x00ffff, 0xff007f),
      createGhostMaterial(0x00ffff),
      createBoostPortalMaterial(0x00ff88, 0xff00cc),
      createWetRoadMaterial(0x00f0ff, 0xff0055, 0.85),
      createHoloBillboardMaterial(0x38bdf8, 0xfacc15),
      createSingularityMaterial(0xffaa00, 0xaa00ff),
      createEnergyBeamMaterial(0x00ffff, 0xffffff),
      createExhaustFlameMaterial(0x00e5ff, 0xffffff)
    ];

    expect(HexShieldShader.fragmentShader).toContain('hexCoords');
    expect(GhostCarShader.fragmentShader).toContain('fresnel');
    expect(BoostPortalShader.fragmentShader).toContain('atan');
    expect(WetRoadOverlayShader.fragmentShader).toContain('rainRipple');
    expect(HoloBillboardShader.fragmentShader).toContain('glyphMask');
    expect(SingularityVortexShader.fragmentShader).toContain('photonRing');
    expect(EnergyBeamShader.fragmentShader).toContain('plasmaWave');
    expect(ExhaustFlameShader.fragmentShader).toContain('diamond');

    for (const m of materials) {
      expect(m).toBeInstanceOf(THREE.ShaderMaterial);
      expect(m.uniforms.uTime).toBeDefined();
      shaderRegistry.register(m);
    }

    // Ensure cloned uniforms do not alias template objects
    materials[0].uniforms.uImpact.value = 0.77;
    expect(HexShieldShader.uniforms.uImpact.value).toBe(0);

    shaderRegistry.update(0.25);
    shaderRegistry.update(0.25);
    for (const m of materials) {
      expect(m.uniforms.uTime.value).toBeCloseTo(0.5, 4);
    }
  });

  it('drives CyberWarpShader and PostProcessingEngine warp, EMP wave, damage glitch, and filter modes', () => {
    expect(CyberWarpShader.fragmentShader).toContain('uEmpWave');
    expect(CyberWarpShader.fragmentShader).toContain('uDamageGlitch');
    expect(CyberWarpShader.fragmentShader).toContain('uFilterMode');

    const pp = new PostProcessingEngine();
    // Simulate initialized ShaderPass material uniforms cleanly without needing WebGL2 context
    pp.warpPass = {
      enabled: true,
      material: {
        uniforms: THREE.UniformsUtils.clone(CyberWarpShader.uniforms)
      }
    };

    pp.setFilterMode(2); // Thermal visor
    expect(pp.warpPass.material.uniforms.uFilterMode.value).toBe(2);

    pp.setWarpEffects(0.9, 0.8, 1.0, 0.75, 0.016);
    expect(pp.warpPass.material.uniforms.uSpeedRatio.value).toBeCloseTo(0.9, 3);
    expect(pp.warpPass.material.uniforms.uBoostKick.value).toBeCloseTo(0.8, 3);
    expect(pp.warpPass.material.uniforms.uEmpWave.value).toBeCloseTo(1.0, 3);
    expect(pp.warpPass.material.uniforms.uDamageGlitch.value).toBeCloseTo(0.75, 3);

    // Decay check over subsequent steps
    pp.setWarpEffects(0.4, 0.0, 0.0, 0.0, 0.25);
    expect(pp.warpPass.material.uniforms.uEmpWave.value).toBeLessThan(0.5);
    expect(pp.warpPass.material.uniforms.uDamageGlitch.value).toBeLessThan(0.35);
  });

  it('cycles all 4 racing camera modes, toggles Rear View, and bounds Photo Mode orbit', () => {
    const camSys = new CameraSystem();
    camSys.init(16 / 9);
    camSys.setHangarMode(false);

    expect(camSys.mode).toBe(CameraModeId.CHASE_DYNAMIC);
    expect(camSys.cycleMode()).toBe(CameraModeId.CHASE_FAR);
    expect(camSys.cycleMode()).toBe(CameraModeId.COCKPIT_3D);
    expect(camSys.cycleMode()).toBe(CameraModeId.HOOD_BUMPER);
    expect(camSys.cycleMode()).toBe(CameraModeId.CHASE_DYNAMIC);

    eventBus.emit(Events.REAR_VIEW_TOGGLE, true);
    expect(camSys.isRearView).toBe(true);
    eventBus.emit(Events.REAR_VIEW_TOGGLE, false);
    expect(camSys.isRearView).toBe(false);

    camSys.setPhotoMode(true);
    camSys.adjustPhotoCamera(0.5, 5.0, -10.0, 2.0, 200);
    expect(camSys.photoPitch).toBeLessThanOrEqual(1.25);
    expect(camSys.photoRadius).toBeGreaterThanOrEqual(2.6);
    expect(camSys.photoRoll).toBeLessThanOrEqual(0.6);
    expect(camSys.camera.fov).toBeLessThanOrEqual(95);

    const playerPos = new THREE.Vector3(2.5, 0.5, -120);
    camSys.update(1 / 60, playerPos, 10, false, false);
    expect(Number.isFinite(camSys.camera.position.x)).toBe(true);
    expect(Number.isFinite(camSys.camera.position.y)).toBe(true);
    expect(Number.isFinite(camSys.camera.position.z)).toBe(true);
  });

  it('respects reduced-motion shake suppression and RenderEngine lightning pulse decay', () => {
    const camSys = new CameraSystem();
    camSys.init(16 / 9);
    camSys.reducedMotion = true;
    camSys.addTrauma(0.9);
    expect(camSys.trauma).toBe(0);

    const engine = new RenderEngine();
    engine.scene = new THREE.Scene();
    engine.scene.fog = new THREE.FogExp2(0x050814, 0.0085);
    engine.scene.background = new THREE.Color(0x020510);
    engine.ambientLight = new THREE.AmbientLight(0x111c38, 1.35);
    engine.keyLight = new THREE.DirectionalLight(0x00ffff, 2.5);
    engine.playerLight = new THREE.PointLight(0x00ffff, 2.0, 25);
    engine.bossLight = new THREE.PointLight(0xff0055, 0.0, 50);

    engine._bindEvents();
    eventBus.emit(Events.LIGHTNING_FLASH, 0.9);
    expect(engine.lightningIntensity).toBeCloseTo(0.85, 3);

    engine.updateLights(0.25, new THREE.Vector3(0, 0, -50), 0x00ffff, 0.6, null);
    expect(engine.lightningIntensity).toBeLessThan(0.3);
    expect(engine.bossLight.visible).toBe(false); // costs nothing without a boss
    engine.updateLights(0.25, new THREE.Vector3(0, 0, -50), 0x00ffff, 0.6, new THREE.Vector3(0, 5, -90));
    expect(engine.bossLight.visible).toBe(true);

    engine.setExposure(9.9);
    expect(engine.baseExposure).toBeLessThanOrEqual(2.4);
  });
});

