/** The shield generators of every boss can be hit where they are drawn. */
import { describe, it, expect, afterEach } from 'vitest';
import { bossManager } from '../src/entities/boss.js';
import { BossId } from '../src/config/constants.js';

afterEach(() => bossManager.reset());

describe('boss hit areas', () => {
  it.each(Object.values(BossId))('%s', (id) => {
    bossManager.spawn(0, id);
    const { leftGenGroup, rightGenGroup } = bossManager.currentModel;
    const x = (part) => bossManager.getColliders().find((c) => c.part === part).x - bossManager.position.x;
    expect(x('left_gen')).toBeCloseTo(leftGenGroup.position.x);
    expect(x('right_gen')).toBeCloseTo(rightGenGroup.position.x);
  });
});
