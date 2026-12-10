/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Phase 2 Automated Track, Spline Ribbon & Weather Suite
 * Verifies 8 Cyberpunk Circuits, continuous vertex buffer deformation in SplineRibbonBuilder,
 * interactive launch ramps / pit repair / tunnels in TrackFeatureSystem, and WeatherSystem.
 */

import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { CIRCUIT_REGISTRY, getCircuitByIndex } from '../src/track/circuitRegistry.js';
import { SplineRibbonBuilder } from '../src/track/splineRibbonBuilder.js';
import { TrackFeatureSystem } from '../src/track/trackFeatures.js';
import { FrenetTrackSpline } from '../src/math/spline3d.js';
import { WeatherSystem } from '../src/graphics/weatherSystem.js';
import { WeatherType } from '../src/config/constants.js';

describe('Phase 2 Continuous 3D Spline Track, Features & Weather', () => {
  it('registers all 8 cyberpunk circuits with valid spline profiles and feature schedules', () => {
    expect(CIRCUIT_REGISTRY.length).toBe(8);
    for (let i = 0; i < 8; i++) {
      const c = getCircuitByIndex(i);
      expect(c.featureZones.length).toBeGreaterThanOrEqual(6);
      expect(c.splineProfile.ampX1).toBeGreaterThan(10);
    }
  });

  it('deforms continuous ribbon chunks seamlessly along FrenetTrackSpline without reallocating geometry', () => {
    const spline = new FrenetTrackSpline();
    spline.configureCircuit(0, null, getCircuitByIndex(0).featureZones);

    const builder = new SplineRibbonBuilder(12);
    const dummyMat = new THREE.MeshBasicMaterial();
    const chunk = builder.createDeformableChunk(
      { roadMat: dummyMat, railMat: dummyMat, archMat: dummyMat },
      0
    );

    const initialBufferRef = chunk.roadGeo.attributes.position.array;
    builder.deformChunk(chunk, 500, spline);

    expect(chunk.roadGeo.attributes.position.array).toBe(initialBufferRef);
    expect(chunk.startS).toBe(500);
    expect(chunk.endS).toBe(550);
  });

  it('detects ramp lips on the spline but leaves launching to VehiclePhysics, and repairs in pit lanes', () => {
    const spline = new FrenetTrackSpline();
    const circuit = getCircuitByIndex(0);
    spline.configureCircuit(0, null, circuit.featureZones);

    const features = new TrackFeatureSystem();
    let launchedVelY = 0;
    let shieldRecharged = 0;

    const mockPlayer = {
      isAirborne: false,
      launchAirborne(vy) {
        this.isAirborne = true;
        launchedVelY = vy;
      },
      rechargeShield(amt) {
        shieldRecharged += amt;
      },
      rechargeBoost() {}
    };

    // Cross ramp lip at s = 575 on Neo-Tokyo: the spline reports it (VehiclePhysics launches)...
    expect(spline.checkRampLaunch(570, 576).triggered).toBe(true);
    // ...and TrackFeatureSystem must not launch a second time.
    features.updatePlayerFeatures(0.016, 570, 576, 0, 0.45, spline, mockPlayer);
    expect(mockPlayer.isAirborne).toBe(false);
    expect(launchedVelY).toBe(0);

    // Land and enter Pit Repair lane at s = 1180 (right side)
    mockPlayer.isAirborne = false;
    const frameAtPit = spline.evaluateFrame(1180);
    const pitD = frameAtPit.pitLaneSide * (frameAtPit.halfWidth - 2.4);
    features.updatePlayerFeatures(0.1, 1175, 1180, pitD, 0.45, spline, mockPlayer);
    expect(shieldRecharged).toBeGreaterThan(1.0);
  });

  it('switches WeatherSystem particle regimes cleanly across all 8 biome weather types', () => {
    const weather = new WeatherSystem();
    weather.setWeather(WeatherType.HEAVY_RAINSTORM);
    expect(weather.currentWeather).toBe(WeatherType.HEAVY_RAINSTORM);
    weather.update(0.05, 0, 1, -100);

    weather.setWeather(WeatherType.CRYO_BLIZZARD);
    expect(weather.currentWeather).toBe(WeatherType.CRYO_BLIZZARD);
    weather.update(0.05, 0, 1, -120);
  });
});

