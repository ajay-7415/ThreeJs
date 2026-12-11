// @ts-check
/**
 * CYBERDRIVE 2099 — Rival comms feed for the career hub: pre-race radio
 * lines, the current nemesis and the biggest grudges.
 */

import { h } from './careerDom.js';

/**
 * @typedef {Object} CommsView
 * @property {ReadonlyArray<{ rivalId: string, callsign: string, name: string, text: string }>} lines
 * @property {{ rivalId: string, callsign: string, name: string, grudge: number }|null} nemesis
 * @property {ReadonlyArray<{ rivalId: string, callsign: string, name: string, grudge: number }>} grudges
 */

/**
 * @param {Document} doc
 * @param {CommsView} comms
 * @returns {HTMLElement}
 */
export function renderCommsPanel(doc, comms) {
  const nemesis = comms.nemesis
    ? h(doc, 'p', { class: 'career-nemesis', role: 'note' }, [
      h(doc, 'span', { class: 'career-tag', text: '⚠ NEMESIS' }),
      ` ${comms.nemesis.callsign} (${comms.nemesis.name}), grudge ${comms.nemesis.grudge}/100`
    ])
    : null;

  const feed = h(doc, 'ul', { class: 'career-comms-feed', role: 'log', 'aria-label': 'Rival radio' },
    comms.lines.length > 0
      ? comms.lines.map((line) => h(doc, 'li', { class: 'career-comm', 'data-rival': line.rivalId }, [
        h(doc, 'span', { class: 'callsign', text: `${line.callsign}:` }),
        ' ',
        h(doc, 'q', { text: line.text })
      ]))
      : [h(doc, 'li', { class: 'career-comm muted', text: 'Radio silence.' })]
  );

  const grudges = comms.grudges.length > 0
    ? h(doc, 'ul', { class: 'career-grudges', 'aria-label': 'Rival grudges' }, comms.grudges.map((g) =>
      h(doc, 'li', {}, [
        h(doc, 'span', { class: 'callsign', text: g.callsign }),
        ` grudge ${g.grudge}/100`
      ])))
    : null;

  return h(doc, 'div', { class: 'career-comms' }, [nemesis, feed, grudges]);
}
