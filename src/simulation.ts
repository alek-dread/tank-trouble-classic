// SPDX-License-Identifier: GPL-3.0-or-later
// Pure headless game simulation (zero DOM/Canvas dependencies) for runtime & unit tests.

import { LaikaAI } from './ai';
import { NOOP_SOUND, type SoundSink } from './audio';
import {
  CRATE_INITIAL_SPAWN_MAX,
  CRATE_INITIAL_SPAWN_MIN,
  CRATE_SPAWN_MAX,
  CRATE_SPAWN_MIN,
  PALETTE_BLUE,
  PALETTE_GREEN,
  PALETTE_LAIKA,
  PALETTE_RED,
  ROUND_OVER_DELAY,
} from './constants';
import { generateMaze, pickTankSpawns } from './maze';
import { resolveTankPairs, updateTankMovement } from './physics';
import { random } from './rng';
import type {
  BeamEffect,
  Bullet,
  Crate,
  FragBomb,
  GameMode,
  GameScreen,
  GameSettings,
  LandMine,
  Maze,
  Missile,
  Particle,
  PlayerInputState,
  RoundPhase,
  ScorchMark,
  Tank,
  TankPalette,
} from './types';
import {
  type WorldContext,
  spawnTankExplosion,
  trySpawnCrate,
  updateProjectilesAndEntities,
  updateTankWeapons,
} from './weapons';

export interface SimulationState {
  screen: GameScreen;
  mode: GameMode;
  roundNumber: number;
  roundPhase: RoundPhase;
  roundOverTimer: number;
  maze: Maze;
  tanks: Tank[];
  bullets: Bullet[];
  fragBombs: FragBomb[];
  missiles: Missile[];
  mines: LandMine[];
  beams: BeamEffect[];
  crates: Crate[];
  particles: Particle[];
  scorches: ScorchMark[];
  roundBanner: string | null;
  roundBannerColor: string;
  roundBannerAlpha: number;
}

export class GameSimulation {
  public screen: GameScreen = 'menu';
  public mode: GameMode = '1p';
  public roundNumber = 1;
  public roundPhase: RoundPhase = 'active';
  public roundOverTimer = 0;

  public maze: Maze;
  public tanks: Tank[] = [];
  public bullets: Bullet[] = [];
  public fragBombs: FragBomb[] = [];
  public missiles: Missile[] = [];
  public mines: LandMine[] = [];
  public beams: BeamEffect[] = [];
  public crates: Crate[] = [];
  public particles: Particle[] = [];
  public scorches: ScorchMark[] = [];

  public roundBanner: string | null = null;
  public roundBannerColor = '#222222';
  public roundBannerAlpha = 0;
  public hudDirty = true;

  private ai = new LaikaAI();
  private crateSpawnTimer = 4.0;
  private entityIdCounter = 1;
  private sound: SoundSink;

  constructor(sound: SoundSink = NOOP_SOUND) {
    this.sound = sound;
    this.maze = generateMaze(2);
    this.setupMenuAttractDemo();
  }

  public startMatch(mode: GameMode): void {
    this.mode = mode;
    this.screen = 'playing';
    this.roundNumber = 1;
    this.createMatchTanks(mode);
    this.startNewRound();
  }

  public setupMenuAttractDemo(): void {
    this.screen = 'menu';
    this.tanks = [
      this.makeTank(1, 'Red', PALETTE_RED, true, false),
      this.makeTank(2, 'Green', PALETTE_GREEN, true, false),
      this.makeTank(3, 'Laika', PALETTE_LAIKA, true, true),
    ];
    this.startNewRound();
  }

  public resetScores(): void {
    for (const t of this.tanks) {
      t.score = 0;
      t.scoreFlashTimer = 0;
    }
    this.roundNumber = 1;
    this.startNewRound();
  }

