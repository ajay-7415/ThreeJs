// @vitest-environment jsdom
/**
 * Phase 8 (Expansion Phase 1c) — Licence drill live progress, HUD and the
 * steer test's pooled 3D gates.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { LicenceRun } from '../src/race/licenceRun.js';
import { LicenceGates, GATE_POST, GATE_COLORS } from '../src/race/licenceGates.js';
import { LicenceHud, licenceProgressView, medalMarksText, formatTimeLeft } from '../src/ui/licenceHud.js';
import { getLicenceTest, LicenceId } from '../src/career/licenceTests.js';
import { EventBus, Events } from '../src/core/eventBus.js';
import { trackSpline, createTrackFrame } from '../src/math/spline3d.js';
import { CONFIG } from '../src/config/constants.js';

const STEP = CONFIG.PHYSICS.STEP;

function launchFor(id) {
  const t = getLicenceTest(id);
  return { kind: 'licence', testId: t.id, circuitId: t.circuitId, timeLimitSec: t.timeLimitSec, objective: t.objective, thresholds: t.thresholds, seed: 'x', shipId: 0 };
}

function makeCar() {
  return { physics: { s: 0, d: 0, pitch: 0, isDrifting: false, isAirborne: false }, forwardVelocity: 60, isBoosting: false };
}

/** Drive the slalom: line up on each gate's lane, except the gates listed in `miss`. */
function driveSlalom(run, { miss = [], speed = 60 } = {}) {
  const gates = getLicenceTest(LicenceId.STEER).objective.gates;
  const car = makeCar();
  car.forwardVelocity = speed;
  let guard = 0;
  while (run.active && guard++ < 60 * 40) {
    car.physics.s += speed * STEP;
    const next = gates.find((g) => g.s >= car.physics.s - 1) || gates[gates.length - 1];
    const idx = gates.indexOf(next);
    car.physics.d = miss.includes(idx) ? -next.d || 8 : next.d;
    run.afterStep(STEP, car);
  }
  return car;
}

function recorder() {
  const calls = [];
  return {
    calls,
    onLicenceStart: (run) => calls.push(['start', run.test.testId]),
    onLicenceStep: () => {
      if (calls.at(-1)?.[0] !== 'step') calls.push(['step']);
    },
    onLicenceGate: (i, cleared) => calls.push(['gate', i, cleared]),
    onLicenceEnd: (run, ev) => calls.push(['end', ev ? ev.passed : null])
  };
}

describe('LicenceRun live progress and observers', () => {
  it('tracks gates as they are passed, matching the grader', () => {
    const run = new LicenceRun({ bus: new EventBus() });
    const rec = recorder();
    run.addObserver(rec);
    run.start(launchFor(LicenceId.STEER));
    driveSlalom(run, { miss: [2] });
    expect(run.gateIndex).toBe(6);
    expect(run.gatesCleared).toBe(5);
    expect(run.evaluation.details.gatesCleared).toBe(5);
    const gates = rec.calls.filter((c) => c[0] === 'gate');
    expect(gates).toEqual([0, 1, 2, 3, 4, 5].map((i) => ['gate', i, i !== 2]));
    expect(rec.calls[0]).toEqual(['start', 'steer']);
    expect(rec.calls.at(-1)).toEqual(['end', false]);
  });

  it('a clean slalom passes and the grader agrees', () => {
    const run = new LicenceRun({ bus: new EventBus() });
    run.start(launchFor(LicenceId.STEER));
    driveSlalom(run, { speed: 60 });
    expect(run.gatesCleared).toBe(6);
    expect(run.evaluation.passed).toBe(true);
    expect(run.evaluation.medal).toBe('gold');
  });

  it('tracks drift time, landings, top speed and targets', () => {
    const bus = new EventBus();
    const run = new LicenceRun({ bus });
    run.start(launchFor(LicenceId.DRIFT));
    const car = makeCar();
    car.physics.isDrifting = true;
    for (let i = 0; i < 120; i++) run.afterStep(STEP, car);
    expect(run.driftSec).toBeCloseTo(119 * STEP, 5);

    run.start(launchFor(LicenceId.AIR));
    const air = makeCar();
    const land = (pitch) => {
      air.physics.isAirborne = true;
      run.afterStep(STEP, air);
      air.physics.isAirborne = false;
      air.physics.pitch = pitch;
      run.afterStep(STEP, air);
    };
    land(0.1);
    land(0.6);
    expect(run.landings).toBe(2);
    expect(run.cleanLandings).toBe(1);

    run.start(launchFor(LicenceId.BOOST));
    const fast = makeCar();
    fast.forwardVelocity = 123;
    run.afterStep(STEP, fast);
    expect(run.topSpeed).toBe(123);

    run.start(launchFor(LicenceId.WEAPONS));
    bus.emit(Events.DRONE_DESTROYED);
    bus.emit(Events.DRONE_DESTROYED);
    expect(licenceProgressView(run)).toMatchObject({ label: 'TARGETS', value: '2/8', ratio: 0.25 });
  });

  it('notifies observers of an aborted drill once, and unsubscribes', () => {
    const run = new LicenceRun({ bus: new EventBus() });
    const rec = recorder();
    const off = run.addObserver(rec);
    run.start(launchFor(LicenceId.STEER));
    run.stop();
    run.stop();
    expect(rec.calls.filter((c) => c[0] === 'end')).toEqual([['end', null]]);
    off();
    run.start(launchFor(LicenceId.STEER));
    expect(rec.calls.filter((c) => c[0] === 'start')).toHaveLength(1);
  });

  it('restarting a drill ends the old one before starting the new one', () => {
    const run = new LicenceRun({ bus: new EventBus() });
    const rec = recorder();
    run.addObserver(rec);
    run.start(launchFor(LicenceId.STEER));
    run.start(launchFor(LicenceId.STEER));
    expect(rec.calls.map((c) => c[0])).toEqual(['start', 'end', 'start']);
    expect(run.gateIndex).toBe(0);
  });
});

