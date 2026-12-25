// @ts-check
/**
 * CYBERDRIVE 2099 — Race results section of the debrief screen.
 *
 * Shows the finishing position (or DNF), total time, every lap with its delta to
 * the best lap, a personal-best badge, and the Grand Prix classification with
 * championship points. Built with textContent only (driver names never become HTML).
 */

import { formatRaceTime, formatDelta } from '../../shared/raceRules.js';
import { GAME_MODE_SPECS } from '../modes/gameModes.js';
import { getCircuitById } from '../track/circuitRegistry.js';

/** @param {number} n */
export function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

/** @param {number|string} c */
function cssColor(c) {
  return typeof c === 'number' ? `#${(c >>> 0).toString(16).padStart(6, '0').slice(-6)}` : String(c);
}

/**
 * Headline text for a result.
 * @param {any} r
 */
export function describeResult(r) {
  const spec = GAME_MODE_SPECS[r.modeId];
  const circuit = r.circuitName ? null : getCircuitById(r.circuitId);
  const where = r.circuitName || (circuit ? circuit.name : r.circuitId);
  if (r.dnf) return { title: 'DID NOT FINISH', detail: `${spec ? spec.name : r.modeId} · ${where}` };
  if (!r.totalLaps) {
    return { title: `RUN TIME ${formatRaceTime(r.elapsedMs)}`, detail: `${spec ? spec.name : r.modeId} · ${where}` };
  }
  const pos = spec && spec.hasRivals ? `${ordinal(r.position)} PLACE` : 'FINISHED';
  return {
    title: `${pos} · ${formatRaceTime(r.finishMs)}`,
    detail: `${spec ? spec.name : r.modeId} · ${where} · ${r.totalLaps} LAP${r.totalLaps === 1 ? '' : 'S'}`
  };
}

export class RaceResultsPanel {
  /** @param {{ doc?: Document }} [deps] */
  constructor(deps = {}) {
    this.doc = deps.doc || (typeof document !== 'undefined' ? document : null);
    /** @type {HTMLElement|null} */
    this.root = null;
  }

  /**
   * Insert the (hidden) section into the debrief card.
   * @param {HTMLElement|null} [host] defaults to .debrief-card
   */
  init(host) {
    const doc = this.doc;
    if (!doc) return this;
    const card = host || /** @type {HTMLElement|null} */ (doc.querySelector('.debrief-card'));
    if (!card) return this;
    const root = doc.createElement('section');
    root.id = 'debrief-race';
    root.className = 'debrief-race hidden';
    root.setAttribute('aria-label', 'Race result');
    const chart = card.querySelector('.debrief-chart-container');
    if (chart) card.insertBefore(root, chart);
    else card.appendChild(root);
    this.root = root;
    return this;
  }

  hide() {
    this.root?.classList.add('hidden');
  }

  /** @param {any} result  RaceSession snapshot */
  show(result) {
    const root = this.root;
    const doc = this.doc;
    if (!root || !doc || !result) return;
    root.replaceChildren();

    const el = (tag, cls, text) => {
      const e = doc.createElement(tag);
      if (cls) e.className = cls;
      if (text !== undefined) e.textContent = text;
      return e;
    };

    const head = describeResult(result);
    const header = el('div', `race-result-head${result.dnf ? ' dnf' : ''}`);
    header.append(el('div', 'race-result-title', head.title), el('div', 'race-result-detail', head.detail));
    if (result.newPersonalBest) header.append(el('div', 'race-result-pb', 'NEW PERSONAL BEST LAP'));
    root.appendChild(header);

    // Lap table: a run without laps still crosses the line, but nobody races for those times.
    const laps = result.totalLaps > 0 && Array.isArray(result.lapTimesMs) ? result.lapTimesMs : [];
    if (laps.length > 0) {
      const table = el('table', 'race-lap-table');
      const thead = el('thead');
      const hr = el('tr');
      for (const h of ['LAP', 'TIME', 'Δ BEST']) hr.append(el('th', '', h));
      thead.append(hr);
      const tbody = el('tbody');
      const best = result.bestLapMs;
      laps.forEach((ms, i) => {
        const tr = el('tr', ms === best ? 'is-best' : '');
        tr.append(
          el('td', '', String(i + 1)),
          el('td', '', formatRaceTime(ms)),
          el('td', '', ms === best ? 'BEST' : formatDelta(ms - best))
        );
        tbody.append(tr);
      });
      table.append(thead, tbody);
      root.appendChild(table);
      if (result.personalBestMs > 0) {
        root.appendChild(el('div', 'race-result-note', `PERSONAL BEST ${formatRaceTime(result.personalBestMs)}`));
      }
    }

    // Grand Prix classification
    const cls = Array.isArray(result.classification) ? result.classification : null;
    if (cls && cls.length > 0) {
      const table = el('table', 'race-class-table');
      const hr = el('tr');
      for (const h of ['POS', 'DRIVER', 'GAP', 'PTS']) hr.append(el('th', '', h));
      const thead = el('thead');
      thead.append(hr);
      const tbody = el('tbody');
      for (const row of cls) {
        const tr = el('tr', row.isPlayer ? 'is-player' : '');
        const name = el('td', 'driver', row.isPlayer ? 'YOU' : String(row.name || row.callsign || '—'));
        if (row.color !== undefined && row.color !== null) name.style.borderLeftColor = cssColor(row.color); // dark team colours are hard to read as text
        tr.append(
          el('td', '', `P${row.rank}`),
          name,
          el('td', '', row.rank === 1 ? 'LEADER' : `+${Number(row.gapSeconds || 0).toFixed(2)}s`),
          el('td', '', String(row.pointsAwarded ?? 0))
        );
        tbody.append(tr);
      }
      table.append(thead, tbody);
      root.appendChild(table);
    }

    root.classList.remove('hidden');
  }
}

export const raceResultsPanel = new RaceResultsPanel();