  public startNewRound(): void {
    this.maze = generateMaze(this.tanks.length);
    const spawns = pickTankSpawns(this.maze, this.tanks.length);

    this.bullets = [];
    this.fragBombs = [];
    this.missiles = [];
    this.mines = [];
    this.beams = [];
    this.crates = [];
    this.particles = [];
    this.scorches = [];
    this.ai.reset();

    for (let i = 0; i < this.tanks.length; i++) {
      const t = this.tanks[i]!;
      const sp = spawns[i]!;
      t.x = sp.x;
      t.y = sp.y;
      t.angle = sp.angle;
      t.vx = 0;
      t.vy = 0;
      t.alive = true;
      t.weapon = 'standard';
      t.weaponAmmo = 0;
      t.fireCooldown = 0.25;
      t.freezeTimer = 0;
      t.gatlingCharging = false;
      t.gatlingChargeTimer = 0;
      t.gatlingFiring = false;
      t.gatlingShotsLeft = 0;
      t.gatlingShotTimer = 0;
      t.deathRayCharging = false;
      t.deathRayChargeTimer = 0;
      t.activeFragId = null;
      t.activeRcMissileId = null;
      t.recoil = 0;
    }

    this.roundPhase = 'active';
    this.roundOverTimer = 0;
    this.roundBanner = null;
    this.roundBannerAlpha = 0;
    this.crateSpawnTimer =
      CRATE_INITIAL_SPAWN_MIN +
      random() * (CRATE_INITIAL_SPAWN_MAX - CRATE_INITIAL_SPAWN_MIN);
    this.hudDirty = true;
  }

  public createWorldContext(): WorldContext {
    return {
      maze: this.maze,
      tanks: this.tanks,
      bullets: this.bullets,
      fragBombs: this.fragBombs,
      missiles: this.missiles,
      mines: this.mines,
      beams: this.beams,
      crates: this.crates,
      particles: this.particles,
      scorches: this.scorches,
      sound: this.screen === 'playing' ? this.sound : NOOP_SOUND,
      nextEntityId: () => this.entityIdCounter++,
      killTank: (tank: Tank) => this.killTank(tank),
    };
  }

  public killTank(tank: Tank): void {
    if (!tank.alive) return;
    tank.alive = false;
    tank.gatlingCharging = false;
    tank.gatlingFiring = false;
    tank.deathRayCharging = false;
    tank.activeRcMissileId = null;
    tank.activeFragId = null;

    const world = this.createWorldContext();
    spawnTankExplosion(tank, world);
    if (this.screen === 'playing') {
      this.sound.playTankExplosion();
    }
    this.hudDirty = true;

    const aliveTanks = this.tanks.filter((t) => t.alive);
    if (aliveTanks.length <= 1 && this.roundPhase === 'active') {
      this.roundPhase = 'round_over';
      this.roundOverTimer = ROUND_OVER_DELAY;
    }
  }

  public spawnCrateNow(settings: GameSettings): void {
    const spawnMode: GameMode = this.screen === 'menu' ? '3p' : this.mode;
    trySpawnCrate(this.createWorldContext(), spawnMode, settings);
    this.hudDirty = true;
  }

