// SPDX-License-Identifier: GPL-3.0-or-later
// HiDPI Canvas 2D vector renderer with offscreen maze layer caching & game-feel FX.

import {
  COLORS,
  CRATE_SIZE,
  DEATH_RAY_CHARGE_TIME,
  FRAG_BOMB_FUSE,
  GATLING_CHARGE_TIME,
  LASER_MAX_BOUNCES,
  LASER_PREVIEW_LENGTH,
  ROUND_FADE_IN_DURATION,
  TANK_BARREL_LENGTH,
  TANK_BARREL_WIDTH,
  TANK_LENGTH,
  TANK_TURRET_RADIUS,
  TANK_WIDTH,
} from './constants';
import type { CanvasTransform } from './input';
import { computeSafeMuzzleSpawn, traceBouncingRay, traceDeathRay } from './physics';
import type {
  BeamEffect,
  Bullet,
  Crate,
  FloatingCallout,
  FragBomb,
  LandMine,
  Maze,
  Missile,
  Particle,
  ScorchMark,
  SpecialWeaponType,
  Tank,
  TankPalette,
  Vec2,
} from './types';

export interface MouseReticleState {
  x: number;
  y: number;
  color: string;
}

export interface RenderState {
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
  callouts: FloatingCallout[];
  roundBanner: string | null;
  roundBannerColor: string;
  roundBannerAlpha: number;
  roundFadeTimer: number;
  shakeIntensity: number;
  screenShakeEnabled: boolean;
  mouseReticle: MouseReticleState | null;
  menuBackdrop: boolean;
  clockSec: number;
}

