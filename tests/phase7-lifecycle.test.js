// @vitest-environment jsdom
/**
 * Expansion Phase 0 — listener lifetimes (§1.3) and fail-soft error overlay (§1.1).
 */

import { describe, it, expect, vi } from 'vitest';
import { Lifetime } from '../src/core/lifecycle.js';
import { ErrorOverlay, describeThrown, isBenignError } from '../src/ui/errorOverlay.js';
import { EventBus } from '../src/core/eventBus.js';

describe('Lifetime', () => {
  it('removes every DOM listener on dispose', () => {
    const life = new Lifetime('test');
    const target = new EventTarget();
    const a = vi.fn();
    const b = vi.fn();
    life.listen(target, 'ping', a).listen(target, 'ping', b);
    target.dispatchEvent(new Event('ping'));
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(life.listenerCount).toBe(2);

    life.dispose();
    target.dispatchEvent(new Event('ping'));
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(life.signal.aborted).toBe(true);
  });

  it('runs disposers in reverse order, children first, exactly once', () => {
    const order = [];
    const parent = new Lifetime('parent');
    parent.onDispose(() => order.push('p1')).onDispose(() => order.push('p2'));
    const child = parent.child('child');
    child.onDispose(() => order.push('c1'));

    parent.dispose();
    parent.dispose();
    expect(order).toEqual(['c1', 'p2', 'p1']);
    expect(child.disposed).toBe(true);
    expect(parent.childCount).toBe(0);
  });

  it('a disposed child detaches from its parent and the parent keeps working', () => {
    const parent = new Lifetime('parent');
    const child = parent.child('scene');
    child.dispose();
    expect(parent.childCount).toBe(0);
    expect(parent.disposed).toBe(false);
  });

  it('keeps disposing even when one disposer throws', () => {
    const life = new Lifetime('throws');
    const after = vi.fn();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    life.onDispose(after);
    life.onDispose(() => { throw new Error('boom'); });
    life.dispose();
    expect(after).toHaveBeenCalledOnce();
    spy.mockRestore();
  });

  it('owns resources, cancels timers and unsubscribes emitters', () => {
    vi.useFakeTimers();
    const life = new Lifetime('res');
    const res = { dispose: vi.fn() };
    life.own(res);

    const tick = vi.fn();
    life.interval(tick, 10);
    life.timeout(tick, 15);

    const bus = new EventBus();
    const onEvt = vi.fn();
    life.subscribe(bus, 'X', onEvt);
    bus.emit('X');

    vi.advanceTimersByTime(12);
    expect(tick).toHaveBeenCalledTimes(1);

    life.dispose();
    vi.advanceTimersByTime(100);
    bus.emit('X');

    expect(tick).toHaveBeenCalledTimes(1);
    expect(onEvt).toHaveBeenCalledTimes(1);
    expect(res.dispose).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('runs a disposer immediately if registered after dispose', () => {
    const life = new Lifetime('late');
    life.dispose();
    const late = vi.fn();
    life.onDispose(late);
    expect(late).toHaveBeenCalledOnce();
  });
});

describe('ErrorOverlay', () => {
  function makeOverlay() {
    const host = {
      running: true,
      pauseGame: vi.fn(() => {
        const was = host.running;
        host.running = false;
        return was;
      }),
      resumeGame: vi.fn(() => { host.running = true; }),
      returnToMenu: vi.fn(),
      getDiagnostics: () => ({ state: 'PLAYING' })
    };
    const overlay = new ErrorOverlay();
    const life = new Lifetime('overlay-test');
    overlay.install(host, life);
    return { overlay, host, life };
  }

  it('normalizes thrown values', () => {
    expect(describeThrown(new Error('x')).message).toBe('x');
    expect(describeThrown('plain').message).toBe('plain');
    expect(describeThrown({ message: 'obj' }).message).toBe('obj');
    expect(describeThrown({ a: 1 }).message).toBe('{"a":1}');
    expect(describeThrown(42).message).toBe('42');
  });

  it('ignores benign browser noise', () => {
    expect(isBenignError('ResizeObserver loop completed with undelivered notifications.')).toBe(true);
    expect(isBenignError('Script error.')).toBe(true);
    expect(isBenignError('Cannot read properties of undefined')).toBe(false);
  });

  it('pauses the game, shows the panel and resumes on RESUME', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { overlay, host, life } = makeOverlay();

    overlay.report('Cannot read properties of undefined', 'error');
    expect(host.pauseGame).toHaveBeenCalledOnce();
    const root = document.getElementById('runtime-error-overlay');
    expect(root).not.toBeNull();
    expect(root.classList.contains('hidden')).toBe(false);
    expect(root.getAttribute('role')).toBe('alertdialog');

    const resume = [...root.querySelectorAll('button')].find((b) => b.textContent === 'RESUME');
    resume.click();
    expect(host.resumeGame).toHaveBeenCalledOnce();
    expect(root.classList.contains('hidden')).toBe(true);

    life.dispose();
    expect(document.getElementById('runtime-error-overlay')).toBeNull();
    spy.mockRestore();
  });

  it('de-duplicates repeats and escalates a burst to fatal', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { overlay, life } = makeOverlay();
    for (let i = 0; i < 8; i++) overlay.report('per-frame failure', 'error', undefined, 'main.js:1:1');
    expect(overlay.reports.length).toBe(1);
    expect(overlay.reports[0].count).toBe(8);
    expect(overlay.isFatal).toBe(true);

    const root = document.getElementById('runtime-error-overlay');
    const visible = [...root.querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.textContent);
    expect(visible).toEqual(['RELOAD', 'COPY REPORT']);
    overlay.dismiss();
    expect(root.classList.contains('hidden')).toBe(false); // fatal cannot be dismissed
    life.dispose();
    spy.mockRestore();
  });

  it('catches window errors and unhandled rejections through the lifetime', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { overlay, life } = makeOverlay();
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('from window'), message: 'from window' }));
    const rej = new Event('unhandledrejection');
    rej.reason = new Error('from promise');
    window.dispatchEvent(rej);
    expect(overlay.reports.map((r) => r.message)).toEqual(['from window', 'from promise']);

    life.dispose();
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('after'), message: 'after' }));
    expect(overlay.reports.length).toBe(2);
    spy.mockRestore();
  });

  it('builds a copyable report with diagnostics', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { overlay, life } = makeOverlay();
    overlay.report('kaboom', 'manual', 'Error: kaboom\n    at x (y.js:1:1)');
    const text = overlay.buildReportText();
    expect(text).toContain('state: "PLAYING"');
    expect(text).toContain('[manual] kaboom ×1');
    life.dispose();
    spy.mockRestore();
  });
});
