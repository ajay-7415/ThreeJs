/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Custom GLSL Shader Library & Material Registry
 * GEMINI.md §3.1, §3.2 & §3.3 Standard:
 * - Zero hot-path uniform allocations (all uniforms mutated in-place)
 * - High-efficiency procedural GLSL shaders:
 *   1. HexShieldShader: Hexagonal honeycomb Fresnel shield with ripple impact waves
 *   2. GhostCarShader: Translucent wireframe/Fresnel hologram shader for Time Trial Ghost Car
 *   3. BoostPortalShader: Swirling plasma energy vortex for jump ramps & sector warp gates
 *   4. WetRoadOverlayShader: Anisotropic neon raindrop ripple & puddle reflection shader
 *   5. HoloBillboardShader: Cyberpunk megacity animated hologram ad shader with scanline glitch
 *   6. SingularityVortexShader: Gravitational accretion disk & event-horizon shader
 *   7. EnergyBeamShader: High-intensity core/corona plasma beam shader for Phase Lance & Boss lasers
 *   8. ExhaustFlameShader: Mach shock-diamond thruster cone shader for hypercar afterburners
 */

import * as THREE from 'three';

// ============================================================================
// 1. HEXAGONAL FRESNEL ENERGY SHIELD SHADER
// ============================================================================
export const HexShieldShader = {
  uniforms: {
    uTime: { value: 0.0 },
    uColor: { value: new THREE.Color(0x00f0ff) },
    uSecondaryColor: { value: new THREE.Color(0xff007f) },
    uImpact: { value: 0.0 },
    uShieldIntegrity: { value: 1.0 },
    uParryActive: { value: 0.0 }
  },
  vertexShader: `
    varying vec3 vNormal;
    varying vec3 vPosition;
    varying vec3 vView;
    varying vec2 vUv;
    void main() {
      vNormal = normalMatrix * normal;
      vPosition = position;
      vUv = uv;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vView = -mv.xyz;
      gl_Position = projectionMatrix * mv;
    }
  `,
  fragmentShader: `
    uniform float uTime;
    uniform vec3 uColor;
    uniform vec3 uSecondaryColor;
    uniform float uImpact;
    uniform float uShieldIntegrity;
    uniform float uParryActive;
    varying vec3 vNormal;
    varying vec3 vPosition;
    varying vec3 vView;
    varying vec2 vUv;

    float hexDist(vec2 p) {
      p = abs(p);
      float c = dot(p, normalize(vec2(1.0, 1.7320508)));
      return max(c, p.x);
    }

    vec4 hexCoords(vec2 uv) {
      vec2 r = vec2(1.0, 1.7320508);
      vec2 h = r * 0.5;
      vec2 a = mod(uv, r) - h;
      vec2 b = mod(uv - h, r) - h;
      vec2 gv = dot(a, a) < dot(b, b) ? a : b;
      float x = atan(gv.x, gv.y);
      float y = 0.5 - hexDist(gv);
      vec2 id = uv - gv;
      return vec4(x, y, id.x, id.y);
    }

    void main() {
      float facing = abs(dot(normalize(vNormal), normalize(vView)));
      float fresnel = pow(1.0 - facing, 3.5) * smoothstep(0.0, 0.3, facing) * 1.6;
      float awake = uImpact + uParryActive;
      vec3 baseCol = mix(uColor, uSecondaryColor, clamp((1.0 - uShieldIntegrity) * 0.8 + uParryActive * 0.6, 0.0, 1.0));

      // At rest only a hair-thin outline: the car has to stay visible inside it
      if (awake < 0.01) {
        gl_FragColor = vec4(baseCol, fresnel * 0.02 * uShieldIntegrity);
        return;
      }

      vec4 hc = hexCoords(vUv * vec2(26.0, 13.0));
      float hexBorder = 1.0 - smoothstep(0.03, 0.09, hc.y);
      float cellPulse = sin(hc.z * 1.7 + hc.w * 2.3 + uTime * 4.5) * 0.5 + 0.5;
      float wave = sin((length(vPosition.xy) + vPosition.z * 0.8 - uTime * 5.0) * 4.0) * 0.5 + 0.5;

      float glow = fresnel * 1.2 + hexBorder * (0.12 + 0.35 * wave) * (0.5 + 0.5 * cellPulse) + wave * 0.06;
      float alpha = clamp(glow * min(awake, 1.4) * (0.4 + 0.6 * uShieldIntegrity) + fresnel * 0.02, 0.0, 0.8);
      vec3 finalCol = mix(baseCol, vec3(1.0), clamp(uImpact * 0.35 * hexBorder, 0.0, 1.0));

      gl_FragColor = vec4(finalCol, alpha);
    }
  `
};