export class GameRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cssWidth = 960;
  private cssHeight = 600;
  private dpr = 1;
  private resizeObserver: ResizeObserver | null = null;
  private reducedMotion = false;

  // Offscreen maze layer cache (eliminates double-darkened corner shadows & cuts per-frame draw calls)
  private cachedMaze: Maze | null = null;
  private cachedScaleKey = '';
  private floorCanvas: HTMLCanvasElement | null = null;
  private wallCanvas: HTMLCanvasElement | null = null;
  private cachePad = 10;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Could not initialize Canvas 2D context');
    this.ctx = ctx;

    if (typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion = mq.matches;
      mq.addEventListener?.('change', (e) => {
        this.reducedMotion = e.matches;
      });
    }

    this.measureCanvas();
    this.syncBackingStore();

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        this.cssWidth = Math.max(320, Math.floor(entry.contentRect.width));
        this.cssHeight = Math.max(240, Math.floor(entry.contentRect.height));
        this.syncBackingStore();
      });
      this.resizeObserver.observe(this.canvas);
    } else {
      window.addEventListener('resize', () => {
        this.measureCanvas();
        this.syncBackingStore();
      });
    }
  }

  private measureCanvas(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.cssWidth = Math.max(320, Math.floor(rect.width));
    this.cssHeight = Math.max(240, Math.floor(rect.height));
  }

  public destroy(): void {
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
  }

  private syncBackingStore(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.floor(this.cssWidth * this.dpr);
    const targetH = Math.floor(this.cssHeight * this.dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
  }

  private ensureMazeCache(maze: Maze, scale: number): void {
    const pixelScale = scale * this.dpr;
    const key = `${Math.round(pixelScale * 100)}`;
    if (this.cachedMaze === maze && this.cachedScaleKey === key && this.floorCanvas && this.wallCanvas) {
      return;
    }

    this.cachedMaze = maze;
    this.cachedScaleKey = key;

    const pad = this.cachePad;
    const wPx = Math.max(1, Math.ceil((maze.width + pad * 2) * pixelScale));
    const hPx = Math.max(1, Math.ceil((maze.height + pad * 2) * pixelScale));

    // 1. Seamless floor layer
    const floor = document.createElement('canvas');
    floor.width = wPx;
    floor.height = hPx;
    const fctx = floor.getContext('2d');
    if (fctx) {
      fctx.scale(pixelScale, pixelScale);
      fctx.translate(pad, pad);
      const cs = maze.cellSize;
      const halfWt = maze.wallThickness * 0.5;
      fctx.fillStyle = COLORS.mazeFloor;
      for (let r = 0; r < maze.rows; r++) {
        for (let c = 0; c < maze.cols; c++) {
          if (!maze.cells[r]![c]!.active) continue;
          fctx.fillRect(c * cs + halfWt - 0.6, r * cs + halfWt - 0.6, cs + 1.2, cs + 1.2);
        }
      }
    }

    // 2. Unified wall layer: render opaque shadow silhouette once at 0.09 alpha (zero T-junction double darkening!)
    const walls = document.createElement('canvas');
    walls.width = wPx;
    walls.height = hPx;
    const wctx = walls.getContext('2d');
    if (wctx) {
      // Render opaque shadow mask first on a scratch canvas so overlapping junctions don't compound alpha
      const shadowMask = document.createElement('canvas');
      shadowMask.width = wPx;
      shadowMask.height = hPx;
      const sctx = shadowMask.getContext('2d');
      if (sctx) {
        sctx.scale(pixelScale, pixelScale);
        sctx.translate(pad, pad);
        sctx.fillStyle = '#000000';
        for (let i = 0; i < maze.walls.length; i++) {
          const w = maze.walls[i]!;
          sctx.fillRect(w.x + 2, w.y + 2.5, w.w, w.h);
        }
        wctx.save();
        wctx.globalAlpha = 0.09;
        wctx.drawImage(shadowMask, 0, 0);
        wctx.restore();
      }

      wctx.scale(pixelScale, pixelScale);
      wctx.translate(pad, pad);
      wctx.fillStyle = COLORS.mazeWall;
      for (let i = 0; i < maze.walls.length; i++) {
        const w = maze.walls[i]!;
        wctx.fillRect(w.x, w.y, w.w, w.h);
      }
    }

    this.floorCanvas = floor;
    this.wallCanvas = walls;
  }

  public render(state: RenderState): CanvasTransform {
    const curDpr = Math.min(window.devicePixelRatio || 1, 2);
    if (curDpr !== this.dpr) {
      this.syncBackingStore();
    }
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    ctx.fillStyle = COLORS.outerBg;
    ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);

    const padX = state.menuBackdrop ? 28 : 24;
    const padTop = state.menuBackdrop ? 28 : 54;
    const padBottom = state.menuBackdrop ? 28 : 18;
    const availW = Math.max(100, this.cssWidth - padX * 2);
    const availH = Math.max(100, this.cssHeight - padTop - padBottom);
    const scale = Math.min(availW / state.maze.width, availH / state.maze.height);
    const offsetX = (this.cssWidth - state.maze.width * scale) * 0.5;
    const offsetY = padTop + (availH - state.maze.height * scale) * 0.5;

    this.ensureMazeCache(state.maze, scale);

    // Subtle damped screen-shake (skipped in menu or when reduced motion is active)
    let shakeX = 0;
    let shakeY = 0;
    if (
      !state.menuBackdrop &&
      state.screenShakeEnabled &&
      !this.reducedMotion &&
      state.shakeIntensity > 0.05
    ) {
      shakeX = Math.sin(state.clockSec * 92) * state.shakeIntensity;
      shakeY = Math.cos(state.clockSec * 114) * state.shakeIntensity * 0.85;
    }

    ctx.save();
    ctx.translate(offsetX + shakeX, offsetY + shakeY);
    ctx.scale(scale, scale);

    // Cached floor layer
    if (this.floorCanvas) {
      const pad = this.cachePad;
      ctx.drawImage(
        this.floorCanvas,
        -pad,
        -pad,
        state.maze.width + pad * 2,
        state.maze.height + pad * 2
      );
    }

    this.drawScorches(ctx, state.scorches);
    this.drawCrates(ctx, state.crates, state.clockSec);
    this.drawMines(ctx, state.mines);
    this.drawLaserPreviews(ctx, state.tanks, state.maze);
    this.drawDeathRayTelegraphs(ctx, state.tanks, state.maze, state.clockSec);
    this.drawRcRadioWaves(ctx, state.tanks, state.clockSec);
    this.drawTanks(ctx, state.tanks);
    this.drawBullets(ctx, state.bullets);
    this.drawFragBombs(ctx, state.fragBombs);
    this.drawMissiles(ctx, state.missiles);

    // Cached unified wall layer
    if (this.wallCanvas) {
      const pad = this.cachePad;
      ctx.drawImage(
        this.wallCanvas,
        -pad,
        -pad,
        state.maze.width + pad * 2,
        state.maze.height + pad * 2
      );
    }

    this.drawBeams(ctx, state.beams);
    this.drawParticles(ctx, state.particles);
    if (!state.menuBackdrop) {
      this.drawCallouts(ctx, state.callouts);
      if (state.mouseReticle) {
        this.drawMouseReticle(ctx, state.mouseReticle, state.maze);
      }
    }

    ctx.restore();

    // Smooth round start fade-in
    if (!state.menuBackdrop && !this.reducedMotion && state.roundFadeTimer > 0) {
      const fadeAlpha = Math.min(1, state.roundFadeTimer / ROUND_FADE_IN_DURATION) * 0.55;
      ctx.fillStyle = `rgba(255, 255, 255, ${fadeAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
    }

    // Soft white veil in menu attract mode
    if (state.menuBackdrop) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
    }

    // Clean classic round-end banner ("DRAW!" / "+1")
    if (!state.menuBackdrop && state.roundBanner && state.roundBannerAlpha > 0.01) {
      ctx.save();
      ctx.globalAlpha = state.roundBannerAlpha;
      ctx.font = '900 34px "Arial Black", "Impact", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const bx = this.cssWidth * 0.5;
      const by = Math.max(46, offsetY + 34);
      ctx.lineWidth = 6;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
      ctx.strokeText(state.roundBanner, bx, by);
      ctx.fillStyle = state.roundBannerColor;
      ctx.fillText(state.roundBanner, bx, by);
      ctx.restore();
    }

    ctx.restore();
    return { offsetX, offsetY, scale };
  }

  private drawScorches(ctx: CanvasRenderingContext2D, scorches: ScorchMark[]): void {
    for (let i = 0; i < scorches.length; i++) {
      const s = scorches[i]!;
      ctx.save();
      ctx.globalAlpha = s.alpha;
      const grad = ctx.createRadialGradient(s.x, s.y, 1, s.x, s.y, s.radius);
      grad.addColorStop(0, '#222222');
      grad.addColorStop(0.65, '#444444');
      grad.addColorStop(1, 'rgba(68,68,68,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawCrates(ctx: CanvasRenderingContext2D, crates: Crate[], clockSec: number): void {
    const half = CRATE_SIZE * 0.5;
    for (let i = 0; i < crates.length; i++) {
      const c = crates[i]!;
      const pop = Math.min(1, c.age / 0.18);
      const pulse = 1 + Math.sin(clockSec * 3.4 + c.id) * 0.025;
      const scale = (0.65 + 0.35 * (1 - Math.pow(1 - pop, 3))) * pulse;

      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.scale(scale, scale);

      ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
      ctx.fillRect(-half + 2, -half + 2.5, CRATE_SIZE, CRATE_SIZE);

      ctx.fillStyle = COLORS.crateFill;
      ctx.fillRect(-half, -half, CRATE_SIZE, CRATE_SIZE);

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-half + 1.5, -half + 1.5, CRATE_SIZE - 3, CRATE_SIZE - 3);

      ctx.strokeStyle = COLORS.crateBorder;
      ctx.lineWidth = 2;
      ctx.strokeRect(-half, -half, CRATE_SIZE, CRATE_SIZE);

      drawWeaponIcon(ctx, c.weapon, CRATE_SIZE * 0.72);
      ctx.restore();
    }
  }

  private drawMines(ctx: CanvasRenderingContext2D, mines: LandMine[]): void {
    for (let i = 0; i < mines.length; i++) {
      const m = mines[i]!;
      if (m.armed && !m.triggered) continue;

      ctx.save();
      ctx.translate(m.x, m.y);

      const blink = m.triggered
        ? Math.floor(m.triggerTimer * 28) % 2 === 0
        : Math.floor(m.age * 10) % 2 === 0;

      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.beginPath();
      ctx.arc(1.5, 2, 7.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#3c3c3c';
      ctx.strokeStyle = '#1a1a1a';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = blink ? '#ff2a2a' : '#7f1d1d';
      ctx.beginPath();
      ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
      ctx.fill();

      if (m.triggered) {
        ctx.strokeStyle = 'rgba(255, 38, 38, 0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, 12 + (1 - m.triggerTimer / 0.24) * 6, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  private drawLaserPreviews(
    ctx: CanvasRenderingContext2D,
    tanks: Tank[],
    maze: Maze
  ): void {
    for (let i = 0; i < tanks.length; i++) {
      const tank = tanks[i]!;
      if (!tank.alive || tank.weapon !== 'laser') continue;

      const spawn = computeSafeMuzzleSpawn(tank, tank.angle, 1.5, maze);
      const launchAngle = Math.atan2(spawn.dirY, spawn.dirX);
      const preview = traceBouncingRay(
        spawn.x,
        spawn.y,
        launchAngle,
        LASER_PREVIEW_LENGTH,
        LASER_MAX_BOUNCES,
        maze,
        tanks,
        tank.id,
        false
      );

      if (preview.points.length < 2) continue;

      ctx.save();
      ctx.strokeStyle = COLORS.laserSight;
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 6]);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(preview.points[0]!.x, preview.points[0]!.y);
      for (let p = 1; p < preview.points.length; p++) {
        ctx.lineTo(preview.points[p]!.x, preview.points[p]!.y);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawDeathRayTelegraphs(
    ctx: CanvasRenderingContext2D,
    tanks: Tank[],
    maze: Maze,
    clockSec: number
  ): void {
    for (let i = 0; i < tanks.length; i++) {
      const tank = tanks[i]!;
      if (!tank.alive || !tank.deathRayCharging) continue;

      const frac = Math.min(1, tank.deathRayChargeTimer / DEATH_RAY_CHARGE_TIME);
      const res = traceDeathRay(tank.x, tank.y, tank.angle, maze, tanks, tank.id);
      const pulse = 0.65 + 0.35 * Math.sin(clockSec * 42);

      ctx.save();
      ctx.strokeStyle = COLORS.deathRayOuter;
      ctx.globalAlpha = (0.22 + frac * 0.45) * pulse;
      ctx.lineWidth = 1.5 + frac * 3;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(res.start.x, res.start.y);
      ctx.lineTo(res.end.x, res.end.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawRcRadioWaves(
    ctx: CanvasRenderingContext2D,
    tanks: Tank[],
    clockSec: number
  ): void {
    for (let i = 0; i < tanks.length; i++) {
      const tank = tanks[i]!;
      if (!tank.alive || tank.activeRcMissileId === null) continue;

      ctx.save();
      ctx.strokeStyle = tank.palette.body;
      ctx.lineWidth = 1.6;
      for (let ring = 0; ring < 2; ring++) {
        const phase = (clockSec * 1.9 + ring * 0.5) % 1;
        ctx.globalAlpha = (1 - phase) * 0.55;
        ctx.beginPath();
        ctx.arc(tank.x, tank.y, 16 + phase * 20, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawTanks(ctx: CanvasRenderingContext2D, tanks: Tank[]): void {
    for (let i = 0; i < tanks.length; i++) {
      const tank = tanks[i]!;
      if (!tank.alive) continue;
      drawTankEntity(ctx, tank);
    }
  }

  private drawBullets(ctx: CanvasRenderingContext2D, bullets: Bullet[]): void {
    for (let i = 0; i < bullets.length; i++) {
      const b = bullets[i]!;
      const timeLeft = b.maxAge - b.age;
      const fade = timeLeft < 0.28 ? Math.max(0.1, timeLeft / 0.28) : 1;

      ctx.save();
      ctx.globalAlpha = fade;
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.radius * (0.7 + 0.3 * fade), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawFragBombs(ctx: CanvasRenderingContext2D, bombs: FragBomb[]): void {
    for (let i = 0; i < bombs.length; i++) {
      const b = bombs[i]!;
      const ratio = b.age / FRAG_BOMB_FUSE;
      const blinkRate = 6 + ratio * 22;
      const blink = Math.sin(b.age * blinkRate * Math.PI) > 0;

      ctx.save();
      ctx.translate(b.x, b.y);

      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.beginPath();
      ctx.arc(1.5, 2, b.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#222222';
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, b.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = blink ? '#ff3b30' : '#ff9500';
      ctx.beginPath();
      ctx.arc(0, 0, 2.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }

  private drawMissiles(ctx: CanvasRenderingContext2D, missiles: Missile[]): void {
    for (let i = 0; i < missiles.length; i++) {
      const m = missiles[i]!;
      ctx.save();
      ctx.translate(m.x, m.y);
      ctx.rotate(m.angle);

      // Deterministic flame flicker freezes cleanly when paused
      const flameLen = 6.5 + Math.sin(m.age * 58 + m.id) * 2.4;
      ctx.fillStyle = '#ff9800';
      ctx.beginPath();
      ctx.moveTo(-7, -2.5);
      ctx.lineTo(-7 - flameLen, 0);
      ctx.lineTo(-7, 2.5);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = m.kind === 'homing' && m.armed ? m.smokeColor : '#444444';
      ctx.beginPath();
      ctx.moveTo(-7, -5.5);
      ctx.lineTo(-2, -2.5);
      ctx.lineTo(-7, -2);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-7, 5.5);
      ctx.lineTo(-2, 2.5);
      ctx.lineTo(-7, 2);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#f2f2f2';
      ctx.strokeStyle = '#222222';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(8.5, 0);
      ctx.lineTo(3, -3.2);
      ctx.lineTo(-7, -3.2);
      ctx.lineTo(-7, 3.2);
      ctx.lineTo(3, 3.2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = m.kind === 'rc' ? '#e53935' : m.armed ? m.smokeColor : '#666666';
      ctx.beginPath();
      ctx.moveTo(8.5, 0);
      ctx.lineTo(3, -3);
      ctx.lineTo(3, 3);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
    }
  }

  private drawBeams(ctx: CanvasRenderingContext2D, beams: BeamEffect[]): void {
    for (let i = 0; i < beams.length; i++) {
      const b = beams[i]!;
      if (b.points.length < 2) continue;
      const t = 1 - b.age / b.maxAge;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (b.kind === 'laser') {
        ctx.globalAlpha = t * 0.55;
        ctx.strokeStyle = '#ff2222';
        ctx.lineWidth = b.width * 2.4 * t + 2;
        tracePolyline(ctx, b.points);
        ctx.stroke();

        ctx.globalAlpha = Math.min(1, t * 1.4);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1.5, b.width * 0.7 * t);
        tracePolyline(ctx, b.points);
        ctx.stroke();
      } else {
        ctx.globalAlpha = t * 0.45;
        ctx.strokeStyle = COLORS.deathRayOuter;
        ctx.lineWidth = b.width * 2.1 * t + 4;
        tracePolyline(ctx, b.points);
        ctx.stroke();

        ctx.globalAlpha = Math.min(1, t * 1.3);
        ctx.strokeStyle = '#67e8f9';
        ctx.lineWidth = b.width * t + 2;
        tracePolyline(ctx, b.points);
        ctx.stroke();

        ctx.globalAlpha = Math.min(1, t * 1.6);
        ctx.strokeStyle = COLORS.deathRayCore;
        ctx.lineWidth = Math.max(2, b.width * 0.55 * t);
        tracePolyline(ctx, b.points);
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        for (const pt of b.piercePoints) {
          ctx.globalAlpha = t;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 4.5 * t + 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
    }
  }

  private drawParticles(ctx: CanvasRenderingContext2D, particles: Particle[]): void {
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i]!;
      const life = 1 - p.age / p.maxAge;
      if (life <= 0) continue;

      ctx.save();
      ctx.globalAlpha = p.alpha * life;

      if (p.shape === 'ring') {
        const radius = p.size + (1 - life) * 26;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1, 3.5 * life);
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.shape === 'rect') {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        ctx.strokeStyle = 'rgba(0,0,0,0.35)';
        ctx.lineWidth = 0.8;
        const s = p.size * (0.5 + 0.5 * life);
        ctx.fillRect(-s * 0.5, -s * 0.4, s, s * 0.8);
        ctx.strokeRect(-s * 0.5, -s * 0.4, s, s * 0.8);
      } else if (p.shape === 'spark') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
        ctx.stroke();
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (0.55 + 0.55 * (1 - life * 0.4)), 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  }

  private drawCallouts(ctx: CanvasRenderingContext2D, callouts: FloatingCallout[]): void {
    if (callouts.length === 0) return;
    ctx.save();
    ctx.font = '900 12px "Liberation Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < callouts.length; i++) {
      const c = callouts[i]!;
      const life = 1 - c.age / c.maxAge;
      if (life <= 0) continue;
      ctx.globalAlpha = Math.min(1, life * 1.6);
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.strokeText(c.text, c.x, c.y);
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, c.x, c.y);
    }
    ctx.restore();
  }

  private drawMouseReticle(
    ctx: CanvasRenderingContext2D,
    reticle: MouseReticleState,
    maze: Maze
  ): void {
    if (
      reticle.x < -12 ||
      reticle.y < -12 ||
      reticle.x > maze.width + 12 ||
      reticle.y > maze.height + 12
    ) {
      return;
    }
    ctx.save();
    ctx.translate(reticle.x, reticle.y);
    ctx.strokeStyle = reticle.color;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
    ctx.moveTo(-11, 0);
    ctx.lineTo(-4.5, 0);
    ctx.moveTo(4.5, 0);
    ctx.lineTo(11, 0);
    ctx.moveTo(0, -11);
    ctx.lineTo(0, -4.5);
    ctx.moveTo(0, 4.5);
    ctx.lineTo(0, 11);
    ctx.stroke();
    ctx.restore();
  }
}

function tracePolyline(ctx: CanvasRenderingContext2D, pts: Vec2[]): void {
  ctx.beginPath();
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i]!.x, pts[i]!.y);
  }
}

/**
 * Draws a crisp top-down vector tank with treads, hull, Laika cyber-detailing,
 * and custom weapon barrel attachments.
 */
export function drawTankEntity(ctx: CanvasRenderingContext2D, tank: Tank): void {
  const halfL = TANK_LENGTH * 0.5;
  const halfW = TANK_WIDTH * 0.5;

  ctx.save();
  ctx.translate(tank.x, tank.y);

  // Subtle ground drop shadow
  ctx.save();
  ctx.translate(2.2, 2.8);
  ctx.rotate(tank.angle);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
  ctx.fillRect(-halfL, -halfW, TANK_LENGTH, TANK_WIDTH);
  ctx.restore();

  ctx.rotate(tank.angle);

  // Treads
  const treadH = 5.5;
  ctx.fillStyle = tank.palette.tread;
  ctx.strokeStyle = '#1b1b1b';
  ctx.lineWidth = 1.4;
  ctx.fillRect(-halfL, -halfW, TANK_LENGTH, treadH);
  ctx.strokeRect(-halfL, -halfW, TANK_LENGTH, treadH);
  ctx.fillRect(-halfL, halfW - treadH, TANK_LENGTH, treadH);
  ctx.strokeRect(-halfL, halfW - treadH, TANK_LENGTH, treadH);

  // Animated track notches
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.lineWidth = 1.1;
  const step = 6;
  const offset = ((tank.treadOffset % step) + step) % step;
  for (let tx = -halfL + offset; tx < halfL - 1; tx += step) {
    ctx.beginPath();
    ctx.moveTo(tx, -halfW + 1);
    ctx.lineTo(tx, -halfW + treadH - 1);
    ctx.moveTo(tx, halfW - treadH + 1);
    ctx.lineTo(tx, halfW - 1);
    ctx.stroke();
  }

  // Main chassis hull
  const bodyW = TANK_WIDTH - 7.5;
  const bodyL = TANK_LENGTH - 3;
  ctx.fillStyle = tank.palette.body;
  ctx.strokeStyle = '#1e1e1e';
  ctx.lineWidth = 1.8;
  ctx.fillRect(-bodyL * 0.5, -bodyW * 0.5, bodyL, bodyW);

  // Top bevel highlight
  ctx.fillStyle = tank.palette.light;
  ctx.fillRect(-bodyL * 0.5 + 1.5, -bodyW * 0.5 + 1.5, bodyL - 3, 3.2);

  // Rear engine vent detail
  ctx.fillStyle = tank.palette.dark;
  ctx.fillRect(-bodyL * 0.5 + 2.5, -bodyW * 0.5 + 4, 4.5, bodyW - 8);

  // Laika exposed wiring hatch on rear chassis
  if (tank.isLaika) {
    ctx.fillStyle = '#1b1e22';
    ctx.fillRect(-bodyL * 0.5 + 2, -5, 6.5, 10);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = '#ff3b30';
    ctx.beginPath();
    ctx.moveTo(-bodyL * 0.5 + 3, -3.5);
    ctx.lineTo(-bodyL * 0.5 + 7.5, -1);
    ctx.stroke();
    ctx.strokeStyle = '#38bdf8';
    ctx.beginPath();
    ctx.moveTo(-bodyL * 0.5 + 3, 3);
    ctx.lineTo(-bodyL * 0.5 + 7.5, 1.5);
    ctx.stroke();
    ctx.strokeStyle = '#f59e0b';
    ctx.beginPath();
    ctx.moveTo(-bodyL * 0.5 + 3, 0);
    ctx.lineTo(-bodyL * 0.5 + 7.5, -2.5);
    ctx.stroke();
  }

  ctx.strokeStyle = '#1e1e1e';
  ctx.lineWidth = 1.8;
  ctx.strokeRect(-bodyL * 0.5, -bodyW * 0.5, bodyL, bodyW);

  // Rear Booby Trap mine rack if equipped
  if (tank.weapon === 'booby_trap') {
    ctx.fillStyle = '#333333';
    ctx.fillRect(-halfL - 3, -7, 4, 14);
    for (let m = 0; m < tank.weaponAmmo; m++) {
      ctx.fillStyle = '#ff2a2a';
      ctx.beginPath();
      ctx.arc(-halfL - 1, -4.5 + m * 4.5, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawTankBarrel(ctx, tank);

  // Turret cupola
  ctx.fillStyle = tank.palette.body;
  ctx.strokeStyle = '#1e1e1e';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(0, 0, TANK_TURRET_RADIUS, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = tank.palette.light;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(-1, -1, TANK_TURRET_RADIUS - 2.6, Math.PI * 0.9, Math.PI * 1.9);
  ctx.stroke();

  // Laika glowing red sensor eyes on turret front
  if (tank.isLaika) {
    ctx.fillStyle = '#18181b';
    ctx.fillRect(1.5, -5.2, 4.5, 10.4);
    ctx.fillStyle = '#ff2424';
    ctx.beginPath();
    ctx.arc(4, -2.6, 1.7, 0, Math.PI * 2);
    ctx.arc(4, 2.6, 1.7, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawTankBarrel(ctx: CanvasRenderingContext2D, tank: Tank): void {
  const rx = -tank.recoil;
  ctx.save();
  ctx.translate(rx, 0);

  switch (tank.weapon) {
    case 'laser': {
      ctx.fillStyle = '#3b3b3b';
      ctx.strokeStyle = '#1a1a1a';
      ctx.lineWidth = 1.6;
      ctx.fillRect(4, -2.8, TANK_BARREL_LENGTH - 2, 5.6);
      ctx.strokeRect(4, -2.8, TANK_BARREL_LENGTH - 2, 5.6);
      ctx.fillStyle = '#ff2222';
      ctx.fillRect(TANK_BARREL_LENGTH - 1, -3.5, 4.5, 7);
      ctx.strokeRect(TANK_BARREL_LENGTH - 1, -3.5, 4.5, 7);
      break;
    }

    case 'gatling': {
      const chargeFrac = tank.gatlingCharging
        ? Math.min(1, tank.gatlingChargeTimer / GATLING_CHARGE_TIME)
        : tank.gatlingFiring
          ? 1
          : 0;
      const wobble = Math.sin(tank.gatlingBarrelAngle) * 1.2;

      if (chargeFrac > 0.05) {
        ctx.save();
        ctx.globalAlpha = chargeFrac * 0.45;
        ctx.fillStyle = '#ff9800';
        ctx.beginPath();
        ctx.arc(TANK_BARREL_LENGTH - 3, 0, 5 + chargeFrac * 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.fillStyle = chargeFrac > 0.2 ? '#594230' : '#404040';
      ctx.strokeStyle = '#1a1a1a';
      ctx.lineWidth = 1.4;
      for (const oy of [-3.4, 0, 3.4]) {
        ctx.fillRect(4, oy + wobble * 0.25 - 1.3, TANK_BARREL_LENGTH - 3, 2.6);
        ctx.strokeRect(4, oy + wobble * 0.25 - 1.3, TANK_BARREL_LENGTH - 3, 2.6);
      }
      ctx.fillStyle = chargeFrac > 0.1 ? '#ff9800' : '#777777';
      ctx.fillRect(TANK_BARREL_LENGTH - 5, -5.2, 3.5, 10.4);
      ctx.strokeRect(TANK_BARREL_LENGTH - 5, -5.2, 3.5, 10.4);
      break;
    }

    case 'shotgun': {
      // Side-by-side double-barreled shotgun attachment
      ctx.fillStyle = '#3b3b3b';
      ctx.strokeStyle = '#1a1a1a';
      ctx.lineWidth = 1.5;
      ctx.fillRect(4, -5.2, TANK_BARREL_LENGTH - 4, 4.2);
      ctx.strokeRect(4, -5.2, TANK_BARREL_LENGTH - 4, 4.2);
      ctx.fillRect(4, 1.0, TANK_BARREL_LENGTH - 4, 4.2);
      ctx.strokeRect(4, 1.0, TANK_BARREL_LENGTH - 4, 4.2);
      ctx.fillStyle = '#b45309';
      ctx.fillRect(9, -5.6, 4.5, 11.2);
      ctx.strokeRect(9, -5.6, 4.5, 11.2);
      break;
    }

    case 'frag': {
      ctx.fillStyle = '#333333';
      ctx.strokeStyle = '#1a1a1a';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(4, -4);
      ctx.lineTo(TANK_BARREL_LENGTH - 2, -6);
      ctx.lineTo(TANK_BARREL_LENGTH - 2, 6);
      ctx.lineTo(4, 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ff3b30';
      ctx.beginPath();
      ctx.arc(TANK_BARREL_LENGTH - 3.5, 0, 2.4, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'rc_missile':
    case 'homing_missile': {
      ctx.fillStyle = '#555555';
      ctx.strokeStyle = '#1a1a1a';
      ctx.lineWidth = 1.5;
      ctx.fillRect(3, -4.5, TANK_BARREL_LENGTH - 5, 9);
      ctx.strokeRect(3, -4.5, TANK_BARREL_LENGTH - 5, 9);

      ctx.fillStyle = '#f4f4f4';
      ctx.beginPath();
      ctx.moveTo(TANK_BARREL_LENGTH + 4, 0);
      ctx.lineTo(TANK_BARREL_LENGTH - 4, -3.5);
      ctx.lineTo(TANK_BARREL_LENGTH - 4, 3.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = tank.weapon === 'rc_missile' ? '#e53935' : '#22c55e';
      ctx.beginPath();
      ctx.arc(TANK_BARREL_LENGTH - 7, 0, 2, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'death_ray': {
      const chargeFrac = tank.deathRayCharging
        ? Math.min(1, tank.deathRayChargeTimer / DEATH_RAY_CHARGE_TIME)
        : 0;
      ctx.fillStyle = '#2d3748';
      ctx.strokeStyle = '#111111';
      ctx.lineWidth = 1.5;
      ctx.fillRect(4, -5.5, TANK_BARREL_LENGTH - 2, 3);
      ctx.strokeRect(4, -5.5, TANK_BARREL_LENGTH - 2, 3);
      ctx.fillRect(4, 2.5, TANK_BARREL_LENGTH - 2, 3);
      ctx.strokeRect(4, 2.5, TANK_BARREL_LENGTH - 2, 3);

      const orbR = 2.6 + chargeFrac * 4.5;
      ctx.fillStyle = chargeFrac > 0 ? '#67e8f9' : '#22d3ee';
      ctx.beginPath();
      ctx.arc(TANK_BARREL_LENGTH - 4, 0, orbR, 0, Math.PI * 2);
      ctx.fill();
      if (chargeFrac > 0.2) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(TANK_BARREL_LENGTH - 4, 0, orbR * 0.55, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    default: {
      ctx.fillStyle = tank.palette.body;
      ctx.strokeStyle = '#1e1e1e';
      ctx.lineWidth = 1.7;
      ctx.fillRect(4, -TANK_BARREL_WIDTH * 0.5, TANK_BARREL_LENGTH - 4, TANK_BARREL_WIDTH);
      ctx.strokeRect(4, -TANK_BARREL_WIDTH * 0.5, TANK_BARREL_LENGTH - 4, TANK_BARREL_WIDTH);
      break;
    }
  }

  ctx.restore();
}

/**
 * Draws crisp vector silhouettes for all 8 classic power-up weapons.
 */
export function drawWeaponIcon(
  ctx: CanvasRenderingContext2D,
  weapon: SpecialWeaponType,
  size: number
): void {
  const r = size * 0.5;
  ctx.save();
  ctx.strokeStyle = COLORS.crateIcon;
  ctx.fillStyle = COLORS.crateIcon;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (weapon) {
    case 'laser': {
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-r * 0.85, r * 0.7);
      ctx.lineTo(0, -r * 0.65);
      ctx.lineTo(r * 0.8, r * 0.35);
      ctx.stroke();
      ctx.fillStyle = '#d92626';
      ctx.beginPath();
      ctx.arc(r * 0.8, r * 0.35, 2.6, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'gatling': {
      ctx.lineWidth = 2.1;
      for (const y of [-4.5, 0, 4.5]) {
        ctx.beginPath();
        ctx.moveTo(-r * 0.8, y);
        ctx.lineTo(r * 0.2, y);
        ctx.stroke();
      }
      ctx.fillRect(-r * 0.2, -6.5, 3, 13);
      for (const [bx, by] of [
        [r * 0.55, -4],
        [r * 0.85, 0],
        [r * 0.6, 4.5],
      ]) {
        ctx.beginPath();
        ctx.arc(bx!, by!, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'shotgun': {
      // Twin short barrels + wide 5-pellet spread fan
      ctx.fillRect(-r * 0.85, -4.2, r * 0.85, 3.2);
      ctx.fillRect(-r * 0.85, 1.0, r * 0.85, 3.2);
      const pts: Array<[number, number]> = [
        [r * 0.35, -5.5],
        [r * 0.78, -3.5],
        [r * 0.45, 0],
        [r * 0.78, 3.5],
        [r * 0.35, 5.5],
      ];
      for (const [px, py] of pts) {
        ctx.beginPath();
        ctx.arc(px, py, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }

    case 'frag': {
      ctx.beginPath();
      ctx.arc(-1, 2, r * 0.58, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(2, -3);
      ctx.quadraticCurveTo(5, -8, 8, -7);
      ctx.stroke();
      ctx.fillStyle = '#e53935';
      ctx.beginPath();
      ctx.arc(8, -7, 2.3, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'rc_missile': {
      ctx.rotate(-Math.PI * 0.25);
      ctx.beginPath();
      ctx.moveTo(r * 0.85, 0);
      ctx.lineTo(r * 0.2, -3.5);
      ctx.lineTo(-r * 0.65, -3.5);
      ctx.lineTo(-r * 0.65, 3.5);
      ctx.lineTo(r * 0.2, 3.5);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(-r * 0.35, -7, 3.5, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(-r * 0.35, -7, 6.2, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      break;
    }

    case 'homing_missile': {
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-r * 0.95, 0);
      ctx.lineTo(-r * 0.45, 0);
      ctx.moveTo(r * 0.45, 0);
      ctx.lineTo(r * 0.95, 0);
      ctx.moveTo(0, -r * 0.95);
      ctx.lineTo(0, -r * 0.45);
      ctx.moveTo(0, r * 0.45);
      ctx.lineTo(0, r * 0.95);
      ctx.stroke();
      ctx.fillStyle = '#d92626';
      ctx.beginPath();
      ctx.arc(0, 0, 2.6, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'death_ray': {
      ctx.fillStyle = '#777777';
      ctx.fillRect(-1.5, -r * 0.85, 3, r * 1.7);
      ctx.fillStyle = '#0891b2';
      ctx.fillRect(-r * 0.9, -2.6, r * 1.8, 5.2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-r * 0.9, -1, r * 1.8, 2);
      break;
    }

    case 'booby_trap': {
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.48, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 1.8;
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 0.42, Math.sin(a) * r * 0.42);
        ctx.lineTo(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82);
        ctx.stroke();
      }
      ctx.fillStyle = '#e53935';
      ctx.beginPath();
      ctx.arc(0, 0, 2.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
  }

  ctx.restore();
}

/**
 * Renders a standalone miniature vector tank onto a small UI canvas (scorebar & menu buttons).
 */
export function renderTankPreviewCanvas(
  canvas: HTMLCanvasElement,
  palette: TankPalette,
  isLaika: boolean,
  angle = -0.35
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const logicalW = Number(canvas.dataset['w']) || canvas.clientWidth || canvas.width;
  const logicalH = Number(canvas.dataset['h']) || canvas.clientHeight || canvas.height;
  canvas.dataset['w'] = String(logicalW);
  canvas.dataset['h'] = String(logicalH);
  canvas.style.width = `${logicalW}px`;
  canvas.style.height = `${logicalH}px`;
  canvas.width = Math.floor(logicalW * dpr);
  canvas.height = Math.floor(logicalH * dpr);

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, logicalW, logicalH);

  const scale = Math.min(logicalW / 56, logicalH / 46);
  ctx.translate(logicalW * 0.5 - 2, logicalH * 0.5);
  ctx.scale(scale, scale);

  const dummyTank: Tank = {
    id: 0,
    name: '',
    isAI: isLaika,
    isLaika,
    palette,
    x: 0,
    y: 0,
    angle,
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

  drawTankEntity(ctx, dummyTank);
  ctx.restore();
}
