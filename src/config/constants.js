/**
 * CYBERDRIVE 2099: APEX OVERDRIVE — Central Configuration & Content Registry
 * GEMINI.md §2 Standard: All tunable parameters, vehicle physics profiles, circuit biomes,
 * 12-racer Grand Prix AI grid, tactical weapon systems, 4 Mega-Bosses, and 24 Pilot Medals
 * organized in one deterministic, zero-magic-number registry.
 */

export const GameModeId = {
  GRAND_PRIX: 'GRAND_PRIX',
  OVERDRIVE_ENDLESS: 'OVERDRIVE_ENDLESS',
  BOSS_GAUNTLET: 'BOSS_GAUNTLET',
  TIME_TRIAL: 'TIME_TRIAL'
};

export const CameraModeId = {
  CHASE_DYNAMIC: 'CHASE_DYNAMIC',
  CHASE_FAR: 'CHASE_FAR',
  COCKPIT_3D: 'COCKPIT_3D',
  HOOD_BUMPER: 'HOOD_BUMPER',
  PHOTO_ORBIT: 'PHOTO_ORBIT'
};

export const WeaponId = {
  PLASMA_CANNONS: 'PLASMA_CANNONS',
  HYPER_RAILGUN: 'HYPER_RAILGUN',
  ARC_LIGHTNING: 'ARC_LIGHTNING',
  SWARM_MISSILES: 'SWARM_MISSILES',
  PULSE_MINES: 'PULSE_MINES',
  PHASE_LANCE: 'PHASE_LANCE'
};

export const BossId = {
  OMEGA_DREADNOUGHT: 'OMEGA_DREADNOUGHT',
  VALKYRIE_MECH: 'VALKYRIE_MECH',
  CERBERUS_TRAIN: 'CERBERUS_TRAIN',
  CHRONOS_CORE: 'CHRONOS_CORE'
};

export const WeatherType = {
  CLEAR_NEON: 'CLEAR_NEON',
  VOLCANIC_ASH: 'VOLCANIC_ASH',
  MATRIX_CODE: 'MATRIX_CODE',
  HYPER_PLASMA: 'HYPER_PLASMA',
  HEAVY_RAINSTORM: 'HEAVY_RAINSTORM',
  SOLAR_VACUUM: 'SOLAR_VACUUM',
  CRYO_BLIZZARD: 'CRYO_BLIZZARD',
  GRAVITY_DISTORTION: 'GRAVITY_DISTORTION'
};

