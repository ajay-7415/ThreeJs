// @vitest-environment jsdom
/**
 * Expansion Phase 3 — race HUD, results panel and Quick Race setup (DOM).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { RaceHud } from '../src/ui/raceHud.js';
import { RaceResultsPanel, ordinal, describeResult } from '../src/ui/raceResultsPanel.js';
import { QuickRaceUI, QUICK_RACE_STORAGE_KEY } from '../src/ui/quickRaceUI.js';
import { EventBus, Events } from '../src/core/eventBus.js';
import { GameModeId } from '../src/config/constants.js';
import { CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';

class MemoryStorage {
  constructor() { this.map = new Map(); }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
}

describe('RaceHud', () => {
  let bus;
  let hud;
  beforeEach(() => {
    document.body.innerHTML = '<div id="hud-overlay"></div>';
    bus = new EventBus();
    hud = new RaceHud({ bus }).init();
  });

  it('shows the start lights and GO', () => {
    bus.emit(Events.RACE_SESSION_START, { laps: 3, personalBestMs: 0 });
    bus.emit(Events.RACE_COUNTDOWN, 3);
    const cd = document.getElementById('race-countdown');
    expect(cd.textContent).toBe('3');
    expect(cd.classList.contains('hidden')).toBe(false);
    bus.emit(Events.RACE_COUNTDOWN, 0);
    expect(cd.textContent).toBe('GO!');
    hud.update(2, { phase: 'RACING', isLapRace: true, elapsedMs: 0, displayLap: 1, bestLapMs: 0, config: { laps: 3 }, pb: null });
    expect(cd.classList.contains('hidden')).toBe(true);
  });

  it('writes lap, clock and best, throttled', () => {
    bus.emit(Events.RACE_SESSION_START, { laps: 3, personalBestMs: 61000 });
    const vals = () => [...document.querySelectorAll('.race-hud-val')].map((e) => e.textContent);
    expect(vals()[2]).toBe('1:01.000');
    const s = { phase: 'RACING', isLapRace: true, elapsedMs: 65432, displayLap: 2, bestLapMs: 60000, config: { laps: 3 }, pb: { lapMs: 61000 } };
    hud.update(0.016, s);
    expect(vals()).toEqual(['2/3', '1:05.432', '1:00.000']);
    s.elapsedMs = 70000;
    hud.update(0.016, s); // within the 100 ms refresh window
    expect(vals()[1]).toBe('1:05.432');
    hud.update(0.1, s);
    expect(vals()[1]).toBe('1:10.000');
  });

  it('hides the lap counter in endless modes and shows banners', () => {
    bus.emit(Events.RACE_SESSION_START, { laps: 0 });
    expect(document.querySelector('.race-hud-lap').classList.contains('hidden')).toBe(true);
    bus.emit(Events.LAP_COMPLETED, 1, 62000, true);
    const banner = document.getElementById('race-banner');
    expect(banner.textContent).toContain('PERSONAL BEST');
    bus.emit(Events.FINAL_LAP_TRIGGER, 3);
    expect(banner.textContent).toBe('FINAL LAP');
    hud.update(5, { phase: 'RACING', isLapRace: false, elapsedMs: 0, displayLap: 1, bestLapMs: 0, config: { laps: 0 }, pb: null });
    expect(banner.classList.contains('hidden')).toBe(true);
  });

  it('dispose removes DOM and listeners', () => {
    hud.dispose();
    expect(document.getElementById('race-hud')).toBeNull();
    expect(bus.events.get(Events.RACE_COUNTDOWN)?.length || 0).toBe(0);
  });
});

describe('RaceResultsPanel', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div class="debrief-card"><div class="debrief-chart-container"></div></div>';
  });

  it('ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 112].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '112th']);
  });

  it('renders a Grand Prix result with laps and classification, escaping names', () => {
    const panel = new RaceResultsPanel().init();
    const root = document.getElementById('debrief-race');
    expect(root.nextElementSibling.className).toBe('debrief-chart-container');
    panel.show({
      modeId: GameModeId.GRAND_PRIX, circuitId: 'neo_tokyo', totalLaps: 2, position: 2, dnf: false,
      finishMs: 125000, elapsedMs: 125000, lapTimesMs: [63000, 62000], bestLapMs: 62000,
      personalBestMs: 62000, newPersonalBest: true,
      classification: [
        { rank: 1, isPlayer: false, name: '<img src=x onerror=alert(1)>', color: 0xff0000, gapSeconds: 0, pointsAwarded: 25 },
        { rank: 2, isPlayer: true, name: 'YOU', color: 0x00ffff, gapSeconds: 1.234, pointsAwarded: 18 }
      ]
    });
    expect(root.classList.contains('hidden')).toBe(false);
    expect(root.querySelector('.race-result-title').textContent).toBe('2nd PLACE · 2:05.000');
    expect(root.querySelector('.race-result-pb')).not.toBeNull();
    const lapRows = root.querySelectorAll('.race-lap-table tbody tr');
    expect(lapRows[0].textContent).toContain('+1.000');
    expect(lapRows[1].classList.contains('is-best')).toBe(true);
    const cls = root.querySelectorAll('.race-class-table tbody tr');
    expect(cls).toHaveLength(2);
    expect(root.querySelector('img')).toBeNull();
    expect(cls[0].querySelector('.driver').style.borderLeftColor).toBe('rgb(255, 0, 0)');
    expect(cls[1].classList.contains('is-player')).toBe(true);
    expect(cls[1].textContent).toContain('+1.23s');
  });

  it('describes DNF and endless runs', () => {
    expect(describeResult({ modeId: GameModeId.GRAND_PRIX, circuitId: 'neo_tokyo', dnf: true }).title).toBe('DID NOT FINISH');
    expect(describeResult({ modeId: GameModeId.OVERDRIVE_ENDLESS, circuitId: 'neo_tokyo', totalLaps: 0, elapsedMs: 90500 }).title).toBe('RUN TIME 1:30.500');
    expect(describeResult({ modeId: GameModeId.TIME_TRIAL, circuitId: 'neo_tokyo', totalLaps: 1, finishMs: 61000 }).title).toBe('FINISHED · 1:01.000');
  });
});

describe('QuickRaceUI', () => {
  let configured;
  const session = {
    configure: (raw) => { configured = raw; return raw; },
    pbStore: { get: (mode, circuit) => (mode === GameModeId.TIME_TRIAL && circuit === CIRCUIT_REGISTRY[2].id ? { lapMs: 59000 } : null) }
  };
  beforeEach(() => {
    configured = null;
    document.body.innerHTML = `<div class="hangar"><div class="hangar-actions"><button id="btn-launch"><span class="btn-text">X</span></button></div></div>`;
  });

  it('builds the controls before the launch buttons and configures the session', () => {
    const storage = new MemoryStorage();
    new QuickRaceUI(session, { storage }).init();
    const row = document.querySelector('.quick-race-row');
    expect(row.nextElementSibling.className).toBe('quick-race-subtitle');
    expect(document.getElementById('qr-mode').options).toHaveLength(4);
    expect(document.getElementById('qr-circuit').options).toHaveLength(CIRCUIT_REGISTRY.length);
    expect(configured.modeId).toBe(GameModeId.GRAND_PRIX);
    expect(document.querySelector('#btn-launch .btn-text').textContent).toBe('START GRAND PRIX');
  });

  it('applies changes, shows the PB, hides laps for endless and remembers the choice', () => {
    const storage = new MemoryStorage();
    new QuickRaceUI(session, { storage }).init();
    const mode = document.getElementById('qr-mode');
    const circuit = document.getElementById('qr-circuit');
    mode.value = GameModeId.TIME_TRIAL;
    mode.dispatchEvent(new Event('change'));
    circuit.value = '2';
    circuit.dispatchEvent(new Event('change'));
    expect(configured).toMatchObject({ modeId: GameModeId.TIME_TRIAL, circuitIndex: 2, laps: 2 });
    expect(document.querySelector('.quick-race-subtitle').textContent).toContain('PB 0:59.000');
    expect(document.querySelector('#btn-launch .btn-text').textContent).toBe('START TIME TRIAL');

    const laps = document.getElementById('qr-laps');
    laps.value = '5';
    laps.dispatchEvent(new Event('change'));
    expect(configured.laps).toBe(5);

    mode.value = GameModeId.OVERDRIVE_ENDLESS;
    mode.dispatchEvent(new Event('change'));
    expect(configured.laps).toBe(0);
    expect(laps.closest('label').classList.contains('hidden')).toBe(true);

    // restored on the next visit
    document.body.innerHTML = `<div class="hangar"><div class="hangar-actions"></div></div>`;
    new QuickRaceUI(session, { storage }).init();
    expect(JSON.parse(storage.getItem(QUICK_RACE_STORAGE_KEY))).toMatchObject({ modeId: GameModeId.OVERDRIVE_ENDLESS, circuitIndex: 2 });
    expect(configured).toMatchObject({ modeId: GameModeId.OVERDRIVE_ENDLESS, circuitIndex: 2 });
  });

  it('locked circuits cannot be selected and Space on a control does not bubble', () => {
    const storage = new MemoryStorage();
    storage.setItem(QUICK_RACE_STORAGE_KEY, JSON.stringify({ circuitIndex: 5 }));
    new QuickRaceUI(session, { storage, isCircuitLocked: (id) => id === CIRCUIT_REGISTRY[5].id }).init();
    expect(document.getElementById('qr-circuit').options[5].disabled).toBe(true);
    expect(configured.circuitIndex).toBe(0);

    let bubbled = false;
    window.addEventListener('keydown', () => { bubbled = true; }, { once: true });
    document.getElementById('qr-mode').dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
    expect(bubbled).toBe(false);
  });

  it('refresh() re-evaluates circuit locks (unlocked mid-session)', () => {
    const storage = new MemoryStorage();
    const locked = new Set([CIRCUIT_REGISTRY[4].id]);
    const ui = new QuickRaceUI(session, { storage, isCircuitLocked: (id) => locked.has(id) }).init();
    const opt = document.getElementById('qr-circuit').options[4];
    expect(opt.disabled).toBe(true);
    locked.clear();
    ui.refresh();
    expect(opt.disabled).toBe(false);
    expect(opt.textContent).toBe(CIRCUIT_REGISTRY[4].name);
  });
});
