/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Photo Mode Director & Visor Filter Studio
 * GEMINI.md §1.2, §3.3 & §6 Standard:
 * - Free-orbit 3D camera controls with FOV, pitch, yaw, and distance adjustments
 * - 4 Visor filter presets (Standard, Cyber Noir, Thermal Visor, Retro CRT)
 * - Canvas screenshot capture with high-res download
 * - Zero hot-path heap allocations
 */

import { cameraSystem } from '../graphics/camera.js';
import { playerVessel } from '../entities/player.js';
import { postProcessing } from '../graphics/postprocessing.js';
import { renderEngine } from '../graphics/renderer.js';
import { eventBus, Events } from '../core/eventBus.js';
import { gameState, GameState } from '../core/state.js';
import { proceduralAudio } from '../audio/synthAudio.js';

export const VisorFilters = [
  { id: 0, name: 'STANDARD NEON', desc: 'Raw uncalibrated cyber-optics' },
  { id: 1, name: 'CYBER NOIR', desc: 'High contrast monochrome with cyan/magenta retention' },
  { id: 2, name: 'THERMAL VISOR', desc: 'Heat-signature reconnaissance gradient' },
  { id: 3, name: 'RETRO CRT', desc: 'Scanline distortion & phosphor luminance' }
];

export class PhotoModeUI {
  constructor() {
    this.container = null;
    this.active = false;
    this.filterIndex = 0;
    this.fov = 58;
    this.orbitYaw = 0.65;
    this.orbitPitch = 0.25;
    this.orbitRadius = 7.2;

    // Pointer drag tracking
    this.isDragging = false;
    this.lastPointerX = 0;
    this.lastPointerY = 0;
  }

  init() {
    if (typeof document === 'undefined') return;

    this.container = document.getElementById('photo-mode-overlay');
    this._bindControls();

    eventBus.on(Events.PHOTO_MODE_TOGGLE, (active) => {
      if (active !== undefined) {
        if (active) this.open();
        else this.close();
      } else {
        this.toggle();
      }
    });
    // Whatever leads out of the studio also takes its panel off the screen.
    gameState.onTransition((next) => {
      if (next !== GameState.PHOTO_MODE) this.close();
    });
  }

  _bindControls() {
    if (!this.container) return;

    const btnClose = document.getElementById('btn-photo-exit');
    if (btnClose) {
      btnClose.addEventListener('click', () => this.close());
    }

    const btnSnap = document.getElementById('btn-photo-capture');
    if (btnSnap) {
      btnSnap.addEventListener('click', () => this.captureSnapshot());
    }

    // Filter Buttons
    const filterBtns = this.container.querySelectorAll('.photo-filter-btn');
    filterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        filterBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const mode = parseInt(btn.getAttribute('data-filter') || '0', 10);
        this.setFilter(mode);
      });
    });

    // FOV Slider
    const fovSlider = document.getElementById('photo-fov-slider');
    const fovVal = document.getElementById('photo-fov-val');
    if (fovSlider) {
      fovSlider.addEventListener('input', (e) => {
        this.fov = parseFloat(e.target.value);
        if (fovVal) fovVal.textContent = `${Math.round(this.fov)}°`;
        cameraSystem.adjustPhotoCamera(0, 0, 0, 0, this.fov);
      });
    }

    // Distance Slider
    const distSlider = document.getElementById('photo-dist-slider');
    const distVal = document.getElementById('photo-dist-val');
    if (distSlider) {
      distSlider.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        if (distVal) distVal.textContent = `${val.toFixed(1)}M`;
        cameraSystem.photoRadius = val;
      });
    }

    // Free mouse orbit over the WebGL Canvas when Photo Mode is open
    const canvas = document.getElementById('webgl-canvas');
    if (canvas) {
      canvas.addEventListener('pointerdown', (e) => {
        if (!this.active) return;
        this.isDragging = true;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;
      });

      window.addEventListener('pointermove', (e) => {
        if (!this.active || !this.isDragging) return;
        const dx = e.clientX - this.lastPointerX;
        const dy = e.clientY - this.lastPointerY;
        this.lastPointerX = e.clientX;
        this.lastPointerY = e.clientY;

        cameraSystem.adjustPhotoCamera(-dx * 0.008, dy * 0.008, 0, 0);
      });

      window.addEventListener('pointerup', () => {
        this.isDragging = false;
      });

      // Mouse wheel zoom
      canvas.addEventListener('wheel', (e) => {
        if (!this.active) return;
        const delta = Math.sign(e.deltaY) * 0.6;
        cameraSystem.adjustPhotoCamera(0, 0, delta, 0);
        if (distSlider) {
          distSlider.value = cameraSystem.photoRadius;
          if (distVal) distVal.textContent = `${cameraSystem.photoRadius.toFixed(1)}M`;
        }
      }, { passive: true });
    }
  }

  toggle() {
    if (this.active) this.close();
    else this.open();
  }

  /** The race stands still while the studio is open: it only moves in GameState.PLAYING. */
  open() {
    if (this.active) return;
    if (gameState.is(GameState.PLAYING)) gameState.transitionTo(GameState.PHOTO_MODE);
    this.active = true;
    cameraSystem.setPhotoMode(true);
    playerVessel.setCockpitVisible(false); // the picture shows the car from outside

    if (this.container) {
      this.container.classList.remove('hidden');
    }

    const hud = typeof document !== 'undefined' ? document.getElementById('hud-overlay') : null;
    if (hud) hud.classList.add('hidden');

    proceduralAudio.playUiClick();
    eventBus.emit(Events.FLOATING_TEXT, 'PHOTO STUDIO // ACTIVE', '#ff007f');
  }

  close() {
    if (!this.active) return;
    this.active = false;
    cameraSystem.setPhotoMode(false);

    if (this.container) {
      this.container.classList.add('hidden');
    }

    proceduralAudio.playUiClick();
    if (gameState.is(GameState.PHOTO_MODE)) gameState.transitionTo(GameState.PLAYING); // brings the HUD back
  }

  setFilter(filterModeIndex) {
    this.filterIndex = filterModeIndex;
    postProcessing.setFilterMode(filterModeIndex);
    proceduralAudio.playUiClick();
  }

  captureSnapshot() {
    const canvas = document.getElementById('webgl-canvas');
    if (!canvas) return;

    try {
      // The browser clears the canvas after showing each frame: draw one now and read it back
      // before returning to the event loop, or the saved picture is black.
      postProcessing.render(renderEngine.renderer, renderEngine.scene, cameraSystem.camera);
      const dataUrl = canvas.toDataURL('image/png');
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const link = document.createElement('a');
      link.download = `CYBERDRIVE_2099_${timestamp}.png`;
      link.href = dataUrl;
      link.click();

      eventBus.emit(Events.FLOATING_TEXT, 'SNAPSHOT SAVED TO DISK', '#00ff88');
      proceduralAudio.playUiConfirm();
    } catch (e) {
      console.warn('[PhotoMode] Capture failed:', e);
      eventBus.emit(Events.FLOATING_TEXT, 'CAPTURE FAILED', '#ef4444');
    }
  }
}

export const photoModeUI = new PhotoModeUI();
