# 🎮 GEMINI.md — The Top 1% Three.js Game Engineering & Design Standard

Before you start make sure feature by feature commit and also commit after every fix

This specification governs architecture, visuals, performance budgets, and gameplay engineering for elite, production-grade Three.js web games. A game built under this standard must rank in the **top 1% of web 3D experiences**: stable 60 FPS (120 where the display allows), AAA polish, graceful failure handling, and an engaging 30+ minute loop.

Sections 1, 2, 4.1–4.2, and 7–9 are **universal** (any genre). Sections 3, 4.3–4.4, 5, and 6 contain **genre-specific defaults** (neon racer/runner); keep the principles, swap the content for other genres.

Rule keywords: **MUST** = non-negotiable, **SHOULD** = default unless justified, **MAY** = optional.

---

## 🏛️ 1. Core Engineering Principles

### 1.1 Resilience & Asset Strategy
- **Procedural-first**: The game MUST be fully playable with zero external assets. Geometry, materials, VFX, and audio SHOULD be generated from Three.js primitives, custom GLSL, canvas textures, and Web Audio.
- **External assets are allowed when they raise quality** (glTF + Draco/Meshopt geometry, KTX2/Basis textures). Each one MUST have an instant procedural fallback and a load-failure handler, so a 404 never produces a blank scene or a crash.
- **WebGL context resilience**: Handle `webglcontextlost` (call `preventDefault()`, pause the game, show an overlay) and `webglcontextrestored` (rebuild GPU resources, resume).
- **WebGL capability check**: Detect missing WebGL/WebGL2 and show a friendly error screen, not a blank page.
- **Global error handling**: Register `window.onerror` / `unhandledrejection` handlers that fail soft (pause plus a message), never silently freeze.

### 1.2 Performance & Memory Budgets
- **Hot-path allocation**: There MUST be no per-frame allocation in the tick loop or per-frame callbacks (`new THREE.Vector3/Matrix4/Quaternion/Color`, array literals, closures, `.clone()`, spread). Use module-level scratch objects (`_v1`, `_q1`, `_m1`). Allocation in one-time setup, level load, or UI code is fine.
- **Object pooling**: Recurring gameplay entities (projectiles, obstacles, particles, floating text, audio voices) MUST be pre-allocated and reused. Pool growth during play is a bug.
- **DPR clamping**: `renderer.setPixelRatio(Math.min(devicePixelRatio, 2))` as the ceiling, lower on mobile or when the adaptive system demands it (see §1.4).
- **Culling & bounds**: Custom meshes, chunks, and instanced meshes MUST have correct bounding spheres/boxes (`computeBoundingSphere()`; for `InstancedMesh`, update bounds after changing instances).
- **Draw calls**: Targets are ≤100 on mobile and ≤250 on desktop per frame. Batch with `InstancedMesh`, `BatchedMesh`, or merged geometry. Verify with `renderer.info.render.calls`.
- **Frame budget**: 16.6 ms total at 60 FPS. Suggested split: CPU game logic ≤4 ms, render submission ≤4 ms, GPU ≤10 ms on the target low-end device.
- **Asset budgets (mobile baseline)**: ≤500k visible triangles, ≤150 MB GPU texture memory, ≤64 unique materials/programs, no per-pixel loops over 64 iterations in fragment shaders.

### 1.3 Memory Leak Defense (30+ Minute Stability)
- Sessions MUST be memory-flat. Heap and `renderer.info.memory` (geometries/textures) must plateau.
- Every geometry, material, texture, and render target removed for good MUST be `.dispose()`d. Pooled objects are reused, not disposed.
- Event listeners (`resize`, `keydown`, `blur`, `visibilitychange`, gamepad) are registered once and removed on teardown. Prefer a single `AbortController` signal per scene lifetime.
- Cancel the `requestAnimationFrame` / `setAnimationLoop` handle on teardown.
- Soak test (§9) is mandatory before release.

### 1.4 Adaptive Performance System
- Measure a smoothed frame time (e.g. EMA of last ~60 frames).
- If it stays above budget for ~2 s, step quality **down** in this order: bloom resolution → shadow map size/off → DPR (down to 1.0, then 0.75) → particle caps → post-processing off. Step **up** only after sustained headroom (≥5 s), with hysteresis to avoid oscillation.
- The manual Low/Med/High/Ultra toggle sets the *ceiling*; the adaptive system works beneath it.
- Persist the chosen tier in `localStorage`.

