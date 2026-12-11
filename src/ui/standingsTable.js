// @ts-check
/**
 * CYBERDRIVE 2099 — Championship standings table for the career hub.
 * The promotion zone and the player's row are marked with text and an icon,
 * not colour alone (GEMINI.md §8).
 */

import { h } from './careerDom.js';

/**
 * @typedef {Object} StandingsRowView
 * @property {number} rank
 * @property {string} driverId
 * @property {string} name
 * @property {string} callsign
 * @property {number} points
 * @property {number} wins
 * @property {boolean} isPlayer
 * @property {boolean} promotionZone
 */

/**
 * @param {Document} doc
 * @param {ReadonlyArray<StandingsRowView>} rows
 * @param {{ caption: string, promoteTopN: number }} opts
 * @returns {HTMLTableElement}
 */
export function renderStandingsTable(doc, rows, opts) {
  const head = h(doc, 'thead', {}, [
    h(doc, 'tr', {}, [
      h(doc, 'th', { scope: 'col', text: 'POS' }),
      h(doc, 'th', { scope: 'col', text: 'DRIVER' }),
      h(doc, 'th', { scope: 'col', class: 'num', text: 'WINS' }),
      h(doc, 'th', { scope: 'col', class: 'num', text: 'PTS' })
    ])
  ]);
  const body = h(doc, 'tbody', {}, rows.map((row) => {
    const classes = ['career-standing'];
    if (row.isPlayer) classes.push('is-player');
    if (row.promotionZone) classes.push('is-promotion');
    return h(doc, 'tr', { class: classes.join(' '), 'data-driver': row.driverId, 'aria-current': row.isPlayer ? 'true' : null }, [
      h(doc, 'th', { scope: 'row', class: 'pos' }, [
        String(row.rank),
        row.promotionZone ? h(doc, 'span', { class: 'career-zone-mark', 'aria-label': 'promotion zone', text: ' ▲' }) : null
      ]),
      h(doc, 'td', { class: 'driver' }, [
        h(doc, 'span', { class: 'callsign', text: row.callsign }),
        ' ',
        h(doc, 'span', { class: 'name', text: row.isPlayer ? 'YOU' : row.name })
      ]),
      h(doc, 'td', { class: 'num', text: String(row.wins) }),
      h(doc, 'td', { class: 'num pts', text: String(row.points) })
    ]);
  }));
  const caption = h(doc, 'caption', { text: `${opts.caption}. Top ${opts.promoteTopN} marked ▲ ${opts.promoteTopN === 1 ? 'win the title' : 'are promoted'}.` });
  return /** @type {HTMLTableElement} */ (h(doc, 'table', { class: 'career-standings' }, [caption, head, body]));
}
