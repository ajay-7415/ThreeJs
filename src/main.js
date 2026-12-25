/**
 * CYBERDRIVE 2099 - Main Engine Entry Point & Master Animation Loop
 * - Fixed-timestep simulation with render interpolation
 * - Hot-path zero per-frame garbage collection
 * - Shader pre-warming (renderer.compileAsync) for 0-hitch gameplay
 * - Adaptive performance monitor (auto-downgrade on frame drop)
 * - Complete state machine transitions (Boot -> Loading -> Menu -> Playing -> Paused -> GameOver)
 */

import { CONFIG, GameModeId } from './config/constants.js';
import { gameState, GameState } from './core/state.js';
import { eventBus, Events } from './core/eventBus.js';
import { saveSystem } from './core/save.js';
import { seededRng } from './core/rng.js';
import { renderEngine } from './graphics/renderer.js';
import { postProcessing } from './graphics/postprocessing.js';
import { AdaptiveQuality, QUALITY_TIERS, tierIndexOf } from './graphics/quality.js';
import { cameraSystem } from './graphics/camera.js';
import { weatherSystem } from './graphics/weatherSystem.js';
import { proceduralAudio } from './audio/synthAudio.js';
import { playerVessel } from './entities/player.js';
import { trackManager } from './entities/track.js';
import { obstacleManager } from './entities/obstacles.js';
import { particleSystem } from './entities/particles.js';
import { motionFx } from './entities/motionFx.js';
import { bossManager } from './entities/boss.js';
import { inputSystem } from './systems/input.js';
import { shouldAutoJump } from './systems/autoJump.js';
import { physicsSystem } from './systems/physics.js';
import { progressionEngine } from './systems/progression.js';
import { weaponSystem } from './systems/weaponSystem.js';
import { grandPrixGrid } from './ai/grandPrixGrid.js';
import { cockpitHUD } from './ui/hud.js';
import { menuManager } from './ui/menus.js';
import { photoModeUI } from './ui/photoMode.js';
import { raceOverlaysUI } from './ui/raceOverlays.js';
import { garageUI } from './ui/garageUI.js';
import { appLifetime } from './core/lifecycle.js';
import { errorOverlay } from './ui/errorOverlay.js';
import { sceneRouter } from './core/sceneRouter.js';
import { raceSession } from './race/raceSession.js';
import { gameModeDirector, GAME_MODE_SPECS } from './modes/gameModes.js';
import { raceDirector } from './systems/raceDirector.js';
import { getCircuitByIndex } from './track/circuitRegistry.js';
import { raceHud } from './ui/raceHud.js';
import { raceResultsPanel } from './ui/raceResultsPanel.js';
import { QuickRaceUI } from './ui/quickRaceUI.js';
import { licenceRun } from './race/licenceRun.js';
import { LicenceGates } from './race/licenceGates.js';
import { LicenceHud } from './ui/licenceHud.js';
import { LICENCE_MODE_ID } from './modes/gameModes.js';
import { CIRCUIT_REGISTRY } from './track/circuitRegistry.js';
import { registerCareerScene } from './ui/careerHub.js';
import { buildRaceResultFromSession } from './career/careerState.js';
import { toSplineTrack, prepareCustomTrack } from './race/customTrack.js';
import { registerEditorScene } from './ui/editorUI.js';
// [online] Phase 3b: leaderboards + race the ghost
import { GhostRunner } from './race/ghostRunner.js';
import { RacePhase } from './race/raceSession.js';
import { createGhostHypercarMesh } from './entities/vehicles/vehicleCatalog.js';
import { apiClient } from './net/apiClient.js';
import { LeaderboardDebrief, LeaderboardsView } from './ui/leaderboardUI.js';

/** On an upright phone the race is drawn this much smaller, so that the whole car is above the touch buttons. */
const UPRIGHT_ZOOM = 0.66;
const UPRIGHT_BELOW_ASPECT = 0.8;

function fitRaceView() {
  const { camera, isHangarMode } = cameraSystem;
  if (!camera) return;
  camera.zoom = !isHangarMode && camera.aspect < UPRIGHT_BELOW_ASPECT ? UPRIGHT_ZOOM : 1;
  camera.updateProjectionMatrix();
}

/**
 * Hangar showroom on/off: orbit camera, no gameplay shield dome (its glow blooms out the
 * close-up car) and no rival grid (all 11 rivals sit at the origin, inside the player's car).
 * Rival-mode races turn the grid back on when they start.
 * @param {boolean} active
 */
function setShowroom(active) {
  cameraSystem.setHangarMode(active);
  fitRaceView();
  playerVessel.setShowroom(active);
  trackManager.setShowroom(active);
  particleSystem.root.visible = !active;
  if (active) {
    grandPrixGrid.root.visible = false;
    motionFx.ring.visible = false;
  }
}