// ============================================================================
// 2. TIME TRIAL GHOST CAR HOLOGRAM SHADER
// ============================================================================
export const GhostCarShader = {
  uniforms: {
    uTime: { value: 0.0 },
    uColor: { value: new THREE.Color(0x00ffff) },
    uAccentColor: { value: new THREE.Color(0xff007f) },
    uOpacity: { value: 0.42 },
    uGlitch: { value: 0.05 }
  },
  vertexShader: `
    uniform float uTime;
    uniform float uGlitch;
    varying vec3 vNormal;
    varying vec3 vWorldPos;
    varying vec2 vUv;
    void main() {
      vNormal = normalize(normalMatrix * normal);
      vUv = uv;
      vec3 pos = position;
      float jitter = step(0.96, fract(sin(floor(pos.y * 12.0 + uTime * 15.0) * 437.58))) * uGlitch;
      pos.x += jitter * 0.15;
      vec4 wp = modelMatrix * vec4(pos, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: `
    uniform float uTime;
    uniform vec3 uColor;
    uniform vec3 uAccentColor;
    uniform float uOpacity;
    varying vec3 vNormal;
    varying vec3 vWorldPos;
    varying vec2 vUv;

    void main() {
      float fresnel = pow(1.0 - abs(dot(vNormal, vec3(0.0, 0.0, 1.0))), 2.1);
      float fineScan = sin(vWorldPos.y * 32.0 - uTime * 10.0) * 0.5 + 0.5;
      float sweepBand = smoothstep(0.85, 1.0, sin(vWorldPos.z * 0.8 + uTime * 4.2));
      vec3 holoCol = mix(uColor, uAccentColor, sweepBand * 0.55);
      float alpha = (0.20 + fresnel * 0.68 + fineScan * 0.16 + sweepBand * 0.22) * uOpacity;
      gl_FragColor = vec4(holoCol * (1.15 + fineScan * 0.35), clamp(alpha, 0.0, 0.92));
    }
  `
};

// ============================================================================
// 3. BOOST PORTAL & WARP RING SHADER
// ============================================================================
export const BoostPortalShader = {
  uniforms: {
    uTime: { value: 0.0 },
    uColorPrimary: { value: new THREE.Color(0x00ffff) },
    uColorSecondary: { value: new THREE.Color(0xff007f) },
    uIntensity: { value: 1.25 }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform float uTime;
    uniform vec3 uColorPrimary;
    uniform vec3 uColorSecondary;
    uniform float uIntensity;
    varying vec2 vUv;

    void main() {
      vec2 p = vUv * 2.0 - 1.0;
      float r = length(p);
      if (r > 1.0 || r < 0.48) discard;
      float angle = atan(p.y, p.x);
      float spiralA = sin(angle * 8.0 - uTime * 6.5 + r * 12.0) * 0.5 + 0.5;
      float spiralB = cos(angle * 4.0 + uTime * 4.2 - r * 8.0) * 0.5 + 0.5;
      float energy = mix(spiralA, spiralB, 0.45);
      vec3 col = mix(uColorPrimary, uColorSecondary, energy) * uIntensity;
      float rim = smoothstep(0.48, 0.68, r) * smoothstep(1.0, 0.85, r);
      gl_FragColor = vec4(col, rim * 0.88);
    }
  `
};

