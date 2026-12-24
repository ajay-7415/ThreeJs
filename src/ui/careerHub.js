// @ts-check
/**
 * CYBERDRIVE 2099 — Career Hub screen (GameState.CAREER_HUB scene).
 * Renders the view model from CareerHubController: league/season progress,
 * next event card with RACE, standings, sponsor contracts, challenges with
 * countdowns, licences with TAKE TEST, the unlock tree with lock reasons and
 * the rival comms feed, plus a post-race summary dialog.
 *
 * Every listener, timer and DOM node is owned by the scene's Lifetime, so the
 * hub leaves nothing behind when the router leaves CAREER_HUB (GEMINI §1.3).
 * Keyboard (arrows, PageUp/PageDown, Esc) and gamepad (d-pad/stick, A, B,
 * LB/RB) navigation, ARIA regions and labels, and status announcements
 * through an aria-live region follow GEMINI §8.
 */

import './career.css';
import { GameState } from '../core/state.js';
import { saveSystem as defaultSaveSystem } from '../core/save.js';
import {
  CareerHubController,
  buildSummaryView,
  keyToNavAction,
  GamepadNavigator,
  formatCredits,
  formatCountdown
} from './careerHubController.js';
import { renderStandingsTable } from './standingsTable.js';
import { renderCommsPanel } from './commsPanel.js';
import { h, actionButton, panel, progressBar } from './careerDom.js';

/** @typedef {import('../core/lifecycle.js').Lifetime} Lifetime */
/** @typedef {import('./careerHubController.js').NavAction} NavAction */
/** @typedef {ReturnType<CareerHubController['buildView']>} HubView */

/**
 * @typedef {Object} HubViewOptions
 * @property {() => void} onExit
 * @property {Document} [document]
 * @property {() => ReadonlyArray<Gamepad|null>} [getGamepads]
 */

export class CareerHubView {
  /**
   * @param {CareerHubController} controller
   * @param {HubViewOptions} opts
   */
  constructor(controller, opts) {
    this.controller = controller;
    this.onExit = opts.onExit;
    this.doc = opts.document || globalThis.document;
    this.getGamepads = opts.getGamepads || (() => (typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : []));
    /** @type {HTMLElement|null} */
    this.root = null;
    /** @type {HTMLElement|null} */
    this.summaryEl = null;
    this.gamepadNav = new GamepadNavigator();
    this._padSeen = false;
    /** @type {HubView|null} */
    this.lastView = null;
  }

  /**
   * @param {HTMLElement} parent
   * @param {Lifetime} lifetime
   */
  mount(parent, lifetime) {
    const root = h(this.doc, 'div', { class: 'career-hub', role: 'main', 'aria-label': 'Career hub' });
    this.root = root;
    parent.appendChild(root);
    lifetime.onDispose(() => {
      root.remove();
      this.root = null;
      this.summaryEl = null;
    });
    lifetime.listen(root, 'click', (e) => this._onClick(e));
    lifetime.listen(this.doc, 'keydown', (e) => this._onKey(/** @type {KeyboardEvent} */ (e)));
    lifetime.onDispose(this.controller.onChange(() => this.refresh()));
    lifetime.interval(() => this.refreshCountdowns(), 1000);
    this.refresh();
    this.focusKey('race');
  }

  // ------------------------------------------------------------- rendering

