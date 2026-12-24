// @vitest-environment jsdom
/** Without WebGL the player gets a readable message and a button that works. */
import './helpers/noCanvas.js';
import { FakeAudioContext } from './helpers/fakeAudio.js';
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderEngine } from '../src/graphics/renderer.js';

beforeAll(async () => {
  vi.stubGlobal('AudioContext', FakeAudioContext);
  document.body.innerHTML = new DOMParser().parseFromString(readFileSync('index.html', 'utf8'), 'text/html').body.innerHTML;
  await import('../src/ui/menus.js');
});
afterAll(() => vi.unstubAllGlobals());

describe('graphics error screen', () => {
  it('accepts WebGL 2 and refuses a browser that only has WebGL 1', () => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    vi.stubGlobal('WebGLRenderingContext', class {});
    vi.stubGlobal('WebGL2RenderingContext', class {});
    getContext.mockImplementation((type) => (type === 'webgl2' ? null : {}));
    expect(renderEngine._isWebGLAvailable()).toBe(false);
    getContext.mockImplementation((type) => (type === 'webgl2' ? {} : null));
    expect(renderEngine._isWebGLAvailable()).toBe(true);
    getContext.mockReturnValue(null);
  });

  it('shows over the loading screen when WebGL is missing, and retries', () => {
    const style = document.createElement('style');
    style.textContent = readFileSync('style.css', 'utf8');
    document.head.append(style);
    expect(renderEngine.init(document.getElementById('webgl-canvas'))).toBe(false);
    const screen = document.getElementById('error-screen');
    const z = (el) => Number(getComputedStyle(el).zIndex);
    expect(screen.classList.contains('hidden')).toBe(false);
    expect(z(screen)).toBeGreaterThan(z(document.getElementById('loading-screen')));

    const retry = vi.spyOn(renderEngine, 'recoverContext').mockImplementation(() => {});
    document.getElementById('btn-recover').click();
    expect(retry).toHaveBeenCalledTimes(1);

    // Once the renderer exists the engine's own handler does it.
    renderEngine.renderer = {};
    document.getElementById('btn-recover').click();
    expect(retry).toHaveBeenCalledTimes(1);
    renderEngine.renderer = null;
    retry.mockRestore();
  });
});