describe('Licence HUD text', () => {
  it('formats progress for every objective', () => {
    const base = { distance: 350, topSpeed: 112, driftSec: 4.25, landings: 2, cleanLandings: 1, gatesCleared: 2, gateIndex: 3, targetsDestroyed: 0 };
    const view = (id) => licenceProgressView({ ...base, test: launchFor(id) });
    expect(view('steer')).toEqual({ label: 'GATES', value: '2/6', ratio: 0.5, detail: '1 MISSED · FINISH 350/700 M' });
    expect(view('boost')).toMatchObject({ label: 'DISTANCE', value: '350/1800 M', detail: 'TOP SPEED 112/110 M/S ✓' });
    expect(view('drift')).toMatchObject({ label: 'DRIFT', value: '4.3/6 S' });
    expect(view('air')).toMatchObject({ label: 'CLEAN LANDINGS', value: '1/2', ratio: 0.5, detail: '1 ROUGH' });
    expect(licenceProgressView({ ...base, test: null })).toMatchObject({ label: 'OBJECTIVE', ratio: 0 });
  });

  it('shows medal marks and time left', () => {
    expect(medalMarksText('steer')).toBe('GOLD ≤ 15 S · SILVER ≤ 18 S · BRONZE ≤ 24 S');
    expect(medalMarksText('drift')).toBe('GOLD ≥ 12 S · SILVER ≥ 9 S · BRONZE ≥ 6 S');
    expect(medalMarksText('air')).toContain('RAD PITCH');
    expect(medalMarksText('nope')).toBe('');
    expect(formatTimeLeft(12.345)).toBe('12.3 S');
    expect(formatTimeLeft(-1)).toBe('0.0 S');
  });
});

describe('LicenceHud', () => {
  let host;
  let hud;
  let run;
  beforeEach(() => {
    document.body.replaceChildren();
    host = document.createElement('div');
    document.body.appendChild(host);
    hud = new LicenceHud({ doc: document, host: () => host });
    run = new LicenceRun({ bus: new EventBus() });
    run.addObserver(hud);
  });

  it('appears on start with the brief, clock and objective', () => {
    run.start(launchFor(LicenceId.STEER));
    const el = host.querySelector('.licence-hud');
    expect(el).not.toBe(null);
    expect(el.getAttribute('aria-label')).toBe('Licence test');
    expect(el.querySelector('.licence-hud-name').textContent).toBe('LICENCE // SLALOM CERTIFICATION');
    expect(el.querySelector('.licence-hud-brief').textContent).toBe(getLicenceTest('steer').brief);
    expect(el.querySelector('.licence-hud-time').textContent).toBe('24.0 S');
    expect(el.querySelector('.licence-hud-value').textContent).toBe('0/6');
    expect(el.querySelector('[role="progressbar"]').getAttribute('aria-valuenow')).toBe('0');
    expect(el.querySelector('.licence-hud-medals').textContent).toContain('GOLD');
  });

  it('counts down at 10 Hz, warns near the end and announces gates', () => {
    run.start(launchFor(LicenceId.STEER));
    const car = makeCar();
    const timeEl = host.querySelector('.licence-hud-time');
    for (let i = 0; i < 3; i++) run.afterStep(STEP, car);
    expect(timeEl.textContent).toBe('24.0 S'); // not refreshed yet
    for (let i = 0; i < 6; i++) run.afterStep(STEP, car);
    expect(timeEl.textContent).toBe('23.9 S');

    car.physics.s = 99;
    car.physics.d = -5;
    run.afterStep(STEP, car);
    car.physics.s = 101;
    run.afterStep(STEP, car);
    expect(host.querySelector('.licence-hud-announce').textContent).toBe('GATE 1 CLEARED');
    expect(host.querySelector('.licence-hud-value').textContent).toBe('1/6');

    run.time = 20;
    for (let i = 0; i < 7; i++) run.afterStep(STEP, car);
    expect(host.querySelector('.licence-hud').classList.contains('is-warning')).toBe(true);
  });

  it('is removed when the drill finishes or is quit', () => {
    run.start(launchFor(LicenceId.DRIFT));
    run.finish();
    expect(host.querySelector('.licence-hud')).toBe(null);
    run.start(launchFor(LicenceId.DRIFT));
    expect(host.querySelectorAll('.licence-hud')).toHaveLength(1);
    run.stop();
    expect(host.querySelector('.licence-hud')).toBe(null);
  });

  it('does nothing without a document', () => {
    const headless = new LicenceHud({ doc: null });
    const r = new LicenceRun({ bus: new EventBus() });
    r.addObserver(headless);
    r.start(launchFor(LicenceId.STEER));
    r.afterStep(STEP, makeCar());
    r.stop();
    expect(headless.el).toBe(null);
  });
});