  /** Rebuild the hub from a fresh view model, keeping keyboard focus. */
  refresh() {
    const root = this.root;
    if (!root) return;
    const active = this.doc.activeElement;
    const hadFocus = active instanceof HTMLElement && root.contains(active);
    const focusKey = hadFocus ? /** @type {HTMLElement} */ (active).getAttribute('data-focus-key') : null;
    const sectionEl = hadFocus ? /** @type {HTMLElement} */ (active).closest('[data-section]') : null;
    const focusSection = sectionEl ? sectionEl.getAttribute('data-section') : null;
    const view = this.controller.buildView();
    this.lastView = view;
    const doc = this.doc;

    const children = [
      this._header(view),
      h(doc, 'div', { class: 'career-grid' }, [
        this._eventPanel(view),
        panel(doc, 'standings', 'STANDINGS', [
          renderStandingsTable(doc, view.standings, { caption: `${view.header.leagueName}, season ${view.header.season}`, promoteTopN: view.event.promoteTopN })
        ]),
        this._contractsPanel(view),
        this._challengesPanel(view),
        this._licencesPanel(view),
        this._unlocksPanel(view),
        panel(doc, 'comms', 'RIVAL COMMS', [renderCommsPanel(doc, view.comms)])
      ]),
      h(doc, 'p', { class: 'career-status', role: 'status', 'aria-live': 'polite', text: view.status })
    ];
    root.replaceChildren(...children);
    if (this.summaryEl) root.appendChild(this.summaryEl);
    root.classList.toggle('has-dialog', !!this.summaryEl);
    if (focusKey) this.focusKey(focusKey, focusSection);
  }

  /** Update challenge countdowns in place (runs once a second). */
  refreshCountdowns() {
    if (!this.root) return;
    const now = this.controller.now();
    for (const el of this.root.querySelectorAll('[data-expires]')) {
      el.textContent = formatCountdown(Number(el.getAttribute('data-expires')) - now);
    }
  }

  /** @param {HubView} v */
  _header(v) {
    const doc = this.doc;
    const hd = v.header;
    return h(doc, 'header', { class: 'career-header glass-card' }, [
      h(doc, 'div', { class: 'career-header-main' }, [
        h(doc, 'h1', { class: 'career-title', text: hd.leagueName }),
        h(doc, 'p', { class: 'career-subtitle', text: hd.leagueDesc }),
        h(doc, 'p', { class: 'career-progress-line' }, [
          `LEAGUE ${hd.leagueNumber}/${hd.leagueCount} · SEASON ${hd.season} · EVENT ${hd.eventNumber}/${hd.eventCount}`,
          hd.careerComplete ? h(doc, 'span', { class: 'career-tag', text: ' ★ WORLD CHAMPION' }) : null
        ]),
        progressBar(doc, hd.eventNumber - 1, hd.eventCount, 'Season progress')
      ]),
      h(doc, 'dl', { class: 'career-header-stats' }, [
        h(doc, 'dt', { text: 'STANDING' }),
        h(doc, 'dd', { text: `P${hd.playerRank} · ${hd.playerPoints} PTS` }),
        h(doc, 'dt', { text: 'CREDITS' }),
        h(doc, 'dd', { text: formatCredits(v.credits) })
      ]),
      actionButton(doc, 'BACK', { action: 'exit', focusKey: 'exit', variant: 'outline', ariaLabel: 'Back to main menu' })
    ]);
  }

  /** @param {HubView} v */
  _eventPanel(v) {
    const doc = this.doc;
    const ev = v.event;
    const reasonsId = 'career-entry-reasons';
    return panel(doc, 'event', 'NEXT EVENT', [
      h(doc, 'h3', { class: 'career-event-name', text: ev.name }),
      h(doc, 'p', { class: 'career-event-meta', text: `${ev.circuitCode} ${ev.circuitName} · ${ev.modeName} · ${ev.length}` }),
      h(doc, 'p', { class: 'career-event-arc', text: `${ev.arcPhase}${ev.breather ? ' · BREATHER' : ''}` }),
      ev.requirements.length > 0
        ? h(doc, 'ul', { class: 'career-reqs', 'aria-label': 'Entry requirements' }, ev.requirements.map((r) =>
          h(doc, 'li', { class: r.met ? 'met' : 'unmet', text: `${r.met ? '✓' : '✗'} ${r.label}${r.met ? '' : ' (missing)'}` })))
        : h(doc, 'p', { class: 'career-reqs muted', text: 'Open entry' }),
      h(doc, 'ul', { class: 'career-rewards', 'aria-label': 'Rewards' }, [
        ...ev.rewards.map((r) => h(doc, 'li', { text: `${r.label} ${formatCredits(r.credits)}` })),
        h(doc, 'li', { class: 'trophy', text: `TITLE ${formatCredits(ev.trophyReward)}` })
      ]),
      ev.entryOk ? null : h(doc, 'p', { class: 'career-warning', id: reasonsId, text: ev.entryReasons.join('; ') }),
      actionButton(doc, 'RACE', {
        action: 'race',
        focusKey: 'race',
        variant: 'primary huge',
        disabled: !ev.entryOk,
        describedBy: ev.entryOk ? undefined : reasonsId,
        ariaLabel: `Race ${ev.name}`
      })
    ]);
  }

