// @vitest-environment jsdom
/**
 * Expansion Phase 3b — leaderboard UI: debrief submit panel, hangar
 * LEADERBOARDS dialog, table rendering, keyboard and offline messaging.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LeaderboardDebrief, LeaderboardsView, renderLeaderboardTable, describeApiError } from '../src/ui/leaderboardUI.js';
import { ApiError } from '../src/net/apiClient.js';
import { makeGhost } from '../shared/ghost.js';
import { CIRCUIT_REGISTRY } from '../src/track/circuitRegistry.js';

const SETUP = { simVersion: 1, circuitIndex: 2, laps: 1, shipIndex: 0, wingId: 'stock_gt', shieldsLevel: 1, overdriveLevel: 1 };
const RUN = { setup: SETUP, tape: 'AAAA', finishMs: 41234 };
const RESULT = { verifiable: true, modeId: 'TIME_TRIAL' };
const entry = (rank, name, timeMs, extra = {}) => ({ rank, entryId: rank * 10, name, timeMs, shipIndex: 1, createdAt: 0, isYou: false, ...extra });

function fakeClient(over = {}) {
  return {
    playerName: 'NEON',
    submitRun: vi.fn(async () => ({ offline: false, entryId: 30, timeMs: 41200, name: 'NEON', circuitId: CIRCUIT_REGISTRY[2].id, laps: 1, rank: { all: 3, week: 1 }, personalBest: true, week: '2026-W50' })),
    leaderboard: vi.fn(async () => ({ offline: false, entries: [entry(1, 'BOLT', 40000), entry(2, 'ZED', 40500)], you: entry(3, 'NEON', 41200, { isYou: true }), total: 3 })),
    ghost: vi.fn(async (id) => makeGhost(RUN, { name: 'BOLT', createdAt: 0, source: 'leaderboard', entryId: id, timeMs: 40000 })),
    ...over
  };
}

let card;
beforeEach(() => {
  document.body.replaceChildren();
  card = document.createElement('div');
  card.className = 'debrief-card';
  const chart = document.createElement('div');
  chart.className = 'debrief-chart-container';
  card.appendChild(chart);
  document.body.appendChild(card);
});

describe('without a leaderboard server', () => {
  const localClient = () => fakeClient({
    hasServer: false,
    submitRun: vi.fn(async () => ({ offline: true, entryId: 1, timeMs: 41234, name: 'NEON', circuitId: CIRCUIT_REGISTRY[2].id, laps: 1, rank: { all: 1, week: 1 }, personalBest: true, week: 'x' })),
    leaderboard: vi.fn(async () => ({ offline: true, entries: [entry(1, 'NEON', 41234, { isYou: true })], you: null, total: 1 }))
  });
  const SERVER_TALK = /server|submit|verif|offline|driver(?! name)|leaderboards/i;

  it('offers to save the time in this browser', async () => {
    const panel = new LeaderboardDebrief({ client: localClient(), doc: document }).init();
    const root = document.getElementById('debrief-leaderboard');
    panel.show(RESULT, RUN);
    expect(root.textContent).not.toMatch(SERVER_TALK);
    expect(root.querySelector('.lb-hint').textContent).toContain('kept in this browser only');
    await panel.submit();
    expect(root.querySelector('.lb-status').textContent).toContain('Saved in this browser');
    expect(root.querySelector('caption').textContent).toContain('1 time');
    expect(root.querySelector('.lb-submit').textContent).toBe('SAVED');
    expect(root.querySelector('table').textContent).not.toMatch(/offline/i);
  });

  it('shows your own times without ghosts to download', async () => {
    const row = document.createElement('div');
    document.body.appendChild(row);
    const view = new LeaderboardsView({ client: localClient(), doc: document }).init(row);
    await view.open();
    const dialog = document.querySelector('.lb-dialog');
    expect(row.textContent).toBe('YOUR TIMES');
    expect(dialog.querySelector('.lb-status').textContent).toContain('no online leaderboard');
    expect(dialog.querySelector('caption').textContent).not.toMatch(/offline/i);
    expect(dialog.textContent).not.toMatch(/npm|server|race ghost/i);
    expect([...dialog.querySelectorAll('thead th')].map((x) => x.textContent)).not.toContain('GHOST');
  });
});

describe('renderLeaderboardTable', () => {
  it('lists the top entries and appends your row when outside them', () => {
    const data = { offline: false, entries: [entry(1, 'BOLT', 40000)], you: entry(7, 'NEON', 45000, { isYou: true }), total: 9 };
    const table = renderLeaderboardTable(document, data, { caption: 'TOP', ghostButtons: true });
    const rows = table.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[1].classList.contains('is-separate')).toBe(true);
    expect(rows[1].getAttribute('aria-current')).toBe('true');
    expect(rows[1].textContent).toContain('▶ YOU');
    expect(rows[0].querySelector('.lb-time').textContent).toBe('0:40.000');
    expect(table.querySelector('caption').textContent).toBe('TOP · 9 drivers');
    expect(table.querySelector('[data-action="ghost"]').getAttribute('aria-label')).toContain('BOLT');
  });

  it('does not duplicate your row, has no ghost buttons offline, and never renders markup', () => {
    const you = entry(1, '<img src=x onerror=alert(1)>', 40000, { isYou: true });
    const t = renderLeaderboardTable(document, { offline: true, entries: [you], you, total: 1 }, { caption: 'X', ghostButtons: true });
    expect(t.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(t.querySelector('img')).toBe(null);
    expect(t.querySelector('[data-action="ghost"]')).toBe(null);
    expect(renderLeaderboardTable(document, { offline: false, entries: [], you: null, total: 0 }, { caption: 'X' }).textContent).toContain('Be the first');
  });

  it('explains API errors', () => {
    expect(describeApiError(new ApiError('x', { code: 'RUN_REJECTED', reasons: ['time mismatch'] }))).toContain('time mismatch');
    expect(describeApiError(new ApiError('x', { network: true }))).toContain('offline');
    expect(describeApiError(new Error('boom'))).toContain('Something went wrong');
  });
});

describe('LeaderboardDebrief', () => {
  function setup(client = fakeClient()) {
    const panel = new LeaderboardDebrief({ client, doc: document }).init();
    return { panel, client, root: document.getElementById('debrief-leaderboard') };
  }

  it('sits before the telemetry chart and only shows for verifiable Time Trials', () => {
    const { panel, root } = setup();
    expect(root.nextElementSibling.className).toBe('debrief-chart-container');
    expect(panel.show({ verifiable: false }, RUN)).toBe(false);
    expect(root.classList.contains('hidden')).toBe(true);
    expect(panel.show(RESULT, null)).toBe(false);
    expect(panel.show(RESULT, RUN)).toBe(true);
    expect(root.classList.contains('hidden')).toBe(false);
    expect(root.querySelector('.lb-title').textContent).toBe(`LEADERBOARD // ${CIRCUIT_REGISTRY[2].name} // 1 LAP`);
    expect(root.querySelector('#lb-name').value).toBe('NEON');
    expect(root.querySelector('label[for="lb-name"]')).not.toBe(null);
    expect(root.querySelector('.lb-status').getAttribute('aria-live')).toBe('polite');
  });

  it('submits, shows the verified time, ranks, top 10 and your row', async () => {
    const { panel, client, root } = setup();
    panel.show(RESULT, RUN);
    root.querySelector('#lb-name').value = '  Neon Rider ';
    root.querySelector('.lb-submit').click();
    expect(root.querySelector('.lb-status').textContent).toBe('Verifying your run…');
    await panel.pending;
    expect(client.submitRun).toHaveBeenCalledWith(RUN, { name: 'Neon Rider' });
    const status = root.querySelector('.lb-status');
    expect(status.textContent).toBe('Verified 0:41.200 · #3 all-time · #1 this week · ★ NEW BEST');
    expect(status.classList.contains('is-ok')).toBe(true);
    expect(client.leaderboard).toHaveBeenCalledWith({ circuitId: CIRCUIT_REGISTRY[2].id, laps: 1, period: 'all', limit: 10 });
    expect(root.querySelectorAll('.lb-table tbody tr')).toHaveLength(3);
    expect(root.querySelector('.lb-row.is-you').textContent).toContain('NEON');
    expect(root.querySelector('.lb-submit').disabled).toBe(true);
    expect(root.querySelector('.lb-submit').textContent).toBe('SUBMITTED');
    // a second click does nothing
    root.querySelector('.lb-submit').click();
    expect(client.submitRun).toHaveBeenCalledTimes(1);
  });

  it('says when the server is offline and the time went to the local board', async () => {
    const client = fakeClient({
      submitRun: vi.fn(async () => ({ offline: true, entryId: 1, timeMs: 41234, name: 'NEON', circuitId: CIRCUIT_REGISTRY[2].id, laps: 1, rank: { all: 1, week: 1 }, personalBest: true, week: 'x' })),
      leaderboard: vi.fn(async () => ({ offline: true, entries: [entry(1, 'NEON', 41234, { isYou: true })], you: null, total: 1 }))
    });
    const { panel, root } = setup(client);
    panel.show(RESULT, RUN);
    await panel.submit();
    expect(root.querySelector('.lb-status').textContent).toContain('Server offline: saved to your local board (unverified)');
    expect(root.querySelector('.lb-status').classList.contains('is-offline')).toBe(true);
    expect(root.querySelector('caption').textContent).toContain('LOCAL BOARD (OFFLINE)');
  });

  it('shows rejection reasons and lets the player retry with another name', async () => {
    const client = fakeClient();
    client.submitRun.mockRejectedValueOnce(new ApiError('name is not allowed', { status: 422, code: 'NAME_REJECTED' }));
    const { panel, root } = setup(client);
    panel.show(RESULT, RUN);
    await panel.submit();
    expect(root.querySelector('.lb-status').textContent).toContain('Name refused');
    expect(document.activeElement).toBe(root.querySelector('#lb-name'));
    expect(root.querySelector('.lb-submit').disabled).toBe(false);
    await panel.submit();
    expect(client.submitRun).toHaveBeenCalledTimes(2);
    expect(root.querySelector('.lb-status').textContent).toContain('Verified');

    const rejected = setup(fakeClient({ submitRun: vi.fn(async () => { throw new ApiError('no', { status: 422, code: 'RUN_REJECTED', reasons: ['time mismatch: simulated 1 ms vs claimed 2 ms'] }); }) }));
    rejected.panel.show(RESULT, RUN);
    await rejected.panel.submit();
    expect(rejected.panel.root.querySelector('.lb-status').textContent).toContain('time mismatch');
  });

  it('a late answer for the previous race does not mark the new one as submitted', async () => {
    let answer;
    const client = fakeClient();
    client.submitRun.mockImplementationOnce(() => new Promise((_resolve, reject) => { answer = reject; }));
    const { panel, root } = setup(client);
    panel.show(RESULT, RUN);
    const first = panel.submit();
    const next = { ...RUN, finishMs: RUN.finishMs - 1000 };
    panel.show(RESULT, next);
    const before = root.querySelector('.lb-status').textContent;
    answer(new ApiError('no', { status: 422, code: 'RUN_REJECTED' }));
    await first;
    expect(root.querySelector('.lb-status').textContent).toBe(before);

    let accept;
    const accepted = await client.submitRun(next, { name: 'NEON' });
    client.submitRun.mockImplementationOnce(() => new Promise((resolve) => { accept = resolve; }));
    const second = panel.submit();
    panel.show(RESULT, RUN);
    accept(accepted);
    await second;
    expect(panel.submitted).toBe(false);
    expect(root.querySelector('.lb-submit').disabled).toBe(false);
  });

  it('validates the name locally, submits on Enter and keeps keys from the game', async () => {
    const { panel, client, root } = setup();
    const windowKeys = vi.fn();
    window.addEventListener('keydown', windowKeys);
    panel.show(RESULT, RUN);
    const input = root.querySelector('#lb-name');
    input.value = 'ab';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(root.querySelector('.lb-status').textContent).toContain('Enter a name');
    expect(client.submitRun).not.toHaveBeenCalled();
    input.value = 'ACE';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    await panel.pending;
    expect(client.submitRun).toHaveBeenCalledOnce();
    expect(windowKeys).not.toHaveBeenCalled();
    window.removeEventListener('keydown', windowKeys);
  });
});

describe('LeaderboardsView', () => {
  function setup(client = fakeClient()) {
    const row = document.createElement('div');
    row.className = 'secondary-btn-row';
    document.body.appendChild(row);
    let selected = null;
    const onGhostSelected = vi.fn((g) => { selected = g; });
    const view = new LeaderboardsView({ client, doc: document, onGhostSelected, getSelectedGhost: () => selected, onClearGhost: () => { selected = null; } }).init();
    return { view, client, row, onGhostSelected, overlay: document.querySelector('.lb-overlay') };
  }

  it('keeps the ghost picked last when an earlier download ends after it', async () => {
    const { view, client, onGhostSelected } = setup();
    const slowGhost = await client.ghost(10);
    let finishSlow;
    client.ghost.mockImplementationOnce(() => new Promise((resolve) => { finishSlow = resolve; }));
    const slow = view.raceGhost(10);
    await view.raceGhost(20);
    finishSlow(slowGhost);
    await slow;
    expect(onGhostSelected.mock.calls.map(([g]) => g.entryId)).toEqual([20]);
  });

  it('adds a LEADERBOARDS button that opens an accessible dialog', async () => {
    const { view, row, overlay, client } = setup();
    const btn = row.querySelector('#btn-leaderboards');
    expect(btn.getAttribute('aria-haspopup')).toBe('dialog');
    btn.focus();
    btn.click();
    expect(view.isOpen).toBe(true);
    expect(overlay.querySelector('[role="dialog"]').getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement.id).toBe('lb-circuit');
    await view.pending;
    expect(client.leaderboard).toHaveBeenLastCalledWith({ circuitId: CIRCUIT_REGISTRY[0].id, laps: 2, period: 'all', limit: 10 });
    expect(overlay.querySelectorAll('.lb-table tbody tr')).toHaveLength(3);
    expect(overlay.querySelector('caption').textContent).toContain('ALL TIME');
    // Escape closes and returns focus to the button
    overlay.querySelector('#lb-circuit').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(view.isOpen).toBe(false);
    expect(document.activeElement).toBe(btn);
  });

  it('switches circuit, laps and period', async () => {
    const { view, overlay, client } = setup();
    await view.open();
    const sel = overlay.querySelector('#lb-circuit');
    sel.value = CIRCUIT_REGISTRY[3].id;
    sel.dispatchEvent(new Event('change'));
    await view.pending;
    expect(client.leaderboard).toHaveBeenLastCalledWith(expect.objectContaining({ circuitId: CIRCUIT_REGISTRY[3].id }));
    const week = overlay.querySelector('[data-period="week"]');
    week.click();
    await view.pending;
    expect(client.leaderboard).toHaveBeenLastCalledWith(expect.objectContaining({ period: 'week' }));
    expect(week.getAttribute('aria-pressed')).toBe('true');
    expect(overlay.querySelector('[data-period="all"]').getAttribute('aria-pressed')).toBe('false');
    expect(overlay.querySelector('caption').textContent).toContain('THIS WEEK');
  });

  it('downloads and selects a ghost, and can clear it', async () => {
    const { view, overlay, client, onGhostSelected } = setup();
    await view.open();
    overlay.querySelector('[data-action="ghost"][data-entry="10"]').click();
    await vi.waitFor(() => expect(onGhostSelected).toHaveBeenCalled());
    expect(client.ghost).toHaveBeenCalledWith(10);
    expect(overlay.querySelector('.lb-status').textContent).toContain('Ghost of BOLT (0:40.000) selected');
    expect(overlay.querySelector('.lb-ghost-line').textContent).toContain('Racing ghost: BOLT');
    overlay.querySelector('[data-action="clear-ghost"]').click();
    expect(overlay.querySelector('.lb-ghost-line').textContent).toContain('your own best');
  });

  it('tells the player when the server is offline or failing', async () => {
    const offline = setup(fakeClient({ leaderboard: vi.fn(async () => ({ offline: true, entries: [], you: null, total: 0 })) }));
    await offline.view.open();
    expect(offline.overlay.querySelector('.lb-status').textContent).toContain('Leaderboard server offline');
    expect(offline.overlay.querySelector('.lb-board').textContent).toContain('No local times');
    document.body.replaceChildren();
    const failing = setup(fakeClient({ leaderboard: vi.fn(async () => { throw new ApiError('slow down', { status: 429, code: 'RATE_LIMITED' }); }) }));
    await failing.view.open();
    expect(failing.overlay.querySelector('.lb-status').textContent).toContain('Too many');
  });

  it('keeps Tab inside the dialog and keys away from the game', async () => {
    const { view, overlay } = setup();
    const windowKeys = vi.fn();
    window.addEventListener('keydown', windowKeys);
    await view.open();
    const focusables = [...overlay.querySelectorAll('button, select, input')];
    focusables.at(-1).focus();
    focusables.at(-1).dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(focusables[0]);
    focusables[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(focusables.at(-1));
    overlay.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
    expect(windowKeys).not.toHaveBeenCalled();
    window.removeEventListener('keydown', windowKeys);
  });
});
