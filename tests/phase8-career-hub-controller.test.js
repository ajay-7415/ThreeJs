/**
 * Phase 8 (Expansion Phase 1b) — Career hub controller: view model, actions,
 * post-race summary model and keyboard/gamepad navigation (no DOM).
 */

import { describe, it, expect, vi } from 'vitest';
import {
  CareerHubController,
  buildSummaryView,
  keyToNavAction,
  GamepadNavigator,
  formatCountdown,
  formatRaceLength,
  driverLabel
} from '../src/ui/careerHubController.js';
import { CareerState, PLAYER_ID } from '../src/career/careerState.js';
import { LEAGUES, GRID_SIZE } from '../src/career/championshipCalendar.js';
import { LICENCE_TESTS } from '../src/career/licenceTests.js';
import { UNLOCK_NODES } from '../src/career/unlockTree.js';

const NOW = Date.UTC(2026, 11, 10, 12);

function setup({ credits = 1000, shipId = 0, career = new CareerState('HUB') } = {}) {
  const wallet = { credits };
  const deps = {
    getCareer: () => career,
    getCredits: () => wallet.credits,
    purchaseUnlock: vi.fn((id) => {
      const res = career.unlock(id, wallet.credits);
      if (res.ok) wallet.credits -= res.cost;
      return res;
    }),
    persist: vi.fn(),
    getShipId: () => shipId,
    onStartEvent: vi.fn(),
    now: () => NOW
  };
  return { controller: new CareerHubController(deps), deps, career, wallet };
}

function resultFor(career, position, extra = {}) {
  const ev = career.currentEvent;
  return { eventId: ev.id, circuitId: ev.circuitId, modeId: ev.modeId, position, ...extra };
}

describe('Hub view model', () => {
  it('describes league, event, standings and every hub section', () => {
    const { controller } = setup();
    const v = controller.buildView();
    expect(v.header).toMatchObject({ leagueName: LEAGUES[0].name, leagueNumber: 1, leagueCount: 4, season: 1, eventNumber: 1, eventCount: 6 });
    expect(v.event).toMatchObject({ id: 'rookie-1', circuitName: 'NEO-TOKYO TWILIGHT', length: '2 LAPS', entryOk: true });
    expect(v.event.rewards).toHaveLength(3);
    expect(v.standings).toHaveLength(GRID_SIZE);
    expect(v.standings.filter((r) => r.isPlayer)).toHaveLength(1);
    expect(v.standings.filter((r) => r.promotionZone)).toHaveLength(3);
    expect(v.contracts.offers).toHaveLength(3);
    expect(v.challenges).toHaveLength(6);
    expect(v.challenges[0].countdown).toBe('12h 00m');
    expect(v.licences.map((l) => l.id)).toEqual(LICENCE_TESTS.map((t) => t.id));
    expect(v.licences[0].medalLabel).toBe('NOT TAKEN');
    expect(v.unlocks.map((g) => g.kind)).toEqual(['car', 'circuit', 'weapon']);
    expect(v.unlocks.flatMap((g) => g.items)).toHaveLength(UNLOCK_NODES.length);
    expect(v.comms.nemesis).toBe(null);
  });

  it('explains locked unlocks and unmet entry requirements', () => {
    const career = new CareerState('HUB');
    while (career.eventIndex < 2) career.applyRaceResult(resultFor(career, 1), NOW);
    const { controller } = setup({ career });
    const v = controller.buildView();
    expect(v.event.requirements).toEqual([{ label: 'STEER LICENCE', met: false }]);
    expect(v.event.entryOk).toBe(false);
    const seraphim = v.unlocks[0].items.find((i) => i.id === 'car:seraphim_omega');
    expect(seraphim.canUnlock).toBe(false);
    expect(seraphim.reasons.length).toBeGreaterThan(2);
    const apex = v.unlocks[0].items.find((i) => i.id === 'car:apex_v12');
    expect(apex).toMatchObject({ unlocked: true, reasons: [] });
  });

  it('shows the nemesis and biggest grudges', () => {
    const career = new CareerState('HUB');
    career.applyRaceResult(resultFor(career, 4, { ramsByRival: { ai_04: 5 } }), NOW);
    const v = setup({ career }).controller.buildView();
    expect(v.comms.nemesis).toMatchObject({ rivalId: 'ai_04', callsign: 'TITAN-X' });
    expect(v.comms.grudges[0].rivalId).toBe('ai_04');
    expect(v.comms.lines.length).toBeGreaterThan(0);
  });
});

