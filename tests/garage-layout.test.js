// @vitest-environment jsdom
import './helpers/noCanvas.js';
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { QuickRaceUI } from '../src/ui/quickRaceUI.js';
import { CameraSystem } from '../src/graphics/camera.js';
import { trackManager } from '../src/entities/track.js';

describe('garage layout', () => {
  it('keeps car selection independent of race setup and reports the chosen lap count', () => {
    const html = readFileSync('index.html', 'utf8');
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    const session = { configure: raw => raw, pbStore: { get: () => null } };
    new QuickRaceUI(session, { storage: null }).init();
    expect(document.querySelectorAll('.hangar-panel .ship-pill')).toHaveLength(8);
    expect(document.querySelectorAll('.race-panel .quick-race-row label')).toHaveLength(4);
    expect(document.querySelectorAll('#input-run-seed')).toHaveLength(1);
    expect(document.querySelector('.race-panel #btn-launch')).toBeTruthy();
    const laps = document.querySelector('#qr-laps');
    for (const n of [1, 4]) {
      laps.value = String(n);
      laps.dispatchEvent(new Event('change'));
      expect(document.querySelector('.quick-race-subtitle').textContent).toContain(n === 1 ? '1 lap ·' : '4 laps ·');
    }
  });

  it.each([[390, 844], [768, 1024], [1080, 720], [1536, 696]])('frames the car at %i x %i and resets the race view', (width, height) => {
    const rig = new CameraSystem();
    rig.init(width / height);
    rig.setAspect(width, height);
    rig.setHangarMode(true);
    rig.update(1 / 60);
    rig.camera.updateMatrixWorld();
    const center = new Vector3(0, 0.55, 0).project(rig.camera);
    expect(center.x).toBeCloseTo(0);
    const y = height * (1 - center.y) / 2;
    if (width < 1080) {
      expect(y).toBeGreaterThan(120);
      expect(y).toBeLessThan(height * 0.38);
    } else {
      expect(y).toBeCloseTo(height / 2);
    }
    rig.setHangarMode(false);
    expect(rig.camera.view?.enabled ?? false).toBe(false);
    expect(rig.camera.aspect).toBeCloseTo(width / height);
  });

  it('swaps the road for the vehicle platform only in the garage', () => {
    for (const active of [true, false]) {
      trackManager.setShowroom(active);
      expect(trackManager.showroom.visible).toBe(active);
      expect(trackManager.chunks.every(c => c.group.visible !== active)).toBe(true);
    }
  });
});
