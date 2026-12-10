/**
 * Phase 7 (Expansion Phase 0) — Foundation & hardening suite.
 * Covers legacy save-id remapping, and is extended by the lifecycle,
 * error-overlay, scene-router and track-feature wiring tests.
 */

import { describe, it, expect } from 'vitest';
import { remapLegacySaveIds, LEGACY_ID_MAP } from '../src/core/save.js';
import { getCircuitById } from '../src/track/circuitRegistry.js';

describe('Legacy content id remapping', () => {
  it('maps renamed circuit and livery ids inside a parsed save', () => {
    const parsed = {
      unlockedLiveries: ['factory', 'arasaka_corp'],
      loadout: { liveryId: 'arasaka_corp', wingId: 'stock_gt' },
      circuitRecords: { arasaka_orbital: 61.2, neo_tokyo: 48.0 }
    };
    remapLegacySaveIds(parsed);
    expect(parsed.unlockedLiveries).toEqual(['factory', 'helios_redline']);
    expect(parsed.loadout.liveryId).toBe('helios_redline');
    expect(parsed.loadout.wingId).toBe('stock_gt');
    expect(parsed.circuitRecords).toEqual({ helios_orbital: 61.2, neo_tokyo: 48.0 });
  });

  it('never overwrites a record that already exists under the new id', () => {
    const parsed = { circuitRecords: { arasaka_orbital: 70, helios_orbital: 55 } };
    remapLegacySaveIds(parsed);
    expect(parsed.circuitRecords).toEqual({ helios_orbital: 55 });
  });

  it('tolerates garbage input', () => {
    expect(remapLegacySaveIds(null)).toBe(null);
    expect(remapLegacySaveIds({ loadout: 5, circuitRecords: 'x' })).toEqual({ loadout: 5, circuitRecords: 'x' });
  });

  it('the renamed circuit id resolves to a real registry entry', () => {
    // getCircuitById falls back to circuit 0, so compare ids explicitly.
    expect(getCircuitById(LEGACY_ID_MAP.arasaka_orbital).id).toBe('helios_orbital');
  });
});
