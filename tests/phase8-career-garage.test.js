// @vitest-environment jsdom
/**
 * Phase 8 (Expansion Phase 1c) — Hangar car purchases go through the career
 * unlock tree (saveSystem.purchaseShip), and Quick Race circuits follow it.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { SaveSystem } from '../src/core/save.js';
import { ShipLockPanel, shipLockView } from '../src/ui/shipLockPanel.js';
import { CareerState } from '../src/career/careerState.js';
import { QuickRaceUI } from '../src/ui/quickRaceUI.js';
import { CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';
import { CONFIG } from '../src/config/constants.js';

const NOW = Date.UTC(2026, 11, 10, 12);
const VALKYRIE = CONFIG.SHIPS.findIndex((s) => s.key === 'valkyrie_zero');
const KITSUNE = CONFIG.SHIPS.findIndex((s) => s.key === 'kitsune_driftr');

/** Win rookie events until promoted to league 2. */
function promote(save) {
  const career = save.getCareer();
  while (career.leagueIndex === 0) {
    const ev = career.currentEvent;
    career.applyRaceResult({ eventId: ev.id, circuitId: ev.circuitId, modeId: ev.modeId, position: 1 }, NOW);
  }
  save.commitCareer(career);
}

let save;
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  localStorage.clear();
  save = new SaveSystem();
  document.body.replaceChildren();
});

describe('shipLockView', () => {
  it('reports owned cars as owned', () => {
    expect(shipLockView(save, 0)).toMatchObject({ owned: true, reasons: [], canBuy: false });
  });

  it('explains every requirement of a locked car', () => {
    const v = shipLockView(save, VALKYRIE);
    expect(v.owned).toBe(false);
    expect(v.canBuy).toBe(false);
    expect(v.cost).toBe(CONFIG.SHIPS[VALKYRIE].unlockCost);
    expect(v.reasons.join(' ')).toContain('reach the');
  });

  it('marks a car that only needs credits as short', () => {
    promote(save);
    save.data.credits = 0;
    const v = shipLockView(save, VALKYRIE);
    expect(v).toMatchObject({ canBuy: false, short: true });
    save.data.credits = 100000;
    expect(shipLockView(save, VALKYRIE)).toMatchObject({ canBuy: true, short: false, reasons: [] });
  });
});

describe('ShipLockPanel', () => {
  function mountPanel(onPurchased = vi.fn()) {
    const badge = document.createElement('span');
    const host = document.createElement('div');
    host.appendChild(badge);
    document.body.appendChild(host);
    const panel = new ShipLockPanel({ doc: document, save, onPurchased }).mount(badge);
    return { panel, host, onPurchased };
  }

  it('is hidden for owned cars and lists reasons for locked ones', () => {
    const { panel, host } = mountPanel();
    expect(host.querySelector('.ship-lock')).toBe(panel.el);
    panel.show(0);
    expect(panel.el.classList.contains('hidden')).toBe(true);
    panel.show(KITSUNE);
    expect(panel.el.classList.contains('hidden')).toBe(false);
    expect(panel.title.textContent).toContain('LOCKED');
    expect(panel.reasons.querySelectorAll('li').length).toBeGreaterThanOrEqual(2);
    expect(panel.reasons.textContent).toContain('drift licence');
    expect(panel.buyBtn.getAttribute('aria-disabled')).toBe('true');
    expect(panel.buyBtn.getAttribute('aria-describedby')).toBe('ship-lock-reasons');
  });

  it('refuses a gated purchase and charges nothing', () => {
    save.data.credits = 100000;
    const { panel, onPurchased } = mountPanel();
    panel.show(VALKYRIE);
    panel.buyBtn.click();
    expect(onPurchased).not.toHaveBeenCalled();
    expect(save.isShipUnlocked(VALKYRIE)).toBe(false);
    expect(save.data.credits).toBe(100000);
    expect(panel.status.textContent).toContain('Cannot buy');
  });

  it('buys through purchaseShip once the career allows it', () => {
    promote(save);
    save.data.credits = 1000;
    const spy = vi.spyOn(save, 'purchaseShip');
    const { panel, onPurchased } = mountPanel();
    panel.show(VALKYRIE);
    expect(panel.buyBtn.hasAttribute('aria-disabled')).toBe(false);
    panel.buyBtn.click();
    expect(spy).toHaveBeenCalledWith(VALKYRIE);
    expect(onPurchased).toHaveBeenCalledWith(VALKYRIE);
    expect(save.isShipUnlocked(VALKYRIE)).toBe(true);
    expect(save.data.credits).toBe(1000 - CONFIG.SHIPS[VALKYRIE].unlockCost);
    expect(save.getCareer().unlocks).toContain('car:valkyrie_zero');
    expect(panel.el.classList.contains('hidden')).toBe(true);
    expect(panel.status.textContent).toContain('purchased');
  });

  it('announces why a locked car cannot launch and focuses BUY', () => {
    const { panel } = mountPanel();
    panel.show(VALKYRIE);
    panel.announceLocked();
    expect(panel.status.textContent).toContain('is locked');
    expect(document.activeElement).toBe(panel.buyBtn);
  });
});

describe('Quick Race circuit locks', () => {
  it('locks circuits the career has not reached', () => {
    const career = new CareerState('QR');
    expect(career.isCircuitLocked('neo_tokyo')).toBe(false);
    expect(career.isCircuitLocked('omega_singularity')).toBe(true);
    expect(career.isCircuitLocked('not_a_circuit')).toBe(false);
  });

  it('disables locked circuits in the Quick Race picker', () => {
    const actions = document.createElement('div');
    actions.className = 'hangar-actions';
    const wrap = document.createElement('div');
    wrap.appendChild(actions);
    document.body.appendChild(wrap);
    const session = { configure: vi.fn((c) => c), pbStore: { get: () => null } };
    const career = save.getCareer();
    new QuickRaceUI(session, { doc: document, storage: null, isCircuitLocked: (id) => career.isCircuitLocked(id) }).init();
    const options = [...document.querySelectorAll('#qr-circuit option')];
    expect(options).toHaveLength(CIRCUIT_REGISTRY.length);
    for (const [i, c] of CIRCUIT_REGISTRY.entries()) {
      expect(options[i].disabled, c.id).toBe(career.isCircuitLocked(c.id));
    }
    expect(options.some((o) => o.disabled)).toBe(true);
    expect(options[0].disabled).toBe(false);
  });
});