// ============================================================================
// 4. WET ROAD ANISOTROPIC RAIN RIPPLE & REFLECTION OVERLAY SHADER
// ============================================================================
export const WetRoadOverlayShader = {
  uniforms: {
    uTime: { value: 0.0 },
    uNeonLeft: { value: new THREE.Color(0x00f0ff) },
    uNeonRight: { value: new THREE.Color(0xff0055) },
    uWetness: { value: 0.75 },
    uRainIntensity: { value: 0.5 }
  },
  vertexShader: `
    varying vec2 vUv;
    varying vec3 vWorldPos;
    void main() {
      vUv = uv;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: `
    uniform float uTime;
    uniform vec3 uNeonLeft;
    uniform vec3 uNeonRight;
    uniform float uWetness;
    uniform float uRainIntensity;
    varying vec2 vUv;
    varying vec3 vWorldPos;

    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    float rainRipple(vec2 uv, float t) {
      vec2 cell = floor(uv);
      vec2 f = fract(uv) - 0.5;
      float h = hash21(cell);
      float life = fract(t * 1.4 + h);
      float radius = life * 0.45;
      float ring = smoothstep(0.06, 0.0, abs(length(f) - radius)) * (1.0 - life);
      return ring;
    }

    void main() {
      float lateral = vUv.x;
      vec3 railSpecular = mix(uNeonLeft, uNeonRight, lateral);
      float puddleMask = sin(vWorldPos.x * 0.35 + vWorldPos.z * 0.12) * cos(vWorldPos.z * 0.18 - vWorldPos.x * 0.22);
      puddleMask = smoothstep(-0.1, 0.55, puddleMask) * uWetness;

      float ripples = 0.0;
      if (uRainIntensity > 0.05) {
        ripples = rainRipple(vWorldPos.xz * 0.85, uTime) * uRainIntensity;
      }

      float streak = pow(1.0 - abs(lateral - 0.5) * 1.6, 2.0);
      vec3 col = railSpecular * (puddleMask * 0.55 + ripples * 0.85 + streak * 0.25);
      float alpha = clamp((puddleMask * 0.32 + ripples * 0.45) * uWetness, 0.0, 0.65);

      gl_FragColor = vec4(col, alpha);
    }
  `
};

// ============================================================================
// 5. HOLOGRAPHIC MEGACITY BILLBOARD SHADER
// ============================================================================
export const HoloBillboardShader = {
  uniforms: {
    uTime: { value: 0.0 },
    uPrimaryColor: { value: new THREE.Color(0x00f0ff) },
    uSecondaryColor: { value: new THREE.Color(0xff007f) },
    uFlickerRate: { value: 1.0 }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform float uTime;
    uniform vec3 uPrimaryColor;
    uniform vec3 uSecondaryColor;
    uniform float uFlickerRate;
    varying vec2 vUv;

    void main() {
      float scan = 0.78 + 0.22 * sin(vUv.y * 90.0 - uTime * 8.0);
      float bar = smoothstep(0.92, 1.0, sin(vUv.y * 6.0 - uTime * 2.4));
      float borderX = smoothstep(0.0, 0.06, vUv.x) * smoothstep(1.0, 0.94, vUv.x);
      float borderY = smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.92, vUv.y);
      float frame = 1.0 - (borderX * borderY);

      float dataWave = sin(vUv.x * 18.0 + uTime * 5.0) * cos(vUv.y * 12.0 - uTime * 3.0);
      float glyphMask = step(0.25, dataWave);

      vec3 col = mix(uPrimaryColor, uSecondaryColor, vUv.y + bar * 0.35);
      col *= (0.45 + glyphMask * 0.55 + frame * 0.9) * scan;

      float flicker = 0.92 + 0.08 * sin(uTime * 11.0 * uFlickerRate);
      float alpha = clamp((0.38 + frame * 0.45 + bar * 0.25) * flicker, 0.15, 0.92);

      gl_FragColor = vec4(col, alpha);
    }
  `
};