class GameEngine {
  constructor() {
    this.canvas = document.getElementById('webgl-canvas');
    this.loadingBar = document.getElementById('loading-bar');
    this.loadingStatus = document.getElementById('loading-status');

    // High-Resolution Clock (§4.1)
    this.lastFrameTime = performance.now();

    // Adaptive Performance Monitor (§1.4)
    this.quality = new AdaptiveQuality(tierIndexOf(saveSystem.getSetting('qualityTier')));

    // Dev Stats Overlay Elements (§9)
    this.statFps = document.getElementById('stat-fps');
    this.statFrameTime = document.getElementById('stat-frametime');
    this.statDrawCalls = document.getElementById('stat-drawcalls');
    this.statTriangles = document.getElementById('stat-triangles');
    this.statTier = document.getElementById('stat-tier');
    this.statDpr = document.getElementById('stat-dpr');
    // QA overlay: on in dev builds or with ?stats, toggled with F3 (§9 instrumentation)
    this.statsOverlay = document.getElementById('stats-overlay');
    const wantStats = import.meta.env?.DEV || new URLSearchParams(window.location.search).has('stats');
    if (this.statsOverlay) this.statsOverlay.classList.toggle('hidden', !wantStats);
    appLifetime.listen(window, 'keydown', (e) => {
      if (/** @type {KeyboardEvent} */ (e).code === 'F3' && this.statsOverlay) {
        e.preventDefault();
        this.statsOverlay.classList.toggle('hidden');
      }
    });
    this.frameCount = 0;
    this.lastFpsSampleTime = performance.now();

    this.isTabPaused = false;
  }

  async start() {
    this._setupGlobalErrorHandling();

    try {
      // 1. Initialize Graphics Engine & Camera
      const success = renderEngine.init(this.canvas);
      if (!success) return;

      cameraSystem.init(renderEngine.width / renderEngine.height);
      renderEngine.reducedMotion = cameraSystem.reducedMotion;
      postProcessing.init(
        renderEngine.renderer,
        renderEngine.scene,
        cameraSystem.camera,
        renderEngine.width,
        renderEngine.height
      );

      // 2. Add Entities to Scene Graph
      renderEngine.scene.add(trackManager.root);
      renderEngine.scene.add(playerVessel.root);
      renderEngine.scene.add(obstacleManager.root);
      renderEngine.scene.add(particleSystem.root);
      renderEngine.scene.add(motionFx.ring);
      renderEngine.scene.add(bossManager.root);
      renderEngine.scene.add(weaponSystem.root);
      renderEngine.scene.add(grandPrixGrid.root);

      // Initialize Phase 6 UI Systems
      photoModeUI.init();
      raceOverlaysUI.init();
      garageUI.init();

      // Race session: laps, timing, results (src/race/raceSession.js)
      raceSession.attach({ grid: grandPrixGrid, modes: gameModeDirector, director: raceDirector, save: saveSystem });
      raceSession.onComplete = (result) => {
        if (!gameState.is(GameState.PLAYING)) return;
        if (this.pendingCareerSummary) this._returnToCareerHub();
        else gameState.transitionTo(GameState.GAMEOVER, { raceResult: result });
      };
      raceHud.init();
      raceResultsPanel.init();
      // Circuits follow the career unlock tree (circuits outside the tree stay open).
      this.quickRace = new QuickRaceUI(raceSession, {
        isCircuitLocked: (circuitId) => saveSystem.getCareer().isCircuitLocked(circuitId)
      }).init();
      this._initCareer();
      this._initEditor();
      this._initOnline(); // [online]

      // 3. Bind State Transitions & Events
      this._bindEvents();
      this._applyQuality();

      // 5. Start Master Animation Loop Immediately
      this.lastFrameTime = performance.now();
      renderEngine.renderer.setAnimationLoop((time) => this._tick(time));

      // 6. Shader Pre-Warm & Loading Screen (§7)
      await this._runStartupLoading();
    } catch (e) {
      console.error('[GameEngine] Startup error, recovering to menu:', e);
      gameState.transitionTo(GameState.MENU);
    }
  }