export const CONFIG = {
  VERSION: '2.0.0',
  TITLE: 'CYBERDRIVE 2099: APEX OVERDRIVE',

  // ============================================================================
  // 1. Physics, 6-DOF Spline Suspension, Airborne Stunts & Fixed Timestep (§4.1)
  // ============================================================================
  PHYSICS: {
    STEP: 1 / 60,                   // 60 Hz fixed physics simulation step
    MAX_SUB_STEPS: 5,               // Spiral-of-death safeguard
    BASE_SPEED: 52,                 // Initial cruising velocity (m/s)
    MAX_SPEED: 148,                 // Absolute redline overdrive cap (m/s)
    BOOST_SPEED: 118,               // Standard hyperboost target speed (m/s)
    BOOST_ACCEL: 82,                // Acceleration during nitrous boost
    BRAKE_DECEL: 48,                // Deceleration during air brakes / drift entry
    STEER_SPEED: 27,                // Lateral strafing base speed
    MAX_LANE_X: 14.5,               // Half-width of standard 3-lane highway (-14.5 to +14.5)
    SKYWAY_HALF_WIDTH: 5.2,         // Shared by the raised road mesh and its driving surface
    TRACK_SEGMENT_LENGTH: 50,       // Length of each procedural spline ribbon chunk
    VISIBLE_SEGMENTS: 14,           // Ribbon chunks streamed ahead of camera
    SPLINE_SUBDIVISIONS: 12,        // Longitudinal cross-sections per 50m ribbon chunk
    GRAVITY: 32.0,                  // Downward gravity during ramp jumps (m/s^2)
    RAMP_LAUNCH_VELOCITY_Y: 16.5,   // Vertical impulse on standard launch ramp
    MEGA_RAMP_VELOCITY_Y: 23.0,     // Vertical impulse on mega skyway jump ramp
    JUMP_VELOCITY: 16,              // Jump button: 1 s in the air, 4 m high
    JUMP_MAX_VELOCITY: 23,          // Cap once the climb of a ramp or bridge is added
    SKYWAY_THICKNESS: 0.6,          // Solid slab under the skyway surface
    CAR_HEIGHT: 1.3,                // Headroom a car needs under the skyway
    DODGE_SPEED: 42,                // Sideways dash speed (m/s): one lane change in about 0.4 s
    DODGE_DURATION: 0.15,           // Seconds the dash holds that speed
    DODGE_COOLDOWN: 0.9,            // Seconds from one dodge to the next
    INPUT_BUFFER: 0.12,             // A press this early still counts once the move is possible
    LATE_JUMP: 0.1,                 // Seconds after driving off an edge in which a jump still works
    GAP_LIP: 0.15,                  // A car at most this far below the road still rolls onto it (m)
    FALL_DEPTH: 12,                 // Depth at which a fallen car is put back on the road (m)
    RESPAWN_AHEAD: 8,               // ... this far behind the gap (m)
    RESPAWN_PROTECTION: 1.6,        // ... safe from damage for this long (s)
    AIR_PITCH_TORQUE: 2.2,          // Pitch control authority while airborne
    BARREL_ROLL_DURATION: 0.58,     // Seconds to complete a 360° mid-air barrel roll
    BARREL_ROLL_BOOST_REWARD: 35,   // Boost energy granted on clean barrel-roll landing
    BARREL_ROLL_SPEED_BURST: 132,   // Instant landing velocity burst after barrel roll
    DRIFT_SLIP_THRESHOLD: 0.35,     // Lateral slip ratio required to charge drift turbo
    DRIFT_CHARGE_RATE: 26.0,        // Drift turbo meter charge per second
    DRIFT_RELEASE_BURST: 124,       // Speed burst upon releasing a fully charged drift
    WALL_BOUNCE_RESTITUTION: 0.52,  // Lateral velocity reflection when scraping guardrails
    WALL_SCRAPE_DAMAGE_RATE: 8.0,   // Shield drain per second when grinding guardrails
    CAR_BUMPER_RESTITUTION: 0.68,   // Car-to-car side-check impulse transfer
    PIT_REPAIR_RATE: 28.0,          // Shield GW restored per second in Pit Repair lane
    SUSPENSION_FREQ: 18.0,          // 4-corner spring natural frequency
    SUSPENSION_DAMPING: 0.72        // 4-corner critical damping ratio
  },

  // ============================================================================
  // 2. Progression, 8 Cyberpunk Circuits & Biome Palettes (§3.1 & §4.3)
  // ============================================================================
  PROGRESSION: {
    SECTOR_DURATION: 150,           // 2.5 minutes per sector in Endless Overdrive
    MAX_SECTORS: 8,
    GRAND_PRIX_LAPS: 3,             // Standard laps per Grand Prix circuit race
    LAP_LENGTH_METERS: 2400,        // 2.4 km per lap (48 chunks of 50m)
    SECTOR_NAMES: [
      'NEO-TOKYO TWILIGHT',
      'CRIMSON FORGE',
      'QUANTUM MATRIX',
      'CYBER OVERDRIVE',
      'SHIBUYA RAINSTORM',
      'HELIOS ORBITAL RING',
      'CRYO-VAULT TUNDRA',
      'OMEGA SINGULARITY CORE'
    ],
    SECTOR_SUBTITLES: [
      'WET NEON ASPHALT // DUAL SKYWAY INTERCHANGE',
      'THERMAL MAGMA FOUNDRY // HEAVY INDUSTRIAL VIADUCT',
      'HYPER-DIGITAL MAINFRAME // ZERO-G CORKSCREW GRID',
      'ULTRAVIOLET MEGAPOLIS // HIGH-ALTITUDE OVERPASS',
      'TYPHOON MONSOON // HYDROPLANE DRIFT CIRCUIT',
      'LOW-EARTH ORBITAL ELEVATOR // VACUUM MAG-LEV TUBE',
      'SUB-ZERO GLACIAL REACTOR // LASER ICE TUNNELS',
      'EVENT HORIZON CORE // GRAVITY WARP FINALE'
    ],
    /**
     * `look` is what the world is painted with (track/atmosphere.js): sky from `horizon` to
     * `zenith`, sun, walls, windows and two neon colours. `sun` is [height, radius, falloff of
     * the glow, dark bands], `fx` is [stars, clouds, aurora, bright rim]; heights and radii are
     * sines of angles. `fog` only tints cars and other objects of the race: keep it near `horizon`.
     */
    SECTOR_PALETTES: [
      {
        id: 'neo_tokyo',
        name: 'NEO-TOKYO TWILIGHT',
        fog: 0x35246a,
        ambient: 0x3a3168,
        sun: 0xd9ccff,
        trackLine: 0x00e5ff,
        hazard: 0xff007f,
        skyTop: 0x020510,
        skyBottom: 0x0d1b3e,
        curbColor: 0x00e5ff,
        look: {
          hazeDistance: 340, sun: [0.13, 0.155, 14, 1], fx: [0.8, 0.8, 0, 0],
          horizon: 0x4a2a86, zenith: 0x080a2a, glow: 0xe04a6a, sunTop: 0xffd27a, sunLow: 0xff2f7d,
          city: 0x10143c, ground: 0x10123a,
          windowA: 0xffa14a, windowB: 0x58d8ff, neonA: 0x00e5ff, neonB: 0xff2d9b
        },
        weather: WeatherType.CLEAR_NEON,
        wetness: 0.65,
        gripMultiplier: 1.0,
        curveIntensity: 1.0,
        elevationIntensity: 1.0,
        tunnelFrequency: 0.22,
        rampFrequency: 0.25,
        splitFrequency: 0.20,
        bossId: BossId.OMEGA_DREADNOUGHT,
        musicBpm: 128,
        bassScale: [36.71, 36.71, 73.42, 36.71, 43.65, 36.71, 49.00, 55.00],
        leadNotes: [293.66, 349.23, 440.00, 523.25, 440.00, 349.23, 587.33, 523.25]
      },
      {
        id: 'crimson_forge',
        name: 'CRIMSON FORGE',
        fog: 0x4a1c0c,
        ambient: 0x5a2c1c,
        sun: 0xffc9a0,
        trackLine: 0xff7a1a,
        hazard: 0xffdd00,
        skyTop: 0x100202,
        skyBottom: 0x3d0c0c,
        curbColor: 0xff4500,
        look: {
          hazeDistance: 290, sun: [0.1, 0.2, 7, 0], fx: [0.1, 1, 0, 0],
          horizon: 0x8c2e10, zenith: 0x160507, glow: 0xff5a12, sunTop: 0xff6a2a, sunLow: 0xffb03a,
          city: 0x24100f, ground: 0x2a0d08,
          windowA: 0xff8a2a, windowB: 0xffd98a, neonA: 0xff6a00, neonB: 0xffd000
        },
        weather: WeatherType.VOLCANIC_ASH,
        wetness: 0.15,
        gripMultiplier: 0.96,
        curveIntensity: 1.15,
        elevationIntensity: 1.35,
        tunnelFrequency: 0.30,
        rampFrequency: 0.35,
        splitFrequency: 0.25,
        bossId: BossId.CERBERUS_TRAIN,
        musicBpm: 134,
        bassScale: [41.20, 41.20, 82.41, 43.65, 49.00, 41.20, 55.00, 61.74],
        leadNotes: [329.63, 349.23, 440.00, 493.88, 523.25, 493.88, 440.00, 349.23]
      },
      {
        id: 'quantum_matrix',
        name: 'QUANTUM MATRIX',
        fog: 0x0a3f3a,
        ambient: 0x1c4a48,
        sun: 0xc4ffe6,
        trackLine: 0x1fd894,
        hazard: 0xcc00ff,
        skyTop: 0x010d0a,
        skyBottom: 0x053326,
        curbColor: 0x00ff99,
        look: {
          hazeDistance: 330, sun: [0.16, 0.12, 10, 0], fx: [0.7, 0.5, 0.5, 0],
          horizon: 0x0c5248, zenith: 0x03101c, glow: 0x1f9a6a, sunTop: 0xc8f0b8, sunLow: 0x4fd89a,
          city: 0x07202a, ground: 0x052a28,
          windowA: 0x8dffb8, windowB: 0xb98cff, neonA: 0x18d888, neonB: 0xb050ff
        },
        weather: WeatherType.MATRIX_CODE,
        wetness: 0.45,
        gripMultiplier: 1.04,
        curveIntensity: 1.3,
        elevationIntensity: 1.25,
        tunnelFrequency: 0.35,
        rampFrequency: 0.30,
        splitFrequency: 0.30,
        bossId: BossId.VALKYRIE_MECH,
        musicBpm: 138,
        bassScale: [32.70, 65.41, 38.89, 43.65, 32.70, 49.00, 58.27, 49.00],
        leadNotes: [261.63, 311.13, 392.00, 466.16, 523.25, 466.16, 392.00, 311.13]
      },
      {
        id: 'cyber_overdrive',
        name: 'CYBER OVERDRIVE',
        fog: 0x2a1668,
        ambient: 0x3c2a78,
        sun: 0xf0c8ff,
        trackLine: 0xff3fc8,
        hazard: 0x00ffff,
        skyTop: 0x0b0212,
        skyBottom: 0x330b4f,
        curbColor: 0xff00aa,
        look: {
          hazeDistance: 360, sun: [0.17, 0.2, 9, 1], fx: [1, 0.4, 0, 0],
          horizon: 0x5a2ab8, zenith: 0x0a0430, glow: 0xd040ff, sunTop: 0xff9ae0, sunLow: 0xff2aa8,
          city: 0x130c40, ground: 0x140a40,
          windowA: 0xff7ad8, windowB: 0x5ad0ff, neonA: 0xff2ab8, neonB: 0x20e0ff
        },
        weather: WeatherType.HYPER_PLASMA,
        wetness: 0.70,
        gripMultiplier: 1.0,
        curveIntensity: 1.4,
        elevationIntensity: 1.4,
        tunnelFrequency: 0.28,
        rampFrequency: 0.38,
        splitFrequency: 0.32,
        bossId: BossId.CHRONOS_CORE,
        musicBpm: 144,
        bassScale: [46.25, 46.25, 92.50, 55.00, 61.74, 46.25, 69.30, 61.74],
        leadNotes: [369.99, 440.00, 554.37, 659.25, 739.99, 659.25, 554.37, 440.00]
      },
      {
        id: 'shibuya_rainstorm',
        name: 'SHIBUYA RAINSTORM',
        fog: 0x1d3a58,
        ambient: 0x2a4666,
        sun: 0xc4dcff,
        trackLine: 0x35c8ff,
        hazard: 0xff0055,
        skyTop: 0x02060d,
        skyBottom: 0x08182b,
        curbColor: 0x38bdf8,
        look: {
          hazeDistance: 230, sun: [0.05, 0.02, 2.5, 0], fx: [0, 1, 0, 0],
          horizon: 0x33597a, zenith: 0x0a1524, glow: 0x3a3040, sunTop: 0x4a6a88, sunLow: 0x4a6a88,
          city: 0x0e1c2e, ground: 0x0c1c2e,
          windowA: 0xffc27a, windowB: 0x9ad8ff, neonA: 0xff2a5a, neonB: 0x20b8ff
        },
        weather: WeatherType.HEAVY_RAINSTORM,
        wetness: 0.95,
        gripMultiplier: 0.88,
        curveIntensity: 1.45,
        elevationIntensity: 1.1,
        tunnelFrequency: 0.25,
        rampFrequency: 0.22,
        splitFrequency: 0.28,
        bossId: BossId.VALKYRIE_MECH,
        musicBpm: 132,
        bassScale: [34.65, 34.65, 69.30, 41.20, 46.25, 34.65, 51.91, 46.25],
        leadNotes: [277.18, 329.63, 415.30, 493.88, 554.37, 493.88, 415.30, 329.63]
      },
      {
        id: 'helios_orbital',
        name: 'HELIOS ORBITAL RING',
        fog: 0x2a2036,
        ambient: 0x3e3a5a,
        sun: 0xffe2b0,
        trackLine: 0xffb52e,
        hazard: 0x00f0ff,
        skyTop: 0x010106,
        skyBottom: 0x120e2e,
        curbColor: 0xffaa00,
        look: {
          hazeDistance: 460, sun: [0.22, 0.055, 16, 0], fx: [1.6, 0.15, 0, 0],
          horizon: 0x4a3050, zenith: 0x04040f, glow: 0xffa63a, sunTop: 0xfff6da, sunLow: 0xffe09a,
          city: 0x1a1a30, ground: 0x16142a,
          windowA: 0xffd08a, windowB: 0x7ae8ff, neonA: 0xffb020, neonB: 0x20d8ff
        },
        weather: WeatherType.SOLAR_VACUUM,
        wetness: 0.30,
        gripMultiplier: 1.06,
        curveIntensity: 1.25,
        elevationIntensity: 1.65,
        tunnelFrequency: 0.42,
        rampFrequency: 0.45,
        splitFrequency: 0.35,
        bossId: BossId.OMEGA_DREADNOUGHT,
        musicBpm: 148,
        bassScale: [38.89, 77.78, 38.89, 46.25, 51.91, 58.27, 46.25, 38.89],
        leadNotes: [311.13, 369.99, 466.16, 587.33, 622.25, 587.33, 466.16, 369.99]
      },
      {
        id: 'cryo_vault',
        name: 'CRYO-VAULT TUNDRA',
        fog: 0x3a6a88,
        ambient: 0x3c6484,
        sun: 0xe4f6ff,
        trackLine: 0x7ae8ff,
        hazard: 0xff2277,
        skyTop: 0x030b14,
        skyBottom: 0x0f2942,
        curbColor: 0x99f6ff,
        look: {
          hazeDistance: 270, sun: [0.24, 0.075, 8, 0], fx: [0.7, 0.4, 1.6, 0],
          horizon: 0x5a94b4, zenith: 0x08182e, glow: 0x5a9ac0, sunTop: 0xc4d8e8, sunLow: 0x9cc4dc,
          city: 0x16304a, ground: 0x1c4058,
          windowA: 0xffc890, windowB: 0xbdf2ff, neonA: 0x40f0d8, neonB: 0xff4a90
        },
        weather: WeatherType.CRYO_BLIZZARD,
        wetness: 0.85,
        gripMultiplier: 0.82,
        curveIntensity: 1.35,
        elevationIntensity: 1.2,
        tunnelFrequency: 0.38,
        rampFrequency: 0.32,
        splitFrequency: 0.26,
        bossId: BossId.CERBERUS_TRAIN,
        musicBpm: 136,
        bassScale: [36.71, 55.00, 43.65, 65.41, 49.00, 73.42, 55.00, 43.65],
        leadNotes: [293.66, 392.00, 440.00, 587.33, 659.25, 587.33, 440.00, 392.00]
      },
      {
        id: 'omega_singularity',
        name: 'OMEGA SINGULARITY CORE',
        fog: 0x3a0a34,
        ambient: 0x482048,
        sun: 0xffc4dc,
        trackLine: 0xff2a78,
        hazard: 0x00ffff,
        skyTop: 0x050008,
        skyBottom: 0x240333,
        curbColor: 0xff0055,
        look: {
          hazeDistance: 330, sun: [0.2, 0.15, 10, 0], fx: [1.3, 0.7, 0, 1.6],
          horizon: 0x6a0f48, zenith: 0x070210, glow: 0xff2060, sunTop: 0x020004, sunLow: 0xff5a8a,
          city: 0x1c0a28, ground: 0x1c0620,
          windowA: 0xff6a8a, windowB: 0x40e8ff, neonA: 0xff1a60, neonB: 0x20f0ff
        },
        weather: WeatherType.GRAVITY_DISTORTION,
        wetness: 0.80,
        gripMultiplier: 1.02,
        curveIntensity: 1.6,
        elevationIntensity: 1.75,
        tunnelFrequency: 0.45,
        rampFrequency: 0.50,
        splitFrequency: 0.40,
        bossId: BossId.CHRONOS_CORE,
        musicBpm: 156,
        bassScale: [30.87, 61.74, 36.71, 41.20, 46.25, 61.74, 55.00, 46.25],
        leadNotes: [246.94, 293.66, 369.99, 493.88, 587.33, 659.25, 587.33, 493.88]
      }
    ]
  },

  // ============================================================================
  // 3. Scoring, Stunts, Drafting & Risk-Reward Economy (§4.3)
  // ============================================================================
  SCORING: {
    ORB_POINTS: 150,
    GRAZE_POINTS: 300,
    OVERTAKE_POINTS: 450,
    DRONE_POINTS: 500,
    BARREL_ROLL_POINTS: 1200,
    DRIFT_BOOST_POINTS: 600,
    AIRTIME_POINTS_PER_SEC: 400,
    RIVAL_TAKEDOWN_POINTS: 1500,
    PARRY_POINTS: 800,
    LAP_COMPLETE_POINTS: 5000,
    GRAZE_DISTANCE: 3.4,            // Near-miss threshold (m)
    SLIPSTREAM_DISTANCE: 32,        // Drafting pocket behind rival cars (m)
    COMBO_TIMEOUT: 4.8,             // Seconds before multiplier chain decays
    MAX_COMBO: 10.0,
    GRAND_PRIX_POINTS_TABLE: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1, 0, 0],
    GRAND_PRIX_CREDIT_REWARDS: [1200, 850, 650, 500, 400, 320, 260, 200, 160, 130, 100, 80]
  },

  // ============================================================================
  // 4. 8 Playable Cyberpunk Hypercars (§6)
  // ============================================================================
  SHIPS: [
    {
      id: 0,
      key: 'apex_v12',
      name: 'APEX V12 GT',
      className: 'CYBER HYPERCAR',
      manufacturer: 'KASAI-ORION MOTORWORKS',
      lore: 'Mid-engine quad-turbo wedge hypercar engineered for balanced cornering and high-velocity street circuits.',
      speed: 86,
      accel: 90,
      shield: 74,
      agility: 88,
      driftBonus: 1.05,
      primaryColor: 0x00e5ff,
      accentColor: 0x0055ff,
      hitboxRadius: 1.35,
      unlockCost: 0,
      defaultPrimaryWeapon: WeaponId.PLASMA_CANNONS,
      defaultSecondaryWeapon: WeaponId.SWARM_MISSILES,
      passiveName: 'SLIPSTREAM HARVESTER',
      passiveDesc: '+25% Boost & EMP charge rate while drafting behind rival cars.'
    },
    {
      id: 1,
      key: 'viper_strada',
      name: 'VIPER STRADA',
      className: 'FORMULA CYBER PROTOTYPE',
      manufacturer: 'VANTAGE AERO DIVISION',
      lore: 'Open-wheel ground-effect prototype with active downforce sidepods and razor-sharp lateral response.',
      speed: 96,
      accel: 88,
      shield: 56,
      agility: 98,
      driftBonus: 1.12,
      primaryColor: 0xff007f,
      accentColor: 0x9900ff,
      hitboxRadius: 1.2,
      unlockCost: 0,
      defaultPrimaryWeapon: WeaponId.HYPER_RAILGUN,
      defaultSecondaryWeapon: WeaponId.SWARM_MISSILES,
      passiveName: 'AERO DOWNFORCE LOCK',
      passiveDesc: '+15% cornering grip and +20% graze near-miss radius.'
    },
    {
      id: 2,
      key: 'titan_interceptor',
      name: 'TITAN INTERCEPTOR',
      className: 'ARMORED MUSCLE GT',
      manufacturer: 'DETROIT IRONCLAD SYNDICATE',
      lore: 'Supercharged V8 widebody interceptor reinforced with reactive kinetic bullbars for high-speed ramming.',
      speed: 80,
      accel: 78,
      shield: 100,
      agility: 72,
      driftBonus: 0.95,
      primaryColor: 0xff9900,
      accentColor: 0xff3300,
      hitboxRadius: 1.52,
      unlockCost: 0,
      defaultPrimaryWeapon: WeaponId.PLASMA_CANNONS,
      defaultSecondaryWeapon: WeaponId.PULSE_MINES,
      passiveName: 'KINETIC JUGGERNAUT',
      passiveDesc: 'Ramming rivals or barricades deals 2x impact damage and reduces hull damage by 30%.'
    },
    {
      id: 3,
      key: 'valkyrie_zero',
      name: 'VALKYRIE ZERO',
      className: 'ENDURANCE HYPER-PROTOTYPE',
      manufacturer: 'EUROPA QUANTUM DYNAMICS',
      lore: 'Twin-canopy endurance prototype featuring active DRS tailfins and twin venturi tunnels.',
      speed: 94,
      accel: 92,
      shield: 68,
      agility: 91,
      driftBonus: 1.08,
      primaryColor: 0x00ff88,
      accentColor: 0x0088ff,
      hitboxRadius: 1.30,
      unlockCost: 600,
      defaultPrimaryWeapon: WeaponId.HYPER_RAILGUN,
      defaultSecondaryWeapon: WeaponId.PHASE_LANCE,
      passiveName: 'DRS OVERDRIVE FIN',
      passiveDesc: 'Top speed increases by +12% while combo multiplier is above x4.0.'
    },
    {
      id: 4,
      key: 'kitsune_driftr',
      name: 'KITSUNE DRIFT-R',
      className: 'BOSOZOKU CYBER COUPE',
      manufacturer: 'NEO-SHIBUYA CUSTOMS',
      lore: 'Widebody twin-rotary street legend tuned for extreme slip angles and explosive drift-turbo chains.',
      speed: 88,
      accel: 94,
      shield: 66,
      agility: 95,
      driftBonus: 1.45,
      primaryColor: 0xff2266,
      accentColor: 0xffcc00,
      hitboxRadius: 1.32,
      unlockCost: 850,
      defaultPrimaryWeapon: WeaponId.ARC_LIGHTNING,
      defaultSecondaryWeapon: WeaponId.PULSE_MINES,
      passiveName: 'TWIN-ROTARY DRIFT CORE',
      passiveDesc: 'Drifting charges nitrous 45% faster and grants +50% Drift Release burst.'
    },
    {
      id: 5,
      key: 'spectre_phantom',
      name: 'SPECTRE PHANTOM',
      className: 'STEALTH MAG-LEV CONCEPT',
      manufacturer: 'NOCTIS BLACK-OPS',
      lore: 'Experimental faceted stealth chassis with optical phase-cloak emitters and silent ion thrusters.',
      speed: 95,
      accel: 91,
      shield: 64,
      agility: 94,
      driftBonus: 1.15,
      primaryColor: 0x9933ff,
      accentColor: 0x00ffff,
      hitboxRadius: 1.24,
      unlockCost: 1200,
      defaultPrimaryWeapon: WeaponId.ARC_LIGHTNING,
      defaultSecondaryWeapon: WeaponId.PHASE_LANCE,
      passiveName: 'OPTICAL PHASE CLOAK',
      passiveDesc: 'Post-hit and EMP invulnerability duration extended by +65%.'
    },
    {
      id: 6,
      key: 'juggernaut_6x6',
      name: 'JUGGERNAUT 6X6',
      className: 'DREADNOUGHT ASSAULT RIG',
      manufacturer: 'VANTAGE HEAVY ORDNANCE',
      lore: 'Six-wheeled armored cyber-crawler packing dual roof-mounted weapon batteries and siege shielding.',
      speed: 82,
      accel: 80,
      shield: 115,
      agility: 68,
      driftBonus: 0.90,
      primaryColor: 0xff5500,
      accentColor: 0xffdd00,
      hitboxRadius: 1.60,
      unlockCost: 1500,
      defaultPrimaryWeapon: WeaponId.PLASMA_CANNONS,
      defaultSecondaryWeapon: WeaponId.SWARM_MISSILES,
      passiveName: 'SIEGE BATTERY CAPACITOR',
      passiveDesc: '+35% weapon heat capacity and +25% bonus damage against Sector Mega-Bosses.'
    },
    {
      id: 7,
      key: 'seraphim_omega',
      name: 'SERAPHIM OMEGA',
      className: 'TIER-S ANTIMATTER HYPERCAR',
      manufacturer: 'HELIOS SINGULARITY LABS',
      lore: 'Pinnacle quantum hypercar powered by a suspended antimatter core with floating aero blades.',
      speed: 100,
      accel: 99,
      shield: 88,
      agility: 97,
      driftBonus: 1.30,
      primaryColor: 0xffffff,
      accentColor: 0x00ffff,
      hitboxRadius: 1.25,
      unlockCost: 2500,
      defaultPrimaryWeapon: WeaponId.HYPER_RAILGUN,
      defaultSecondaryWeapon: WeaponId.SWARM_MISSILES,
      passiveName: 'SINGULARITY HARMONIC',
      passiveDesc: 'Passively regenerates 2.5 Shield GW/sec and doubles Barrel Roll boost rewards.'
    }
  ],

  // ============================================================================
  // 5. Modular Garage Customizer Parts (Wings, Rims, Liveries, Neon)
  // ============================================================================
  GARAGE_PARTS: {
    AERO_WINGS: [
      { id: 'stock_gt', name: 'STOCK GT WING', statBonus: { speed: 0, agility: 0 }, cost: 0 },
      { id: 'swan_neck_drs', name: 'SWAN-NECK DRS', statBonus: { speed: 3, agility: 2 }, cost: 250 },
      { id: 'twin_fin_endurance', name: 'TWIN-FIN ENDURANCE', statBonus: { speed: 2, agility: 4 }, cost: 400 },
      { id: 'bosozoku_high', name: 'BOSOZOKU SKY-WING', statBonus: { speed: 4, agility: 3 }, cost: 550 },
      { id: 'stealth_delta', name: 'STEALTH DELTA BLADE', statBonus: { speed: 5, agility: 4 }, cost: 750 },
      { id: 'antimatter_halo', name: 'ANTIMATTER HALO', statBonus: { speed: 6, agility: 6 }, cost: 1100 }
    ],
    WHEEL_RIMS: [
      { id: 'cyber_spoke', name: 'TWIN CYBER SPOKE', spokes: 4, glowRing: 0.7, cost: 0 },
      { id: 'turbo_fan', name: 'AERO TURBOFAN DISC', spokes: 8, glowRing: 0.85, cost: 200 },
      { id: 'deep_dish_hex', name: 'DEEP-DISH HEX MESH', spokes: 6, glowRing: 0.78, cost: 350 },
      { id: 'formula_carbon', name: 'FORMULA CENTER-LOCK', spokes: 5, glowRing: 0.9, cost: 500 },
      { id: 'plasma_orbital', name: 'HUB-LESS PLASMA RIM', spokes: 3, glowRing: 0.96, cost: 800 }
    ],
    LIVERIES: [
      { id: 'factory', name: 'FACTORY SPEC', primaryOverride: null, stripeColor: 0xffffff, cost: 0 },
      { id: 'carbon_stealth', name: 'MATTE CARBON STEALTH', primaryOverride: 0x111827, stripeColor: 0x00ffff, cost: 200 },
      { id: 'helios_redline', name: 'HELIOS REDLINE', primaryOverride: 0x990022, stripeColor: 0xff0044, cost: 300 },
      { id: 'shibuya_neon', name: 'SHIBUYA ELECTRIC', primaryOverride: 0x0044ff, stripeColor: 0xff00cc, cost: 400 },
      { id: 'quantum_gold', name: 'VALKYRIE GOLD LEAF', primaryOverride: 0xd97706, stripeColor: 0xfef08a, cost: 600 },
      { id: 'matrix_code', name: 'ZERO-DAY EMERALD', primaryOverride: 0x064e3b, stripeColor: 0x00ff88, cost: 750 },
      { id: 'void_prism', name: 'ULTRAVIOLET PRISM', primaryOverride: 0x4c1d95, stripeColor: 0x00ffff, cost: 900 },
      { id: 'omega_chrome', name: 'LIQUID CHROME 2099', primaryOverride: 0xe2e8f0, stripeColor: 0xff007f, cost: 1200 }
    ],
    NEON_COLORS: [
      { hex: '#00ffff', name: 'Cyan Neon' },
      { hex: '#ff007f', name: 'Magenta Pulse' },
      { hex: '#ff9900', name: 'Solar Amber' },
      { hex: '#00ff66', name: 'Quantum Emerald' },
      { hex: '#9933ff', name: 'Void Violet' },
      { hex: '#ff2222', name: 'Crimson Laser' },
      { hex: '#38bdf8', name: 'Cryo Ice' },
      { hex: '#facc15', name: 'Volt Gold' }
    ]
  },

  // ============================================================================
  // 6. Tactical Weapons & Ordnance Registry
  // ============================================================================
  WEAPONS: {
    [WeaponId.PLASMA_CANNONS]: {
      id: WeaponId.PLASMA_CANNONS,
      slot: 'primary',
      name: 'PLASMA CANNONS',
      desc: 'Rapid-fire superheated plasma bolts. Scales from Single -> Twin -> Triple Spread.',
      cooldown: 0.14,
      heatPerShot: 9,
      damage: 1.0,
      projectileSpeed: 195,
      color: 0x00ffff
    },
    [WeaponId.HYPER_RAILGUN]: {
      id: WeaponId.HYPER_RAILGUN,
      slot: 'primary',
      name: 'HYPER-RAILGUN',
      desc: 'High-velocity electromagnetic slug that pierces multiple targets in a lane.',
      cooldown: 0.36,
      heatPerShot: 24,
      damage: 2.8,
      projectileSpeed: 320,
      piercing: true,
      color: 0xff007f
    },
    [WeaponId.ARC_LIGHTNING]: {
      id: WeaponId.ARC_LIGHTNING,
      slot: 'primary',
      name: 'TESLA ARC EMITTER',
      desc: 'Short-to-mid range electrical discharge that chains between nearby drones and rivals.',
      cooldown: 0.24,
      heatPerShot: 16,
      damage: 1.7,
      projectileSpeed: 230,
      range: 170, // m along the road; from a boosting car that is just enough for a boss
      chainRadius: 12.0,
      color: 0x9933ff
    },
    [WeaponId.SWARM_MISSILES]: {
      id: WeaponId.SWARM_MISSILES,
      slot: 'secondary',
      name: 'SWARM MICRO-MISSILES',
      desc: 'Launches homing micro-missiles that curve along the track spline toward locked targets.',
      cooldown: 1.1,
      ammoCost: 1,
      maxAmmo: 6,
      damage: 3.5,
      projectileSpeed: 145,
      homingTurnRate: 4.8,
      color: 0xff9900
    },
    [WeaponId.PULSE_MINES]: {
      id: WeaponId.PULSE_MINES,
      slot: 'secondary',
      name: 'KINETIC PULSE MINES',
      desc: 'Deploys magnetic proximity mines on the road behind you to wreck tailgating rivals.',
      cooldown: 0.9,
      ammoCost: 1,
      maxAmmo: 6,
      damage: 4.0,
      blastRadius: 6.5,
      color: 0xff0044
    },
    [WeaponId.PHASE_LANCE]: {
      id: WeaponId.PHASE_LANCE,
      slot: 'secondary',
      name: 'QUANTUM PHASE LANCE',
      desc: 'Fires a concentrated antimatter beam down your entire lane, vaporizing obstacles.',
      cooldown: 1.5,
      ammoCost: 2,
      maxAmmo: 6,
      damage: 6.0,
      range: 140,
      color: 0x00ff88
    }
  },

  // ============================================================================
  // 7. 11 Named Grand Prix AI Rivals (With Personalities & Radio Quotes)
  // ============================================================================
  AI_RIVALS: [
    {
      id: 'ai_01',
      name: 'KAELEN "ZERO" VANCE',
      callsign: 'ZERO-01',
      team: 'HELIOS FACTORY RACING',
      shipIndex: 7,
      color: 0xff0055,
      skill: 0.96,
      aggression: 0.85,
      draftPreference: 0.90,
      hazardAvoidance: 0.95,
      quotes: [
        'Helios telemetry says you are 0.4 seconds too slow, rookie.',
        'Watch my antimatter wake—that is as close as you get to P1.'
      ]
    },
    {
      id: 'ai_02',
      name: 'NYX VALENTINE',
      callsign: 'NYX-V',
      team: 'NOCTIS PHANTOMS',
      shipIndex: 5,
      color: 0x9933ff,
      skill: 0.93,
      aggression: 0.78,
      draftPreference: 0.88,
      hazardAvoidance: 0.92,
      quotes: [
        'Optical cloak engaged. Blink and I am already two corners ahead.',
        'Nice slipstream—thanks for the tow!'
      ]
    },
    {
      id: 'ai_03',
      name: 'SORA TAKAHASHI',
      callsign: 'KITSUNE-9',
      team: 'SHIBUYA APEX CLUB',
      shipIndex: 4,
      color: 0x00ffff,
      skill: 0.91,
      aggression: 0.65,
      draftPreference: 0.94,
      hazardAvoidance: 0.90,
      quotes: [
        'Four-wheel drift through the neon hairpin—catch this angle!',
        'Keep the combo alive or eat my rotary exhaust!'
      ]
    },
    {
      id: 'ai_04',
      name: 'VIKTOR "IRONCLAD" VOLKOV',
      callsign: 'TITAN-X',
      team: 'VANTAGE ENFORCERS',
      shipIndex: 6,
      color: 0xff6600,
      skill: 0.88,
      aggression: 0.98,
      draftPreference: 0.60,
      hazardAvoidance: 0.75,
      quotes: [
        'Brakes are for cowards! My bullbar clears the lane!',
        'Try squeezing past my 6x6 in the tunnel, I dare you!'
      ]
    },
    {
      id: 'ai_05',
      name: 'ELENA ROSTOVA',
      callsign: 'VALKYRIE-7',
      team: 'EUROPA QUANTUM GP',
      shipIndex: 3,
      color: 0x00ff88,
      skill: 0.89,
      aggression: 0.70,
      draftPreference: 0.86,
      hazardAvoidance: 0.91,
      quotes: [
        'Active DRS deployed. Hitting 410 km/h on the skyway split.',
        'Clean racing line, zero wasted energy.'
      ]
    },
    {
      id: 'ai_06',
      name: 'DANTE MORETTI',
      callsign: 'STRADA-1',
      team: 'SCUDERIA CYBERNETICA',
      shipIndex: 1,
      color: 0xff007f,
      skill: 0.86,
      aggression: 0.82,
      draftPreference: 0.85,
      hazardAvoidance: 0.86,
      quotes: [
        'Open wheels, zero fear! Make room on the inside curb!',
        'You felt that near-miss vortex, right?'
      ]
    },
    {
      id: 'ai_07',
      name: 'JAXON "VOLT" MERCER',
      callsign: 'VOLT-88',
      team: 'DETROIT OVERDRIVE',
      shipIndex: 2,
      color: 0xfacc15,
      skill: 0.83,
      aggression: 0.90,
      draftPreference: 0.72,
      hazardAvoidance: 0.80,
      quotes: [
        'Supercharger screaming at 12,000 RPM—coming through!',
        'Trading paint is part of the contract!'
      ]
    },
    {
      id: 'ai_08',
      name: 'ARIA CHEN',
      callsign: 'NEXUS-4',
      team: 'QILIN TELEMETRY',
      shipIndex: 0,
      color: 0x38bdf8,
      skill: 0.81,
      aggression: 0.62,
      draftPreference: 0.89,
      hazardAvoidance: 0.88,
      quotes: [
        'Calculating optimal jump trajectory over the magma gap.',
        'Shield matrix holding at 98%—steady pace.'
      ]
    },
    {
      id: 'ai_09',
      name: 'REX "SHRAPNEL" KANE',
      callsign: 'HAZARD-6',
      team: 'CRIMSON SYNDICATE',
      shipIndex: 2,
      color: 0xef4444,
      skill: 0.78,
      aggression: 0.94,
      draftPreference: 0.65,
      hazardAvoidance: 0.72,
      quotes: [
        'Left a little proximity mine souvenir in the center lane!',
        'If I cannot win the sector, nobody finishes clean!'
      ]
    },
    {
      id: 'ai_10',
      name: 'LYRA VEX',
      callsign: 'PULSAR-3',
      team: 'ORBITAL DYNAMICS',
      shipIndex: 3,
      color: 0xa855f7,
      skill: 0.75,
      aggression: 0.68,
      draftPreference: 0.80,
      hazardAvoidance: 0.84,
      quotes: [
        'Taking the upper skyway split—catch me if you can!',
        'Boost capacitors fully charged!'
      ]
    },
    {
      id: 'ai_11',
      name: 'ECHO-9 ANDROID',
      callsign: 'SYNTH-09',
      team: 'ARGENT AUTONOMOUS',
      shipIndex: 1,
      color: 0x10b981,
      skill: 0.72,
      aggression: 0.55,
      draftPreference: 0.82,
      hazardAvoidance: 0.85,
      quotes: [
        'AUTONOMOUS PILOT NODE 09 // TARGET LOCK ACQUIRED.',
        'PROBABILITY OF OVERTAKE: 87.4 PERCENT.'
      ]
    }
  ],

  // ============================================================================
  // 8. 4 Capital Mega-Boss Specifications (§4.3 & §6)
  // ============================================================================
  BOSSES: {
    [BossId.OMEGA_DREADNOUGHT]: {
      id: BossId.OMEGA_DREADNOUGHT,
      name: 'OMEGA-7 CYBER DREADNOUGHT',
      subtitle: 'AERIAL COMMAND FLAGSHIP // DUAL SHIELD PYLONS',
      phase1Text: 'PHASE 1 // DUAL SHIELD GENERATORS',
      phase2Text: 'PHASE 2 // REACTOR ANNIHILATION BEAM',
      genHealth: 16,
      coreHealth: 42,
      targetZDistance: 78,
      hoverHeight: 4.6,
      swayAmplitude: 8.5,
      scoreBonus: 12000,
      creditsBonus: 200,
      primaryColor: 0x00ffff,
      coreColor: 0xff0055
    },
    [BossId.VALKYRIE_MECH]: {
      id: BossId.VALKYRIE_MECH,
      name: 'VALKYRIE-X INTERCEPTOR MECH',
      subtitle: 'HIGH-MOBILITY HOVER STRIKER // THERMAL BLADE DASH',
      phase1Text: 'PHASE 1 // TWIN MISSILE WING PODS',
      phase2Text: 'PHASE 2 // OVERDRIVE BLADE SLASH & LASER BARRAGE',
      genHealth: 18,
      coreHealth: 46,
      targetZDistance: 68,
      hoverHeight: 3.8,
      swayAmplitude: 10.5,
      scoreBonus: 15000,
      creditsBonus: 250,
      primaryColor: 0x00ff88,
      coreColor: 0xff9900
    },
    [BossId.CERBERUS_TRAIN]: {
      id: BossId.CERBERUS_TRAIN,
      name: 'CERBERUS MAG-LEV WAR TRAIN',
      subtitle: 'ARMORED ARTILLERY CONVOY // MINE & TURRET CARRIAGES',
      phase1Text: 'PHASE 1 // PORT & STARBOARD TURRET BATTERIES',
      phase2Text: 'PHASE 2 // LOCOMOTIVE FUSION FURNACE CANNON',
      genHealth: 20,
      coreHealth: 52,
      targetZDistance: 74,
      hoverHeight: 3.2,
      swayAmplitude: 7.0,
      scoreBonus: 18000,
      creditsBonus: 300,
      primaryColor: 0xff6600,
      coreColor: 0xffdd00
    },
    [BossId.CHRONOS_CORE]: {
      id: BossId.CHRONOS_CORE,
      name: 'CHRONOS SINGULARITY CORE',
      subtitle: 'QUANTUM GRAVITY ANOMALY // TESSERACT LASER CAGE',
      phase1Text: 'PHASE 1 // HARMONIC CONTAINMENT RINGS',
      phase2Text: 'PHASE 2 // EVENT HORIZON GRAVITY COLLAPSE',
      genHealth: 22,
      coreHealth: 60,
      targetZDistance: 80,
      hoverHeight: 5.2,
      swayAmplitude: 9.5,
      scoreBonus: 25000,
      creditsBonus: 450,
      primaryColor: 0xff00cc,
      coreColor: 0x00ffff
    }
  },

  // ============================================================================
  // 9. Grand Prix Championship Cups
  // ============================================================================
  CHAMPIONSHIP_CUPS: [
    {
      id: 'neon_cup',
      name: 'NEON HORIZON CUP',
      difficulty: 1.0,
      circuits: [0, 4, 1], // Neo-Tokyo, Shibuya Rainstorm, Crimson Forge
      trophyReward: 1500,
      desc: 'Street-level cyber circuits through Neo-Tokyo rain and volcanic viaducts.'
    },
    {
      id: 'override_cup',
      name: 'QUANTUM OVERRIDE CUP',
      difficulty: 1.35,
      circuits: [2, 6, 3], // Quantum Matrix, Cryo-Vault, Cyber Overdrive
      trophyReward: 2500,
      desc: 'High-speed zero-G corkscrews, glacial ice tunnels, and ultraviolet skyways.'
    },
    {
      id: 'singularity_cup',
      name: 'OMEGA SINGULARITY CUP',
      difficulty: 1.75,
      circuits: [5, 3, 7], // Helios Orbital, Cyber Overdrive, Omega Singularity
      trophyReward: 4500,
      desc: 'Ultimate orbital mag-lev championship culminating at the Singularity Core.'
    }
  ],

  // ============================================================================
  // 10. Mid-Run Cyber-Augment Perks (Endless Overdrive Roguelike Drafts)
  // ============================================================================
  CYBER_AUGMENTS: [
    {
      id: 'aug_vampiric_graze',
      name: 'NANO-SIPHON SHIELDING',
      icon: '🛡️',
      desc: 'Near-miss grazes restore +6 GW of Shield Integrity.',
      rarity: 'EPIC'
    },
    {
      id: 'aug_cryo_heatsink',
      name: 'LIQUID NITROGEN HEATSINK',
      icon: '❄️',
      desc: 'Primary weapon heat generation reduced by 40%.',
      rarity: 'RARE'
    },
    {
      id: 'aug_afterburner_jets',
      name: 'PLASMA AFTERBURNER JETS',
      icon: '🔥',
      desc: 'Increases top Boost Speed by +12% and extends airtime lift.',
      rarity: 'EPIC'
    },
    {
      id: 'aug_emp_overcharge',
      name: 'TESLA CAPACITOR COIL',
      icon: '⚡',
      desc: 'EMP Nova charges 35% faster and deals +50% boss damage.',
      rarity: 'LEGENDARY'
    },
    {
      id: 'aug_combo_lock',
      name: 'NEURAL COMBO STABILIZER',
      icon: '🧠',
      desc: 'Combo timer decays 40% slower and minimum combo floor becomes x2.0.',
      rarity: 'RARE'
    },
    {
      id: 'aug_munitions_fab',
      name: 'NANO-MUNITIONS FABRICATOR',
      icon: '🚀',
      desc: 'Automatically fabricates +1 Secondary Ordnance ammo every 12 seconds.',
      rarity: 'EPIC'
    },
    {
      id: 'aug_kinetic_plating',
      name: 'REACTIVE TITANIUM PLATING',
      icon: '🦾',
      desc: 'Reduces all collision and laser damage by 25% and increases max shield by +30 GW.',
      rarity: 'RARE'
    },
    {
      id: 'aug_quantum_harvester',
      name: 'SINGULARITY ORB HARVESTER',
      icon: '🧲',
      desc: 'Doubles Quantum Magnet tractor radius and increases Orb score by +50%.',
      rarity: 'LEGENDARY'
    }
  ],

  // ============================================================================
  // 11. Object Pooling Budgets (§1.2)
  // ============================================================================
  POOLS: {
    OBSTACLES: 48,
    COLLECTIBLES: 60,
    LASER_BULLETS: 80,
    SECONDARY_PROJECTILES: 24,
    RIVAL_CARS: 11,
    PARTICLES_THRUST: 160,
    PARTICLES_WARP: 280,
    PARTICLES_EXPLOSION: 220,
    PARTICLES_WEATHER: 450,
    PARTICLES_SPARKS: 120
  },

  // ============================================================================
  // 12. Multi-Mode Camera Rig Settings (§3.3)
  // ============================================================================
  CAMERA: {
    BASE_FOV: 66,
    MAX_BOOST_FOV: 86,
    CHASE_OFFSET_Y: 2.75,
    CHASE_OFFSET_Z: 6.6,
    FAR_OFFSET_Y: 4.1,
    FAR_OFFSET_Z: 9.4,
    COCKPIT_OFFSET_Y: 0.62,
    COCKPIT_OFFSET_Z: -0.18,
    HOOD_OFFSET_Y: 0.72,
    HOOD_OFFSET_Z: -1.15,
    LOOK_AHEAD_Z: -18,
    DAMPING_LAMBDA: 13.5,
    MAX_BANK_ANGLE: 0.26
  },

  // ============================================================================
  // 13. Audio Mix Bus (§5.1)
  // ============================================================================
  AUDIO: {
    MASTER_GAIN: 0.85,
    MUSIC_GAIN: 0.55,
    SFX_GAIN: 0.8,
    VOICE_GAIN: 0.85,
    BASE_BPM: 128,
    MAX_BPM: 168
  },

  // ============================================================================
  // 14. Tech Lab Upgrades (5 Tiers per System)
  // ============================================================================
  UPGRADES: {
    cannons: {
      name: 'WEAPON MATRIX',
      desc: 'Upgrades primary blaster spread, fire rate, and thermal cooling efficiency',
      maxLevel: 5,
      costs: [0, 350, 750, 1300, 2100]
    },
    shields: {
      name: 'SHIELD OVERCHARGE',
      desc: 'Expands hull energy buffer (+25 GW per tier) and passive impact absorption',
      maxLevel: 5,
      costs: [0, 300, 700, 1200, 1900],
      shieldCaps: [100, 125, 150, 180, 220]
    },
    magnet: {
      name: 'QUANTUM MAGNET',
      desc: 'Tractor beam pulls energy orbs and repair cells directly into your lane',
      maxLevel: 5,
      costs: [0, 250, 600, 1100, 1750],
      radii: [0, 6, 11, 16, 22, 28]
    },
    overdrive: {
      name: 'OVERDRIVE COOLER',
      desc: 'Nitrous boost consumes less energy, recharges faster, and increases peak velocity',
      maxLevel: 5,
      costs: [0, 400, 850, 1450, 2300]
    }
  },

  // ============================================================================
  // 15. 24 Pilot Medals & Bounties (§6)
  // ============================================================================
  ACHIEVEMENTS: [
    { id: 'first_blood', title: 'DRONE HUNTER', desc: 'Destroy 10 rogue cyber drones in a single run', icon: '🎯', reward: 200 },
    { id: 'graze_master', title: 'PHANTOM GRAZER', desc: 'Execute 8 near-miss grazes in a single run', icon: '⚡', reward: 250 },
    { id: 'combo_king', title: 'MAX OVERCHAIN', desc: 'Reach the maximum x10.0 Chain Multiplier', icon: '🔥', reward: 300 },
    { id: 'mach_demon', title: 'HYPERVELOCITY', desc: 'Break 380 KM/H in Mach 3 Overdrive', icon: '🚀', reward: 250 },
    { id: 'boss_slayer', title: 'DREADNOUGHT SLAYER', desc: 'Annihilate a Sector Mega-Boss', icon: '👾', reward: 500 },
    { id: 'sector_veteran', title: 'DEEP MATRIX ODYSSEY', desc: 'Survive into Sector 03 or beyond', icon: '🌌', reward: 400 },
    { id: 'sky_acrobat', title: 'BARREL ROLL ACE', desc: 'Execute 3 mid-air Barrel Rolls off launch ramps in a single run', icon: '🌀', reward: 350 },
    { id: 'drift_shogun', title: 'SHIBUYA DRIFT KING', desc: 'Unleash 5 full Drift-Turbo bursts in a single race', icon: '💨', reward: 300 },
    { id: 'gp_podium', title: 'GRAND PRIX PODIUM', desc: 'Finish in the Top 3 in a 12-Car Grand Prix race', icon: '🏆', reward: 450 },
    { id: 'gp_champion', title: 'APEX GRAND PRIX VICTOR', desc: 'Win 1st Place in a 12-Car Grand Prix race', icon: '👑', reward: 800 },
    { id: 'slipstream_pro', title: 'SLIPSTREAM SHADOW', desc: 'Draft behind rival hypercars for 15 cumulative seconds', icon: '🏎️', reward: 300 },
    { id: 'railgun_sniper', title: 'RAILGUN PIERCE', desc: 'Destroy 25 targets using the Hyper-Railgun or Phase Lance', icon: '🔦', reward: 350 },
    { id: 'mine_tactician', title: 'PROXIMITY TRAPPER', desc: 'Hit 3 tailgating rivals or drones with Kinetic Pulse Mines', icon: '💣', reward: 350 },
    { id: 'emp_cataclysm', title: 'EMP CATACLYSM', desc: 'Vaporize 6+ targets with a single EMP Nova Shockwave', icon: '🌐', reward: 400 },
    { id: 'valkyrie_hunter', title: 'VALKYRIE TAKEDOWN', desc: 'Defeat the Valkyrie-X Interceptor Mech', icon: '⚔️', reward: 600 },
    { id: 'train_breaker', title: 'DERAILER', desc: 'Destroy the Cerberus Mag-Lev War Train', icon: '🚆', reward: 650 },
    { id: 'chronos_breaker', title: 'SINGULARITY CONQUEROR', desc: 'Shatter the Chronos Singularity Core', icon: '🕳️', reward: 900 },
    { id: 'ghost_racer', title: 'TIME TRIAL SPECIALIST', desc: 'Record a clean Time Trial ghost lap on any circuit', icon: '⏱️', reward: 350 },
    { id: 'collector_fleet', title: 'HYPERCAR COLLECTOR', desc: 'Unlock 4 or more Cyberpunk Hypercars in the Garage', icon: '🔑', reward: 500 },
    { id: 'max_tech', title: 'CHIEF ENGINEER', desc: 'Reach Level 5 in any Tech Lab upgrade tree', icon: '🛠️', reward: 600 },
    { id: 'untouchable_lap', title: 'FLAWLESS CIRCUIT', desc: 'Complete a full Grand Prix or Time Trial lap without taking shield damage', icon: '💎', reward: 550 },
    { id: 'skyway_navigator', title: 'SKYWAY EXPLORER', desc: 'Take the upper Split-Route Skyway 5 times', icon: '🛣️', reward: 300 },
    { id: 'cockpit_pilot', title: 'FIRST-PERSON ACE', desc: 'Drive 2.0 KM in 3D Cockpit Camera view', icon: '🥽', reward: 350 },
    { id: 'legend_2099', title: 'CYBERDRIVE 2099 LEGEND', desc: 'Score over 200,000 points in a single mission', icon: '🌟', reward: 1000 }
  ]
};
