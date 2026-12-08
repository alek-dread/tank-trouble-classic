// SPDX-License-Identifier: GPL-3.0-or-later
// Tank Trouble Classic - Crisp HiDPI Canvas 2D Vector Renderer

import {
  COLORS,
  CRATE_SIZE,
  DEATH_RAY_CHARGE_TIME,
  FRAG_BOMB_FUSE,
  GATLING_CHARGE_TIME,
  LASER_MAX_BOUNCES,
  LASER_PREVIEW_LENGTH,
  TANK_BARREL_LENGTH,
  TANK_BARREL_WIDTH,
  TANK_LENGTH,
  TANK_TURRET_RADIUS,
  TANK_WIDTH,
} from './constants';
import type { CanvasTransform } from './input';
import { computeSafeMuzzleSpawn, traceBouncingRay } from './physics';
import type {
  BeamEffect,
  Bullet,
  Crate,
  FragBomb,
  LandMine,
  Maze,
  Missile,
  Particle,
  ScorchMark,
  SpecialWeaponType,
  Tank,
  TankPalette,
} from './types';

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
  roundBanner: string | null;
  roundBannerColor: string;
  roundBannerAlpha: number;
  menuBackdrop: boolean;
}

export class GameRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cssWidth = 960;
  private cssHeight = 600;
  private dpr = 1;
  private resizeObserver: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Could not initialize Canvas 2D context');
    this.ctx = ctx;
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

  public render(state: RenderState): CanvasTransform {
    // Cheap DPR check without forcing layout (size changes come via ResizeObserver)
    const curDpr = Math.min(window.devicePixelRatio || 1, 2);
    if (curDpr !== this.dpr) {
      this.syncBackingStore();
    }
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Stark white outer background (authentic Tank Trouble Classic!)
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

    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);

    this.drawMazeFloor(ctx, state.maze);
    this.drawScorches(ctx, state.scorches);
    this.drawCrates(ctx, state.crates);
    this.drawMines(ctx, state.mines);
    this.drawLaserPreviews(ctx, state.tanks, state.maze);
    this.drawTanks(ctx, state.tanks);
    this.drawBullets(ctx, state.bullets);
    this.drawFragBombs(ctx, state.fragBombs);
    this.drawMissiles(ctx, state.missiles);
    this.drawMazeWalls(ctx, state.maze);
    this.drawBeams(ctx, state.beams);
    this.drawParticles(ctx, state.particles);

    ctx.restore();

    // Soft white veil in menu attract mode so menu text pops crisply
    if (state.menuBackdrop) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
    }

    // Subtle classic round-end banner ("DRAW!" / "+1")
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

  private drawMazeFloor(ctx: CanvasRenderingContext2D, maze: Maze): void {
    const cs = maze.cellSize;
    const wt = maze.wallThickness;
    const halfWt = wt * 0.5;

    // Slight 0.6px overlap eliminates Firefox subpixel seams between adjacent floor tiles
    ctx.fillStyle = COLORS.mazeFloor;
    for (let r = 0; r < maze.rows; r++) {
      for (let c = 0; c < maze.cols; c++) {
        if (!maze.cells[r]![c]!.active) continue;
        ctx.fillRect(c * cs + halfWt - 0.6, r * cs + halfWt - 0.6, cs + 1.2, cs + 1.2);
      }
    }
  }

  private drawMazeWalls(ctx: CanvasRenderingContext2D, maze: Maze): void {
    // Subtle crisp floor drop-shadow under walls
    ctx.fillStyle = 'rgba(0, 0, 0, 0.08)';
    for (let i = 0; i < maze.walls.length; i++) {
      const w = maze.walls[i]!;
      ctx.fillRect(w.x + 2, w.y + 2.5, w.w, w.h);
    }

    // Crisp charcoal walls (#4d4d4d)
    ctx.fillStyle = COLORS.mazeWall;
    for (let i = 0; i < maze.walls.length; i++) {
      const w = maze.walls[i]!;
      ctx.fillRect(w.x, w.y, w.w, w.h);
    }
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

  private drawCrates(ctx: CanvasRenderingContext2D, crates: Crate[]): void {
    const half = CRATE_SIZE * 0.5;
    for (let i = 0; i < crates.length; i++) {
      const c = crates[i]!;
      const pop = Math.min(1, c.age / 0.18);
      const scale = 0.65 + 0.35 * (1 - Math.pow(1 - pop, 3));

      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.scale(scale, scale);

      // Ground shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
      ctx.fillRect(-half + 2, -half + 2.5, CRATE_SIZE, CRATE_SIZE);

      // Clean white/light-gray crate tile (classic Tank Trouble look!)
      ctx.fillStyle = COLORS.crateFill;
      ctx.fillRect(-half, -half, CRATE_SIZE, CRATE_SIZE);

      // Inner bevel highlight
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-half + 1.5, -half + 1.5, CRATE_SIZE - 3, CRATE_SIZE - 3);

      // Crisp dark border
      ctx.strokeStyle = COLORS.crateBorder;
      ctx.lineWidth = 2;
      ctx.strokeRect(-half, -half, CRATE_SIZE, CRATE_SIZE);

      // Weapon silhouette icon
      drawWeaponIcon(ctx, c.weapon, CRATE_SIZE * 0.72);
      ctx.restore();
    }
  }

  private drawMines(ctx: CanvasRenderingContext2D, mines: LandMine[]): void {
    for (let i = 0; i < mines.length; i++) {
      const m = mines[i]!;
      // Armed & untriggered Booby Trap is INVISIBLE (signature Tank Trouble mechanic!)
      if (m.armed && !m.triggered) continue;

      ctx.save();
      ctx.translate(m.x, m.y);

      const blink = m.triggered
        ? Math.floor(m.triggerTimer * 28) % 2 === 0
        : Math.floor(m.age * 10) % 2 === 0;

      // Shadow
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.beginPath();
      ctx.arc(1.5, 2, 7.5, 0, Math.PI * 2);
      ctx.fill();

      // Metallic casing
      ctx.fillStyle = '#3c3c3c';
      ctx.strokeStyle = '#1a1a1a';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Warning LED center
      ctx.fillStyle = blink ? '#ff2a2a' : '#7f1d1d';
      ctx.beginPath();
      ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
      ctx.fill();

      // Triggered warning ring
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

      // Shadow
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.beginPath();
      ctx.arc(1.5, 2, b.radius, 0, Math.PI * 2);
      ctx.fill();

      // Heavy iron sphere
      ctx.fillStyle = '#222222';
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, b.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Blinking fuse indicator core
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

      // Flame jet at rear
      const flameLen = 5 + Math.random() * 4;
      ctx.fillStyle = '#ff9800';
      ctx.beginPath();
      ctx.moveTo(-7, -2.5);
      ctx.lineTo(-7 - flameLen, 0);
      ctx.lineTo(-7, 2.5);
      ctx.closePath();
      ctx.fill();

      // Rocket fins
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

      // Fuselage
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

      // Warhead nose tip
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
        // Outer red glow
        ctx.globalAlpha = t * 0.55;
        ctx.strokeStyle = '#ff2222';
        ctx.lineWidth = b.width * 2.4 * t + 2;
        tracePolyline(ctx, b.points);
        ctx.stroke();

        // Crisp bright inner beam
        ctx.globalAlpha = Math.min(1, t * 1.4);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1.5, b.width * 0.7 * t);
        tracePolyline(ctx, b.points);
        ctx.stroke();
      } else {
        // Death Ray: massive cyan-white energy beam cutting through walls!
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

        // Glowing wall-pierce rings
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
}

