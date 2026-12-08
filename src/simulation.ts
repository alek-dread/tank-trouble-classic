// SPDX-License-Identifier: GPL-3.0-or-later
// Pure headless game simulation (zero DOM/Canvas dependencies) for runtime & unit tests.

import { LaikaAI } from './ai';
import { NOOP_SOUND, type SoundSink } from './audio';
import {
  CRATE_INITIAL_SPAWN_MAX,
  CRATE_INITIAL_SPAWN_MIN,
  CRATE_SPAWN_MAX,
  CRATE_SPAWN_MIN,
  MAX_STANDARD_BULLETS,
  PALETTE_GREEN,
  PALETTE_LAIKA,
  PALETTE_RED,
  ROUND_FADE_IN_DURATION,
  ROUND_OVER_DELAY,
  TANK_PALETTES,
  createDefaultSettings,
} from './constants';
import { generateMaze, pickTankSpawns } from './maze';
import { resolveTankPairs, updateTankMovement } from './physics';
import { random } from './rng';
import type {
  BeamEffect,
  Bullet,
  Crate,
  FloatingCallout,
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
  pushCallout,
  spawnTankExplosion,
  trySpawnCrate,
  updateProjectilesAndEntities,
  updateTankWeapons,
} from './weapons';

export class GameSimulation {
  public screen: GameScreen = 'menu';
  public mode: GameMode = '1p';
  public roundNumber = 1;
  public roundPhase: RoundPhase = 'active';
  public roundOverTimer = 0;
  public matchWinnerId: number | null = null;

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
  public callouts: FloatingCallout[] = [];

  public roundBanner: string | null = null;
  public roundBannerColor = '#222222';
  public roundBannerAlpha = 0;
  public roundFadeTimer = 0;
  public shakeIntensity = 0;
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

  public startMatch(mode: GameMode, settings: GameSettings = createDefaultSettings()): void {
    this.sound.cancelAllCharges();
    this.mode = mode;
    this.screen = 'playing';
    this.roundNumber = 1;
    this.matchWinnerId = null;
    this.createMatchTanks(mode, settings);
    this.startNewRound();
  }

  public setupMenuAttractDemo(): void {
    this.sound.cancelAllCharges();
    this.screen = 'menu';
    this.matchWinnerId = null;
    this.tanks = [
      this.makeTank(1, 'Red', PALETTE_RED, true, false),
      this.makeTank(2, 'Green', PALETTE_GREEN, true, false),
      this.makeTank(3, 'Laika', PALETTE_LAIKA, true, true),
    ];
    this.startNewRound();
  }

  public applyTankColors(settings: GameSettings): void {
    if (this.screen !== 'playing') return;
    const p1 = this.tanks[0];
    if (p1 && !p1.isAI) p1.palette = TANK_PALETTES[settings.p1Color];
    const p2 = this.tanks[1];
    if (p2 && !p2.isAI) p2.palette = TANK_PALETTES[settings.p2Color];
    const p3 = this.tanks[2];
    if (p3 && !p3.isAI) p3.palette = TANK_PALETTES[settings.p3Color];
    this.hudDirty = true;
  }

  public resetScores(): void {
    for (const t of this.tanks) {
      t.score = 0;
      t.scoreFlashTimer = 0;
      t.stats = {
        shotsFired: 0,
        kills: 0,
        selfKills: 0,
        deaths: 0,
        cratesPickedUp: 0,
      };
    }
    this.roundNumber = 1;
    this.matchWinnerId = null;
    this.startNewRound();
  }

  public startNewRound(): void {
    this.sound.cancelAllCharges();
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
    this.callouts = [];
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
    this.roundFadeTimer = ROUND_FADE_IN_DURATION;
    this.shakeIntensity = 0;
    this.crateSpawnTimer =
      CRATE_INITIAL_SPAWN_MIN +
      random() * (CRATE_INITIAL_SPAWN_MAX - CRATE_INITIAL_SPAWN_MIN);
    this.hudDirty = true;
  }

