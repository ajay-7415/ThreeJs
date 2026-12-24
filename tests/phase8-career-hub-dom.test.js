// @vitest-environment jsdom
/**
 * Phase 8 (Expansion Phase 1b) — Career hub screen in jsdom: scene mounting,
 * actions, keyboard/gamepad navigation, summary dialog and teardown.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { StateMachine, GameState } from '../src/core/state.js';
import { Lifetime } from '../src/core/lifecycle.js';
import { SceneRouter } from '../src/core/sceneRouter.js';
import { SaveSystem } from '../src/core/save.js';
import { registerCareerScene } from '../src/ui/careerHub.js';
import { renderStandingsTable } from '../src/ui/standingsTable.js';
import { renderCommsPanel } from '../src/ui/commsPanel.js';
import { GRID_SIZE } from '../src/career/championshipCalendar.js';

const NOW = Date.UTC(2026, 11, 10, 12);

function setup({ pads = [] } = {}) {
  localStorage.clear();
  const save = new SaveSystem();
  const sm = new StateMachine();
  sm.transitionTo(GameState.MENU);
  const root = new Lifetime('test-root');
  const router = new SceneRouter(sm, root);
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const onStartEvent = vi.fn();
  const onExit = vi.fn();
  const hub = registerCareerScene(router, { onStartEvent, onExit, saveSystem: save, now: () => NOW, parent, getGamepads: () => pads });
  return { save, sm, root, router, parent, onStartEvent, onExit, hub };
}

const q = (sel) => document.querySelector(sel);
const button = (action, id) => q(`[data-action="${action}"]${id ? `[data-id="${id}"]` : ''}`);
const key = (k) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

let env;
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  env = setup();
});
afterEach(() => {
  env.root.dispose();
  env.parent.remove();
  vi.restoreAllMocks();
});

function resultFor(career, position, extra = {}) {
  const ev = career.currentEvent;
  return { eventId: ev.id, circuitId: ev.circuitId, modeId: ev.modeId, position, ...extra };
}

describe('Career hub scene', () => {
  it('mounts on CAREER_HUB with every section and focuses RACE', () => {
    env.sm.transitionTo(GameState.CAREER_HUB);
    const hubEl = env.parent.querySelector('.career-hub');
    expect(hubEl).not.toBe(null);
    expect(hubEl.getAttribute('aria-label')).toBe('Career hub');
    for (const id of ['event', 'standings', 'contracts', 'challenges', 'licences', 'unlocks', 'comms']) {
      const section = q(`#career-${id}`);
      expect(section, id).not.toBe(null);
      expect(q(`#${section.getAttribute('aria-labelledby')}`)).not.toBe(null);
    }
    expect(q('.career-event-name').textContent).toBe('FIRST LIGHT SPRINT');
    expect(document.querySelectorAll('.career-standings tbody tr')).toHaveLength(GRID_SIZE);
    expect(document.activeElement).toBe(button('race'));
    expect(env.hub.view).not.toBe(null);
  });

  it('starts the event from RACE with the launch config', () => {
    env.sm.transitionTo(GameState.CAREER_HUB);
    button('race').click();
    expect(env.onStartEvent).toHaveBeenCalledOnce();
    expect(env.onStartEvent.mock.calls[0][0]).toMatchObject({ kind: 'career-event', eventId: 'rookie-1', circuitId: 'neo_tokyo' });
  });

  it('starts a licence test', () => {
    env.sm.transitionTo(GameState.CAREER_HUB);
    button('test', 'air').click();
    expect(env.onStartEvent.mock.calls[0][0]).toMatchObject({ kind: 'licence', testId: 'air' });
  });

  it('signs a contract, announces it and saves it', () => {
    env.sm.transitionTo(GameState.CAREER_HUB);
    const offerId = button('sign').getAttribute('data-id');
    button('sign', offerId).focus();
    button('sign', offerId).click();
    expect(q('.career-status').textContent).toBe('Contract signed');
    expect(q('.career-status').getAttribute('aria-live')).toBe('polite');
    expect(button('release', offerId)).not.toBe(null);
    expect(env.save.getCareer().activeContracts.map((c) => c.id)).toEqual([offerId]);
    expect(JSON.parse(localStorage.getItem('CYBERDRIVE_2099_SAVE_DATA')).career.activeContracts).toEqual([offerId]);
    // Focus stays on the same contract after the re-render.
    expect(document.activeElement.getAttribute('data-focus-key')).toBe(`release:${offerId}`);
  });

  it('shows why things are locked and keeps locked buttons focusable', () => {
    env.sm.transitionTo(GameState.CAREER_HUB);
    const btn = button('unlock', 'car:valkyrie_zero');
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.hasAttribute('disabled')).toBe(false);
    const why = q(`#${btn.getAttribute('aria-describedby')}`);
    expect(why.textContent).toContain('reach the');
    btn.focus();
    btn.click();
    expect(q('.career-status').textContent).toContain('is locked');
    expect(document.activeElement.getAttribute('data-focus-key')).toBe('unlock:car:valkyrie_zero');
  });

  it('keeps focus in the unlocks panel after a successful purchase', () => {
    const career = env.save.getCareer();
    while (career.leagueIndex === 0) career.applyRaceResult(resultFor(career, 1), NOW);
    env.save.data.credits = 5000;
    env.save.commitCareer(career);
    env.sm.transitionTo(GameState.CAREER_HUB);
    const btn = button('unlock', 'car:valkyrie_zero');
    btn.focus();
    btn.click();
    expect(button('unlock', 'car:valkyrie_zero')).toBe(null);
    expect(env.save.isShipUnlocked(3)).toBe(true);
    expect(env.save.data.credits).toBe(4400);
    expect(document.activeElement.closest('[data-section]').id).toBe('career-unlocks');
  });

  it('navigates with arrow keys and leaves with Escape', () => {
    env.sm.transitionTo(GameState.CAREER_HUB);
    const targets = [...document.querySelectorAll('.career-hub [data-nav]')];
    const start = targets.indexOf(document.activeElement);
    key('ArrowDown');
    expect(document.activeElement).toBe(targets[start + 1]);
    key('ArrowUp');
    key('ArrowUp');
    expect(document.activeElement).toBe(targets[start - 1]);
    button('race').focus();
    key('PageDown');
    // Standings has no buttons, so the next stop is the contracts panel.
    expect(document.activeElement.closest('[data-section]').id).toBe('career-contracts');
    key('PageUp');
    expect(document.activeElement).toBe(button('race'));
    key('Escape');
    expect(env.onExit).toHaveBeenCalledOnce();
  });

  it('ignores a gamepad button that was already held when the hub opened', () => {
    env.root.dispose();
    const pads = [{ axes: [0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false })) }];
    env = setup({ pads });
    pads[0].buttons[0].pressed = true; // the press on CAREER in the main menu
    env.sm.transitionTo(GameState.CAREER_HUB);
    env.router.update(0.016);
    env.router.update(0.016);
    expect(env.onStartEvent).not.toHaveBeenCalled();
    pads[0].buttons[0].pressed = false;
    env.router.update(0.016);
    pads[0].buttons[0].pressed = true;
    env.router.update(0.016);
    expect(env.onStartEvent).toHaveBeenCalledTimes(1);
  });

  it('drives the hub with a gamepad', () => {
    const pads = [null, { buttons: Array.from({ length: 16 }, () => ({ pressed: false })), axes: [0, 0] }];
    env.root.dispose();
    env = setup({ pads });
    env.sm.transitionTo(GameState.CAREER_HUB);
    const before = document.activeElement;
    pads[1].buttons[13].pressed = true;
    env.router.update(0.016);
    expect(document.activeElement).not.toBe(before);
    pads[1].buttons[13].pressed = false;
    env.router.update(0.016);
    pads[1].buttons[12].pressed = true;
    env.router.update(0.016);
    expect(document.activeElement).toBe(before);
    pads[1].buttons[12].pressed = false;
    pads[1].buttons[0].pressed = true;
    env.router.update(0.016);
    expect(env.onStartEvent).toHaveBeenCalledOnce();
    pads[1].buttons[0].pressed = false;
    pads[1].buttons[1].pressed = true;
    env.router.update(0.016);
    expect(env.onExit).toHaveBeenCalledOnce();
  });

  it('opens the post-race summary from the payload and closes it', () => {
    const summary = env.save.applyCareerRace(resultFor(env.save.getCareer(), 2, { ramsByRival: { ai_06: 1 } }), NOW);
    env.sm.transitionTo(GameState.CAREER_HUB, { summary });
    const dialog = q('[role="dialog"]');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(q('#career-summary-title').textContent).toBe('FINISHED P2');
    expect(dialog.textContent).toContain('+18 CHAMPIONSHIP POINTS');
    expect(dialog.textContent).toContain('STRADA-1 grudge');
    expect(document.activeElement).toBe(button('summary-close'));
    // The hub behind the dialog already shows the next event.
    expect(q('.career-event-name').textContent).toBe('TWILIGHT HOT LAP');
    // Arrow keys stay inside the dialog.
    key('ArrowDown');
    expect(dialog.contains(document.activeElement)).toBe(true);
    // Escape closes the dialog first, not the hub.
    key('Escape');
    expect(q('[role="dialog"]')).toBe(null);
    expect(env.onExit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button('race'));
  });

  it('shows a summary through the returned handle', () => {
    env.sm.transitionTo(GameState.CAREER_HUB);
    env.hub.show(env.save.applyCareerRace({ circuitId: 'neo_tokyo', modeId: 'GRAND_PRIX', dnf: true }, NOW));
    expect(q('#career-summary-title').textContent).toBe('DID NOT FINISH');
    button('summary-close').click();
    expect(q('[role="dialog"]')).toBe(null);
  });

  it('removes its DOM and listeners when the scene exits', () => {
    env.sm.transitionTo(GameState.CAREER_HUB);
    env.sm.transitionTo(GameState.MENU);
    expect(env.parent.querySelector('.career-hub')).toBe(null);
    expect(env.hub.view).toBe(null);
    key('Escape');
    expect(env.onExit).not.toHaveBeenCalled();
    env.router.update(0.016);
  });

  it('updates countdowns in place every second', () => {
    vi.useFakeTimers();
    try {
      let now = NOW;
      env.root.dispose();
      localStorage.clear();
      const save = new SaveSystem();
      const sm = new StateMachine();
      sm.transitionTo(GameState.MENU);
      const root = new Lifetime('timer-root');
      const router = new SceneRouter(sm, root);
      registerCareerScene(router, { onStartEvent: vi.fn(), onExit: vi.fn(), saveSystem: save, now: () => now, parent: env.parent });
      sm.transitionTo(GameState.CAREER_HUB);
      const el = q('.career-countdown');
      expect(el.textContent).toBe('12h 00m');
      now += 3 * 3600_000;
      vi.advanceTimersByTime(1000);
      expect(el.textContent).toBe('9h 00m');
      root.dispose();
      env = { ...env, root: new Lifetime('noop') };
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Hub components', () => {
  it('render text safely, never as markup', () => {
    const rows = [{ rank: 1, driverId: 'x', name: '<img src=x onerror=alert(1)>', callsign: '<b>', points: 3, wins: 0, isPlayer: false, promotionZone: true }];
    const table = renderStandingsTable(document, rows, { caption: 'C', promoteTopN: 3 });
    expect(table.querySelector('img')).toBe(null);
    expect(table.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(table.querySelector('caption').textContent).toContain('promoted');
    const comms = renderCommsPanel(document, { lines: [{ rivalId: 'a', callsign: 'A', name: 'A', text: '<script>x</script>' }], nemesis: null, grudges: [] });
    expect(comms.querySelector('script')).toBe(null);
    expect(renderCommsPanel(document, { lines: [], nemesis: null, grudges: [] }).textContent).toContain('Radio silence');
  });
});
