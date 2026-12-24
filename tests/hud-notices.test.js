// @vitest-environment jsdom
/** One message at a time during a race, and a ranking that shows the cars that matter. */
import './helpers/noCanvas.js';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { EventBus, Events } from '../src/core/eventBus.js';
import { HudNotices, tidy } from '../src/ui/hudNotices.js';
import { placesToShow } from '../src/ui/raceOverlays.js';

const $ = (id) => document.getElementById(id);
const visible = (id) => !$(id).classList.contains('hidden');

describe('race messages', () => {
  let bus;
  let notices;
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html').body.innerHTML;
    $('hud-overlay').classList.remove('hidden');
    bus = new EventBus();
    notices = new HudNotices({ bus });
  });
  afterEach(() => vi.useRealTimers());

  it('stand in one list with the safety warnings first and medals last', () => {
    const order = [...$('hud-messages').children].map((el) => el.id);
    expect(order.slice(0, 2)).toEqual(['hud-gap-warning', 'hud-dodge-hint']);
    expect(order.at(-1)).toBe('hud-achievement-toast');
    expect(readFileSync('style.css', 'utf8')).toContain('.hud-messages > :not(.hidden) ~ * { display: none; }');
  });

  it('replaces a callout with the next one', () => {
    bus.emit(Events.GRAZE_TRIGGER);
    bus.emit(Events.FLOATING_TEXT, 'EMP NOVA // 3 VAPORIZED!', '#0ff');
    expect($('hud-callout').textContent).toBe('EMP NOVA · 3 VAPORIZED');
    vi.advanceTimersByTime(2000);
    expect(visible('hud-callout')).toBe(false);
    expect(tidy('P3 // OVERTAKE!')).toBe('P3 · OVERTAKE');
  });

  it('holds a medal back until a calm moment, and while paused', () => {
    $('hud-gap-warning').classList.remove('hidden');
    bus.emit(Events.ACHIEVEMENT_UNLOCKED, { title: 'HYPERVELOCITY', reward: 250 });
    vi.advanceTimersByTime(5000);
    expect(visible('hud-achievement-toast')).toBe(false);
    $('hud-gap-warning').classList.add('hidden');
    $('hud-overlay').classList.add('hidden');
    vi.advanceTimersByTime(5000);
    expect(visible('hud-achievement-toast')).toBe(false);
    $('hud-overlay').classList.remove('hidden');
    vi.advanceTimersByTime(2000);
    expect(visible('hud-achievement-toast')).toBe(true);
    expect($('ach-toast-title').textContent).toBe('HYPERVELOCITY +250 CR');
    vi.advanceTimersByTime(5000);
    expect(visible('hud-achievement-toast')).toBe(false);
    expect(notices.earned).toHaveLength(1);
    bus.emit(Events.RACE_SESSION_START, {});
    expect(notices.earned).toHaveLength(0);
  });
});

describe('short ranking', () => {
  it.each([
    [12, 0, [0, 1, 2, 3]],
    [12, 1, [0, 1, 2, 3]],
    [12, 6, [0, 5, 6, 7]],
    [12, 11, [0, 9, 10, 11]],
    [2, 1, [0, 1]]
  ])('of %i cars with the player at index %i shows %j', (count, player, places) => {
    expect(placesToShow(count, player)).toEqual(places);
  });
});