  /**
   * Career hub scene + the race flow around it:
   * hub RACE -> race session configured with the event -> result applied to the
   * career -> back to the hub with the post-race summary. Licence drills are graded
   * by licenceRun and recorded on the career.
   */
  _initCareer() {
    /** @type {any} */
    this.careerLaunch = null;
    /** @type {any} */
    this.pendingCareerSummary = null;
    this.careerScene = registerCareerScene(sceneRouter, {
      onStartEvent: (launch) => this._startCareerLaunch(launch),
      onExit: () => gameState.transitionTo(GameState.MENU)
    });

    const openCareer = () => {
      if (gameState.is(GameState.MENU)) gameState.transitionTo(GameState.CAREER_HUB);
    };
    const btnCareer = document.getElementById('btn-career');
    if (btnCareer) appLifetime.listen(btnCareer, 'click', openCareer);
    appLifetime.listen(window, 'keydown', (e) => {
      const ev = /** @type {KeyboardEvent} */ (e);
      const tag = /** @type {HTMLElement|null} */ (document.activeElement)?.tagName;
      if (ev.code === 'KeyC' && tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') openCareer();
    });

    // Rivals only carry career tuning during a career event; Quick Race and the
    // other modes always start from the hangar or the hub with defaults.
    gameState.on(GameState.MENU, () => grandPrixGrid.clearCareerTuning());

    gameState.on(GameState.CAREER_HUB, () => {
      grandPrixGrid.clearCareerTuning();
      menuManager.setScreen(GameState.CAREER_HUB);
      cockpitHUD.setVisible(false);
      setShowroom(true);
      proceduralAudio.setMenuDucking(true);
    });

    // A finished (or abandoned) career event updates the career exactly once.
    eventBus.on(Events.RACE_RESULT, (result) => {
      const launch = this.careerLaunch;
      if (!launch || launch.kind !== 'career-event' || !result || result.eventId !== launch.eventId) return;
      this.careerLaunch = null;
      try {
        this.pendingCareerSummary = saveSystem.applyCareerRace(buildRaceResultFromSession(result));
      } catch (err) {
        console.error('[Career] Could not apply race result:', err);
        this.pendingCareerSummary = null;
      }
    });

    // Licence drill HUD (brief, time left, progress) and the steer test's 3D gates
    // follow the drill: built on start, updated per step, removed on finish or quit.
    licenceRun.addObserver(new LicenceHud());
    licenceRun.addObserver(new LicenceGates(renderEngine.scene));

    licenceRun.onComplete = (evaluation) => {
      this.careerLaunch = null;
      raceSession.reset();
      try {
        saveSystem.recordLicenceResult(evaluation);
      } catch (err) {
        console.error('[Career] Could not record licence result:', err);
      }
      const verdict = evaluation.passed ? `${String(evaluation.medal).toUpperCase()} MEDAL` : 'FAILED';
      eventBus.emit(Events.FLOATING_TEXT, `LICENCE ${verdict}`, evaluation.passed ? '#00ff88' : '#ef4444');
      if (gameState.is(GameState.PLAYING) || gameState.is(GameState.PAUSED)) gameState.transitionTo(GameState.CAREER_HUB);
    };
  }

  /**
   * @param {any} launch  CareerEventLaunch | LicenceLaunch from the hub
   */
  _startCareerLaunch(launch) {
    const circuitIndex = Math.max(0, CIRCUIT_REGISTRY.findIndex((c) => c.id === launch.circuitId));
    this.careerLaunch = launch;
    this.pendingCareerSummary = null;
    grandPrixGrid.configureCareer(launch); // skill/aggression/radio for events, defaults for drills
    if (launch.kind === 'licence') {
      raceSession.configure({
        modeId: LICENCE_MODE_ID,
        circuitIndex,
        seed: launch.seed,
        traffic: launch.objective?.type === 'targets'
      });
    } else {
      raceSession.configure({
        modeId: launch.modeId,
        circuitIndex,
        laps: launch.laps,
        eventId: launch.eventId,
        seed: launch.seed
      });
    }
    gameState.transitionTo(GameState.PLAYING, { restart: true });
  }

  /**
   * Track editor (GameState.TRACK_EDITOR): build, share and test-drive custom circuits.
   * A test drive is a Time Trial on the edited track; leaving its debrief or pause menu
   * goes back to the editor instead of the hangar.
   */
  _initEditor() {
    this.editorTestDrive = false;
    this.editorScene = registerEditorScene(sceneRouter, {
      onTestDrive: (def) => this._startTestDrive(def),
      onExit: () => gameState.transitionTo(GameState.MENU)
    });

    const openEditor = () => {
      if (gameState.is(GameState.MENU)) gameState.transitionTo(GameState.TRACK_EDITOR);
    };
    const btnEditor = document.getElementById('btn-editor');
    if (btnEditor) appLifetime.listen(btnEditor, 'click', openEditor);
    appLifetime.listen(window, 'keydown', (e) => {
      const ev = /** @type {KeyboardEvent} */ (e);
      const tag = /** @type {HTMLElement|null} */ (document.activeElement)?.tagName;
      if (ev.code === 'KeyT' && !ev.ctrlKey && !ev.metaKey && tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') openEditor();
    });

    // "Main menu" from a test drive goes back to the editor. Capture phase on the
    // document runs before the buttons' own handlers, which then never see the click.
    const backToEditor = (e) => {
      if (!this.editorTestDrive) return;
      const target = /** @type {Element|null} */ (e.target instanceof Element ? e.target : null);
      if (!target || !target.closest('#btn-debrief-hangar, #btn-quit-hangar')) return;
      e.stopPropagation();
      e.preventDefault();
      raceSession.abandon();
      gameState.transitionTo(GameState.TRACK_EDITOR);
    };
    appLifetime.listen(document, 'click', backToEditor, { capture: true });

    const relabel = () => {
      const label = this.editorTestDrive ? 'BACK TO EDITOR' : 'MAIN MENU';
      for (const id of ['btn-debrief-hangar', 'btn-quit-hangar']) {
        const b = document.getElementById(id);
        if (b) b.textContent = label;
      }
    };
    gameState.on(GameState.GAMEOVER, relabel);
    gameState.on(GameState.PAUSED, relabel);
    gameState.on(GameState.MENU, () => {
      this.editorTestDrive = false;
      relabel();
    });
    gameState.on(GameState.TRACK_EDITOR, () => {
      this.editorTestDrive = false;
      relabel();
      licenceRun.stop();
      grandPrixGrid.clearCareerTuning();
      menuManager.setScreen(GameState.TRACK_EDITOR);
      raceResultsPanel.hide();
      cockpitHUD.setVisible(false);
      setShowroom(true);
      proceduralAudio.setMenuDucking(true);
      proceduralAudio.stopMusic();
    });
  }

  /**
   * Race the edited track as a two-lap Time Trial.
   * @param {unknown} def
   * @returns {{ ok: boolean, error?: string }}
   */
  _startTestDrive(def) {
    const prepared = prepareCustomTrack(def);
    if (!prepared.ok) return { ok: false, error: prepared.error };
    this.careerLaunch = null;
    this.pendingCareerSummary = null;
    this.editorTestDrive = true;
    raceSession.configure({
      modeId: GameModeId.TIME_TRIAL,
      laps: 2,
      customTrack: { id: prepared.id, def: prepared.def }
    });
    gameState.transitionTo(GameState.PLAYING, { restart: true });
    return { ok: true };
  }
  // ===== [online] Phase 3b: leaderboards + race the ghost ======================
  // Additive block (expansion/phase3b-online). Hooks elsewhere are tagged [online].

  _initOnline() {
    this.ghostRunner = new GhostRunner({ scene: renderEngine.scene, createMesh: createGhostHypercarMesh });
    this.leaderboardDebrief = new LeaderboardDebrief({ client: apiClient }).init();
    this.leaderboardsView = new LeaderboardsView({
      client: apiClient,
      onGhostSelected: (ghost) => this.ghostRunner.select(ghost),
      getSelectedGhost: () => this.ghostRunner.selected,
      onClearGhost: () => this.ghostRunner.select(null)
    }).init();

    // A finished verifiable Time Trial becomes your PB ghost if it is faster.
    eventBus.on(Events.RACE_RESULT, (result) => {
      this.ghostRunner.offerPersonalBest(result, raceSession.exportRun(), apiClient.playerName || undefined);
    });
    gameState.on(GameState.GAMEOVER, () => this.leaderboardDebrief.show(raceSession.result, raceSession.exportRun()));
    gameState.on(GameState.PLAYING, () => this.leaderboardDebrief.hide());
    for (const state of [GameState.MENU, GameState.GAMEOVER, GameState.CAREER_HUB]) {
      gameState.on(state, () => this.ghostRunner.stop());
    }
  }

  /** @param {number} rawDt */
  _syncGhost(rawDt) {
    const ghost = this.ghostRunner;
    if (!ghost || !ghost.active) return;
    // Draw the ghost at the same interpolated moment as the player car.
    let ms = raceSession.elapsedMs;
    if (raceSession.phase === RacePhase.RACING) ms = Math.max(0, ms - (CONFIG.PHYSICS.STEP - physicsSystem.accumulator) * 1000);
    ghost.sync(rawDt, ms, playerVessel.physics.s);
  }
  // ===== [/online] ==============================================================

  /** After a career event ends, go back to the hub with its summary. */
  _returnToCareerHub() {
    const summary = this.pendingCareerSummary;
    this.pendingCareerSummary = null;
    gameState.transitionTo(GameState.CAREER_HUB, summary ? { summary } : undefined);
  }

  _setupGlobalErrorHandling() {
    // Fail soft (§1.1): pause the race and explain, never freeze silently.
    errorOverlay.install({
      pauseGame: () => {
        if (gameState.is(GameState.PLAYING)) {
          gameState.transitionTo(GameState.PAUSED);
          return true;
        }
        return false;
      },
      resumeGame: () => {
        if (gameState.is(GameState.PAUSED)) gameState.transitionTo(GameState.PLAYING);
      },
      returnToMenu: () => gameState.transitionTo(GameState.MENU),
      getDiagnostics: () => ({
        state: gameState.current,
        transitions: gameState.transitionLog.slice(-8).map((t) => `${t.from}->${t.to}`),
        tier: this._tier.id,
        frameMs: Number(this.quality.frameMs.toFixed(2)),
        drawCalls: renderEngine.renderer?.info?.render?.calls ?? null,
        geometries: renderEngine.renderer?.info?.memory?.geometries ?? null,
        textures: renderEngine.renderer?.info?.memory?.textures ?? null,
        lifetimes: appLifetime.describe()
      })
    }, appLifetime);

    // Auto-Pause on Window Blur or Tab Hidden & Prevent Delta Spikes (§4.1).
    // All listeners share the app lifetime's AbortSignal (§1.3).
    appLifetime.listen(document, 'visibilitychange', () => {
      if (document.hidden) {
        if (gameState.is(GameState.PLAYING)) {
          this.isTabPaused = true;
          gameState.transitionTo(GameState.PAUSED);
        }
      } else {
        // Tab restored: reset frame timer to prevent delta-time physics accumulator spikes (§4.1)
        this.lastFrameTime = performance.now();
      }
    });

    appLifetime.listen(window, 'blur', () => {
      if (gameState.is(GameState.PLAYING)) {
        this.isTabPaused = true;
        gameState.transitionTo(GameState.PAUSED);
      }
    });

    appLifetime.listen(window, 'focus', () => {
      // Window regained focus: reset frame timer to prevent delta-time spikes (§4.1)
      this.lastFrameTime = performance.now();
    });
  }

  /**
   * Full teardown (§1.3): stop the loop and release every listener and disposer.
   * Used by hot-module reload and by the soak-test harness.
   */
  dispose() {
    if (renderEngine.renderer) renderEngine.renderer.setAnimationLoop(null);
    proceduralAudio.stopMusic();
    appLifetime.dispose();
  }

  async _runStartupLoading() {
    gameState.transitionTo(GameState.LOADING);

    const updateProgress = (pct, label) => {
      if (this.loadingBar) this.loadingBar.style.width = `${pct}%`;
      if (this.loadingStatus) this.loadingStatus.textContent = label;
    };

    updateProgress(30, 'GENERATING PROCEDURAL NEON GEOMETRIES...');
    await new Promise((r) => setTimeout(r, 80));

    updateProgress(65, 'INITIALIZING WEB AUDIO SYNTHESIZERS...');
    await new Promise((r) => setTimeout(r, 80));

    updateProgress(90, 'PRE-WARMING GRAPHICS SHADERS (0-HITCH STANDARD)...');
    await renderEngine.prewarmShaders(cameraSystem.camera, postProcessing.sceneTarget, (share) => {
      if (this.loadingBar) this.loadingBar.style.width = `${90 + share * 9}%`;
    });

    updateProgress(100, 'FLIGHT SYSTEMS ALL GREEN.');
    await new Promise((r) => setTimeout(r, 120));

    // Transition to 3D Hangar Bay
    gameState.transitionTo(GameState.MENU);
  }

  _bindEvents() {
    // Window Resize Event
    eventBus.on('RENDERER_RESIZE', (w, h) => {
      cameraSystem.setAspect(w, h);
      fitRaceView();
      postProcessing.setSize(w, h);
    });

    // Player Death Event (§6)
    eventBus.on(Events.PLAYER_DEATH, () => {
      // a hit in the same physics step in which the race ended must not end (and pay) it again
      if (!gameState.is(GameState.PLAYING)) return;
      if (licenceRun.active) {
        licenceRun.finish(); // graded on what was done; onComplete returns to the hub
        return;
      }
      raceSession.abandon(); // DNF for lap races, run summary for endless
      if (this.pendingCareerSummary) this._returnToCareerHub();
      else gameState.transitionTo(GameState.GAMEOVER);
    });

    // Player Blaster Fire Event
    eventBus.on(Events.PLAYER_FIRE, () => {
      if (gameState.is(GameState.PLAYING)) {
        // Sound only when a bolt actually leaves the barrel (not on cooldown/overheat)
        if (weaponSystem.firePrimary(playerVessel)) {
          proceduralAudio.playBlaster();
        }
      }
    });

    // Player Secondary Ordnance Fire Event
    eventBus.on(Events.PLAYER_SECONDARY_FIRE, () => {
      if (gameState.is(GameState.PLAYING)) {
        if (weaponSystem.fireSecondary(playerVessel)) {
          proceduralAudio.playOrdnanceLaunch();
        }
      }
    });

    // Kinetic Shield Parry Trigger (request -> player; the player then announces SHIELD_PARRY)
    eventBus.on(Events.SHIELD_PARRY_REQUEST, () => {
      if (gameState.is(GameState.PLAYING)) {
        playerVessel.triggerParry();
      }
    });

    // Weapon selection (request -> weapon system; it then announces WEAPON_SWITCH)
    eventBus.on(Events.WEAPON_SELECT_REQUEST, (slot, weaponId) => {
      if (weaponSystem.requestWeapon(slot, weaponId, saveSystem.isWeaponUnlocked(weaponId))) proceduralAudio.playUiClick();
    });

    eventBus.on(Events.SECONDARY_WEAPON_CYCLE, () => {
      if (gameState.is(GameState.PLAYING)) weaponSystem.cycleSecondary((id) => saveSystem.isWeaponUnlocked(id));
    });

    // Player EMP Nova Shockwave Event (§4.3)
    eventBus.on(Events.PLAYER_EMP, () => {
      if (gameState.is(GameState.PLAYING)) {
        if (physicsSystem.detonateEmp()) {
          proceduralAudio.playEmpBlast();
        }
      }
    });

    // The same restart as in the pause menu, without opening it
    eventBus.on(Events.RESTART_RACE, () => {
      // a finished race still has its result to come
      if (gameState.is(GameState.PLAYING) && raceSession.phase !== RacePhase.FINISHING) {
        gameState.transitionTo(GameState.PLAYING, { restart: true });
      }
    });

    // Pause Toggle
    eventBus.on('TOGGLE_PAUSE', () => {
      if (gameState.is(GameState.PLAYING)) {
        gameState.transitionTo(GameState.PAUSED);
      } else if (gameState.is(GameState.PAUSED)) {
        gameState.transitionTo(GameState.PLAYING);
      }
    });

    // Quality Preset Changes (§1.4 Manual Toggle Sets Ceiling)
    eventBus.on(Events.QUALITY_CHANGE, (tier) => {
      this.quality.setCeiling(tierIndexOf(tier));
      this._applyQuality();
    });
    // The settings menu saves both preferences before it announces them.
    eventBus.on(Events.TOGGLE_BLOOM, () => this._applyEffectPreferences());
    eventBus.on(Events.TOGGLE_PARTICLES, () => this._applyEffectPreferences());

    // State Transitions
    gameState.on(GameState.MENU, () => {
      raceSession.abandon({ quit: true }); // quitting a race counts as a DNF (and is applied to the career)
      licenceRun.stop();
      this.careerLaunch = null;
      this.pendingCareerSummary = null;
      raceResultsPanel.hide();
      this.quickRace?.refresh();
      obstacleManager.spawningEnabled = true;
      progressionEngine.configureForMode({ rotateCircuits: true, spawnBosses: true });
      playerVessel.reset();
      obstacleManager.reset();
      bossManager.reset();
      weaponSystem.reset();
      grandPrixGrid.reset();
      trackManager.setSector(0);
      menuManager.setScreen(GameState.MENU);
      cockpitHUD.setVisible(false);
      setShowroom(true);
      proceduralAudio.stopMusic();
    });

    gameState.on(GameState.PLAYING, (payload) => {
      const fromScene = gameState.previous === GameState.GAMEOVER
        || gameState.previous === GameState.MENU
        || gameState.previous === GameState.CAREER_HUB
        || gameState.previous === GameState.TRACK_EDITOR;
      if (payload?.restart || fromScene) {
        const race = raceSession.config;
        const spec = GAME_MODE_SPECS[race.modeId];
        seededRng.initRunSeed(payload?.seed || race.seed || null);

        // [online] Rebuild the ghost path NOW: TimeTrialSim reconfigures the shared
        // trackSpline, so it must run before the live race configures it below.
        this.ghostRunner?.prepare(race);

        // The circuit is configured first: the player and grid reset onto its spline.
        if (race.customTrack) {
          trackManager.setCustomTrack(race.customTrack.def, toSplineTrack(race.customTrack.def), race.customTrack.id);
        } else {
          trackManager.setSector(race.circuitIndex, true);
        }
        const lapLength = trackManager.spline.lapLength;
        obstacleManager.spawningEnabled = race.traffic ?? spec.hasTraffic !== false;
        progressionEngine.configureForMode({ rotateCircuits: !spec.hasLaps, spawnBosses: spec.hasBoss, hasRivals: spec.hasRivals });
        grandPrixGrid.root.visible = spec.hasRivals;

        playerVessel.shieldRepair = spec.shieldRepair ?? null;
        playerVessel.reset();
        obstacleManager.reset();
        bossManager.reset();
        weaponSystem.reset();
        grandPrixGrid.reset(11, lapLength, race.laps);
        physicsSystem.reset();
        progressionEngine.reset();
        raceResultsPanel.hide();

        const circuitName = race.customTrack ? race.customTrack.def.name : getCircuitByIndex(race.circuitIndex).name;
        eventBus.emit(Events.SECTOR_CHANGE, race.circuitIndex + 1, circuitName);
        raceSession.begin({
          startS: playerVessel.physics.s,
          lapLength,
          shipIndex: playerVessel.shipIndex,
          wingId: saveSystem.getLoadout()?.wingId || 'stock_gt',
          shieldsLevel: saveSystem.getUpgradeLevel('shields'),
          overdriveLevel: saveSystem.getUpgradeLevel('overdrive')
        });
        this.ghostRunner?.begin(); // [online]
        if (this.careerLaunch?.kind === 'licence') licenceRun.start(this.careerLaunch);
        else licenceRun.stop();
      }

      menuManager.setScreen(GameState.PLAYING);
      cockpitHUD.setVisible(true);
      cockpitHUD.refreshKeyHints();
      setShowroom(false);
      motionFx.reset(playerVessel.renderPosition);
      inputSystem.reset();

      this.lastFrameTime = performance.now();
      proceduralAudio.setMenuDucking(false);
      proceduralAudio.startMusic();
    });

    gameState.on(GameState.PAUSED, () => {
      menuManager.setScreen(GameState.PAUSED);
      cockpitHUD.setVisible(false);
      proceduralAudio.setMenuDucking(true);
    });

    gameState.on(GameState.PHOTO_MODE, () => proceduralAudio.setMenuDucking(true));

    gameState.on(GameState.GAMEOVER, () => {
      bossManager.reset();
      menuManager.setScreen(GameState.GAMEOVER);
      cockpitHUD.setVisible(false);
      proceduralAudio.stopMusic();
      // a lap race finalizes first (raceSession.result), so rewards can use the finish
      const debriefResult = progressionEngine.finalizeRun(raceSession.result);
      menuManager.showDebrief(debriefResult, raceSession.result);
      if (raceSession.result) raceResultsPanel.show(raceSession.result);
    });

    // WebGL Context Lost & Restored Lifecycle Defense (§1.1)
    eventBus.on(Events.CONTEXT_LOST, () => {
      if (gameState.is(GameState.PLAYING)) {
        gameState.transitionTo(GameState.PAUSED);
      }
      if (proceduralAudio?.ctx && proceduralAudio.ctx.state === 'running') {
        proceduralAudio.ctx.suspend().catch(() => {});
      }
    });

    eventBus.on(Events.CONTEXT_RESTORED, () => {
      console.info('[GameEngine] Rebuilding post-processing and resetting frame timer on context restore.');
      try {
        postProcessing.init(
          renderEngine.renderer,
          renderEngine.scene,
          cameraSystem.camera,
          renderEngine.width,
          renderEngine.height
        );
        this._applyQuality();
      } catch (err) {
        console.error('[GameEngine] Error re-initializing post-processing:', err);
      }
      this.lastFrameTime = performance.now();
    });

    // Wire Retry Reinitialization button on error screen
    const btnRecover = document.getElementById('btn-recover');
    if (btnRecover) {
      appLifetime.listen(btnRecover, 'click', () => {
        renderEngine.recoverContext();
      });
    }
  }

  _tick(currentTime) {
    // WebGL Context Loss Guard: skip simulation & rendering if GPU context is lost (§1.1)
    if (renderEngine.isContextLost) {
      return;
    }

    // 1. High-Resolution Delta Calculation (§4.1)
    // A frame's timestamp can be earlier than a lastFrameTime taken from performance.now().
    const rawDt = Math.max(0, Math.min((currentTime - this.lastFrameTime) / 1000, 0.1));
    this.lastFrameTime = currentTime;

    // 2. Adaptive Performance Monitoring (§1.4)
    this._monitorPerformance(rawDt);

    // 3. State-Specific Simulation
    if (gameState.is(GameState.PLAYING)) {
      // Multi-Modal Input Polling
      const actions = inputSystem.poll(rawDt);
      if (saveSystem.getSetting('autoJump') !== false && shouldAutoJump(playerVessel.physics)) actions.jump = true;

      if (raceSession.holdsPhysics) {
        // Start lights: the grid is held until GO.
        raceSession.tickCountdown(rawDt);
        inputSystem.clearTaps();
      } else {
        // Fixed-Timestep Physics Simulation (60Hz) with render interpolation
        physicsSystem.step(rawDt, actions, progressionEngine.difficultyFactor);

        // Progression & Scoring Update
        progressionEngine.update(rawDt, playerVessel.forwardVelocity, playerVessel.physics.s);
      }
      raceHud.update(rawDt, raceSession);
      cockpitHUD.updateRestart(inputSystem.restartProgress);
      this._syncGhost(rawDt); // [online]

      // Track Streaming Ahead of Player
      // Custom loops are not laid out along -z, so stream the road by arc position there.
      trackManager.update(
        playerVessel.renderPosition.z,
        rawDt,
        0,
        0.5,
        trackManager.spline.isCustomTrack ? playerVessel.physics.s : undefined
      );

      // Mega Cyber Dreadnought Boss Update (§4.3)
      bossManager.update(rawDt, playerVessel.renderPosition.x, playerVessel.renderPosition.y, playerVessel.renderPosition.z);

      // Particle Systems (Thrusters & Warp Lines)
      particleSystem.emitThruster(
        playerVessel.renderPosition.x,
        playerVessel.renderPosition.y,
        playerVessel.renderPosition.z,
        playerVessel.engineColor,
        playerVessel.isBoosting
      );
      motionFx.update(rawDt, playerVessel);
      particleSystem.update(rawDt, playerVessel.renderPosition.z, playerVessel.isBoosting);

      // Chase Camera Update with frame-rate-independent damping
      cameraSystem.update(
        rawDt,
        playerVessel.renderPosition,
        playerVessel.lateralVelocity,
        playerVessel.isBoosting,
        playerVessel.isBraking,
        playerVessel.renderS,
        playerVessel.isAirborne ? playerVessel.verticalVelocity : 0,
        playerVessel.renderFallDepth
      );

      // Procedural Audio Engine (Pitch & Tempo matching velocity)
      const speedNorm = (playerVessel.forwardVelocity - CONFIG.PHYSICS.BASE_SPEED) / (CONFIG.PHYSICS.MAX_SPEED - CONFIG.PHYSICS.BASE_SPEED);
      proceduralAudio.setEngineSpeed(Math.max(0, Math.min(1, speedNorm)));

      // Custom GLSL Mach Distortion & Chromatic Aberration (§3.1 & §3.3)
      postProcessing.setWarpEffects(
        cameraSystem.reducedMotion ? 0 : Math.max(0, Math.min(1, speedNorm)),
        !cameraSystem.reducedMotion && playerVessel.isBoosting ? 1.0 : 0.0
      );

      // Cockpit HUD Updates
      cockpitHUD.updateBoost(playerVessel.boostEnergy);
      cockpitHUD.updateGapWarning(playerVessel.physics);
      if (!trackManager.spline.isCustomTrack) cockpitHUD.updateDodgeHint(playerVessel.physics, playerVessel.renderPosition);
      cockpitHUD.updateDodge(1 - playerVessel.physics.dodgeCooldown / CONFIG.PHYSICS.DODGE_COOLDOWN);
      cockpitHUD.updateRadar(playerVessel.renderPosition.x, playerVessel.renderPosition.z);

    } else if (gameState.is(GameState.PHOTO_MODE)) {
      cameraSystem.update(rawDt, playerVessel.renderPosition); // the race stands still
    } else if (gameState.is(GameState.MENU) || gameState.is(GameState.CAREER_HUB)) {
      postProcessing.setWarpEffects(0, 0);
      // Rotating 3D Hangar bay orbit
      cameraSystem.update(rawDt);
      trackManager.update(0, rawDt);
      particleSystem.update(rawDt, 0, false);
      playerVessel.updateHangar(rawDt);
    }

    // Expansion scenes (career hub, editor, lobby, online race) tick here.
    sceneRouter.update(rawDt);

    renderEngine.updateLightning(rawDt);

    // 4. AAA Render Submission with ACES Tone Mapping & UnrealBloomPass
    // The track editor and the loading screen cover the picture: skip the 3D frame behind them.
    // While loading it would also stop to compile shaders one by one that are being prepared.
    if (renderEngine.renderer) renderEngine.renderer.info.reset();
    if (!gameState.is(GameState.TRACK_EDITOR) && !gameState.is(GameState.LOADING)) {
      postProcessing.render(renderEngine.renderer, renderEngine.scene, cameraSystem.camera);
    }

    // 5. Dev Stats Overlay Instrumentation (§9)
    this._updateDevStats(rawDt, currentTime);
  }

  _monitorPerformance(rawDt) {
    // The editor and the loading screen skip the 3D frame: their frames say nothing about the race's cost.
    if (gameState.is(GameState.TRACK_EDITOR) || gameState.is(GameState.LOADING)) return;
    if (!this.quality.sample(rawDt)) return;
    this._applyQuality();
    console.info(`[AdaptiveQuality] Now at tier: ${this._tier.id}`);
  }

  get _tier() {
    return QUALITY_TIERS[this.quality.index];
  }

  _applyQuality() {
    const tier = this._tier;
    renderEngine.applyQuality(tier);
    postProcessing.setResolution(renderEngine.dpr, tier.bloomScale);
    postProcessing.setSmoothEdges(tier.smoothEdges);
    this._applyEffectPreferences();
    if (this.statTier) this.statTier.textContent = tier.id.toUpperCase();
  }

  /** The tier decides how much bloom and particles there may be, the player whether there are any. */
  _applyEffectPreferences() {
    const tier = this._tier;
    postProcessing.setBloomEnabled(tier.bloom && saveSystem.getSetting('bloomEnabled') !== false);
    const particles = saveSystem.getSetting('particlesEnabled') !== false;
    particleSystem.setQuality(particles ? tier.particles : 0);
    weatherSystem.setEnabled(particles);
    weatherSystem.setQuality(tier.particles);
  }

  _updateDevStats(rawDt, currentTime) {
    this.frameCount++;
    if (this.statsOverlay && this.statsOverlay.classList.contains('hidden')) return;
    if (currentTime - this.lastFpsSampleTime >= 500) {
      const fps = Math.round((this.frameCount * 1000) / (currentTime - this.lastFpsSampleTime));
      this.frameCount = 0;
      this.lastFpsSampleTime = currentTime;

      if (this.statFps) this.statFps.textContent = fps;
      if (this.statFrameTime) this.statFrameTime.textContent = `${this.quality.frameMs.toFixed(1)}ms`;
      if (renderEngine.renderer && renderEngine.renderer.info) {
        if (this.statDrawCalls) this.statDrawCalls.textContent = renderEngine.renderer.info.render.calls;
        if (this.statTriangles) this.statTriangles.textContent = renderEngine.renderer.info.render.triangles;
      }
      if (this.statDpr) this.statDpr.textContent = renderEngine.dpr.toFixed(2);
    }
  }
}

// Bootstrap Engine on DOM Load
window.addEventListener('DOMContentLoaded', () => {
  const engine = new GameEngine();
  engine.start();

  // Dev-only debug handle for the QA drivers (headless smoke tests, soak runs, profiling):
  // the live singletons, independent of Vite's per-module cache-busting URLs.
  if (import.meta.env?.DEV) {
    /** @type {any} */ (window).__cyberdrive = {
      engine, gameState, renderEngine, cameraSystem, playerVessel, trackManager, grandPrixGrid, raceSession,
      proceduralAudio, inputSystem, eventBus, physicsSystem
    };
  }

  // Vite HMR: tear the old engine down so listeners and the loop never double up.
  if (import.meta.hot) {
    import.meta.hot.dispose(() => engine.dispose());
  }
}, { once: true });
