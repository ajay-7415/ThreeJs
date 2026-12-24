/** Personal bests keep working after many custom tracks and with two tabs open. */
import { describe, it, expect } from 'vitest';
import { PersonalBestStore } from '../src/race/personalBests.js';

const storage = () => {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
};
const lap = (lapMs) => ({ lapMs, sectorsMs: [] });

describe('personal bests', () => {
  it('still saves a shipped circuit after hundreds of edited custom tracks', () => {
    const shared = storage();
    const store = new PersonalBestStore(shared);
    store.submit('TIME_TRIAL', 'neon-bay', lap(60000));
    for (let i = 0; i < 300; i++) store.submit('TIME_TRIAL', `custom:${i}`, lap(50000));
    expect(store.submit('TIME_TRIAL', 'sky-harbor', lap(70000))).toBe(true);

    const reloaded = new PersonalBestStore(shared);
    expect(reloaded.entries.size).toBe(256);
    expect(reloaded.get('TIME_TRIAL', 'neon-bay').lapMs).toBe(60000);
    expect(reloaded.get('TIME_TRIAL', 'sky-harbor').lapMs).toBe(70000);
    expect(reloaded.get('TIME_TRIAL', 'custom:299')).not.toBeNull();
  });

  it('keeps the records of two open tabs', () => {
    const shared = storage();
    const [a, b] = [new PersonalBestStore(shared), new PersonalBestStore(shared)];
    a.submit('TIME_TRIAL', 'neon-bay', lap(60000));
    b.submit('TIME_TRIAL', 'sky-harbor', lap(70000));
    expect(b.submit('TIME_TRIAL', 'neon-bay', lap(65000))).toBe(false);
    const reloaded = new PersonalBestStore(shared);
    expect(reloaded.get('TIME_TRIAL', 'neon-bay').lapMs).toBe(60000);
    expect(reloaded.get('TIME_TRIAL', 'sky-harbor').lapMs).toBe(70000);
  });
});
