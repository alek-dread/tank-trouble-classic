// SPDX-License-Identifier: GPL-3.0-or-later
// Gameplay tuning constants and palettes.
//
// The original Flash binary was not available for frame-by-frame measurement.
// Values follow community documentation where it exists (5-bullet cap, Laser
// sight, classic weapon roster, Laika laser-only rule) and are otherwise tuned
// by feel. The "(documented)" tag marks those values.

import type {
  GameSettings,
  KeyBinding,
  SpecialWeaponType,
  TankColorId,
  TankPalette,
} from './types';

export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DT = 0.05;

// Maze geometry (logical coordinate units)
export const CELL_SIZE = 84;
export const WALL_THICKNESS = 7;

// Tank dimensions and movement (corridor fits roughly two tanks side by side)
export const TANK_LENGTH = 34; // along facing axis
export const TANK_WIDTH = 26; // perpendicular to facing axis
export const TANK_BARREL_LENGTH = 23; // from tank center to muzzle tip
export const TANK_BARREL_WIDTH = 6;
export const TANK_TURRET_RADIUS = 8.5;

export const TANK_FORWARD_SPEED = 148; // logical px/sec
export const TANK_REVERSE_SPEED = 102; // logical px/sec
export const TANK_TURN_SPEED = 3.55; // rad/sec

// Standard cannon & bullets
export const MAX_STANDARD_BULLETS = 5; // (documented)
export const STANDARD_BULLET_SPEED = 295;
export const STANDARD_BULLET_RADIUS = 3.6;
export const STANDARD_BULLET_LIFETIME = 10.0; // seconds (documented ~10 s)
export const STANDARD_FIRE_COOLDOWN = 0.14;

// Special weapons (timings and counts tuned by feel)
export const LASER_PREVIEW_LENGTH = 460;
export const LASER_BEAM_LENGTH = 1150;
export const LASER_MAX_BOUNCES = 14;
export const LASER_FREEZE_TIME = 0.16;
export const LASER_EFFECT_DURATION = 0.34;

export const GATLING_CHARGE_TIME = 0.85;
export const GATLING_SHOT_COUNT = 22;
export const GATLING_SHOT_INTERVAL = 0.05;
export const GATLING_BULLET_SPEED = 355;
export const GATLING_BULLET_RADIUS = 2.4;
export const GATLING_BULLET_LIFETIME = 4.6;
export const GATLING_SPREAD_RAD = 0.19;

export const FRAG_BOMB_SPEED = 215;
export const FRAG_BOMB_RADIUS = 6.5;
export const FRAG_BOMB_FUSE = 4.2;
export const FRAG_SHRAPNEL_COUNT = 20;
export const FRAG_SHRAPNEL_SPEED = 345;
export const FRAG_SHRAPNEL_RADIUS = 2.5;
export const FRAG_SHRAPNEL_LIFETIME = 2.1;

export const RC_MISSILE_SPEED = 225;
export const RC_MISSILE_TURN_SPEED = 4.5;
export const RC_MISSILE_LIFETIME = 8.5;
export const RC_MISSILE_RADIUS = 5.0;

export const HOMING_MISSILE_SPEED = 205;
export const HOMING_MISSILE_ARMED_SPEED = 224;
export const HOMING_MISSILE_TURN_SPEED = 6.8;
export const HOMING_MISSILE_ARM_TIME = 1.8;
export const HOMING_MISSILE_LIFETIME = 11.0;
export const HOMING_MISSILE_RADIUS = 5.0;

export const DEATH_RAY_CHARGE_TIME = 0.48;
export const DEATH_RAY_EFFECT_DURATION = 0.42;
export const DEATH_RAY_BEAM_WIDTH = 13;

export const BOOBY_TRAP_AMMO = 3;
export const BOOBY_TRAP_ARM_TIME = 1.05;
export const BOOBY_TRAP_TRIGGER_RADIUS = 20;
export const BOOBY_TRAP_TRIGGER_DELAY = 0.24;
export const BOOBY_TRAP_SHRAPNEL_COUNT = 14;
export const BOOBY_TRAP_SHRAPNEL_SPEED = 335;
export const BOOBY_TRAP_SHRAPNEL_LIFETIME = 1.8;

export const SHOTGUN_PELLET_COUNT = 7;
export const SHOTGUN_SPREAD_RAD = 0.44;
export const SHOTGUN_PELLET_SPEED = 325;
export const SHOTGUN_PELLET_RADIUS = 2.7;
export const SHOTGUN_PELLET_LIFETIME = 3.2;

// Crate spawning
export const CRATE_SIZE = 28;
export const CRATE_PICKUP_RADIUS = 22;
export const CRATE_MAX_ACTIVE = 3;
export const CRATE_INITIAL_SPAWN_MIN = 3.2;
export const CRATE_INITIAL_SPAWN_MAX = 5.2;
export const CRATE_SPAWN_MIN = 6.0;
export const CRATE_SPAWN_MAX = 9.5;

// Round flow
export const ROUND_OVER_DELAY = 3.0; // grace window in which a draw can still happen
export const ROUND_FADE_IN_DURATION = 0.22;