  public getRemainingStandardAmmo(tankId: number): number {
    let active = 0;
    for (let i = 0; i < this.bullets.length; i++) {
      const b = this.bullets[i]!;
      if (b.ownerId === tankId && b.countsTowardCap) active++;
    }
    return Math.max(0, MAX_STANDARD_BULLETS - active);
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
      callouts: this.callouts,
      sound: this.screen === 'playing' ? this.sound : NOOP_SOUND,
      nextEntityId: () => this.entityIdCounter++,
      killTank: (tank: Tank, killerOwnerId: number | null) =>
        this.killTank(tank, killerOwnerId),
      addShake: (amount: number) => {
        if (this.screen === 'playing') {
          this.shakeIntensity = Math.min(7, Math.max(this.shakeIntensity, amount));
        }
      },
    };
  }

  public killTank(tank: Tank, killerOwnerId: number | null = null): void {
    if (!tank.alive) return;
    tank.alive = false;
    tank.gatlingCharging = false;
    tank.gatlingFiring = false;
    tank.deathRayCharging = false;
    tank.activeRcMissileId = null;
    tank.activeFragId = null;
    tank.stats.deaths++;

    this.sound.stopTankCharge(tank.id);

    if (killerOwnerId !== null) {
      if (killerOwnerId === tank.id) {
        tank.stats.selfKills++;
        if (this.screen === 'playing') {
          pushCallout(this.callouts, tank.x, tank.y - 16, 'SELF-KO!', tank.palette.body);
        }
      } else {
        const killer = this.tanks.find((t) => t.id === killerOwnerId);
        if (killer) killer.stats.kills++;
      }
    }

    const world = this.createWorldContext();
    spawnTankExplosion(tank, world);
    world.addShake(4.8);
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
    if (this.roundPhase === 'match_over') return;

    if (this.roundFadeTimer > 0) {
      this.roundFadeTimer = Math.max(0, this.roundFadeTimer - dt);
    }
    if (this.shakeIntensity > 0) {
      this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 22);
    }

    const world = this.createWorldContext();
    const inputsByTankId = new Map<number, PlayerInputState>();
    const prevBulletCount = this.bullets.length;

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
            this.mines,
            this.crates,
            this.screen === 'menu' ? 'classic' : settings.aiDifficulty,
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
    if (this.crates.length !== prevCrateCount || this.bullets.length !== prevBulletCount) {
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
        let winner: Tank | null = null;
        if (alive.length === 1) {
          winner = alive[0]!;
          winner.score++;
          winner.scoreFlashTimer = 0.9;
        }

        // Check if First-to-N Match Target has been reached (only during live matches)
        if (
          this.screen === 'playing' &&
          winner &&
          settings.matchLimit > 0 &&
          winner.score >= settings.matchLimit
        ) {
          this.matchWinnerId = winner.id;
          this.roundPhase = 'match_over';
          this.roundBanner = null;
          this.roundBannerAlpha = 0;
          this.sound.playMatchWin();
          this.hudDirty = true;
          return;
        }

        if (this.screen === 'playing') {
          if (winner) this.sound.playRoundWin();
          else this.sound.playRoundDraw();
        }
        this.roundNumber++;
        this.startNewRound();
      }
    }
  }

  private createMatchTanks(mode: GameMode, settings: GameSettings): void {
    const p1Pal = TANK_PALETTES[settings.p1Color];
    const p2Pal = TANK_PALETTES[settings.p2Color];
    const p3Pal = TANK_PALETTES[settings.p3Color];

    if (mode === '1p') {
      this.tanks = [
        this.makeTank(1, 'PLAYER 1', p1Pal, false, false),
        this.makeTank(2, 'LAIKA', PALETTE_LAIKA, true, true),
      ];
    } else if (mode === '2p') {
      this.tanks = [
        this.makeTank(1, 'PLAYER 1', p1Pal, false, false),
        this.makeTank(2, 'PLAYER 2', p2Pal, false, false),
      ];
    } else {
      this.tanks = [
        this.makeTank(1, 'PLAYER 1', p1Pal, false, false),
        this.makeTank(2, 'PLAYER 2', p2Pal, false, false),
        this.makeTank(3, 'PLAYER 3', p3Pal, false, false),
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
      stats: {
        shotsFired: 0,
        kills: 0,
        selfKills: 0,
        deaths: 0,
        cratesPickedUp: 0,
      },
    };
  }
}
