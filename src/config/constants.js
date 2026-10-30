/**
 * CYBERDRIVE 2099 - Central Configuration & Tunable Constants
 * GEMINI.md §2 Standard: All tunable parameters organized in one place.
 */

export const CONFIG = {
  VERSION: '1.0.0',

  // Physics & Fixed Timestep (§4.1)
  PHYSICS: {
    STEP: 1 / 60,            // 60 Hz fixed physics simulation
    MAX_SUB_STEPS: 5,        // Spiral-of-death guard
    BASE_SPEED: 48,          // Initial cruising speed (units/sec)
    MAX_SPEED: 135,          // Top overdrive speed
    BOOST_SPEED: 110,        // Boost multiplier speed
    BOOST_ACCEL: 75,         // Acceleration during boost
    BRAKE_DECEL: 45,         // Deceleration during air brakes
    STEER_SPEED: 26,         // Lateral strafing speed
    MAX_LANE_X: 14,          // Track width boundaries (-14 to +14)
    TRACK_SEGMENT_LENGTH: 50,// Length of each procedural road chunk
    VISIBLE_SEGMENTS: 12,    // Chunks rendered ahead
  },

  // Progression & 30-Minute Arc (§4.3)
  PROGRESSION: {
    SECTOR_DURATION: 180,    // 3 minutes (180s) per sector phase
    MAX_SECTORS: 4,
    SECTOR_NAMES: [
      'NEO-TOKYO TWILIGHT',
      'CRIMSON FORGE',
      'QUANTUM MATRIX',
      'CYBER OVERDRIVE'
    ],
    // Palette definitions for smooth biome transitions
    SECTOR_PALETTES: [
      {
        fog: 0x050814,
        ambient: 0x111c38,
        sun: 0x00ffff,
        trackLine: 0x00ffff,
        hazard: 0xff007f,
        skyTop: 0x020510,
        skyBottom: 0x0d1b3e
      },
      {
        fog: 0x150505,
        ambient: 0x331010,
        sun: 0xff3b00,
        trackLine: 0xff6600,
        hazard: 0xffdd00,
        skyTop: 0x100202,
        skyBottom: 0x3d0c0c
      },
      {
        fog: 0x021510,
        ambient: 0x082b20,
        sun: 0x00ff88,
        trackLine: 0x00ffcc,
        hazard: 0xcc00ff,
        skyTop: 0x010d0a,
        skyBottom: 0x053326
      },
      {
        fog: 0x140520,
        ambient: 0x2d0b45,
        sun: 0xff00cc,
        trackLine: 0xff33cc,
        hazard: 0x00ffff,
        skyTop: 0x0b0212,
        skyBottom: 0x330b4f
      }
    ]
  },

  // Scoring & Combo System (§4.3)
  SCORING: {
    ORB_POINTS: 150,
    GRAZE_POINTS: 300,
    DRONE_POINTS: 500,
    GRAZE_DISTANCE: 3.2,     // Distance threshold to trigger near-miss graze
    COMBO_TIMEOUT: 4.5,      // Seconds before combo chain resets
    MAX_COMBO: 10,
  },

  // Playable Hero Vessels (§6)
  SHIPS: [
    {
      id: 0,
      name: 'APEX PHOENIX',
      className: 'INTERCEPTOR CLASS',
      speed: 85,
      accel: 90,
      shield: 70,
      agility: 88,
      primaryColor: 0x00e5ff,
      accentColor: 0x0055ff,
      hitboxRadius: 1.4,
    },
    {
      id: 1,
      name: 'VIPER GHOST',
      className: 'STEALTH RECON',
      speed: 98,
      accel: 82,
      shield: 50,
      agility: 95,
      primaryColor: 0xff007f,
      accentColor: 0x9900ff,
      hitboxRadius: 1.2,
    },
    {
      id: 2,
      name: 'TITAN HEAVY',
      className: 'DREADNOUGHT VANGUARD',
      speed: 72,
      accel: 70,
      shield: 100,
      agility: 68,
      primaryColor: 0xff9900,
      accentColor: 0xff3300,
      hitboxRadius: 1.7,
    }
  ],

  // Object Pooling Budgets (§1.2)
  POOLS: {
    OBSTACLES: 40,
    COLLECTIBLES: 50,
    LASER_BULLETS: 60,
    PARTICLES_THRUST: 120,
    PARTICLES_WARP: 250,
    PARTICLES_EXPLOSION: 180,
  },

  // Camera Settings (§3.3)
  CAMERA: {
    BASE_FOV: 66,
    MAX_BOOST_FOV: 84,
    CHASE_OFFSET_Y: 3.6,
    CHASE_OFFSET_Z: 7.2,
    LOOK_AHEAD_Z: -16,
    DAMPING_LAMBDA: 12.0,    // Frame-rate independent exponential factor
    MAX_BANK_ANGLE: 0.32,    // Ship & camera roll on turn
  },

  // Audio Mix Bus (§5.1)
  AUDIO: {
    MASTER_GAIN: 0.85,
    MUSIC_GAIN: 0.75,
    SFX_GAIN: 0.90,
    BASE_BPM: 128,
    MAX_BPM: 164,
  },

  // Tech Lab Upgrades (§4.3 Progression Economy)
  UPGRADES: {
    cannons: {
      name: 'PLASMA CANNONS',
      desc: 'Lvl 1: Standard / Lvl 2: Twin Bolts / Lvl 3: Triple Pulse Spread',
      maxLevel: 3,
      costs: [0, 400, 1000],
    },
    shields: {
      name: 'SHIELD OVERCHARGE',
      desc: 'Increases hull energy buffer (+25 GW per tier)',
      maxLevel: 3,
      costs: [0, 350, 850],
      shieldCaps: [100, 125, 150],
    },
    magnet: {
      name: 'QUANTUM MAGNET',
      desc: 'Tractor beam pulls energy orbs directly into your path',
      maxLevel: 3,
      costs: [0, 300, 750],
      radii: [0, 7, 14],
    },
    overdrive: {
      name: 'OVERDRIVE COOLER',
      desc: 'Boost consumes 25% less energy and recharges 40% faster',
      maxLevel: 3,
      costs: [0, 450, 950],
    }
  },

  // Pilot Achievements & Bounties (§6)
  ACHIEVEMENTS: [
    {
      id: 'first_blood',
      title: 'DRONE HUNTER',
      desc: 'Destroy 10 rogue cyber drones in a single flight',
      icon: '🎯',
      reward: 200
    },
    {
      id: 'graze_master',
      title: 'PHANTOM GRAZER',
      desc: 'Execute 8 near-miss grazes in a single flight',
      icon: '⚡',
      reward: 250
    },
    {
      id: 'combo_king',
      title: 'MAX OVERCHAIN',
      desc: 'Reach the maximum x10.0 Chain Multiplier',
      icon: '🔥',
      reward: 300
    },
    {
      id: 'mach_demon',
      title: 'HYPERVELOCITY',
      desc: 'Break 380 KM/H in Mach 3 Overdrive',
      icon: '🚀',
      reward: 250
    },
    {
      id: 'boss_slayer',
      title: 'DREADNOUGHT SLAYER',
      desc: 'Annihilate the Omega-7 Cyber Dreadnought',
      icon: '👾',
      reward: 500
    },
    {
      id: 'sector_veteran',
      title: 'DEEP MATRIX ODYSSEY',
      desc: 'Survive into Sector 03 (Quantum Matrix) or beyond',
      icon: '🌌',
      reward: 400
    }
  ]
};
