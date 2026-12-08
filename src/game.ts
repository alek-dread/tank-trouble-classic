// SPDX-License-Identifier: GPL-3.0-or-later
// Browser shell connecting GameSimulation to rAF, input, audio, and rendering.

import type { SoundEngine } from './audio';
import { FIXED_DT, MAX_FRAME_DT } from './constants';
import type { InputManager } from './input';
import type { GameRenderer, MouseReticleState } from './renderer';
import { loadSettings, saveSettings as persistSettings } from './settings';
import { GameSimulation } from './simulation';
import type {
  GameMode,
  GameScreen,
  GameSettings,
  MatchLimit,
  RoundPhase,
  Tank,
  TankPalette,
  TankStats,
} from './types';

export interface HudTankSnapshot {
  id: number;
  name: string;
  palette: TankPalette;
  isLaika: boolean;
  isAI: boolean;
  alive: boolean;
  score: number;
  scoreFlashing: boolean;
  weapon: Tank['weapon'];
  weaponAmmo: number;
  standardAmmoRemaining: number;
  stats: TankStats;
}

export interface HudSnapshot {
  screen: GameScreen;
  mode: GameMode;
  paused: boolean;
  roundNumber: number;
  roundPhase: RoundPhase;
  matchLimit: MatchLimit;
  matchWinnerId: number | null;
  tanks: HudTankSnapshot[];
}

export class TankTroubleGame {
  public settings: GameSettings;
  public sound: SoundEngine;
  private input: InputManager;
  private renderer: GameRenderer;
  private sim: GameSimulation;

  private paused = false;
  private rafId: number | null = null;
  private lastTimestamp = 0;
  private accumulator = 0;
  private clockSec = 0;
  private onHudUpdate: ((snapshot: HudSnapshot) => void) | null = null;

  constructor(input: InputManager, renderer: GameRenderer, sound: SoundEngine) {
    this.input = input;
    this.renderer = renderer;
    this.sound = sound;
    this.settings = loadSettings();
    this.sound.setMuted(this.settings.muted);
    this.sound.setVolume(this.settings.volume);

    this.sim = new GameSimulation(this.sound);
    this.syncActiveGameplayInput();
    this.bindVisibilityPause();
    this.maybeExposeTestHarness();
  }

  public setHudListener(cb: (snapshot: HudSnapshot) => void): void {
    this.onHudUpdate = cb;
    this.emitHud();
  }