---

## 🧱 2. Architecture & Code Structure

- **Game state machine**: Explicit states (`Boot → Loading → Menu → Playing → Paused → GameOver`), with enter/exit hooks that own their listeners and resources.
- **Modules**: Separate `renderer/scene`, `entities`, `systems` (input, physics, spawning, audio, VFX), `ui`, and `config`. Tunable numbers live in one config object, not scattered magic numbers.
- **Loop structure**: A single animation loop (`renderer.setAnimationLoop`) calling `update(dt)` then `render()`. Systems update in a fixed, documented order.
- **Event bus** (lightweight, allocation-free dispatch) for decoupling gameplay from UI/audio/VFX.
- **Save data**: Wrap `localStorage` in `try/catch` (private mode and quota errors), include a `version` field, and migrate or reset gracefully on mismatch. Never trust parsed data; validate it.
- **Language/tooling**: TypeScript or JSDoc-typed JS, a bundler with tree-shaking (import from `three` / `three/addons`, never the full legacy bundle), and lint rules for hot-path allocation where feasible.
- **Dependency pinning**: Pin the Three.js version; read migration notes before upgrading.

---

## 🎨 3. Visual Excellence & Aesthetics

### 3.1 Color Management & Render Pipeline
- **Color space**: `renderer.outputColorSpace = THREE.SRGBColorSpace`. Color/albedo textures MUST be tagged `SRGBColorSpace`; data textures (normal, roughness, masks, noise) stay `NoColorSpace`/linear. Author colors consciously; mismatches produce washed-out or crushed images.
- **Tone mapping**: `THREE.ACESFilmicToneMapping` (or `AgXToneMapping` for gentler highlights) with `toneMappingExposure` 1.0–1.2. When using `EffectComposer`, apply tone mapping and sRGB conversion in the final `OutputPass`.
- **Selective post-processing**:
  - `UnrealBloomPass` (or a cheaper custom bloom) tuned for premium glow: threshold 0.7–0.85, strength 0.8–1.4, radius 0.4–0.6.
  - **Run bloom at reduced resolution** (½ or ¼ of the screen) on mid/low tiers, and disable it on the lowest tier.
  - Use few full-screen passes (≤3–4 total). Each pass costs fill rate.
  - Chromatic aberration, glitch, or vignette effects are optional and must obey §8 accessibility settings.