  /** @param {HubView} v */
  _contractsPanel(v) {
    const doc = this.doc;
    const c = v.contracts;
    return panel(doc, 'contracts', `SPONSOR CONTRACTS ${c.slotsUsed}/${c.slotsMax}`, [
      h(doc, 'ul', { class: 'career-list' }, c.offers.map((o) => h(doc, 'li', { class: `career-offer${o.signed ? ' signed' : ''}` }, [
        h(doc, 'p', { class: 'career-offer-sponsor', text: `${o.sponsorName}${o.signed ? ' · SIGNED' : ''}` }),
        h(doc, 'p', { text: `${o.description}: ${formatCredits(o.payout)}` }),
        o.stretch ? h(doc, 'p', { class: 'muted', text: o.stretch }) : null,
        o.signed
          ? actionButton(doc, 'RELEASE', { action: 'release', id: o.id, focusKey: `release:${o.id}`, variant: 'outline', ariaLabel: `Release ${o.sponsorName} contract` })
          : actionButton(doc, 'SIGN', { action: 'sign', id: o.id, focusKey: `sign:${o.id}`, disabled: !o.canSign, ariaLabel: `Sign ${o.sponsorName} contract: ${o.description}` })
      ])))
    ]);
  }

  /** @param {HubView} v */
  _challengesPanel(v) {
    const doc = this.doc;
    return panel(doc, 'challenges', 'CHALLENGES', [
      h(doc, 'ul', { class: 'career-list' }, v.challenges.map((c) => h(doc, 'li', { class: `career-challenge${c.complete ? ' complete' : ''}` }, [
        h(doc, 'p', {}, [
          h(doc, 'span', { class: 'career-tag', text: c.period }),
          ` ${c.description}${c.complete ? ' ✓ DONE' : ''}`
        ]),
        progressBar(doc, c.progress, c.target, `${c.description}: ${Math.floor(c.progress)} of ${c.target}`),
        h(doc, 'p', { class: 'muted' }, [
          `${Math.floor(c.progress)}/${c.target} · ${formatCredits(c.reward)} · ENDS IN `,
          h(doc, 'span', { class: 'career-countdown', 'data-expires': c.expiresAt, text: c.countdown })
        ])
      ])))
    ]);
  }

  /** @param {HubView} v */
  _licencesPanel(v) {
    const doc = this.doc;
    return panel(doc, 'licences', 'LICENCES', [
      h(doc, 'ul', { class: 'career-list' }, v.licences.map((l) => h(doc, 'li', { class: 'career-licence' }, [
        h(doc, 'p', {}, [
          h(doc, 'span', { class: `career-medal medal-${l.medal || 'none'}`, text: l.medalLabel }),
          ` ${l.name} (${l.timeLimitSec}s)`
        ]),
        h(doc, 'p', { class: 'muted', text: l.brief }),
        actionButton(doc, l.medal === 'gold' ? 'RETAKE' : 'TAKE TEST', { action: 'test', id: l.id, focusKey: `test:${l.id}`, ariaLabel: `Take the ${l.name} test` })
      ])))
    ]);
  }