describe('Hub actions', () => {
  it('launches the current event with everything the race needs', () => {
    const { controller, deps, career } = setup({ shipId: 1 });
    const res = controller.race();
    expect(res.ok).toBe(true);
    expect(deps.onStartEvent).toHaveBeenCalledOnce();
    const cfg = deps.onStartEvent.mock.calls[0][0];
    const ev = career.currentEvent;
    expect(cfg).toMatchObject({ kind: 'career-event', eventId: ev.id, circuitId: ev.circuitId, modeId: ev.modeId, laps: ev.laps, sectors: 0, aiSkillScale: ev.aiSkillScale, shipId: 1 });
    expect(typeof cfg.seed).toBe('string');
    expect(Object.keys(cfg.rivalAggression)).toHaveLength(GRID_SIZE - 1);
  });

  it('refuses to launch when entry requirements are not met', () => {
    const career = new CareerState('HUB');
    while (career.eventIndex < 2) career.applyRaceResult(resultFor(career, 1), NOW);
    const { controller, deps } = setup({ career });
    const listener = vi.fn();
    controller.onChange(listener);
    expect(controller.race().ok).toBe(false);
    expect(deps.onStartEvent).not.toHaveBeenCalled();
    expect(controller.status).toContain('steer licence');
    expect(listener).toHaveBeenCalledOnce();
  });

  it('launches licence tests', () => {
    const { controller, deps } = setup();
    expect(controller.takeTest('drift').config).toMatchObject({ kind: 'licence', testId: 'drift', circuitId: 'shibuya_rainstorm', timeLimitSec: 25 });
    expect(deps.onStartEvent).toHaveBeenCalledOnce();
    expect(controller.takeTest('teleport').ok).toBe(false);
  });

  it('signs and releases contracts and persists the career', () => {
    const { controller, deps } = setup();
    const offers = controller.buildView().contracts.offers;
    expect(controller.acceptContract(offers[0].id)).toEqual({ ok: true, message: 'Contract signed' });
    controller.acceptContract(offers[1].id);
    const full = controller.buildView().contracts;
    expect(full.slotsUsed).toBe(2);
    expect(full.offers[2].canSign).toBe(false);
    expect(controller.acceptContract(offers[2].id).ok).toBe(false);
    expect(controller.declineContract(offers[0].id).ok).toBe(true);
    expect(controller.declineContract(offers[0].id).ok).toBe(false);
    expect(deps.persist).toHaveBeenCalledTimes(3);
  });

  it('buys unlocks through the wallet and reports why a purchase failed', () => {
    const career = new CareerState('HUB');
    while (career.leagueIndex === 0) career.applyRaceResult(resultFor(career, 1), NOW);
    const { controller, wallet } = setup({ career, credits: 700 });
    expect(controller.unlock('car:valkyrie_zero')).toMatchObject({ ok: true, message: 'VALKYRIE ZERO unlocked for 600 CR' });
    expect(wallet.credits).toBe(100);
    const fail = controller.unlock('car:kitsune_driftr');
    expect(fail.ok).toBe(false);
    expect(fail.message).toContain('drift licence');
    expect(fail.message).toContain('needs 850 credits');
  });
});