  public step(
    dt: number,
    settings: GameSettings,
    readHumanInput: (playerIndex: number) => PlayerInputState
  ): void {
    const world = this.createWorldContext();
    const inputsByTankId = new Map<number, PlayerInputState>();

    for (let i = 0; i < this.tanks.length; i++) {
      const tank = this.tanks[i]!;
      if (tank.scoreFlashTimer > 0) {
        tank.scoreFlashTimer = Math.max(0, tank.scoreFlashTimer - dt);
        if (tank.scoreFlashTimer === 0) this.hudDirty = true;
      }

      const inp = tank.isAI
        ? this.ai.computeInput(
            tank,
            this.tanks,
            this.maze,
            this.bullets,
            this.fragBombs,
            this.missiles,
            this.crates,
            dt
          )
        : readHumanInput(i);

      inputsByTankId.set(tank.id, inp);

      const prevWeapon = tank.weapon;
      const prevAmmo = tank.weaponAmmo;
      updateTankMovement(tank, inp, this.maze, dt);
      updateTankWeapons(tank, inp, world, dt);
      if (tank.weapon !== prevWeapon || tank.weaponAmmo !== prevAmmo) {
        this.hudDirty = true;
      }
    }

    resolveTankPairs(this.tanks, this.maze);

    const prevCrateCount = this.crates.length;
    updateProjectilesAndEntities(world, inputsByTankId, dt);
    if (this.crates.length !== prevCrateCount) {
      this.hudDirty = true;
    }

    if (this.roundPhase === 'active') {
      this.crateSpawnTimer -= dt;
      if (this.crateSpawnTimer <= 0) {
        const spawnMode: GameMode = this.screen === 'menu' ? '3p' : this.mode;
        trySpawnCrate(world, spawnMode, settings);
        this.crateSpawnTimer =
          CRATE_SPAWN_MIN + random() * (CRATE_SPAWN_MAX - CRATE_SPAWN_MIN);
      }
    }

    if (this.roundPhase === 'round_over') {
      this.roundOverTimer -= dt;

      if (this.roundOverTimer <= 1.2) {
        const alive = this.tanks.filter((t) => t.alive);
        if (alive.length === 1) {
          const winner = alive[0]!;
          this.roundBanner = `${winner.name} +1`;
          this.roundBannerColor = winner.palette.body;
        } else {
          this.roundBanner = 'DRAW!';
          this.roundBannerColor = '#444444';
        }
        this.roundBannerAlpha = Math.min(1, (1.2 - this.roundOverTimer) * 3.5);
      }

      if (this.roundOverTimer <= 0) {
        const alive = this.tanks.filter((t) => t.alive);
        if (alive.length === 1) {
          const winner = alive[0]!;
          winner.score++;
          winner.scoreFlashTimer = 0.9;
          if (this.screen === 'playing') {
            this.sound.playRoundWin();
          }
        } else if (this.screen === 'playing') {
          this.sound.playRoundDraw();
        }
        this.roundNumber++;
        this.startNewRound();
      }
    }
  }

  private createMatchTanks(mode: GameMode): void {
    if (mode === '1p') {
      this.tanks = [
        this.makeTank(1, 'PLAYER 1', PALETTE_RED, false, false),
        this.makeTank(2, 'LAIKA', PALETTE_LAIKA, true, true),
      ];
    } else if (mode === '2p') {
      this.tanks = [
        this.makeTank(1, 'PLAYER 1', PALETTE_RED, false, false),
        this.makeTank(2, 'PLAYER 2', PALETTE_GREEN, false, false),
      ];
    } else {
      this.tanks = [
        this.makeTank(1, 'PLAYER 1', PALETTE_RED, false, false),
        this.makeTank(2, 'PLAYER 2', PALETTE_GREEN, false, false),
        this.makeTank(3, 'PLAYER 3', PALETTE_BLUE, false, false),
      ];
    }
  }

  private makeTank(
    id: number,
    name: string,
    palette: TankPalette,
    isAI: boolean,
    isLaika: boolean
  ): Tank {
    return {
      id,
      name,
      isAI,
      isLaika,
      palette,
      x: 0,
      y: 0,
      angle: 0,
      vx: 0,
      vy: 0,
      alive: true,
      treadOffset: 0,
      weapon: 'standard',
      weaponAmmo: 0,
      fireCooldown: 0,
      freezeTimer: 0,
      gatlingCharging: false,
      gatlingChargeTimer: 0,
      gatlingFiring: false,
      gatlingShotsLeft: 0,
      gatlingShotTimer: 0,
      gatlingBarrelAngle: 0,
      deathRayCharging: false,
      deathRayChargeTimer: 0,
      activeFragId: null,
      activeRcMissileId: null,
      recoil: 0,
      score: 0,
      scoreFlashTimer: 0,
    };
  }
}