// Flat, high-contrast palette in the spirit of the original
export const COLORS = {
  outerBg: '#ffffff',
  mazeFloor: '#e6e6e6',
  mazeWall: '#4d4d4d',
  bullet: '#111111',
  crateFill: '#f5f5f5',
  crateBorder: '#444444',
  crateIcon: '#222222',
  laserSight: '#e52222',
  deathRayCore: '#ffffff',
  deathRayOuter: '#22d3ee',
};

export const TANK_COLOR_IDS: TankColorId[] = [
  'red',
  'green',
  'blue',
  'yellow',
  'purple',
  'orange',
  'teal',
  'pink',
];

export const TANK_PALETTES: Record<TankColorId, TankPalette> = {
  red: {
    body: '#d62828',
    dark: '#8f1717',
    light: '#f04e4e',
    tread: '#333333',
    smoke: '#e53935',
    accent: '#ff8a80',
  },
  green: {
    body: '#2ea034',
    dark: '#1b6920',
    light: '#52c458',
    tread: '#333333',
    smoke: '#43a047',
    accent: '#81c784',
  },
  blue: {
    body: '#2570d4',
    dark: '#15478c',
    light: '#4d94f0',
    tread: '#333333',
    smoke: '#1e88e5',
    accent: '#64b5f6',
  },
  yellow: {
    body: '#d9a404',
    dark: '#8c6500',
    light: '#f5cb42',
    tread: '#333333',
    smoke: '#e6b400',
    accent: '#ffe082',
  },
  purple: {
    body: '#7e3af2',
    dark: '#4c1d95',
    light: '#a78bfa',
    tread: '#333333',
    smoke: '#8b5cf6',
    accent: '#c4b5fd',
  },
  orange: {
    body: '#ea580c',
    dark: '#9a3412',
    light: '#fb923c',
    tread: '#333333',
    smoke: '#f97316',
    accent: '#fdba74',
  },
  teal: {
    body: '#0d9488',
    dark: '#115e59',
    light: '#2dd4bf',
    tread: '#333333',
    smoke: '#14b8a6',
    accent: '#99f6e4',
  },
  pink: {
    body: '#db2777',
    dark: '#831843',
    light: '#f472b6',
    tread: '#333333',
    smoke: '#ec4899',
    accent: '#fbcfe8',
  },
};

export const PALETTE_RED: TankPalette = TANK_PALETTES.red;
export const PALETTE_GREEN: TankPalette = TANK_PALETTES.green;
export const PALETTE_BLUE: TankPalette = TANK_PALETTES.blue;

export const PALETTE_LAIKA: TankPalette = {
  body: '#5a5f66',
  dark: '#2c3035',
  light: '#828891',
  tread: '#1f2226',
  smoke: '#454a52',
  accent: '#ff2a2a',
};

export const ALL_SPECIAL_WEAPONS: SpecialWeaponType[] = [
  'laser',
  'gatling',
  'frag',
  'rc_missile',
  'homing_missile',
  'death_ray',
  'booby_trap',
  'shotgun',
];

export const WEAPON_LABELS: Record<SpecialWeaponType, { name: string; desc: string }> = {
  laser: {
    name: 'Laser',
    desc: 'Dotted reflection sight and instant ricocheting beam.',
  },
  gatling: {
    name: 'Gatling Gun',
    desc: 'Brief spin-up followed by a rapid spray of bouncing pellets.',
  },
  frag: {
    name: 'Frag Bomb',
    desc: 'Bouncing bomb. Press Fire again (or wait) to burst into shrapnel.',
  },
  rc_missile: {
    name: 'RC Missile',
    desc: 'Steer the rocket manually while your tank holds position.',
  },
  homing_missile: {
    name: 'Homing Missile',
    desc: 'Bounces briefly, then locks onto and hunts the nearest tank.',
  },
  death_ray: {
    name: 'Death Ray',
    desc: 'Pierces straight through thin walls. Stopped only by solid blocks.',
  },
  booby_trap: {
    name: 'Booby Trap',
    desc: 'Drops up to 3 stealth mines behind your tank that burst into shrapnel.',
  },
  shotgun: {
    name: 'Shotgun',
    desc: 'Discharges a wide 7-shell fan of bouncing pellets at close range.',
  },
};

export const DEFAULT_P1_KEYS: KeyBinding = {
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  fire: 'KeyM',
};

export const DEFAULT_P2_KEYS: KeyBinding = {
  up: 'KeyE',
  down: 'KeyD',
  left: 'KeyS',
  right: 'KeyF',
  fire: 'KeyQ',
};

export const NUMPAD_P3_KEYS: KeyBinding = {
  up: 'Numpad8',
  down: 'Numpad5',
  left: 'Numpad4',
  right: 'Numpad6',
  fire: 'Numpad0',
};

export function createDefaultSettings(): GameSettings {
  return {
    muted: false,
    volume: 0.75,
    laikaLaserOnly: true,
    p3MouseControl: true,
    aiDifficulty: 'classic',
    matchLimit: 0,
    screenShake: true,
    p1Color: 'red',
    p2Color: 'green',
    p3Color: 'blue',
    enabledWeapons: {
      laser: true,
      gatling: true,
      frag: true,
      rc_missile: true,
      homing_missile: true,
      death_ray: true,
      booby_trap: true,
      shotgun: true,
    },
    p1Keys: { ...DEFAULT_P1_KEYS },
    p2Keys: { ...DEFAULT_P2_KEYS },
  };
}
