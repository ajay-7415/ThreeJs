/**
 * Expansion Phase 0 — SceneRouter mounts scenes with owned lifetimes.
 */

import { describe, it, expect, vi } from 'vitest';
import { StateMachine, GameState } from '../src/core/state.js';
import { Lifetime } from '../src/core/lifecycle.js';
import { SceneRouter } from '../src/core/sceneRouter.js';

function setup() {
  const sm = new StateMachine();
  sm.transitionTo(GameState.MENU);
  const root = new Lifetime('test-root');
  const router = new SceneRouter(sm, root);
  return { sm, root, router };
}

describe('SceneRouter', () => {
  it('mounts on enter and disposes the scene lifetime on exit', () => {
    const { sm, router } = setup();
    const cleanup = vi.fn();
    const enter = vi.fn((ctx) => ctx.lifetime.onDispose(cleanup));
    const exit = vi.fn();
    router.register(GameState.CAREER_HUB, { enter, exit });

    sm.transitionTo(GameState.CAREER_HUB, { from: 'menu-button' });
    expect(enter).toHaveBeenCalledOnce();
    expect(enter.mock.calls[0][0].payload).toEqual({ from: 'menu-button' });
    expect(enter.mock.calls[0][0].from).toBe(GameState.MENU);
    expect(router.activeState).toBe(GameState.CAREER_HUB);

    sm.transitionTo(GameState.MENU);
    expect(exit).toHaveBeenCalledOnce();
    expect(exit.mock.calls[0][1]).toBe(GameState.MENU);
    expect(cleanup).toHaveBeenCalledOnce();
    expect(router.activeState).toBe(null);
  });

  it('removes listeners registered by a scene when it exits', () => {
    const { sm, router } = setup();
    const target = new EventTarget();
    const onKey = vi.fn();
    router.register(GameState.TRACK_EDITOR, { enter: (ctx) => ctx.lifetime.listen(target, 'key', onKey) });

    sm.transitionTo(GameState.TRACK_EDITOR);
    target.dispatchEvent(new Event('key'));
    sm.transitionTo(GameState.MENU);
    target.dispatchEvent(new Event('key'));
    expect(onKey).toHaveBeenCalledTimes(1);
  });

  it('keeps a keepAliveWhilePaused scene mounted across PAUSED and does not tick it there', () => {
    const { sm, router } = setup();
    const dispose = vi.fn();
    const update = vi.fn();
    router.register(GameState.LOBBY, { enter() {} });
    router.register(GameState.ONLINE_RACE, {
      keepAliveWhilePaused: true,
      enter: (ctx) => ctx.lifetime.onDispose(dispose),
      update
    });

    sm.transitionTo(GameState.LOBBY);
    sm.transitionTo(GameState.ONLINE_RACE);
    router.update(0.016);
    sm.transitionTo(GameState.PAUSED);
    router.update(0.016);
    expect(dispose).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(1);

    sm.transitionTo(GameState.ONLINE_RACE);
    router.update(0.016);
    expect(update).toHaveBeenCalledTimes(2);
    expect(dispose).not.toHaveBeenCalled();

    sm.transitionTo(GameState.LOBBY);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('unmounts an ordinary scene when the game pauses', () => {
    const { sm, router } = setup();
    const dispose = vi.fn();
    router.register(GameState.CAREER_HUB, { enter: (ctx) => ctx.lifetime.onDispose(dispose) });
    sm.transitionTo(GameState.CAREER_HUB);
    sm.transitionTo(GameState.PAUSED);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('leaves states without a scene alone and rejects bad registrations', () => {
    const { sm, router } = setup();
    sm.transitionTo(GameState.PLAYING);
    expect(router.activeState).toBe(null);
    expect(() => router.register('X', {})).toThrow(TypeError);
    router.register('Y', { enter() {} });
    expect(() => router.register('Y', { enter() {} })).toThrow(/already registered/);
  });

  it('mounts immediately when registered for the current state', () => {
    const { sm, router } = setup();
    const enter = vi.fn();
    router.register(GameState.MENU, { enter });
    expect(enter).toHaveBeenCalledOnce();
    expect(router.activeState).toBe(GameState.MENU);
    expect(sm.current).toBe(GameState.MENU);
  });

  it('does not leave a half-mounted scene when enter throws', async () => {
    const { sm, router } = setup();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const leaked = vi.fn();
    router.register(GameState.CAREER_HUB, {
      enter: (ctx) => {
        ctx.lifetime.onDispose(leaked);
        throw new Error('bad scene');
      }
    });
    const thrown = new Promise((resolve) => {
      const orig = globalThis.queueMicrotask;
      globalThis.queueMicrotask = (fn) => {
        globalThis.queueMicrotask = orig;
        try { fn(); } catch (e) { resolve(e); }
      };
    });
    sm.transitionTo(GameState.CAREER_HUB);
    expect(router.activeState).toBe(null);
    expect(leaked).toHaveBeenCalledOnce();
    expect((await thrown).message).toBe('bad scene');
    spy.mockRestore();
  });

  it('tears everything down with the root lifetime', () => {
    const { sm, root, router } = setup();
    const dispose = vi.fn();
    router.register(GameState.CAREER_HUB, { enter: (ctx) => ctx.lifetime.onDispose(dispose) });
    sm.transitionTo(GameState.CAREER_HUB);
    root.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    sm.transitionTo(GameState.MENU);
    sm.transitionTo(GameState.CAREER_HUB);
    expect(dispose).toHaveBeenCalledOnce();
  });
});