describe('Post-race summary model', () => {
  it('breaks down credits, grudges, unlocks and season end', () => {
    const career = new CareerState('SUM');
    let summary = null;
    while (career.leagueIndex === 0) {
      const rams = career.eventIndex === 5 ? { ai_04: 2 } : {};
      summary = career.applyRaceResult(resultFor(career, 1, { ramsByRival: rams }), NOW);
    }
    const v = buildSummaryView(summary);
    expect(v.title).toBe('FINISHED P1');
    expect(v.pointsEarned).toBe(25);
    expect(v.credits.map((c) => c.label)).toContain('Championship trophy');
    expect(v.creditsTotal).toBe(summary.creditsEarned);
    expect(v.grudges[0]).toMatchObject({ rivalId: 'ai_04', callsign: 'TITAN-X' });
    expect(v.seasonEnd.headline).toBe('PROMOTED: FINISHED P1');
    expect(v.seasonEnd.topThree[0].callsign).toBe('PLAYER');
  });

  it('handles a DNF free race', () => {
    const career = new CareerState('SUM');
    const v = buildSummaryView(career.applyRaceResult({ circuitId: 'neo_tokyo', modeId: 'GRAND_PRIX', dnf: true }, NOW));
    expect(v).toMatchObject({ title: 'DID NOT FINISH', countedAsEvent: false, credits: [], seasonEnd: null });
  });
});

describe('Formatting', () => {
  it('formats countdowns, race lengths and driver labels', () => {
    expect(formatCountdown(0)).toBe('EXPIRED');
    expect(formatCountdown(-5)).toBe('EXPIRED');
    expect(formatCountdown(65_000)).toBe('1m 05s');
    expect(formatCountdown(3 * 3600_000 + 4 * 60_000)).toBe('3h 04m');
    expect(formatCountdown(2 * 86400_000 + 5 * 3600_000)).toBe('2d 05h');
    expect(formatRaceLength({ modeId: 'GRAND_PRIX', laps: 1, sectors: 0 })).toBe('1 LAP');
    expect(formatRaceLength({ modeId: 'OVERDRIVE_ENDLESS', laps: 0, sectors: 3 })).toBe('3 SECTORS');
    expect(formatRaceLength({ modeId: 'BOSS_GAUNTLET', laps: 0, sectors: 0 })).toBe('4 BOSSES');
    expect(driverLabel(PLAYER_ID).name).toBe('YOU');
    expect(driverLabel('ai_01').callsign).toBe('ZERO-01');
  });
});

describe('Navigation input', () => {
  it('maps keys to navigation actions', () => {
    expect(keyToNavAction('ArrowDown')).toBe('next');
    expect(keyToNavAction('ArrowLeft')).toBe('prev');
    expect(keyToNavAction('PageDown')).toBe('nextSection');
    expect(keyToNavAction('Escape')).toBe('back');
    expect(keyToNavAction('Enter')).toBe(null);
    expect(keyToNavAction('a')).toBe(null);
  });

  const pad = (pressed = [], axes = [0, 0]) => ({
    buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: pressed.includes(i) })),
    axes
  });

  it('edge-detects A and B', () => {
    const nav = new GamepadNavigator();
    expect(nav.next(pad([0]), 0.016)).toBe('activate');
    expect(nav.next(pad([0]), 0.016)).toBe(null);
    expect(nav.next(pad(), 0.016)).toBe(null);
    expect(nav.next(pad([0]), 0.016)).toBe('activate');
    expect(nav.next(pad([1]), 0.016)).toBe('back');
  });

  it('moves once on press, then auto-repeats while held', () => {
    const nav = new GamepadNavigator();
    expect(nav.next(pad([13]), 0.016)).toBe('next');
    let repeats = 0;
    for (let i = 0; i < 60; i++) if (nav.next(pad([13]), 1 / 60) === 'next') repeats++;
    // 1 s held: first repeat after 0.38 s, then every 0.12 s -> 6 repeats.
    expect(repeats).toBeGreaterThanOrEqual(5);
    expect(repeats).toBeLessThanOrEqual(6);
    expect(nav.next(pad([], [0, -0.9]), 0.016)).toBe('prev');
    expect(nav.next(pad([5]), 0.016)).toBe('nextSection');
    expect(nav.next(pad([5]), 1)).toBe(null); // sections never auto-repeat
    expect(nav.next(null, 0.016)).toBe(null);
  });
});
