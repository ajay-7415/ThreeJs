/** Rain and dust follow the quality level and the player's particles setting. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { WeatherType } from '../src/config/constants.js';
import { QUALITY_TIERS } from '../src/graphics/quality.js';
import { WeatherSystem } from '../src/graphics/weatherSystem.js';

describe('weather and quality', () => {
  it('draws less rain at lower levels, all of it at high, and none without particles', () => {
    const weather = new WeatherSystem();
    weather.setWeather(WeatherType.HEAVY_RAINSTORM);
    const drops = QUALITY_TIERS.map((tier) => {
      weather.setQuality(tier.particles);
      expect(weather.streaks.visible).toBe(true);
      return weather.streaks.geometry.drawRange.count / 2;
    });
    expect(drops[2]).toBe(weather.count);
    expect(drops[0]).toBeLessThan(drops[1]);
    expect(drops[1]).toBeLessThan(drops[2]);

    weather.setEnabled(false);
    weather.setWeather(WeatherType.CRYO_BLIZZARD); // a change of weather does not bring it back
    expect([weather.points.visible, weather.streaks.visible]).toEqual([false, false]);
  });

  it('is told wherever effects are applied', () => {
    // main.js cannot be loaded without a GPU, so the calls are checked as text
    const apply = readFileSync('src/main.js', 'utf8').split('_applyEffectPreferences() {')[1].split('\n  }')[0];
    expect(apply).toContain('weatherSystem.setEnabled(particles)');
    expect(apply).toContain('weatherSystem.setQuality(tier.particles)');
  });
});