// ============================================================================
// 6. OMEGA SINGULARITY & CHRONOS CORE VORTEX SHADER
// ============================================================================
export const SingularityVortexShader = {
  uniforms: {
    uTime: { value: 0.0 },
    uCoreColor: { value: new THREE.Color(0x120024) },
    uAccretionColorA: { value: new THREE.Color(0xffaa00) },
    uAccretionColorB: { value: new THREE.Color(0xaa00ff) },
    uPulse: { value: 1.0 }
  },
  vertexShader: `
    varying vec2 vUv;
    varying vec3 vNormal;
    void main() {
      vUv = uv;
      vNormal = normalize(normalMatrix * normal);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform float uTime;
    uniform vec3 uCoreColor;
    uniform vec3 uAccretionColorA;
    uniform vec3 uAccretionColorB;
    uniform float uPulse;
    varying vec2 vUv;
    varying vec3 vNormal;

    void main() {
      vec2 p = vUv * 2.0 - 1.0;
      float r = length(p);
      float theta = atan(p.y, p.x);

      float swirl = sin(theta * 6.0 - (3.5 / max(r, 0.12)) - uTime * 5.0) * 0.5 + 0.5;
      float photonRing = smoothstep(0.28, 0.38, r) * smoothstep(0.85, 0.42, r);
      float eventHorizon = smoothstep(0.25, 0.34, r);

      vec3 diskCol = mix(uAccretionColorA, uAccretionColorB, swirl) * (1.4 + uPulse * 0.5);
      vec3 finalCol = mix(uCoreColor, diskCol, eventHorizon * photonRing * 1.6);

      float alpha = smoothstep(1.0, 0.22, r);
      gl_FragColor = vec4(finalCol, clamp(alpha, 0.0, 0.96));
    }
  `
};

