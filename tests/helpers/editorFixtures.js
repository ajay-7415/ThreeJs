// @ts-check
/**
 * Shared fixtures for the phase 9 editor suites: deterministic tracks and a seeded RNG.
 */

/**
 * Seeded PRNG (mulberry32) so fuzz cases are reproducible.
 * @param {number} seed
 */
export function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Closed elliptical loop in the XZ plane. Point 0 sits on the flat end of the ellipse
 * (largest radius) so the spawn grid is nearly straight.
 * @param {{a?: number, b?: number, n?: number, y?: (t: number) => number}} [opts]
 */
export function makeOvalPoints({ a = 200, b = 300, n = 24, y = () => 0 } = {}) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    pts.push({ x: a * Math.cos(t), y: y(t), z: -b * Math.sin(t) });
  }
  return pts;
}

/** A legal closed circuit (~1580 m) with one of each core feature. */
export function makeOvalTrack() {
  return {
    version: 1,
    name: 'TEST OVAL',
    author: 'VITEST',
    closed: true,
    paletteId: 2,
    weather: 'MATRIX_CODE',
    bankGain: 0.8,
    controlPoints: makeOvalPoints(),
    featureZones: [
      { type: 'tunnel', startS: 200, endS: 420, label: 'TUBE' },
      { type: 'ramp', startS: 520, endS: 575, height: 4.6, mega: false },
      { type: 'split', startS: 720, endS: 1000, upperY: 6.2 },
      { type: 'pit', startS: 1100, endS: 1250, side: -1 },
      { type: 'boost', startS: 1300, endS: 1315, strength: 1.2 }
    ]
  };
}

/**
 * Lemniscate (figure eight). With `lift` > 0 one lobe rises so the crossing becomes an overpass.
 * @param {number} lift Vertical half-separation at the crossing, meters.
 */
export function makeFigureEight(lift = 0) {
  const pts = [];
  const n = 32;
  const A = 400;
  for (let i = 0; i < n; i++) {
    // Phase-shifted so point 0 is on a gentle part of the curve, away from the crossing.
    const t = (i / n) * Math.PI * 2;
    pts.push({ x: A * Math.cos(t), y: lift * Math.sin(t), z: -A * Math.sin(t) * Math.cos(t) });
  }
  return {
    name: 'EIGHT',
    author: 'VITEST',
    closed: true,
    paletteId: 0,
    weather: 'CLEAR_NEON',
    bankGain: 0.8,
    controlPoints: pts,
    featureZones: []
  };
}
