// SPDX-License-Identifier: GPL-3.0-or-later
// Shared type definitions.

export type GameMode = '1p' | '2p' | '3p';

export type GameScreen = 'menu' | 'playing';

export type RoundPhase = 'active' | 'round_over' | 'match_over';

export type AiDifficulty = 'normal' | 'classic' | 'ace';

export type MatchLimit = 0 | 5 | 10 | 20;

export type TankColorId =
  | 'red'
  | 'green'
  | 'blue'
  | 'yellow'
  | 'purple'
  | 'orange'
  | 'teal'
  | 'pink';

export type WeaponType =
  | 'standard'
  | 'laser'
  | 'gatling'
  | 'frag'
  | 'rc_missile'
  | 'homing_missile'
  | 'death_ray'
  | 'booby_trap'
  | 'shotgun';

export type SpecialWeaponType = Exclude<WeaponType, 'standard'>;

export interface Vec2 {
  x: number;
  y: number;
}

export interface KeyBinding {
  up: string;
  down: string;
  left: string;
  right: string;
  fire: string;
}

export interface TankPalette {
  body: string;
  dark: string;
  light: string;
  tread: string;
  smoke: string;
  accent: string;
}

export interface GameSettings {
  muted: boolean;
  volume: number; // 0..1
  /** 1-Player crates only contain the Laser (community-documented Classic rule). */
  laikaLaserOnly: boolean;
  /** Player 3 steers with the mouse; false = Numpad 8/4/5/6 + 0. */
  p3MouseControl: boolean;
  aiDifficulty: AiDifficulty;
  matchLimit: MatchLimit;
  screenShake: boolean;
  p1Color: TankColorId;
  p2Color: TankColorId;
  p3Color: TankColorId;
  enabledWeapons: Record<SpecialWeaponType, boolean>;
  p1Keys: KeyBinding;
  p2Keys: KeyBinding;
}

export interface WallRect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Solid blocks (outer borders & white cutouts) block Death Ray; thin interior walls can be pierced. */
  solid: boolean;
}

export interface MazeCell {
  col: number;
  row: number;
  active: boolean; // false = solid white cutout block
  walls: {
    top: boolean;
    right: boolean;
    bottom: boolean;
    left: boolean;
  };
}

export interface Maze {
  cols: number;
  rows: number;
  cellSize: number;
  wallThickness: number;
  width: number;
  height: number;
  cells: MazeCell[][];
  walls: WallRect[];
  activeCells: Array<{ col: number; row: number }>;
}

export interface TankStats {
  shotsFired: number;
  kills: number;
  selfKills: number;
  deaths: number;
  cratesPickedUp: number;
}

export interface Tank {
  id: number;
  name: string;
  isAI: boolean;
  isLaika: boolean;
  palette: TankPalette;
  x: number;
  y: number;
  angle: number; // radians, 0 = pointing right (+X)
  vx: number;
  vy: number;
  alive: boolean;
  treadOffset: number;

  // Weapon state
  weapon: WeaponType;
  weaponAmmo: number; // e.g., 3 for booby_trap, 1 for single-use
  fireCooldown: number;
  freezeTimer: number; // brief lock after Laser / during RC missile or Death Ray

  // Gatling state
  gatlingCharging: boolean;
  gatlingChargeTimer: number;
  gatlingFiring: boolean;
  gatlingShotsLeft: number;
  gatlingShotTimer: number;
  gatlingBarrelAngle: number;

  // Death Ray charge state
  deathRayCharging: boolean;
  deathRayChargeTimer: number;

  // Active remote/detonatable references
  activeFragId: number | null;
  activeRcMissileId: number | null;

  // Visual recoil & score
  recoil: number;
  score: number;
  scoreFlashTimer: number;
  stats: TankStats;
}

export interface Bullet {
  id: number;
  ownerId: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  age: number;
  maxAge: number;
  bounces: number;
  kind: 'standard' | 'gatling' | 'shrapnel' | 'shotgun';
  color: string;
  /** Counts toward the owner's 5-bullet standard cap */
  countsTowardCap: boolean;
  /** Prevents immediate self-hit before leaving shooter barrel */
  leftOwnerHull: boolean;
}

export interface FragBomb {
  id: number;
  ownerId: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  age: number;
  maxAge: number;
  leftOwnerHull: boolean;
}

export interface Missile {
  id: number;
  ownerId: number;
  kind: 'rc' | 'homing';
  x: number;
  y: number;
  angle: number;
  speed: number;
  age: number;
  maxAge: number;
  /** Homing missiles arm after ~1.8s */
  armed: boolean;
  targetTankId: number | null;
  smokeColor: string;
  smokeTimer: number;
  leftOwnerHull: boolean;
  pathRecalcTimer: number;
  waypoints: Vec2[];
}

export interface LandMine {
  id: number;
  ownerId: number;
  x: number;
  y: number;
  age: number;
  armTime: number;
  armed: boolean;
  triggered: boolean;
  triggerTimer: number;
  ownerCleared: boolean;
}

export interface BeamEffect {
  kind: 'laser' | 'death_ray';
  points: Vec2[]; // polyline segments
  age: number;
  maxAge: number;
  width: number;
  piercePoints: Vec2[]; // wall scorch intersections for Death Ray
}

export interface Crate {
  id: number;
  x: number;
  y: number;
  col: number;
  row: number;
  weapon: SpecialWeaponType;
  age: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  angle: number;
  vAngle: number;
  age: number;
  maxAge: number;
  color: string;
  shape: 'circle' | 'rect' | 'ring' | 'spark';
  alpha: number;
  drag: number;
}

export interface ScorchMark {
  x: number;
  y: number;
  radius: number;
  alpha: number;
}

export interface FloatingCallout {
  x: number;
  y: number;
  text: string;
  color: string;
  age: number;
  maxAge: number;
}

export interface PlayerInputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  fireHeld: boolean;
  firePressed: boolean;
  /** Mouse steering fields (used by P3 in classic mouse mode) */
  useMouse: boolean;
  mouseX: number;
  mouseY: number;
  mouseActive: boolean;
  mouseReverse: boolean;
}

export interface RayBounceResult {
  points: Vec2[];
  hitTankId: number | null;
  totalLength: number;
}

export interface PierceRayResult {
  start: Vec2;
  end: Vec2;
  piercePoints: Vec2[];
  hitTankIds: number[];
}

export interface ProjectileStepResult {
  bounces: number;
  trail: Vec2[];
}