  /** @param {HubView} v */
  _unlocksPanel(v) {
    const doc = this.doc;
    return panel(doc, 'unlocks', 'UNLOCKS', v.unlocks.map((group) => h(doc, 'div', { class: 'career-unlock-group' }, [
      h(doc, 'h3', { text: group.label }),
      h(doc, 'ul', { class: 'career-list' }, group.items.map((item) => {
        const reasonsId = `career-why-${item.id.replace(/[^a-z0-9_-]/gi, '-')}`;
        return h(doc, 'li', { class: `career-unlock${item.unlocked ? ' unlocked' : ' locked'}` }, [
          h(doc, 'p', {}, [
            h(doc, 'span', { class: 'career-lock-icon', 'aria-hidden': 'true', text: item.unlocked ? '🔓 ' : '🔒 ' }),
            item.name,
            item.unlocked ? h(doc, 'span', { class: 'muted', text: ' · OWNED' }) : null
          ]),
          item.unlocked || item.reasons.length === 0
            ? null
            : h(doc, 'p', { class: 'career-why', id: reasonsId, text: `Locked: ${item.reasons.join('; ')}` }),
          item.unlocked
            ? null
            : actionButton(doc, item.cost > 0 ? `UNLOCK ${formatCredits(item.cost)}` : 'UNLOCK', {
              action: 'unlock',
              id: item.id,
              focusKey: `unlock:${item.id}`,
              disabled: !item.canUnlock,
              describedBy: item.reasons.length > 0 ? reasonsId : undefined,
              ariaLabel: `Unlock ${item.name}`
            })
        ]);
      }))
    ])));
  }

  // --------------------------------------------------------- post-race view

  /**
   * Show the post-race summary dialog.
   * @param {import('../career/careerState.js').RaceSummary} summary
   */
  show(summary) {
    if (!this.root) return;
    const doc = this.doc;
    const s = buildSummaryView(summary);
    const lines = [
      h(doc, 'h2', { id: 'career-summary-title', class: 'career-panel-title', text: s.title }),
      s.countedAsEvent ? h(doc, 'p', { class: 'career-summary-points', text: `+${s.pointsEarned} CHAMPIONSHIP POINTS` }) : h(doc, 'p', { class: 'muted', text: 'Free race: no championship points.' }),
      h(doc, 'ul', { class: 'career-list', 'aria-label': 'Credits earned' }, [
        ...s.credits.map((c) => h(doc, 'li', { text: `${c.label}: ${formatCredits(c.credits)}` })),
        h(doc, 'li', { class: 'total', text: `TOTAL: ${formatCredits(s.creditsTotal)}` })
      ]),
      s.contracts.length > 0
        ? h(doc, 'ul', { class: 'career-list', 'aria-label': 'Contracts' }, s.contracts.map((c) =>
          h(doc, 'li', { text: `${c.met ? '✓' : '✗'} ${c.id.split(':')[1].toUpperCase()} ${c.met ? (c.stretchMet ? 'STRETCH MET' : 'MET') : 'MISSED'}` })))
        : null,
      s.challenges.length > 0
        ? h(doc, 'ul', { class: 'career-list', 'aria-label': 'Challenges completed' }, s.challenges.map((c) =>
          h(doc, 'li', { text: `✓ ${c.description}: ${formatCredits(c.reward)}` })))
        : null,
      s.grudges.length > 0
        ? h(doc, 'ul', { class: 'career-list', 'aria-label': 'Grudge changes' }, s.grudges.map((g) =>
          h(doc, 'li', { text: `${g.callsign} grudge ${g.delta > 0 ? '▲ +' : '▼ '}${g.delta}` })))
        : null,
      s.comms.length > 0
        ? renderCommsPanel(doc, { lines: s.comms, nemesis: null, grudges: [] })
        : null,
      s.unlocks.length > 0 ? h(doc, 'p', { class: 'career-tag', text: `UNLOCKED: ${s.unlocks.join(', ')}` }) : null,
      s.seasonEnd
        ? h(doc, 'div', { class: 'career-season-end' }, [
          h(doc, 'h3', { text: s.seasonEnd.headline }),
          h(doc, 'ol', {}, s.seasonEnd.topThree.map((r) => h(doc, 'li', { text: `${r.callsign} ${r.points} PTS` })))
        ])
        : null,
      actionButton(doc, 'CONTINUE', { action: 'summary-close', focusKey: 'summary-close', variant: 'primary' })
    ];
    const dialog = h(doc, 'div', { class: 'career-summary-backdrop' }, [
      h(doc, 'div', { class: 'glass-card career-summary', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'career-summary-title' }, lines)
    ]);
    this.summaryEl = dialog;
    this.refresh();
    this.focusKey('summary-close');
  }

