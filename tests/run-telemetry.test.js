/** The result screen's top speed and the speed graph below it describe the same run. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { TelemetryMonitor, telemetryMonitor } from '../src/core/telemetryMonitor.js';
import { physicsSystem } from '../src/systems/physics.js';
import { progressionEngine } from '../src/systems/progression.js';
import { playerVessel } from '../src/entities/player.js';
import { obstacleManager, EntityType } from '../src/entities/obstacles.js';
import { trackSpline } from '../src/math/spline3d.js';
import { CONFIG } from '../src/config/constants.js';

const { STEP } = CONFIG.PHYSICS;
const drive = { steer: 0, boost: false, brake: false };
const graphPeak = (monitor) => Math.max(...monitor.speedSeries.subarray(0, monitor.sampleCount));

function newRace() {
  playerVessel.reset();
  obstacleManager.reset();
  physicsSystem.reset();
  progressionEngine.reset();
}

function run(steps, inputs = drive) {
  for (let i = 0; i < steps; i++) {
    physicsSystem.step(STEP + 1e-9, inputs, 0);
    progressionEngine.update(STEP, playerVessel.forwardVelocity, playerVessel.physics.s);
  }
}

beforeEach(() => {
  trackSpline.clearCustomTrack();
  trackSpline.configureCircuit(0);
  progressionEngine.configureForMode({ rotateCircuits: false, spawnBosses: false });
  obstacleManager.spawningEnabled = false;
  newRace();
});
afterEach(() => {
  obstacleManager.spawningEnabled = true;
  newRace();
});

describe('top speed on the result screen', () => {
  it('is the peak of the graph after a short boost between two samples', () => {
    run(70);
    run(30, { ...drive, boost: true });
    run(100);
    expect(progressionEngine.finalizeRun().topSpeed).toBe(Math.round(graphPeak(telemetryMonitor)));
  });

  it('ignores the speed a pickup pad shows for one step but the car never drives', () => {
    run(5);
    const pad = obstacleManager.collectibles.find((c) => c.type === EntityType.BOOST_PAD);
    Object.assign(pad, { active: true, x: playerVessel.position.x, y: playerVessel.position.y, z: playerVessel.position.z - 1 });
    run(1);
    expect(pad.active).toBe(false);
    run(120);
    expect(progressionEngine.finalizeRun().topSpeed).toBe(Math.round(graphPeak(telemetryMonitor)));
  });

  it('starts every race with an empty graph', () => {
    run(200, { ...drive, boost: true });
    newRace();
    expect(telemetryMonitor.sampleCount).toBe(0);
    expect(telemetryMonitor.peakSpeedKmh).toBe(0);
  });
});

describe('speed graph of a long run', () => {
  it('covers the whole run once the series is full', () => {
    const monitor = new TelemetryMonitor();
    const seconds = monitor.speedSeries.length + 100;
    for (let i = 0; i < seconds; i++) monitor.recordFrameMetrics(1, i === seconds - 50 ? 400 : 250, 100, 50, 1, 16);
    monitor.finish();
    expect(graphPeak(monitor)).toBe(400);
  });
});
