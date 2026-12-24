/** The game open in two tabs: neither may overwrite what the other one has saved. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SaveSystem } from '../src/core/save.js';

const SAVE_KEY = 'CYBERDRIVE_2099_SAVE_DATA';

/** localStorage as two tabs share it: a write is announced to the other tab only. */
function sharedStorage() {
  const data = new Map();
  const tabs = [new EventTarget(), new EventTarget()];
  return {
    data,
    enter(i) {
      vi.stubGlobal('window', tabs[i]);
      vi.stubGlobal('localStorage', {
        getItem: (k) => data.get(k) ?? null,
        setItem: (k, v) => {
          data.set(k, String(v));
          const e = Object.assign(new Event('storage'), { key: k, newValue: String(v) });
          tabs[1 - i].dispatchEvent(e);
        }
      });
    },
    announce: (i, key, newValue) => tabs[i].dispatchEvent(Object.assign(new Event('storage'), { key, newValue }))
  };
}

describe('two tabs', () => {
  let shared;
  let a;
  let b;
  beforeEach(() => {
    shared = sharedStorage();
    shared.enter(0);
    a = new SaveSystem();
    a.save();
    shared.enter(1);
    b = new SaveSystem();
    shared.enter(0);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('a setting changed in the other tab keeps the race won here', () => {
    const ev = a.getCareer().currentEvent;
    a.applyCareerRace({ eventId: ev.id, circuitId: ev.circuitId, modeId: ev.modeId, position: 1 });
    a.purchaseShip(3);
    const { credits } = a.data;

    shared.enter(1);
    b.setSetting('volMusic', 20);

    const after = new SaveSystem();
    expect(after.getCareer().eventIndex).toBe(1);
    expect(after.data.credits).toBe(credits);
    expect(after.data.unlockedShips).toEqual(a.data.unlockedShips);
    expect(after.getSetting('volMusic')).toBe(20);
  });

  it('ignores a cleared, unreadable or differently versioned save', () => {
    a.addCredits(100);
    const before = JSON.stringify(a.data);
    for (const text of [null, '', '{"credits":', 'null', '[]', '{"version":2,"credits":1}']) shared.announce(0, SAVE_KEY, text);
    shared.announce(0, 'something else', '{"version":3}');
    expect(JSON.stringify(a.data)).toBe(before);
  });
});