  closeSummary() {
    if (!this.summaryEl) return;
    this.summaryEl.remove();
    this.summaryEl = null;
    this.refresh();
    this.focusKey('race');
  }

  // ------------------------------------------------------------- input

  /** @param {Event} e */
  _onClick(e) {
    const target = /** @type {Element|null} */ (e.target instanceof Element ? e.target.closest('[data-action]') : null);
    if (!target) return;
    this.perform(target.getAttribute('data-action') || '', target.getAttribute('data-id') || '');
  }

  /**
   * Run a hub action (shared by mouse, keyboard and gamepad).
   * @param {string} action
   * @param {string} id
   */
  perform(action, id) {
    switch (action) {
      case 'race': this.controller.race(); break;
      case 'test': this.controller.takeTest(id); break;
      case 'sign': this.controller.acceptContract(id); break;
      case 'release': this.controller.declineContract(id); break;
      case 'unlock': this.controller.unlock(id); break;
      case 'summary-close': this.closeSummary(); break;
      case 'exit': this.onExit(); break;
      default: break;
    }
  }

  /** @param {KeyboardEvent} e */
  _onKey(e) {
    if (!this.root || e.defaultPrevented) return;
    const action = keyToNavAction(e.key);
    if (action === null) return;
    // Backspace only navigates back when focus is not in a text field.
    const t = e.target;
    if (e.key === 'Backspace' && t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    e.preventDefault();
    this.handleNav(action);
  }

  /** @param {NavAction} action */
  handleNav(action) {
    if (!this.root || action === null) return;
    if (action === 'back') {
      if (this.summaryEl) this.closeSummary();
      else this.onExit();
      return;
    }
    if (action === 'activate') {
      const el = this.doc.activeElement;
      if (el instanceof HTMLElement && this._scope().contains(el) && el.hasAttribute('data-action')) el.click();
      return;
    }
    if (action === 'nextSection' || action === 'prevSection') {
      this._moveSection(action === 'nextSection' ? 1 : -1);
      return;
    }
    this._moveFocus(action === 'next' ? 1 : -1);
  }

  /**
   * Poll the first connected gamepad (called from the scene's update).
   * @param {number} dt
   */
  pollGamepad(dt) {
    if (!this.root) return;
    const pads = this.getGamepads();
    let pad = null;
    for (let i = 0; pads && i < pads.length; i++) {
      if (pads[i]) {
        pad = pads[i];
        break;
      }
    }
    const action = this.gamepadNav.next(pad, dt);
    if (pad && !this._padSeen) {
      this._padSeen = true;
      if (action === 'activate' || action === 'back') return; // still held from the race or the main menu
    }
    if (action !== null) this.handleNav(action);
  }

  /** Focus scope: the dialog when it is open, else the hub. */
  _scope() {
    return /** @type {HTMLElement} */ (this.summaryEl || this.root);
  }

  /** @returns {HTMLElement[]} */
  _navTargets() {
    return /** @type {HTMLElement[]} */ ([...this._scope().querySelectorAll('[data-nav]')]);
  }

  /** @param {number} dir */
  _moveFocus(dir) {
    const list = this._navTargets();
    if (list.length === 0) return;
    const idx = list.indexOf(/** @type {HTMLElement} */ (this.doc.activeElement));
    const next = idx < 0 ? (dir > 0 ? 0 : list.length - 1) : (idx + dir + list.length) % list.length;
    list[next].focus();
  }

  /** @param {number} dir */
  _moveSection(dir) {
    if (this.summaryEl || !this.root) return;
    const sections = /** @type {HTMLElement[]} */ ([...this.root.querySelectorAll('[data-section]')]).filter((s) => s.querySelector('[data-nav]'));
    if (sections.length === 0) return;
    const active = this.doc.activeElement;
    const current = sections.findIndex((s) => active instanceof Node && s.contains(active));
    const next = current < 0 ? 0 : (current + dir + sections.length) % sections.length;
    /** @type {HTMLElement} */ (sections[next].querySelector('[data-nav]')).focus();
  }

  /**
   * Focus the element with this data-focus-key. If it is gone (a SIGN button
   * that became RELEASE, an UNLOCK that succeeded) try its counterpart, then
   * the first target in the same section, then the first target overall.
   * @param {string} key
   * @param {string|null} [section]
   */
  focusKey(key, section = null) {
    if (!this.root) return;
    const scope = this._scope();
    const all = [...scope.querySelectorAll('[data-focus-key]')];
    const byKey = (/** @type {string} */ k) => all.find((x) => x.getAttribute('data-focus-key') === k) || null;
    const counterpart = key.startsWith('sign:') ? `release:${key.slice(5)}` : key.startsWith('release:') ? `sign:${key.slice(8)}` : '';
    const sectionEl = section ? scope.querySelector(`[data-section="${section}"]`) : null;
    const target = /** @type {HTMLElement|null} */ (
      byKey(key) ||
      (counterpart ? byKey(counterpart) : null) ||
      (sectionEl ? sectionEl.querySelector('[data-nav]') : null) ||
      this._navTargets()[0] ||
      null
    );
    if (target) target.focus();
  }
}

/**
 * @typedef {Object} CareerSceneOptions
 * @property {(config: import('./careerHubController.js').CareerEventLaunch|import('./careerHubController.js').LicenceLaunch) => void} onStartEvent
 * @property {() => void} onExit
 * @property {typeof defaultSaveSystem} [saveSystem]   Injected in tests.
 * @property {() => number} [now]
 * @property {HTMLElement} [parent]                    Defaults to document.body.
 * @property {Document} [document]
 * @property {() => ReadonlyArray<Gamepad|null>} [getGamepads]
 */

/**
 * Register the career hub as the GameState.CAREER_HUB scene.
 * Enter with payload `{ summary }` (a RaceSummary from saveSystem.applyCareerRace)
 * to open the post-race summary over the hub.
 * @param {{ register: (state: string, scene: import('../core/sceneRouter.js').SceneDefinition) => unknown }} router
 * @param {CareerSceneOptions} options
 * @returns {{ show: (summary: import('../career/careerState.js').RaceSummary) => void, readonly view: CareerHubView|null }}
 */
export function registerCareerScene(router, options) {
  const save = options.saveSystem || defaultSaveSystem;
  /** @type {CareerHubView|null} */
  let active = null;

  router.register(GameState.CAREER_HUB, {
    enter(ctx) {
      const doc = options.document || globalThis.document;
      const controller = new CareerHubController({
        getCareer: () => save.getCareer(),
        getCredits: () => save.get('credits') || 0,
        purchaseUnlock: (nodeId) => save.purchaseUnlock(nodeId),
        persist: (career) => save.commitCareer(career),
        getShipId: () => save.get('selectedShip') || 0,
        onStartEvent: options.onStartEvent,
        now: options.now
      });
      const view = new CareerHubView(controller, { onExit: options.onExit, document: doc, getGamepads: options.getGamepads });
      view.mount(options.parent || doc.body, ctx.lifetime);
      active = view;
      ctx.lifetime.onDispose(() => {
        if (active === view) active = null;
      });
      if (ctx.payload && ctx.payload.summary) view.show(ctx.payload.summary);
    },
    update(dt) {
      if (active) active.pollGamepad(dt);
    }
  });

  return {
    show(summary) {
      if (active) active.show(summary);
    },
    get view() {
      return active;
    }
  };
}
