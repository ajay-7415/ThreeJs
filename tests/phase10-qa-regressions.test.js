/**
 * Regressions from the browser QA pass of the production build (commit 2534478).
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EventBus, Events } from '../src/core/eventBus.js';

const src = (p) => readFileSync(resolve(process.cwd(), p), 'utf8');

describe('shield parry', () => {
  it('input requests a parry; only the request starts one (no SHIELD_PARRY feedback loop)', () => {
    expect(Events.SHIELD_PARRY_REQUEST).toBe('SHIELD_PARRY_REQUEST');
    expect(src('src/systems/input.js')).toMatch(/emit\(Events\.SHIELD_PARRY_REQUEST\)/);
    const main = src('src/main.js');
    const handler = main.slice(main.indexOf('Kinetic Shield Parry Trigger'), main.indexOf('triggerParry()'));
    expect(handler).toMatch(/Events\.SHIELD_PARRY_REQUEST/);
    // nothing may call triggerParry from a SHIELD_PARRY listener
    expect(main).not.toMatch(/on\(Events\.SHIELD_PARRY,[^;]*triggerParry/s);
  });

  it('the request/notification pair terminates on a real bus', () => {
    const bus = new EventBus();
    let parries = 0;
    const player = { triggerParry: () => bus.emit(Events.SHIELD_PARRY) };
    bus.on(Events.SHIELD_PARRY_REQUEST, () => player.triggerParry());
    bus.on(Events.SHIELD_PARRY, () => parries++);
    expect(() => bus.emit(Events.SHIELD_PARRY_REQUEST)).not.toThrow();
    expect(parries).toBe(1);
  });
});