- **Anti-aliasing**: MSAA (`antialias: true`) on desktop, or SMAA/FXAA pass when using the composer (composer targets don't inherit MSAA unless configured).
- **Atmosphere**: `FogExp2` or linear fog matched to the horizon color. Multi-layer backdrops (starfields, skylines, nebulae, grid horizons) SHOULD be cheap (single draw each, no overdraw-heavy transparency stacks).
- **Biome/sector transitions**: Lerp fog, light, and palette uniforms over 2–4 s rather than hard-cutting.

### 3.2 Lighting, Materials & Shadows
- Combine a strong key/directional light with ambient or hemisphere fill and a few cheap point lights (≤4 dynamic lights on mobile; fake the rest with emissive sprites).
- Environment lighting: use a procedural environment map via `PMREMGenerator` (e.g. from a gradient/`RoomEnvironment`) for believable reflections on metals.
- `MeshStandardMaterial`/`MeshPhysicalMaterial` with deliberate roughness/metalness (e.g. roughness 0.2–0.4, metalness 0.6–0.9 for hero metals). Use `MeshBasicMaterial`/`MeshLambertMaterial` for distant or cheap objects.
- **Shadows**: Enable only where they add value. Use one shadow-casting directional light, `mapSize` 1024–2048 (512–1024 mobile), a **tightly fitted shadow frustum following the player**, tuned `bias`/`normalBias`, and `PCFSoftShadowMap` or `VSM` as appropriate. Prefer blob/fake shadows or baked lighting for static scenery.
- Custom vertex/fragment shaders for ripples, shields, and plasma plumes are encouraged. Keep uniforms updated without allocation, and avoid dynamic branching in hot fragment code.

### 3.3 "Juice" & Sensory Feedback
- **Camera physics**: Smoothly damped chase camera (frame-rate-independent damping, e.g. `1 - Math.exp(-k * dt)`, not a fixed lerp factor), dynamic FOV (e.g. 65°→85° on boost), banking/roll on steering.
- **Trauma-based shake**: Multi-axis shake driven by a decaying `trauma²` value, with a user-facing intensity slider (§8).
- **Particles**: GPU-friendly particle systems (instanced or `Points` with a custom shader) for thrusters, speed lines, sparks, debris, shockwaves. Cap counts per quality tier.
- **Hit stop**: 30–60 ms time-scale pause on heavy impacts. Implement it as a game-time scale (not by stalling the loop) so UI, audio, and camera shake continue.
- **Feedback rule**: Every meaningful player action gets visual + audio (+ haptic where available) feedback within one frame.

---

## 🕹️ 4. Gameplay Engineering

### 4.1 Timing & Simulation
- Use a high-resolution timer: `THREE.Timer` or `performance.now()`. `THREE.Clock` is deprecated in recent Three.js releases.
- **Fixed-timestep simulation with render interpolation**: Run gameplay/physics at a fixed step (e.g. 60 or 120 Hz) using an accumulator, then interpolate visuals between the previous and current states by the leftover alpha. Cap steps per frame (e.g. ≤5) to avoid the "spiral of death".
- Clamp raw frame delta (`Math.min(rawDt, 0.1)`) before accumulating.
- All movement is in units per second, never per frame.
- **Tab visibility**: On `visibilitychange` (hidden) and window `blur`, auto-pause, suspend the `AudioContext`, and reset the timer on resume so there is no huge delta.

### 4.2 Collision & Physics
- Use simple analytic colliders (spheres, AABBs, capsules, OBBs) for gameplay, never per-triangle checks against render meshes.
- Use a **broadphase** (uniform grid / spatial hash, or lane-based bucketing for runners) once entity counts exceed ~50.
- Use a physics engine (**Rapier** WASM or **cannon-es**) only when rigid-body behaviour is actually required. Step it on the fixed timestep and sync transforms to meshes without allocation.
- Use swept/continuous tests for fast projectiles to prevent tunnelling.
- Provide forgiving "coyote time"/hitbox shrink on the player so deaths feel fair.

### 4.3 Difficulty Scaling & Progression (30-Minute Arc)
- **Phase 1 (0–3 min) Calibration**: tutorial cues, moderate speed, wide gaps, high collectible density.
- **Phase 2 (3–8 min) Velocity Rush**: moving drones, rotating barriers, lane shifts.
- **Phase 3 (8–15 min) Hyper Speed**: double-obstacle patterns, narrowing tracks, boost-pad chains, EMP challenges.
- **Phase 4 (15–30 min) Overdrive**: dense hazards, shifting gravity/lanes, boss waves, highest multiplier stakes.
- Drive difficulty from a tunable curve in config, include breather moments after peaks, and guarantee that every generated pattern is **solvable** (validate spawn patterns).
- Use a **seeded RNG** for procedural generation so runs are reproducible and bugs can be replayed.
- **Risk–reward**: near-miss/graze bonuses, a boost bar fed by risk-taking, and a combo multiplier (x1→x2→x4→x8→x10).
- Fail states are fast: restart in under 2 s with no loading.

### 4.4 Multi-Modal Controls
- **Keyboard**: WASD/Arrows (steer), Space (boost), Shift (brake/drift), F/Left Click (fire), P/Esc (pause). Bindings MUST be remappable (§8).
- **Mouse**: Smooth cursor-guided steering with interpolation; Pointer Lock where appropriate (FPS/aim-based).
- **Gamepad**: Gamepad API polled once per frame, dead-zone handling, rumble via `vibrationActuator` where supported, and hot-plug handling (`gamepadconnected`/`disconnected`).
- **Touch**: Dynamic virtual joystick/swipe controls, large hit targets (≥44 px), multi-touch, `touch-action: none` on the canvas, and safe-area insets for notched devices.
- Input reading is decoupled from game logic (an input system produces an abstract "actions" state).

---

## 🔊 5. Procedural Audio (Web Audio API)

### 5.1 Setup & Safety
- No external audio is required; this removes loading bars, CORS issues, and broken files. (Recorded audio MAY be added with a procedural fallback.)
- **Autoplay policy**: Create or `resume()` the `AudioContext` on the first user gesture, without console warnings. Provide a visible audio-ready state.
- **Mix bus**: All sources → per-category gains (SFX, music, UI) → master gain → **`DynamicsCompressorNode` / limiter** → destination. Volume sliders map to these gains (use `setTargetAtTime` to avoid clicks).
- **Voice cap**: Limit concurrent voices (e.g. ≤24–32) with voice stealing. Reuse noise buffers; never create them per sound.
- Disconnect and stop finished nodes so the audio graph does not grow over time.
- Optionally apply a master low-pass and duck music during menus/pause.

### 5.2 Dynamic Soundtrack & SFX
- **Music**: Procedural synthwave engine (kick, bass arpeggio, lead, pads) scheduled with the Web Audio clock look-ahead (not `setInterval` timing). BPM and layer intensity scale with player speed/adrenaline.
- **SFX**: Engine hum (oscillator tracking speed), plasma blaster (swept square/saw + filter decay), explosions (filtered noise burst, exponential decay), orb chimes (dual-sine arpeggios), boost (sub-bass sweep + chorus), shield impact (FM ping + short reverb via convolver/feedback delay).
- Add small pitch/volume randomization to repeated SFX to prevent fatigue.
- Optional spatialization with `PannerNode` for positional sounds.

---

## 🖥️ 6. UI/UX & HUD

- **Typography**: Geometric/futuristic fonts (Orbitron, Rajdhani, Inter) with `font-display: swap` plus a metrics-matched fallback so there is no layout shift.
- **Glassmorphic HUD** (HTML/CSS overlay; avoid forcing layout on every frame, update text only when values change, use `transform`/`opacity` for animation): speedometer, boost gauge, shield integrity, sector/distance, combo multiplier with pulse, and a threat radar/minimap.
- **Menus & Hangar**: 3D title/hangar scene with a rotating hero model, ship selection (speed/accel/shield/agility), customizer (paint, neon color, trails), persistent high scores and achievements, and a pause menu with sound/music sliders, graphics tier, and fullscreen toggle.
- Show a clear **loading screen** with progress, and never display a black screen for more than 1 s.
- Responsive layout for all aspect ratios, with `resize` handled via `ResizeObserver` or debounced `resize`, updating camera aspect, renderer size, and composer sizes together.
- Provide immediate "press to start" and quick-restart flows; first-time-user onboarding takes ≤30 seconds.

---

## 🚀 7. Loading, Startup & Delivery

- **Time to interactive**: ≤3 s on a mid-range phone over 4G for the menu, ≤5 s to first gameplay.
- **Initial JS bundle**: ≤500 KB gzipped for the core game, with code-split heavy optional features (hangar, post-processing extras).
- **Shader pre-warm**: Call `renderer.compileAsync(scene, camera)` (or `compile`) for all materials, including those used by pooled/hidden objects, during loading, and render each pooled object type once offscreen, to avoid first-use hitches.
- Upload textures early (`renderer.initTexture`) so uploads don't stall mid-gameplay.
- Serve with compression (Brotli/gzip), long-cache hashed assets, and a correct `viewport` meta tag.
- Optional: PWA/offline support via a service worker.

---

## ♿ 8. Accessibility & Comfort

- **Reduced motion**: Honor `prefers-reduced-motion` by default (reduce shake, FOV kicks, and camera roll, and limit particle flashes).
- **Settings toggles**: Screen-shake intensity, bloom/glitch/chromatic effects on/off, FOV slider, HUD scale.
- **Photosensitivity**: Avoid flashes more than 3 per second and large high-contrast full-screen flashes. Show a one-time warning if strobing effects exist.
- **Colorblind safety**: Never encode critical information by color alone (add shape, icon, or pattern). Offer a colorblind-safe palette option.
- **Remappable controls**, an adjustable game-speed/assist mode where feasible, and ARIA labels/keyboard navigation for menus.
- Adequate contrast and text size for HUD readouts (WCAG AA targets for text).

---

## 🧪 9. Quality Assurance, Profiling & Testing

- **Instrumentation**: A dev-only stats overlay showing FPS, frame time, `renderer.info` (calls, triangles, geometries, textures), and JS heap.
- **Profiling tools**: Chrome Performance panel (CPU and GC), Spector.js (draw calls/state), and `EXT_disjoint_timer_query` where available for GPU time.
- **Soak test**: Play or automate for 30+ minutes; heap and `renderer.info.memory` must plateau, with no GC spikes during play.
- **Device matrix**: Test on a low-end Android phone, a recent iPhone (Safari quirks), integrated-GPU laptop, and a high-refresh desktop. Verify at 60 Hz, 120/144 Hz, and with throttled CPU.
- **Resilience tests**: Tab switch, resize/rotate, context loss (`WEBGL_lose_context`), gamepad hot-plug, `localStorage` disabled, and audio blocked.
- Keep a deterministic seeded replay mode for reproducing bugs.

---

## 📋 10. Release Checklist

1. [ ] **No hot-path allocation**: Are scratch objects pre-allocated, with no `new`/closures/spreads in the tick loop?
2. [ ] **Object pooling**: Are bullets, obstacles, particles, and audio voices pooled, and does pool size stay constant in play?
3. [ ] **Fixed timestep & clamped dt**: Is the sim deterministic and stable under frame drops and tab switches?
4. [ ] **Color pipeline**: Are output color space, texture color spaces, and tone mapping set correctly (final pass)?
5. [ ] **Post-processing**: Is bloom tuned, resolution-scaled, and disableable? Total full-screen passes ≤4?
6. [ ] **Adaptive quality**: Does the game auto-downgrade on slow devices and persist the tier?
7. [ ] **Budgets**: Draw calls, triangles, texture memory, and bundle size within §1.2 and §7 limits?
8. [ ] **Shaders pre-compiled**: Is there no hitch the first time any effect/enemy appears?
9. [ ] **Disposal & teardown**: Are all removed GPU resources disposed, listeners unbound, and the loop cancelled?
10. [ ] **Tab/context safety**: Pause on hidden/blur, audio suspended, and context loss/restore handled?
11. [ ] **Audio safety**: Gesture unlock without warnings, master limiter, voice cap, and no node leaks?
12. [ ] **Input**: Keyboard, mouse, gamepad, and touch all work, with remapping and sane dead zones?
13. [ ] **Accessibility**: Reduced-motion, shake/flash toggles, colorblind-safe cues, and photosensitivity handled?
14. [ ] **Save data**: Versioned, validated, and wrapped in try/catch?
15. [ ] **30-minute soak passed** on the device matrix with a flat memory profile?
16. [ ] **Game feel**: Instant response, hit feedback on every action, fair collisions, solvable patterns, and a satisfying progression curve?

---

## 🧭 11. Genre Adaptation Notes

The defaults above target a neon racer/runner. For other genres, keep §1, §2, §4.1–4.2, §7–9 unchanged and adapt:
- **FPS/Shooter**: Pointer Lock, recoil/spread, hitscan vs projectile, view-model rendering pass, positional audio.
- **Platformer**: Coyote time, jump buffering, variable jump height, camera look-ahead, tight capsule collision.
- **Puzzle/Casual**: Low-power rendering (render on demand when static), larger touch targets, undo, and juicy feedback.
- **Open-world/Large-scene**: Chunk streaming, LOD (`THREE.LOD`), impostors, occlusion heuristics, and aggressive instancing.

---

## ⚙️ 12. Reference Snippets (Patterns)

**Fixed timestep with interpolation**
```js
const STEP = 1 / 60, MAX_STEPS = 5;
let acc = 0;
function frame(nowMs) {
  const raw = Math.min((nowMs - last) / 1000, 0.1); last = nowMs;
  acc += raw * timeScale;                 // timeScale supports hit stop
  let n = 0;
  while (acc >= STEP && n++ < MAX_STEPS) { savePrev(); update(STEP); acc -= STEP; }
  if (n >= MAX_STEPS) acc = 0;            // drop backlog
  interpolate(acc / STEP);                // blend prev -> current for rendering
  render();
}
```

**Frame-rate-independent damping**
```js
const k = 1 - Math.exp(-lambda * dt);     // not a fixed lerp factor
camera.position.lerp(target, k);
```

**Listener lifetime**
```js
const ac = new AbortController();
addEventListener('keydown', onKey, { signal: ac.signal });
addEventListener('resize', onResize, { signal: ac.signal });
// teardown: ac.abort();
```
