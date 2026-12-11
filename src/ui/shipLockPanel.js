// @ts-check
/**
 * CYBERDRIVE 2099 — Hangar car ownership: lock reasons and the BUY button.
 *
 * Cars are bought through saveSystem.purchaseShip(index), which checks the
 * career unlock tree (league, licences, prerequisite cars) before charging
 * credits. Locked cars can still be previewed; the panel says why they are
 * locked and offers BUY once everything but the price is met.
 */

import { CONFIG } from '../config/constants.js';
import { nodeIdForShip } from '../career/unlockTree.js';

/**
 * Save API the panel needs (SaveSystem satisfies it).
 * @typedef {Object} ShipLockSave
 * @property {(shipIndex: number) => boolean} isShipUnlocked
 * @property {(nodeId: string) => Array<{ code: string, message: string }>} whyLocked
 * @property {(shipIndex: number) => { ok: boolean, cost: number, reasons: Array<{ code: string, message: string }> }} purchaseShip
 * @property {(key: string) => any} get
 */

/**
 * @typedef {Object} ShipLockView
 * @property {number} shipIndex
 * @property {string} name
 * @property {boolean} owned
 * @property {number} cost
 * @property {boolean} canBuy        true when only the purchase itself is left
 * @property {boolean} short         requirements met, but not enough credits
 * @property {string[]} reasons      human-readable lock reasons
 */

/**
 * @param {ShipLockSave} save
 * @param {number} shipIndex
 * @returns {ShipLockView}
 */
export function shipLockView(save, shipIndex) {
  const ship = CONFIG.SHIPS[shipIndex];
  const name = ship ? ship.name : `SHIP ${shipIndex}`;
  const cost = ship ? Number(ship.unlockCost) || 0 : 0;
  if (save.isShipUnlocked(shipIndex)) return { shipIndex, name, owned: true, cost, canBuy: false, short: false, reasons: [] };
  const nodeId = nodeIdForShip(shipIndex);
  const raw = nodeId ? save.whyLocked(nodeId) : [{ code: 'UNKNOWN', message: 'not available' }];
  const reasons = raw.filter((r) => r.code !== 'ALREADY_UNLOCKED');
  const onlyCredits = reasons.length > 0 && reasons.every((r) => r.code === 'CREDITS');
  return {
    shipIndex,
    name,
    owned: false,
    cost,
    canBuy: reasons.length === 0,
    short: onlyCredits,
    reasons: reasons.map((r) => r.message)
  };
}

export class ShipLockPanel {
  /**
   * @param {{ doc: Document, save: ShipLockSave, onPurchased?: (shipIndex: number) => void }} opts
   */
  constructor(opts) {
    this.doc = opts.doc;
    this.save = opts.save;
    this.onPurchased = opts.onPurchased || (() => {});
    this.shipIndex = 0;
    /** @type {ShipLockView|null} */
    this.view = null;
    const doc = this.doc;
    this.el = doc.createElement('div');
    this.el.className = 'ship-lock hidden';
    this.el.setAttribute('role', 'group');
    this.el.setAttribute('aria-label', 'Car ownership');
    this.title = doc.createElement('p');
    this.title.className = 'ship-lock-title';
    this.title.id = 'ship-lock-title';
    this.reasons = doc.createElement('ul');
    this.reasons.className = 'ship-lock-reasons';
    this.reasons.id = 'ship-lock-reasons';
    this.buyBtn = doc.createElement('button');
    this.buyBtn.type = 'button';
    this.buyBtn.className = 'cyber-btn primary ship-lock-buy';
    this.buyBtn.setAttribute('aria-describedby', 'ship-lock-reasons');
    this.status = doc.createElement('p');
    this.status.className = 'ship-lock-status';
    this.status.setAttribute('role', 'status');
    this.status.setAttribute('aria-live', 'polite');
    this.el.append(this.title, this.reasons, this.buyBtn, this.status);
    this.buyBtn.addEventListener('click', () => this.buy());
    // Space/Enter on BUY must not also trigger the hangar launch shortcut.
    this.buyBtn.addEventListener('keydown', (e) => e.stopPropagation());
  }

  /**
   * Insert the panel right after `anchor` (the ship class badge).
   * @param {Element|null} anchor
   */
  mount(anchor) {
    if (anchor && anchor.parentElement) anchor.parentElement.insertBefore(this.el, anchor.nextSibling);
    return this;
  }

  /**
   * Show the lock state for a car (hidden for owned cars).
   * @param {number} shipIndex
   * @param {{ keepStatus?: boolean }} [opts]
   */
  show(shipIndex, opts = {}) {
    this.shipIndex = shipIndex;
    const v = shipLockView(this.save, shipIndex);
    this.view = v;
    if (!opts.keepStatus) this.status.textContent = '';
    this.el.classList.toggle('hidden', v.owned);
    if (v.owned) return v;
    this.title.textContent = `🔒 ${v.name} LOCKED`;
    this.reasons.replaceChildren(...(v.reasons.length > 0 ? v.reasons : ['Ready to buy']).map((text) => {
      const li = this.doc.createElement('li');
      li.textContent = text;
      return li;
    }));
    this.buyBtn.textContent = `BUY [${v.cost.toLocaleString()} CR]`;
    if (v.canBuy) this.buyBtn.removeAttribute('aria-disabled');
    else this.buyBtn.setAttribute('aria-disabled', 'true');
    return v;
  }

  /** Try to buy the shown car through the gated purchase. */
  buy() {
    const res = this.save.purchaseShip(this.shipIndex);
    if (res.ok) {
      const v = this.show(this.shipIndex);
      this.status.textContent = `${v.name} purchased`;
      this.onPurchased(this.shipIndex);
    } else {
      this.show(this.shipIndex);
      this.status.textContent = `Cannot buy: ${res.reasons.map((r) => r.message).join('; ')}`;
    }
    return res;
  }

  /** Tell the player why a locked car cannot launch. */
  announceLocked() {
    if (!this.view || this.view.owned) return;
    this.status.textContent = `${this.view.name} is locked. Buy it or choose a car you own.`;
    this.buyBtn.focus();
  }
}
