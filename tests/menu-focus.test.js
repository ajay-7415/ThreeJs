// @vitest-environment jsdom
/** The menus can be used with the keyboard alone, and every control has a name. */
import './helpers/noCanvas.js';
import { FakeAudioContext } from './helpers/fakeAudio.js';
import { afterAll, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { gameState, GameState } from '../src/core/state.js';
import { saveSystem } from '../src/core/save.js';

const $ = (id) => document.getElementById(id);
const settle = () => new Promise((resolve) => setTimeout(resolve));
/** @returns {boolean} whether the page handled the key itself */
const key = (init) => !(document.activeElement || document.body)
  .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
const tab = (shiftKey = false) => key({ key: 'Tab', code: 'Tab', shiftKey });

let menus;
beforeAll(async () => {
  vi.stubGlobal('AudioContext', FakeAudioContext);
  document.body.innerHTML = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html').body.innerHTML;
  menus = (await import('../src/ui/menus.js')).menuManager;
  (await import('../src/ui/garageUI.js')).garageUI.init();
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(async () => {
  gameState.transitionTo(GameState.MENU);
  menus.setScreen(GameState.MENU);
  await settle();
});

describe('dialogs', () => {
  it.each([
    ['btn-settings', 'settings-modal', 'btn-close-settings'],
    ['btn-tech-lab', 'techlab-modal', 'btn-close-techlab'],
    ['btn-achievements', 'achievements-modal', 'btn-close-achievements'],
    ['btn-how-to-play', 'howtoplay-modal', 'btn-close-howtoplay'],
    ['btn-open-garage', 'garage-modal', 'btn-close-garage']
  ])('%s moves the focus in, keeps Tab inside and gives the focus back', async (opener, dialog, close) => {
    $(opener).focus();
    $(opener).click();
    await settle();
    expect($(dialog).contains(document.activeElement)).toBe(true);

    $(close).focus();
    expect(tab(true)).toBe(true);
    const last = document.activeElement;
    expect($(dialog).contains(last)).toBe(true);
    expect(tab()).toBe(true);
    expect(document.activeElement).toBe($(close));

    key({ key: 'Escape', code: 'Escape' });
    await settle();
    expect($(dialog).classList.contains('hidden')).toBe(true);
    expect(document.activeElement).toBe($(opener));
  });

  it('keep the shortcuts of the menu behind them quiet', async () => {
    const seen = [];
    const listen = (e) => seen.push(e.code);
    window.addEventListener('keydown', listen);
    menus.openSettings();
    await settle();
    key({ key: 'c', code: 'KeyC' });
    expect(seen).toEqual([]);
    menus.closeSettings();
    await settle();
    key({ key: 'c', code: 'KeyC' });
    expect(seen).toEqual(['KeyC']);
    window.removeEventListener('keydown', listen);
  });

  it('equipping a part keeps the focus on its button', async () => {
    $('btn-open-garage').click();
    await settle();
    saveSystem.unlockPart('wings', 'none');
    const buttons = () => [...document.querySelectorAll('#garage-wings-list .part-btn')];
    const free = buttons().findIndex((b) => b.textContent.trim() !== 'ACTIVE');
    saveSystem.set('credits', 100000);
    (await import('../src/ui/garageUI.js')).garageUI.render();
    buttons()[free].focus();
    buttons()[free].click();
    expect(document.activeElement).toBe(buttons()[free]);
    expect(buttons()[free].textContent.trim()).toBe('ACTIVE');
    $('btn-close-garage').click();
  });
});

describe('race screens', () => {
  it('pausing offers RESUME, and settings opened from there return to the pause menu', async () => {
    gameState.transitionTo(GameState.PLAYING);
    menus.setScreen(GameState.PLAYING);
    gameState.transitionTo(GameState.PAUSED);
    menus.setScreen(GameState.PAUSED);
    await settle();
    expect(document.activeElement).toBe($('btn-resume'));
    $('btn-pause-settings').focus();
    $('btn-pause-settings').click();
    await settle();
    $('btn-close-settings').click();
    await settle();
    expect(document.activeElement).toBe($('btn-pause-settings'));
  });

  it('the results take the focus without selecting a button, so a held key chooses nothing', async () => {
    menus.setScreen(GameState.GAMEOVER);
    $('gameover-screen').classList.remove('hidden');
    await settle();
    expect(document.activeElement).toBe(document.querySelector('#gameover-screen .debrief-card'));
  });
});

describe('augment draft', () => {
  it('is answered with the number on the card, and Escape does not skip it', async () => {
    const { raceOverlaysUI } = await import('../src/ui/raceOverlays.js');
    const { eventBus, Events } = await import('../src/core/eventBus.js');
    raceOverlaysUI.init();
    const other = [];
    const offs = [
      eventBus.on(Events.TOGGLE_PAUSE, () => other.push('pause')),
      eventBus.on(Events.WEAPON_SELECT_REQUEST, () => other.push('weapon'))
    ];
    gameState.transitionTo(GameState.PLAYING);
    menus.setScreen(GameState.PLAYING);
    const picked = [];
    raceOverlaysUI.openAugmentDraft(['A', 'B', 'C'].map((name) => ({ id: name, name, desc: '' })), (a) => picked.push(a.id));
    await settle();
    expect(gameState.current).toBe(GameState.PAUSED);
    expect($('augment-draft-modal').contains(document.activeElement)).toBe(true);
    key({ key: 'Escape', code: 'Escape' });
    key({ key: '2', code: 'Digit2' });
    expect(picked).toEqual(['B']);
    expect(gameState.current).toBe(GameState.PLAYING);
    expect(other).toEqual([]);
    key({ key: '2', code: 'Digit2' }); // back in the race the key picks a weapon again
    expect(other).toEqual(['weapon']);
    for (const off of offs) off?.();
  });
});

describe('names', () => {
  it('every control in the page has one, and every dialog a title', () => {
    const nameOf = (el) => el.getAttribute('aria-label') || el.labels?.[0]?.textContent.trim() || (el.tagName === 'BUTTON' ? el.textContent.trim() : '');
    const nameless = [...document.querySelectorAll('button:not(.ship-lock-buy), input, select')] // BUY is named when a locked car is shown
      .filter((el) => !/[a-z0-9]/i.test(nameOf(el)));
    expect(nameless.map((el) => el.outerHTML)).toEqual([]);
    for (const dialog of document.querySelectorAll('[aria-modal="true"]')) {
      expect($(dialog.getAttribute('aria-labelledby'))?.textContent, dialog.id).toBeTruthy();
    }
  });
});