describe('LicenceGates', () => {
  let scene;
  let gates;
  let run;
  beforeEach(() => {
    scene = new THREE.Scene();
    gates = new LicenceGates(scene);
    run = new LicenceRun({ bus: new EventBus() });
    run.addObserver(gates);
  });

  it('stands two posts per gate at (s, d ± halfWidth) on the track', () => {
    run.start(launchFor(LicenceId.STEER));
    expect(gates.root.parent).toBe(scene);
    const spec = getLicenceTest('steer').objective.gates;
    const visible = gates.posts.filter((p) => p.visible);
    expect(visible).toHaveLength(spec.length * 2);
    const expected = new THREE.Vector3();
    const frame = createTrackFrame();
    spec.forEach((g, i) => {
      for (const [k, side] of [[0, -1], [1, 1]]) {
        trackSpline.trackToWorldSpace(g.s, g.d + side * g.halfWidth, 0, expected);
        trackSpline.evaluateFrame(g.s, frame);
        expected.addScaledVector(frame.normal, GATE_POST.HEIGHT / 2);
        expect(gates.posts[i * 2 + k].position.distanceTo(expected)).toBeLessThan(1e-6);
      }
    });
    // posts on either side of a gate are halfWidth * 2 apart
    expect(gates.posts[0].position.distanceTo(gates.posts[1].position)).toBeCloseTo(spec[0].halfWidth * 2, 3);
    expect(gates.posts[0].material.color.getHex()).toBe(GATE_COLORS.PENDING);
  });

  it('colours gates as they are cleared or missed', () => {
    run.start(launchFor(LicenceId.STEER));
    driveSlalom(run, { miss: [1] });
    // finished: gates were removed again
    expect(gates.root.parent).toBe(null);
    run.start(launchFor(LicenceId.STEER));
    gates.onLicenceGate(0, true);
    gates.onLicenceGate(1, false);
    gates.onLicenceGate(99, true);
    expect(gates.posts[0].material.color.getHex()).toBe(GATE_COLORS.CLEARED);
    expect(gates.posts[1].material).toBe(gates.posts[0].material);
    expect(gates.posts[2].material.color.getHex()).toBe(GATE_COLORS.MISSED);
    expect(gates.posts[4].material.color.getHex()).toBe(GATE_COLORS.PENDING);
  });

  it('reuses the same pooled meshes and resets them between drills', () => {
    const pool = [...gates.posts];
    const children = gates.root.children.length;
    run.start(launchFor(LicenceId.STEER));
    gates.onLicenceGate(0, false);
    run.stop();
    expect(gates.root.parent).toBe(null);
    expect(gates.posts.every((p) => !p.visible)).toBe(true);
    run.start(launchFor(LicenceId.STEER));
    expect(gates.posts).toEqual(pool);
    expect(gates.root.children).toHaveLength(children);
    expect(gates.posts[0].material.color.getHex()).toBe(GATE_COLORS.PENDING);
  });

  it('adds nothing for drills without gates', () => {
    run.start(launchFor(LicenceId.BOOST));
    expect(gates.root.parent).toBe(null);
    expect(gates.posts.some((p) => p.visible)).toBe(false);
  });
});
