/**
 * CYBERDRIVE 2099 - Elite WebGL Renderer & Scene Graph Engine
 * GEMINI.md §1.1, §1.2, §3.1 Standard
 * - ACESFilmic Tone Mapping & sRGB Color Space
 * - DPR Clamping (Math.min(devicePixelRatio, 2))
 * - WebGL context lost & restored event defense
 * - ResizeObserver with unified buffer updates
 */

import * as THREE from 'three';
import { eventBus, Events } from '../core/eventBus.js';
import { CONFIG } from '../config/constants.js';

class RenderEngine {
  constructor() {
    this.canvas = null;
    this.renderer = null;
    this.scene = null;
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.isContextLost = false;
    this.abortController = new AbortController();
  }

  init(canvasElement) {
    this.canvas = canvasElement;

    // WebGL capability detection (§1.1)
    if (!this._isWebGLAvailable()) {
      this._showWebGLError('WebGL is not supported or hardware acceleration is disabled in your browser.');
      return false;
    }

    try {
      // Initialize Three.js WebGLRenderer with high-end configurations
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        powerPreference: 'high-performance',
        stencil: false,
        depth: true,
      });
    } catch (e) {
      console.error('[RenderEngine] Failed to create WebGLRenderer:', e);
      this._showWebGLError('WebGL initialization failed: ' + (e.message || 'unknown error'));
      return false;
    }

    // Color Management & Tone Mapping (§3.1)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.width, this.height, false);

    // Initialize Main 3D Scene
    this.scene = new THREE.Scene();
    const initPalette = CONFIG.PROGRESSION.SECTOR_PALETTES[0];
    this.scene.background = new THREE.Color(initPalette.skyTop);
    this.scene.fog = new THREE.FogExp2(initPalette.fog, 0.009);

    // Setup Context Loss Defense (§1.1)
    this._setupContextRecovery();

    // Setup Resize Observer (§6)
    this._setupResizeListener();

    return true;
  }

  _isWebGLAvailable() {
    try {
      const c = document.createElement('canvas');
      return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl')));
    } catch {
      return false;
    }
  }

  _showWebGLError(msg) {
    const errScreen = document.getElementById('error-screen');
    const errMsg = document.getElementById('error-message');
    if (errScreen && errMsg) {
      errMsg.textContent = msg;
      errScreen.classList.remove('hidden');
    }
  }

  _hideWebGLError() {
    const errScreen = document.getElementById('error-screen');
    if (errScreen) {
      errScreen.classList.add('hidden');
    }
  }

  recoverContext() {
    if (this.renderer) {
      const gl = this.renderer.getContext();
      const ext = gl ? gl.getExtension('WEBGL_lose_context') : null;
      if (ext) {
        try {
          ext.restoreContext();
          return;
        } catch (e) {
          console.warn('[RenderEngine] restoreContext() call failed:', e);
        }
      }
    }
    // Fallback: reload page if context cannot be restored
    window.location.reload();
  }

  _setupContextRecovery() {
    const { signal } = this.abortController;

    this.canvas.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault();
        this.isContextLost = true;
        console.warn('[RenderEngine] WebGL context lost! Pausing engine.');
        this._showWebGLError('WebGL context lost. Attempting automated recovery...');
        eventBus.emit(Events.CONTEXT_LOST);
      },
      { signal }
    );

    this.canvas.addEventListener(
      'webglcontextrestored',
      () => {
        this.isContextLost = false;
        console.info('[RenderEngine] WebGL context restored! Rebuilding GPU resources.');
        this._hideWebGLError();
        eventBus.emit(Events.CONTEXT_RESTORED);
      },
      { signal }
    );
  }

  _setupResizeListener() {
    const onResize = () => {
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.renderer.setSize(this.width, this.height, false);
      eventBus.emit('RENDERER_RESIZE', this.width, this.height);
    };

    window.addEventListener('resize', onResize, { signal: this.abortController.signal });
  }

  setDPR(dprValue) {
    this.dpr = Math.min(Math.max(dprValue, 0.75), 2);
    if (this.renderer) {
      this.renderer.setPixelRatio(this.dpr);
    }
  }

  setFogColor(hex) {
    if (this.scene.fog) {
      this.scene.fog.color.setHex(hex);
    }
    this.scene.background.setHex(hex);
  }

  destroy() {
    this.abortController.abort();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
    if (this.scene) {
      this.scene.clear();
      this.scene = null;
    }
  }
}

export const renderEngine = new RenderEngine();