  public start(): void {
    if (this.rafId !== null) return;
    this.lastTimestamp = performance.now();

    const tick = (now: number): void => {
      const rawDt = Math.min(MAX_FRAME_DT, Math.max(0, (now - this.lastTimestamp) / 1000));
      this.lastTimestamp = now;

      this.input.pollGamepadPause();

      if (!this.paused) {
        this.clockSec += rawDt;
        this.accumulator += rawDt;
        while (this.accumulator >= FIXED_DT) {
          this.sim.step(FIXED_DT, this.settings, (playerIndex) =>
            this.input.getPlayerInput(playerIndex, this.sim.mode, this.settings)
          );
          this.input.flushEdgeTriggers();
          this.accumulator -= FIXED_DT;
        }
      }

      let mouseReticle: MouseReticleState | null = null;
      if (
        this.sim.screen === 'playing' &&
        !this.paused &&
        this.sim.mode === '3p' &&
        this.settings.p3MouseControl
      ) {
        const p3 = this.sim.tanks[2];
        const m = this.input.getMouseWorld();
        if (p3 && p3.alive && m.active) {
          mouseReticle = { x: m.x, y: m.y, color: p3.palette.body };
        }
      }

      const transform = this.renderer.render({
        maze: this.sim.maze,
        tanks: this.sim.tanks,
        bullets: this.sim.bullets,
        fragBombs: this.sim.fragBombs,
        missiles: this.sim.missiles,
        mines: this.sim.mines,
        beams: this.sim.beams,
        crates: this.sim.crates,
        particles: this.sim.particles,
        scorches: this.sim.scorches,
        callouts: this.sim.callouts,
        roundBanner: this.sim.roundBanner,
        roundBannerColor: this.sim.roundBannerColor,
        roundBannerAlpha: this.sim.roundBannerAlpha,
        roundFadeTimer: this.sim.roundFadeTimer,
        shakeIntensity: this.sim.shakeIntensity,
        screenShakeEnabled: this.settings.screenShake,
        mouseReticle,
        menuBackdrop: this.sim.screen === 'menu',
        clockSec: this.clockSec,
      });
      this.input.setCanvasTransform(transform);

      if (this.sim.hudDirty) {
        this.sim.hudDirty = false;
        this.emitHud();
      }

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public startMatch(mode: GameMode): void {
    this.sound.unlock();
    this.sound.setPaused(false);
    this.sound.playUiClick();
    this.paused = false;
    this.accumulator = 0;
    this.input.clearAll();
    this.sim.startMatch(mode, this.settings);
    this.syncActiveGameplayInput();
    this.emitHud();
  }

  public playAgain(): void {
    this.startMatch(this.sim.mode);
  }

  public returnToMenu(): void {
    this.sound.setPaused(false);
    this.sound.playUiClick();
    this.paused = false;
    this.accumulator = 0;
    this.input.clearAll();
    this.sim.setupMenuAttractDemo();
    this.syncActiveGameplayInput();
    this.emitHud();
  }

  public togglePause(forceState?: boolean): void {
    if (this.sim.screen !== 'playing' || this.sim.roundPhase === 'match_over') return;
    this.paused = forceState !== undefined ? forceState : !this.paused;
    this.accumulator = 0;
    this.input.clearAll();
    this.sound.setPaused(this.paused);
    this.syncActiveGameplayInput();
    this.emitHud();
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public getScreen(): GameScreen {
    return this.sim.screen;
  }

  public getRoundPhase(): RoundPhase {
    return this.sim.roundPhase;
  }

  public resetScores(): void {
    this.sim.resetScores();
    this.emitHud();
  }

  public saveSettings(): void {
    this.sound.setMuted(this.settings.muted);
    this.sound.setVolume(this.settings.volume);
    this.sim.applyTankColors(this.settings);
    persistSettings(this.settings);
    this.syncActiveGameplayInput();
    this.emitHud();
  }

  private syncActiveGameplayInput(): void {
    const active =
      this.sim.screen === 'playing' && !this.paused && this.sim.roundPhase !== 'match_over';
    this.input.setGameplayKeyContext(active, this.sim.mode, this.settings);
  }

  private bindVisibilityPause(): void {
    document.addEventListener('visibilitychange', () => {
      if (
        document.hidden &&
        this.sim.screen === 'playing' &&
        !this.paused &&
        this.sim.roundPhase !== 'match_over'
      ) {
        this.togglePause(true);
      }
    });
  }

  private emitHud(): void {
    if (!this.onHudUpdate) return;
    this.onHudUpdate({
      screen: this.sim.screen,
      mode: this.sim.mode,
      paused: this.paused,
      roundNumber: this.sim.roundNumber,
      roundPhase: this.sim.roundPhase,
      matchLimit: this.settings.matchLimit,
      matchWinnerId: this.sim.matchWinnerId,
      tanks: this.sim.tanks.map((t) => ({
        id: t.id,
        name: t.name,
        palette: t.palette,
        isLaika: t.isLaika,
        isAI: t.isAI,
        alive: t.alive,
        score: t.score,
        scoreFlashing: t.scoreFlashTimer > 0,
        weapon: t.weapon,
        weaponAmmo: t.weaponAmmo,
        standardAmmoRemaining: this.sim.getRemainingStandardAmmo(t.id),
        stats: { ...t.stats },
      })),
    });
  }

  /**
   * Test harness for automated browser verification. Only mounted when explicitly
   * requested via `?test=1`, keeping production globals clean.
   */
  private maybeExposeTestHarness(): void {
    const params = new URLSearchParams(window.location.search);
    if (params.get('test') !== '1') return;

    (window as unknown as Record<string, unknown>).__TANK_TROUBLE__ = {
      getState: () => ({
        screen: this.sim.screen,
        mode: this.sim.mode,
        paused: this.paused,
        roundNumber: this.sim.roundNumber,
        roundPhase: this.sim.roundPhase,
        matchWinnerId: this.sim.matchWinnerId,
        maze: {
          cols: this.sim.maze.cols,
          rows: this.sim.maze.rows,
          activeCells: this.sim.maze.activeCells.length,
          wallCount: this.sim.maze.walls.length,
        },
        tanks: this.sim.tanks.map((t) => ({
          id: t.id,
          name: t.name,
          x: Math.round(t.x * 10) / 10,
          y: Math.round(t.y * 10) / 10,
          angle: Math.round(t.angle * 100) / 100,
          alive: t.alive,
          score: t.score,
          weapon: t.weapon,
          weaponAmmo: t.weaponAmmo,
          isAI: t.isAI,
          stats: { ...t.stats },
        })),
        bullets: this.sim.bullets.length,
        fragBombs: this.sim.fragBombs.length,
        missiles: this.sim.missiles.length,
        mines: this.sim.mines.length,
        beams: this.sim.beams.length,
        crates: this.sim.crates.map((c) => ({ weapon: c.weapon, x: c.x, y: c.y })),
      }),
      giveWeapon: (tankIndex: number, weapon: Tank['weapon']) => {
        const t = this.sim.tanks[tankIndex];
        if (!t) return false;
        t.weapon = weapon;
        t.weaponAmmo = weapon === 'booby_trap' ? 3 : 1;
        this.sim.hudDirty = true;
        return true;
      },
      spawnCrateNow: () => {
        this.sim.spawnCrateNow(this.settings);
      },
      killTankIndex: (tankIndex: number, killerOwnerId: number | null = null) => {
        const t = this.sim.tanks[tankIndex];
        if (t && t.alive) this.sim.killTank(t, killerOwnerId);
      },
      setTankScore: (tankIndex: number, score: number) => {
        const t = this.sim.tanks[tankIndex];
        if (!t) return;
        t.score = score;
        this.sim.hudDirty = true;
      },
    };
  }
}
