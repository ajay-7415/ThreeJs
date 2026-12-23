/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — 8 Cyberpunk Circuits & Spline Feature Schedules
 * GEMINI.md §3.1 & §4.3 Standard:
 * - Defines complete geometric, atmospheric, weather, and interactive feature schedules
 *   for all 8 playable Cyberpunk Circuits
 * - Each circuit includes curated sequences of enclosed neon tunnels, launch ramps,
 *   mega skyway jumps, bifurcated upper/lower split routes, pit-lane repair strips,
 *   and hazard zones
 */

import { BossId, WeatherType } from '../config/constants.js';

export const CIRCUIT_REGISTRY = [
  {
    index: 0,
    id: 'neo_tokyo',
    code: 'SEC-01',
    name: 'NEO-TOKYO TWILIGHT',
    subtitle: 'WET NEON ASPHALT // DUAL SKYWAY INTERCHANGE',
    lengthMeters: 2400,
    recommendedClass: 'ALL-ROUNDER',
    difficultyStars: 2,
    weather: WeatherType.CLEAR_NEON,
    bossId: BossId.OMEGA_DREADNOUGHT,
    splineProfile: {
      freqX1: 0.0046,
      ampX1: 15.5,
      freqX2: 0.0020,
      ampX2: 10.0,
      freqY1: 0.0064,
      ampY1: 4.0,
      freqY2: 0.0135,
      ampY2: 1.8,
      bankGain: 0.72
    },
    featureZones: [
      { type: 'tunnel', startS: 200, endS: 420, label: 'AKIHABARA NEON TUBE' },
      { type: 'ramp', startS: 520, endS: 575, height: 4.6, mega: false, label: 'CROSSWAY KICKER' },
      { type: 'split', startS: 720, endS: 1020, upperY: 6.2, label: 'SHINJUKU SKYWAY SPLIT' },
      { type: 'gap', startS: 1065, endS: 1086, label: 'COLLAPSED OVERPASS' },
      { type: 'pit', startS: 1120, endS: 1280, side: 1, label: 'NANO-SHIELD PIT LANE' },
      { type: 'ramp', startS: 1420, endS: 1490, height: 7.2, mega: true, label: 'BAYSHORE MEGA JUMP' },
      { type: 'tunnel', startS: 1650, endS: 1930, label: 'SUB-HARBOR CONDUIT' },
      { type: 'gap', startS: 1965, endS: 1986, label: 'HARBOR DRAWBRIDGE' },
      { type: 'pit', startS: 2040, endS: 2180, side: -1, label: 'WESTBAY RECHARGE STRIP' },
      { type: 'ramp', startS: 2240, endS: 2295, height: 5.0, mega: false, label: 'FINISH LINE LAUNCH' }
    ]
  },
  {
    index: 1,
    id: 'crimson_forge',
    code: 'SEC-02',
    name: 'CRIMSON FORGE',
    subtitle: 'THERMAL MAGMA FOUNDRY // HEAVY INDUSTRIAL VIADUCT',
    lengthMeters: 2400,
    recommendedClass: 'HEAVY ARMOR / HIGH BOOST',
    difficultyStars: 3,
    weather: WeatherType.VOLCANIC_ASH,
    bossId: BossId.CERBERUS_TRAIN,
    splineProfile: {
      freqX1: 0.0052,
      ampX1: 18.0,
      freqX2: 0.0024,
      ampX2: 12.0,
      freqY1: 0.0074,
      ampY1: 5.6,
      freqY2: 0.0150,
      ampY2: 2.6,
      bankGain: 0.78
    },
    featureZones: [
      { type: 'ramp', startS: 190, endS: 250, height: 5.5, mega: false, label: 'SMELTER CATAPULT' },
      { type: 'tunnel', startS: 340, endS: 610, label: 'BLAST FURNACE GALLERY' },
      { type: 'split', startS: 700, endS: 990, upperY: 6.8, label: 'SLAG CRANE OVERPASS' },
      { type: 'ramp', startS: 1080, endS: 1150, height: 7.8, mega: true, label: 'CALDERA ABYSS JUMP' },
      { type: 'pit', startS: 1250, endS: 1410, side: -1, label: 'FORGE REPAIR BAY' },
      { type: 'gap', startS: 1465, endS: 1486, label: 'MOLTEN CHANNEL' },
      { type: 'tunnel', startS: 1520, endS: 1810, label: 'THERMAL VENT TUNNEL' },
      { type: 'ramp', startS: 1920, endS: 1985, height: 6.2, mega: true, label: 'TURBINE LEAP' },
      { type: 'pit', startS: 2100, endS: 2250, side: 1, label: 'COOLANT RECHARGE STRIP' }
    ]
  },
  {
    index: 2,
    id: 'quantum_matrix',
    code: 'SEC-03',
    name: 'QUANTUM MATRIX',
    subtitle: 'HYPER-DIGITAL MAINFRAME // ZERO-G CORKSCREW GRID',
    lengthMeters: 2400,
    recommendedClass: 'HIGH AGILITY / FORMULA',
    difficultyStars: 4,
    weather: WeatherType.MATRIX_CODE,
    bossId: BossId.VALKYRIE_MECH,
    splineProfile: {
      freqX1: 0.0058,
      ampX1: 20.5,
      freqX2: 0.0027,
      ampX2: 13.5,
      freqY1: 0.0080,
      ampY1: 5.2,
      freqY2: 0.0165,
      ampY2: 2.8,
      bankGain: 0.85
    },
    featureZones: [
      { type: 'split', startS: 210, endS: 510, upperY: 6.5, label: 'LOGIC GATE BIFURCATION' },
      { type: 'ramp', startS: 580, endS: 645, height: 6.8, mega: true, label: 'PACKET SWITCH LAUNCH' },
      { type: 'tunnel', startS: 740, endS: 1040, label: 'FIBER-OPTIC DATA CONDUIT' },
      { type: 'gap', startS: 1065, endS: 1086, label: 'BROKEN LINK' },
      { type: 'pit', startS: 1110, endS: 1270, side: 1, label: 'BUFFER REBUILD NODE' },
      { type: 'split', startS: 1360, endS: 1680, upperY: 7.2, label: 'HYPER-THREAD SKYBRIDGE' },
      { type: 'ramp', startS: 1760, endS: 1830, height: 7.5, mega: true, label: 'ZERO-DAY QUANTUM LEAP' },
      { type: 'tunnel', startS: 1940, endS: 2210, label: 'ENCRYPTION TUNNEL' }
    ]
  },
  {
    index: 3,
    id: 'cyber_overdrive',
    code: 'SEC-04',
    name: 'CYBER OVERDRIVE',
    subtitle: 'ULTRAVIOLET MEGAPOLIS // HIGH-ALTITUDE OVERPASS',
    lengthMeters: 2400,
    recommendedClass: 'HYPER-SPEED / PROTOTYPE',
    difficultyStars: 4,
    weather: WeatherType.HYPER_PLASMA,
    bossId: BossId.CHRONOS_CORE,
    splineProfile: {
      freqX1: 0.0062,
      ampX1: 22.0,
      freqX2: 0.0030,
      ampX2: 14.5,
      freqY1: 0.0085,
      ampY1: 6.0,
      freqY2: 0.0175,
      ampY2: 3.1,
      bankGain: 0.88
    },
    featureZones: [
      { type: 'ramp', startS: 180, endS: 245, height: 6.4, mega: true, label: 'ULTRAVIOLET BOOSTER RAMP' },
      { type: 'split', startS: 340, endS: 660, upperY: 7.0, label: 'STRATOSPHERE SPLIT' },
      { type: 'tunnel', startS: 750, endS: 1030, label: 'SYNTHWAVE HYPER-TUBE' },
      { type: 'ramp', startS: 1120, endS: 1190, height: 8.2, mega: true, label: 'OVERDRIVE SKY-GAP' },
      { type: 'pit', startS: 1280, endS: 1440, side: -1, label: 'CAPACITOR SURGE LANE' },
      { type: 'split', startS: 1540, endS: 1860, upperY: 7.5, label: 'TWIN HELIX VIADUCT' },
      { type: 'ramp', startS: 1980, endS: 2050, height: 7.6, mega: true, label: 'MACH-3 LAUNCHPAD' },
      { type: 'pit', startS: 2140, endS: 2290, side: 1, label: 'APEX PIT STRIP' },
      { type: 'gap', startS: 2315, endS: 2336, label: 'MISSING SPAN' }
    ]
  },
  {
    index: 4,
    id: 'shibuya_rainstorm',
    code: 'SEC-05',
    name: 'SHIBUYA RAINSTORM',
    subtitle: 'TYPHOON MONSOON // HYDROPLANE DRIFT CIRCUIT',
    lengthMeters: 2400,
    recommendedClass: 'DRIFT SPECIALIST',
    difficultyStars: 3,
    weather: WeatherType.HEAVY_RAINSTORM,
    bossId: BossId.VALKYRIE_MECH,
    splineProfile: {
      freqX1: 0.0066,
      ampX1: 23.5,
      freqX2: 0.0032,
      ampX2: 15.0,
      freqY1: 0.0060,
      ampY1: 3.8,
      freqY2: 0.0130,
      ampY2: 1.9,
      bankGain: 0.82
    },
    featureZones: [
      { type: 'tunnel', startS: 210, endS: 480, label: 'ROPPONGI UNDERPASS' },
      { type: 'split', startS: 580, endS: 900, upperY: 5.8, label: 'RAIN-SLICK EXPRESSWAY' },
      { type: 'ramp', startS: 1010, endS: 1070, height: 5.4, mega: false, label: 'CANAL FLOODGATE JUMP' },
      { type: 'pit', startS: 1180, endS: 1340, side: 1, label: 'SHIBUYA SERVICE PIT' },
      { type: 'gap', startS: 1365, endS: 1386, label: 'FLOOD BREACH' },
      { type: 'tunnel', startS: 1460, endS: 1750, label: 'METRO DRAINAGE TUBE' },
      { type: 'split', startS: 1840, endS: 2140, upperY: 6.4, label: 'HARAJUKU NEON VIADUCT' },
      { type: 'ramp', startS: 2210, endS: 2270, height: 6.0, mega: true, label: 'TYPHOON FINALE RAMP' }
    ]
  },
  {
    index: 5,
    id: 'helios_orbital',
    code: 'SEC-06',
    name: 'HELIOS ORBITAL RING',
    subtitle: 'LOW-EARTH ORBITAL ELEVATOR // VACUUM MAG-LEV TUBE',
    lengthMeters: 2400,
    recommendedClass: 'HIGH TOP SPEED',
    difficultyStars: 5,
    weather: WeatherType.SOLAR_VACUUM,
    bossId: BossId.OMEGA_DREADNOUGHT,
    splineProfile: {
      freqX1: 0.0054,
      ampX1: 19.5,
      freqX2: 0.0025,
      ampX2: 13.0,
      freqY1: 0.0092,
      ampY1: 7.5,
      freqY2: 0.0185,
      ampY2: 3.6,
      bankGain: 0.90
    },
    featureZones: [
      { type: 'ramp', startS: 180, endS: 255, height: 8.4, mega: true, label: 'ZERO-G ORBITAL DOCK JUMP' },
      { type: 'tunnel', startS: 340, endS: 680, label: 'VACUUM MAG-LEV ACCELERATOR' },
      { type: 'split', startS: 760, endS: 1100, upperY: 8.0, label: 'SOLAR ARRAY GANTRY' },
      { type: 'pit', startS: 1180, endS: 1350, side: -1, label: 'STATION DOCKING PIT' },
      { type: 'gap', startS: 1365, endS: 1386, label: 'OPEN AIRLOCK' },
      { type: 'ramp', startS: 1440, endS: 1520, height: 9.0, mega: true, label: 'STARLIGHT GAP LAUNCH' },
      { type: 'tunnel', startS: 1620, endS: 1960, label: 'GEOSTATIONARY RING TUBE' },
      { type: 'ramp', startS: 2080, endS: 2155, height: 7.8, mega: true, label: 'RE-ENTRY CATAPULT' }
    ]
  },
  {
    index: 6,
    id: 'cryo_vault',
    code: 'SEC-07',
    name: 'CRYO-VAULT TUNDRA',
    subtitle: 'SUB-ZERO GLACIAL REACTOR // LASER ICE TUNNELS',
    lengthMeters: 2400,
    recommendedClass: 'HIGH GRIP / DRIFT',
    difficultyStars: 4,
    weather: WeatherType.CRYO_BLIZZARD,
    bossId: BossId.CERBERUS_TRAIN,
    splineProfile: {
      freqX1: 0.0060,
      ampX1: 21.0,
      freqX2: 0.0028,
      ampX2: 14.0,
      freqY1: 0.0072,
      ampY1: 4.8,
      freqY2: 0.0148,
      ampY2: 2.4,
      bankGain: 0.80
    },
    featureZones: [
      { type: 'ice', startS: 180, endS: 480, grip: 0.72, label: 'BLACK ICE GLACIER DECK' },
      { type: 'ramp', startS: 510, endS: 575, height: 6.2, mega: true, label: 'CREVASSE JUMP' },
      { type: 'tunnel', startS: 670, endS: 980, label: 'CRYO-COOLANT BOREHOLE' },
      { type: 'split', startS: 1060, endS: 1380, upperY: 6.6, label: 'PERMAFROST SKYBRIDGE' },
      { type: 'pit', startS: 1460, endS: 1620, side: 1, label: 'THERMAL DE-ICE PIT' },
      { type: 'gap', startS: 1625, endS: 1646, label: 'GLACIER CREVASSE' },
      { type: 'ice', startS: 1680, endS: 1980, grip: 0.70, label: 'FROZEN SPILLWAY' },
      { type: 'ramp', startS: 2060, endS: 2130, height: 7.0, mega: true, label: 'AVALANCHE LAUNCH' }
    ]
  },
  {
    index: 7,
    id: 'omega_singularity',
    code: 'SEC-08',
    name: 'OMEGA SINGULARITY CORE',
    subtitle: 'EVENT HORIZON CORE // GRAVITY WARP FINALE',
    lengthMeters: 2400,
    recommendedClass: 'TIER-S / MAX UPGRADES',
    difficultyStars: 5,
    weather: WeatherType.GRAVITY_DISTORTION,
    bossId: BossId.CHRONOS_CORE,
    splineProfile: {
      freqX1: 0.0068,
      ampX1: 24.5,
      freqX2: 0.0034,
      ampX2: 16.0,
      freqY1: 0.0098,
      ampY1: 8.2,
      freqY2: 0.0195,
      ampY2: 4.0,
      bankGain: 0.94
    },
    featureZones: [
      { type: 'ramp', startS: 170, endS: 245, height: 8.8, mega: true, label: 'EVENT HORIZON LAUNCH' },
      { type: 'split', startS: 320, endS: 680, upperY: 8.4, label: 'TESSERACT DUAL RIBBON' },
      { type: 'tunnel', startS: 750, endS: 1090, label: 'HAWKING RADIATION TUBE' },
      { type: 'ramp', startS: 1160, endS: 1240, height: 9.5, mega: true, label: 'SINGULARITY ABYSS LEAP' },
      { type: 'pit', startS: 1320, endS: 1490, side: -1, label: 'QUANTUM STABILIZER PIT' },
      { type: 'gap', startS: 1515, endS: 1536, label: 'SPACETIME TEAR' },
      { type: 'split', startS: 1560, endS: 1920, upperY: 8.6, label: 'WORMHOLE BIFURCATION' },
      { type: 'tunnel', startS: 1980, endS: 2220, label: 'CHRONOS CONTAINMENT VAULT' },
      { type: 'ramp', startS: 2250, endS: 2320, height: 8.5, mega: true, label: 'OMEGA APEX JUMP' }
    ]
  }
];

export function getCircuitByIndex(index) {
  const safeIdx = ((index % CIRCUIT_REGISTRY.length) + CIRCUIT_REGISTRY.length) % CIRCUIT_REGISTRY.length;
  return CIRCUIT_REGISTRY[safeIdx];
}

export function getCircuitById(id) {
  return CIRCUIT_REGISTRY.find((c) => c.id === id) || CIRCUIT_REGISTRY[0];
}