function tracePolyline(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>): void {
  ctx.beginPath();
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i]!.x, pts[i]!.y);
  }
}

/**
 * Draws a crisp top-down Tank Trouble Classic vector tank with treads, hull,
 * Laika robotic detailing, and custom weapon barrel attachments!
 */
export function drawTankEntity(ctx: CanvasRenderingContext2D, tank: Tank): void {
  const halfL = TANK_LENGTH * 0.5;
  const halfW = TANK_WIDTH * 0.5;

  ctx.save();
  ctx.translate(tank.x, tank.y);

  // Subtle drop shadow in world space
  ctx.save();
  ctx.translate(2.2, 2.8);
  ctx.rotate(tank.angle);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
  ctx.fillRect(-halfL, -halfW, TANK_LENGTH, TANK_WIDTH);
  ctx.restore();

  ctx.rotate(tank.angle);

  // Treads (top & bottom tracks with animated cleats)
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

  // Subtle top bevel highlight
  ctx.fillStyle = tank.palette.light;
  ctx.fillRect(-bodyL * 0.5 + 1.5, -bodyW * 0.5 + 1.5, bodyL - 3, 3.2);

  // Rear engine vent detail
  ctx.fillStyle = tank.palette.dark;
  ctx.fillRect(-bodyL * 0.5 + 2.5, -bodyW * 0.5 + 4, 4.5, bodyW - 8);

  // Laika's signature exposed cybernetic wiring hatch on rear chassis!
  if (tank.isLaika) {
    ctx.fillStyle = '#1b1e22';
    ctx.fillRect(-bodyL * 0.5 + 2, -5, 6.5, 10);
    // Tiny red, blue & copper wires peeking out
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

  // Hull outline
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

  // Barrel / Weapon attachment (drawn with recoil)
  drawTankBarrel(ctx, tank);

  // Turret cupola
  ctx.fillStyle = tank.palette.body;
  ctx.strokeStyle = '#1e1e1e';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(0, 0, TANK_TURRET_RADIUS, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Inner cupola highlight ring
  ctx.strokeStyle = tank.palette.light;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(-1, -1, TANK_TURRET_RADIUS - 2.6, Math.PI * 0.9, Math.PI * 1.9);
  ctx.stroke();

  // Laika's iconic glowing red eyes on turret front!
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
      // Sleek precision laser barrel with glowing red emitter tip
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
      // Rotating multi-barrel Gatling cluster
      const chargeFrac = tank.gatlingCharging
        ? Math.min(1, tank.gatlingChargeTimer / GATLING_CHARGE_TIME)
        : tank.gatlingFiring
          ? 1
          : 0;
      const wobble = Math.sin(tank.gatlingBarrelAngle) * 1.2;
      ctx.fillStyle = chargeFrac > 0.2 ? '#594230' : '#404040';
      ctx.strokeStyle = '#1a1a1a';
      ctx.lineWidth = 1.4;
      for (const oy of [-3.4, 0, 3.4]) {
        ctx.fillRect(4, oy + wobble * 0.25 - 1.3, TANK_BARREL_LENGTH - 3, 2.6);
        ctx.strokeRect(4, oy + wobble * 0.25 - 1.3, TANK_BARREL_LENGTH - 3, 2.6);
      }
      // Barrel clamp band
      ctx.fillStyle = chargeFrac > 0.1 ? '#ff9800' : '#777777';
      ctx.fillRect(TANK_BARREL_LENGTH - 5, -5.2, 3.5, 10.4);
      ctx.strokeRect(TANK_BARREL_LENGTH - 5, -5.2, 3.5, 10.4);
      break;
    }

    case 'frag': {
      // Wide heavy mortar cannon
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
      // Rocket rail with mounted miniature warhead
      ctx.fillStyle = '#555555';
      ctx.strokeStyle = '#1a1a1a';
      ctx.lineWidth = 1.5;
      ctx.fillRect(3, -4.5, TANK_BARREL_LENGTH - 5, 9);
      ctx.strokeRect(3, -4.5, TANK_BARREL_LENGTH - 5, 9);

      // Mounted missile nose sticking out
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
      // Twin-pronged sci-fi Death Ray emitter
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

      // Glowing plasma core between prongs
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
      // Classic Tank Trouble standard barrel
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
 * Draws crisp black vector silhouettes for each of the 7 Classic weapons
 * (used inside ground pickup crates AND in the Settings weapon toggle cards!).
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
      // Classic bouncing laser ray icon (zigzag beam with dot)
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
      // 3-barrel rotary cluster + pellets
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

    case 'frag': {
      // Classic round bomb with spark fuse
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
      // Angled rocket + radio waves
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
      // Target crosshair + missile silhouette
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
      // Piercing beam cutting straight through a vertical wall bar
      ctx.fillStyle = '#777777';
      ctx.fillRect(-1.5, -r * 0.85, 3, r * 1.7);
      ctx.fillStyle = '#0891b2';
      ctx.fillRect(-r * 0.9, -2.6, r * 1.8, 5.2);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-r * 0.9, -1, r * 1.8, 2);
      break;
    }

    case 'booby_trap': {
      // Classic spiky mine / skull-dot trap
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
 * Renders a standalone miniature vector tank onto a small UI canvas (scorebar & menu buttons)
 * so HUD & menu artwork matches the in-game tanks pixel-for-pixel!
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
  };

  drawTankEntity(ctx, dummyTank);
  ctx.restore();
}
