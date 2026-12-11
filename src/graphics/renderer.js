/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Elite WebGL Renderer, Atmospheric Lighting & Shader Prewarmer
 * GEMINI.md §1.1, §1.2, §3.1, §3.2 & §5.1 Standard:
 * - ACESFilmic Tone Mapping & sRGB Color Space
 * - DPR Clamping (Math.min(devicePixelRatio, 2))
 * - WebGL context lost & restored event defense
 * - Lighting budget capped: Ambient + Hemisphere + Directional Key + 2 Dynamic Point Lights
 * - Photosensitivity-safe lightning atmospheric pulse clamping (< 0.12 Hz, smooth decay)
 * - Async shader pre-warming via renderer.compileAsync / compile
 */

import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { eventBus, Events } from '../core/eventBus.js';
import { CONFIG } from '../config/constants.js';

/** Brightest allowed RoomEnvironment light panel (linear) for the PMREM reflections. */
const ENV_PANEL_MAX = 2;

const _vTemp = new THREE.Vector3();
const _cFlash = new THREE.Color(0x88ccff);
const _cSavedFog = new THREE.Color();

export class RenderEngine {
  constructor() {
    this.canvas = null;
    this.renderer = null;
    this.scene = null;
    this.envMap = null;
    this.ambientLight = null;
    this.keyLight = null;
    this.hemiLight = null;
    this.playerLight = null;
    this.bossLight = null;

    this.width = typeof window !== 'undefined' ? window.innerWidth : 1280;
    this.height = typeof window !== 'undefined' ? window.innerHeight : 720;
    this.dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    this.baseExposure = 1.15;
    this.photoExposure = 1.15;
    this.isPhotoMode = false;
    this.qualityTier = 'high';
    this.isContextLost = false;
    this.abortController = new AbortController();

    this.lightningIntensity = 0;
    this.baseAmbientIntensity = 1.35;
    this.baseKeyIntensity = 2.5;
    this.reducedMotion = false;
  }

