/**
 * Phase 8 (Expansion Phase 1) — Sponsor contracts: offers, evaluation, payouts, repair.
 */

import { describe, it, expect } from 'vitest';
import {
  SPONSORS,
  CONTRACT_TUNING,
  applicableKinds,
  eventBossHitPoints,
  generateContractOffers,
  evaluateContract,
  settleContracts,
  repairContracts,
  contractPayout,
  getSponsor
} from '../src/career/sponsorContracts.js';
import { LEAGUES, getEvent, getEventById } from '../src/career/championshipCalendar.js';
import { GameModeId } from '../src/config/constants.js';

const gp = getEvent(0, 0); // rookie GP, 2 laps
const gauntlet = getEventById('singularity-6');
const timeTrial = getEvent(0, 1);

/** Contract fixture with explicit numbers. */
function contract(kind, target, stretchTarget = null, payout = 200, stretchBonus = 100) {
  return { id: `x:${kind}`, eventId: 'x', sponsorId: 'voltwake', sponsorName: 'V', kind, target, stretchTarget, payout, stretchBonus, description: '' };
}

describe('Contract offers', () => {
  it('only offer kinds that fit the mode', () => {
    expect(applicableKinds(gp).sort()).toEqual(['CLEAN_LAPS', 'NEAR_MISSES', 'OVERTAKES', 'TOP_N']);
    expect(applicableKinds(timeTrial)).not.toContain('OVERTAKES');
    expect(applicableKinds(gauntlet)).toContain('BOSS_DAMAGE');
    expect(applicableKinds(gauntlet)).not.toContain('CLEAN_LAPS');
    expect(eventBossHitPoints(gp)).toBe(0);
    expect(eventBossHitPoints(gauntlet)).toBeGreaterThan(300);
  });

  it('are deterministic per seed and event, with distinct kinds and sponsors', () => {
    const a = generateContractOffers(gp, 'CAREER-1');
    expect(generateContractOffers(gp, 'CAREER-1')).toEqual(a);
    expect(a).toHaveLength(CONTRACT_TUNING.OFFERS_PER_EVENT);
    expect(new Set(a.map((o) => o.kind)).size).toBe(a.length);
    expect(new Set(a.map((o) => o.sponsorId)).size).toBe(a.length);
    const seeds = new Set();
    for (let i = 0; i < 20; i++) seeds.add(JSON.stringify(generateContractOffers(gp, `CAREER-${i}`)));
    expect(seeds.size).toBeGreaterThan(1);
  });

  it('produce sane targets and payouts for every calendar event', () => {
    for (const league of LEAGUES) {
      for (const ev of league.events) {
        for (let i = 0; i < 5; i++) {
          for (const o of generateContractOffers(ev, `S${i}`)) {
            expect(applicableKinds(ev)).toContain(o.kind);
            expect(o.target).toBeGreaterThan(0);
            expect(o.payout).toBeGreaterThan(0);
            if (o.kind === 'CLEAN_LAPS') expect(o.target).toBeLessThanOrEqual(ev.laps);
            if (o.kind === 'TOP_N') expect(o.target).toBeLessThanOrEqual(5);
            if (o.kind === 'BOSS_DAMAGE') expect(o.target).toBeLessThanOrEqual(eventBossHitPoints(ev));
            if (o.stretchTarget === null) expect(o.stretchBonus).toBe(0);
            expect(o.description.length).toBeGreaterThan(5);
          }
        }
      }
    }
  });

  it('pay more in higher leagues', () => {
    const s = getSponsor('voltwake');
    expect(contractPayout('OVERTAKES', 5, s, 3)).toBeGreaterThan(contractPayout('OVERTAKES', 5, s, 0));
    expect(contractPayout('TOP_N', 1, s, 1)).toBeGreaterThan(contractPayout('TOP_N', 5, s, 1));
    expect(SPONSORS.length).toBeGreaterThanOrEqual(5);
  });
});

describe('Contract evaluation', () => {
  it('pays when a count target is met and adds the stretch bonus', () => {
    const c = contract('NEAR_MISSES', 10, 15);
    expect(evaluateContract(c, { nearMisses: 6 })).toMatchObject({ met: false, progress: 0.6, credits: 0 });
    expect(evaluateContract(c, { nearMisses: 10 })).toMatchObject({ met: true, stretchMet: false, credits: 200 });
    expect(evaluateContract(c, { nearMisses: 18 })).toMatchObject({ met: true, stretchMet: true, credits: 300 });
  });

  it('handles clean laps, boss damage and overtakes', () => {
    expect(evaluateContract(contract('CLEAN_LAPS', 2, 3), { cleanLaps: 3 }).credits).toBe(300);
    expect(evaluateContract(contract('BOSS_DAMAGE', 60), { bossDamage: 59 }).met).toBe(false);
    expect(evaluateContract(contract('OVERTAKES', 4), { overtakes: 4 }).met).toBe(true);
  });

  it('treats top-N by position, and DNF as a miss', () => {
    const c = contract('TOP_N', 3, 1);
    expect(evaluateContract(c, { position: 3 })).toMatchObject({ met: true, stretchMet: false, credits: 200 });
    expect(evaluateContract(c, { position: 1 })).toMatchObject({ met: true, stretchMet: true, credits: 300 });
    expect(evaluateContract(c, { position: 4 }).met).toBe(false);
    expect(evaluateContract(c, { position: 1, dnf: true }).met).toBe(false);
    expect(evaluateContract(c, { position: 0 }).met).toBe(false);
  });

  it('settles a set of contracts and survives garbage results', () => {
    const set = [contract('NEAR_MISSES', 5), contract('OVERTAKES', 3)];
    expect(settleContracts(set, { nearMisses: 5, overtakes: 1 }).totalCredits).toBe(200);
    for (const junk of [null, undefined, 'x', 7, { nearMisses: 'lots', overtakes: -4, position: NaN }]) {
      expect(settleContracts(set, junk).totalCredits).toBe(0);
    }
    expect(settleContracts(null, {}).results).toEqual([]);
  });
});

describe('Contract repair', () => {
  it('keeps only genuine offers and replaces tampered fields', () => {
    const offers = generateContractOffers(gp, 'SEED');
    const tampered = { ...offers[0], payout: 999999, target: 1 };
    const repaired = repairContracts([tampered, offers[1].id, 'fake:id', 42, null], gp, 'SEED');
    expect(repaired).toEqual([offers[0], offers[1]]);
    expect(repairContracts([offers[0], offers[0]], gp, 'SEED')).toHaveLength(1);
    expect(repairContracts(offers, gp, 'SEED')).toHaveLength(CONTRACT_TUNING.MAX_ACTIVE_CONTRACTS);
    expect(repairContracts('junk', gp, 'SEED')).toEqual([]);
    expect(repairContracts(offers, null, 'SEED')).toEqual([]);
  });

  it('includes boss damage offers for the gauntlet finale with some seed', () => {
    let seen = false;
    for (let i = 0; i < 30 && !seen; i++) seen = generateContractOffers(gauntlet, `B${i}`).some((o) => o.kind === 'BOSS_DAMAGE');
    expect(seen).toBe(true);
    expect(gauntlet.modeId).toBe(GameModeId.BOSS_GAUNTLET);
  });
});