// ============================================================================
// 7. PHASE LANCE & BOSS LASER ENERGY BEAM SHADER
// ============================================================================
export const EnergyBeamShader = {
  uniforms: {
    uTime: { value: 0.0 },
    uCoreColor: { value: new THREE.Color(0xffffff) },
    uCoronaColor: { value: new THREE.Color(0x00f0ff) },
    uPower: { value: 1.0 }
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform float uTime;
    uniform vec3 uCoreColor;
    uniform vec3 uCoronaColor;
    uniform float uPower;
    varying vec2 vUv;

    void main() {
      float distFromAxis = abs(vUv.x - 0.5) * 2.0;
      float core = smoothstep(0.45, 0.05, distFromAxis);
      float plasmaWave = sin(vUv.y * 40.0 - uTime * 28.0) * 0.5 + 0.5;
      float corona = smoothstep(1.0, 0.15, distFromAxis) * (0.75 + 0.25 * plasmaWave);

      vec3 col = mix(uCoronaColor, uCoreColor, core) * (1.2 + uPower * 0.6);
      float alpha = clamp(corona * uPower, 0.0, 0.98);
      gl_FragColor = vec4(col, alpha);
    }
  `
};

// ============================================================================
// 8. HYPERCAR MACH SHOCK-DIAMOND EXHAUST FLAME SHADER
// ============================================================================
export const ExhaustFlameShader = {
  uniforms: {
    uTime: { value: 0.0 },
    uInnerColor: { value: new THREE.Color(0xffffff) },
    uOuterColor: { value: new THREE.Color(0x00f0ff) },
    uThrust: { value: 0.5 }
  },
  vertexShader: `
    varying vec2 vUv;
    varying vec3 vNormalV;
    varying vec3 vView;
    void main() {
      vUv = uv;
      vNormalV = normalMatrix * normal;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vView = -mv.xyz;
      gl_Position = projectionMatrix * mv;
    }
  `,
  fragmentShader: `
    uniform float uTime;
    uniform vec3 uInnerColor;
    uniform vec3 uOuterColor;
    uniform float uThrust;
    varying vec2 vUv;
    varying vec3 vNormalV;
    varying vec3 vView;

    void main() {
      // Thin at the outline and thick in the middle, like a volume of gas
      float axial = vUv.y;
      float body = pow(abs(dot(normalize(vNormalV), normalize(vView))), 1.5);
      float diamond = 0.8 + 0.2 * sin(axial * 22.0 - uTime * 9.0);
      float intensity = body * pow(1.0 - axial, 1.6) * diamond * (0.5 + uThrust * 0.5);
      vec3 col = mix(uOuterColor, uInnerColor, 0.55 * body * pow(1.0 - axial, 5.0));
      gl_FragColor = vec4(col, clamp(intensity, 0.0, 0.8));
    }
  `
};

// ============================================================================
// MATERIAL FACTORIES & CENTRAL UNIFORM UPDATER
// ============================================================================
export function createHexShieldMaterial(colorHex = 0x00f0ff, secondaryHex = 0xff007f) {
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(HexShieldShader.uniforms),
    vertexShader: HexShieldShader.vertexShader,
    fragmentShader: HexShieldShader.fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide
  });
  mat.uniforms.uColor.value.setHex(colorHex);
  mat.uniforms.uSecondaryColor.value.setHex(secondaryHex);
  return mat;
}

export function createGhostMaterial(colorHex = 0x00ffff) {
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(GhostCarShader.uniforms),
    vertexShader: GhostCarShader.vertexShader,
    fragmentShader: GhostCarShader.fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  mat.uniforms.uColor.value.setHex(colorHex);
  return mat;
}

export function createBoostPortalMaterial(primaryHex = 0x00ffff, secondaryHex = 0xff007f) {
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(BoostPortalShader.uniforms),
    vertexShader: BoostPortalShader.vertexShader,
    fragmentShader: BoostPortalShader.fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  mat.uniforms.uColorPrimary.value.setHex(primaryHex);
  mat.uniforms.uColorSecondary.value.setHex(secondaryHex);
  return mat;
}

export function createWetRoadMaterial(leftHex = 0x00f0ff, rightHex = 0xff0055, wetness = 0.75) {
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(WetRoadOverlayShader.uniforms),
    vertexShader: WetRoadOverlayShader.vertexShader,
    fragmentShader: WetRoadOverlayShader.fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  mat.uniforms.uNeonLeft.value.setHex(leftHex);
  mat.uniforms.uNeonRight.value.setHex(rightHex);
  mat.uniforms.uWetness.value = wetness;
  return mat;
}

export function createHoloBillboardMaterial(primaryHex = 0x00f0ff, secondaryHex = 0xff007f) {
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(HoloBillboardShader.uniforms),
    vertexShader: HoloBillboardShader.vertexShader,
    fragmentShader: HoloBillboardShader.fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  mat.uniforms.uPrimaryColor.value.setHex(primaryHex);
  mat.uniforms.uSecondaryColor.value.setHex(secondaryHex);
  return mat;
}

export function createSingularityMaterial(colorAHex = 0xffaa00, colorBHex = 0xaa00ff) {
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(SingularityVortexShader.uniforms),
    vertexShader: SingularityVortexShader.vertexShader,
    fragmentShader: SingularityVortexShader.fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  mat.uniforms.uAccretionColorA.value.setHex(colorAHex);
  mat.uniforms.uAccretionColorB.value.setHex(colorBHex);
  return mat;
}

export function createEnergyBeamMaterial(coronaHex = 0x00f0ff, coreHex = 0xffffff) {
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(EnergyBeamShader.uniforms),
    vertexShader: EnergyBeamShader.vertexShader,
    fragmentShader: EnergyBeamShader.fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  });
  mat.uniforms.uCoronaColor.value.setHex(coronaHex);
  mat.uniforms.uCoreColor.value.setHex(coreHex);
  return mat;
}

export function createExhaustFlameMaterial(outerHex = 0x00f0ff, innerHex = 0xffffff) {
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.clone(ExhaustFlameShader.uniforms),
    vertexShader: ExhaustFlameShader.vertexShader,
    fragmentShader: ExhaustFlameShader.fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide
  });
  mat.uniforms.uOuterColor.value.setHex(outerHex);
  mat.uniforms.uInnerColor.value.setHex(innerHex);
  return mat;
}

export class ShaderUniformRegistry {
  constructor() {
    this.materials = [];
    this.elapsedTime = 0;
  }

  register(material) {
    if (material && material.uniforms && this.materials.indexOf(material) === -1) {
      this.materials.push(material);
    }
    return material;
  }

  unregister(material) {
    const idx = this.materials.indexOf(material);
    if (idx !== -1) {
      this.materials.splice(idx, 1);
    }
  }

  update(dt) {
    this.elapsedTime += dt;
    for (let i = 0; i < this.materials.length; i++) {
      const u = this.materials[i].uniforms;
      if (u && u.uTime) {
        u.uTime.value = this.elapsedTime;
      }
    }
  }

  clear() {
    this.materials.length = 0;
  }
}

export const shaderRegistry = new ShaderUniformRegistry();