  init(canvasElement) {
    this.canvas = canvasElement;

    if (!this._isWebGLAvailable()) {
      this._showWebGLError('WebGL is not supported or hardware acceleration is disabled in your browser.');
      return false;
    }

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: true,
        powerPreference: 'high-performance',
        stencil: false,
        depth: true
      });
    } catch (e) {
      console.error('[RenderEngine] Failed to create WebGLRenderer:', e);
      this._showWebGLError('WebGL initialization failed: ' + (e.message || 'unknown error'));
      return false;
    }
    // Post-processing renders several passes per frame; count the whole frame
    // (main loop calls info.reset() once per frame) instead of only the last pass.
    this.renderer.info.autoReset = false;

    // Color Management & ACESFilmic Tone Mapping (§3.1)
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = this.baseExposure;
    this.renderer.shadowMap.enabled = false;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(this.width, this.height, false);

    // Initialize Main 3D Scene
    this.scene = new THREE.Scene();
    const initPalette = CONFIG.PROGRESSION.SECTOR_PALETTES[0];
    this.scene.background = new THREE.Color(initPalette.skyTop);
    this.scene.fog = new THREE.FogExp2(initPalette.fog, 0.0085);

    this._buildEnvironmentMap();

    // Respect strict GPU lighting budget (§3.2)
    this.ambientLight = new THREE.AmbientLight(initPalette.ambient, this.baseAmbientIntensity);
    this.hemiLight = new THREE.HemisphereLight(initPalette.sun, initPalette.fog, 0.65);
    this.keyLight = new THREE.DirectionalLight(initPalette.sun, this.baseKeyIntensity);
    this.keyLight.position.set(14, 32, 22);
    this.keyLight.castShadow = false;

    // 1 pooled dynamic point light following player thrusters / muzzle flash
    this.playerLight = new THREE.PointLight(0x00ffff, 2.2, 26, 1.8);
    this.playerLight.position.set(0, 2, -2);

    // 1 pooled dynamic point light for nearby boss / portal / EMP energy pulses
    this.bossLight = new THREE.PointLight(0xff0055, 0.0, 55, 1.4);
    this.bossLight.position.set(0, 8, -40);

    this.scene.add(this.ambientLight, this.hemiLight, this.keyLight, this.playerLight, this.bossLight);

    this._bindEvents();
    this._setupContextRecovery();
    this._setupResizeListener();

    return true;
  }

  _bindEvents() {
    eventBus.on(Events.LIGHTNING_FLASH, (intensity = 0.65) => {
      if (this.reducedMotion) return;
      this.lightningIntensity = Math.min(0.85, Math.max(this.lightningIntensity, intensity));
    });

    eventBus.on(Events.PHOTO_MODE_TOGGLE, (active) => {
      this.isPhotoMode = !!active;
      if (this.renderer) {
        this.renderer.toneMappingExposure = this.isPhotoMode ? this.photoExposure : this.baseExposure;
      }
    });

    eventBus.on(Events.QUALITY_CHANGE, (tier) => {
      this.setQualityTier(tier);
    });

    eventBus.on(Events.SETTINGS_CHANGED, (settings) => {
      if (settings && typeof settings.reducedMotion === 'boolean') {
        this.reducedMotion = settings.reducedMotion;
      }
    });
  }

  async prewarmShaders(camera) {
    if (!this.renderer || !this.scene || !camera) return;
    try {
      if (typeof this.renderer.compileAsync === 'function') {
        await this.renderer.compileAsync(this.scene, camera);
      } else if (typeof this.renderer.compile === 'function') {
        this.renderer.compile(this.scene, camera);
      }
    } catch (e) {
      console.warn('[RenderEngine] Shader pre-warm skipped:', e);
    }
  }

  setQualityTier(tier = 'high') {
    this.qualityTier = tier;
    if (!this.renderer) return;

    if (tier === 'low') {
      this.setDPR(1.0);
      this.renderer.shadowMap.enabled = false;
      this.keyLight.castShadow = false;
      if (this.playerLight) this.playerLight.intensity = 0;
    } else if (tier === 'medium') {
      this.setDPR(Math.min(window.devicePixelRatio || 1, 1.25));
      this.renderer.shadowMap.enabled = false;
      this.keyLight.castShadow = false;
    } else if (tier === 'high') {
      this.setDPR(Math.min(window.devicePixelRatio || 1, 1.75));
      this.renderer.shadowMap.enabled = false;
      this.keyLight.castShadow = false;
    } else {
      // 'ultra'
      this.setDPR(Math.min(window.devicePixelRatio || 1, 2.0));
      this.renderer.shadowMap.enabled = true;
      this.keyLight.castShadow = true;
      this.keyLight.shadow.mapSize.set(1024, 1024);
      this.keyLight.shadow.camera.near = 2;
      this.keyLight.shadow.camera.far = 140;
      this.keyLight.shadow.camera.left = -28;
      this.keyLight.shadow.camera.right = 28;
      this.keyLight.shadow.camera.top = 28;
      this.keyLight.shadow.camera.bottom = -28;
    }
  }

  setExposure(exposureValue = 1.15) {
    const clamped = Math.max(0.4, Math.min(2.4, exposureValue));
    if (this.isPhotoMode) {
      this.photoExposure = clamped;
    } else {
      this.baseExposure = clamped;
    }
    if (this.renderer) {
      this.renderer.toneMappingExposure = clamped;
    }
  }

  updateLights(dt, playerPos, playerNeonHex = 0x00ffff, boostEnergyFactor = 0.2, bossPos = null, bossColorHex = 0xff0055) {
    // 1. Decay atmospheric lightning flash smoothly
    if (this.lightningIntensity > 0.005) {
      this.lightningIntensity *= Math.exp(-5.5 * dt);
      if (this.ambientLight) {
        this.ambientLight.intensity = this.baseAmbientIntensity + this.lightningIntensity * 1.4;
      }
      if (this.keyLight) {
        this.keyLight.intensity = this.baseKeyIntensity + this.lightningIntensity * 2.2;
      }
      if (this.scene && this.scene.background && this.lightningIntensity > 0.1) {
        _cSavedFog.copy(this.scene.fog.color);
        this.scene.background.lerp(_cFlash, this.lightningIntensity * 0.22);
      }
    } else {
      this.lightningIntensity = 0;
      if (this.ambientLight) this.ambientLight.intensity = this.baseAmbientIntensity;
      if (this.keyLight) this.keyLight.intensity = this.baseKeyIntensity;
    }

    // 2. Track Player PointLight for subtle cockpit/asphalt underglow
    if (this.playerLight && playerPos && this.qualityTier !== 'low') {
      this.playerLight.position.set(playerPos.x, playerPos.y + 1.1, playerPos.z - 0.5);
      this.playerLight.color.setHex(playerNeonHex);
      this.playerLight.intensity = 1.6 + boostEnergyFactor * 2.4;

      if (this.keyLight && this.keyLight.castShadow) {
        _vTemp.set(playerPos.x + 14, playerPos.y + 32, playerPos.z + 22);
        this.keyLight.position.copy(_vTemp);
        this.keyLight.target.position.copy(playerPos);
        this.keyLight.target.updateMatrixWorld();
      }
    }

    // 3. Track Boss PointLight when Boss Encounter active
    if (this.bossLight) {
      if (bossPos) {
        this.bossLight.position.copy(bossPos);
        this.bossLight.color.setHex(bossColorHex);
        this.bossLight.intensity = 4.5;
      } else {
        this.bossLight.intensity = 0;
      }
    }
  }

  _buildEnvironmentMap() {
    if (!this.renderer || !this.scene) return;
    try {
      if (this.envMap) {
        this.envMap.dispose();
        this.envMap = null;
      }
      const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
      pmremGenerator.compileEquirectangularShader();
      const roomEnv = new RoomEnvironment();
      // RoomEnvironment's area-light panels run at 17-100x white. Mirrored in glossy paint and
      // the metallic road they exceed the bloom threshold by 20-100x and flare into a white
      // blob that hides the car; clamped, they still read as studio highlights.
      roomEnv.traverse((o) => {
        const m = /** @type {any} */ (o).material;
        if (m && m.isMeshBasicMaterial && m.color.r > ENV_PANEL_MAX) m.color.setScalar(ENV_PANEL_MAX);
      });
      const renderTarget = pmremGenerator.fromScene(roomEnv, 0.04);
      this.envMap = renderTarget.texture;
      this.scene.environment = this.envMap;
      this.scene.environmentIntensity = 0.9;
      roomEnv.dispose();
      pmremGenerator.dispose();
    } catch (e) {
      console.warn('[RenderEngine] PMREM environment generation skipped:', e);
    }
  }

  _isWebGLAvailable() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    try {
      const c = document.createElement('canvas');
      return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl')));
    } catch {
      return false;
    }
  }

  _showWebGLError(msg) {
    if (typeof document === 'undefined') return;
    const errScreen = document.getElementById('error-screen');
    const errMsg = document.getElementById('error-message');
    if (errScreen && errMsg) {
      errMsg.textContent = msg;
      errScreen.classList.remove('hidden');
    }
  }

  _hideWebGLError() {
    if (typeof document === 'undefined') return;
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
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  }

  _setupContextRecovery() {
    if (!this.canvas) return;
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
        this._buildEnvironmentMap();
        this._hideWebGLError();
        eventBus.emit(Events.CONTEXT_RESTORED);
      },
      { signal }
    );
  }

  _setupResizeListener() {
    if (typeof window === 'undefined') return;
    const onResize = () => {
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      if (this.renderer) {
        this.renderer.setSize(this.width, this.height, false);
      }
      eventBus.emit(Events.RENDERER_RESIZE, this.width, this.height);
    };

    window.addEventListener('resize', onResize, { signal: this.abortController.signal });
  }

  setDPR(dprValue) {
    this.dpr = Math.min(Math.max(dprValue, 0.75), 2);
    if (this.renderer) {
      this.renderer.setPixelRatio(this.dpr);
    }
  }

  lerpAtmosphere(fogColor, skyColor, ambientColor, sunColor, factor) {
    if (!this.scene) return;
    if (this.scene.fog) {
      this.scene.fog.color.lerp(fogColor, factor);
    }
    if (this.scene.background) {
      this.scene.background.lerp(skyColor, factor);
    }
    if (this.ambientLight) {
      this.ambientLight.color.lerp(ambientColor, factor);
    }
    if (this.keyLight) {
      this.keyLight.color.lerp(sunColor, factor);
    }
    if (this.hemiLight) {
      this.hemiLight.color.lerp(sunColor, factor);
      this.hemiLight.groundColor.lerp(fogColor, factor);
    }
  }

  setFogColor(hex) {
    if (this.scene && this.scene.fog) {
      this.scene.fog.color.setHex(hex);
    }
    if (this.scene && this.scene.background) {
      this.scene.background.setHex(hex);
    }
  }

  getStats() {
    if (!this.renderer || !this.renderer.info) {
      return { calls: 0, triangles: 0, geometries: 0, textures: 0 };
    }
    return {
      calls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures
    };
  }

  destroy() {
    this.abortController.abort();
    if (this.envMap) {
      this.envMap.dispose();
      this.envMap = null;
    }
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
