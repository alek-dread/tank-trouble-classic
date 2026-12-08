// SPDX-License-Identifier: GPL-3.0-or-later
// Laika AI engine: BFS navigation, line-of-sight bullet evasion, and radius-aware bank shots.

import {
  LASER_BEAM_LENGTH,
  LASER_MAX_BOUNCES,
  MAX_STANDARD_BULLETS,
  STANDARD_BULLET_RADIUS,
  TANK_LENGTH,
} from './constants';
import { angleDiff, dist } from './math';
import { findMazePath, worldToCell } from './maze';
import {
  computeSafeMuzzleSpawn,
  hasLineOfSight,
  traceBouncingRay,
  traceDeathRay,
} from './physics';
import { random } from './rng';
import type {
  Bullet,
  Crate,
  FragBomb,
  Maze,
  Missile,
  PlayerInputState,
  Tank,
  Vec2,
} from './types';

interface AiMemory {
  path: Vec2[];
  pathTimer: number;
  aimAngle: number | null;
  aimHoldTimer: number;
  shotSearchTimer: number;
  shootCooldown: number;
  stuckTimer: number;
  lastX: number;
  lastY: number;
  unstuckTimer: number;
  unstuckTurnDir: number;
}

export class LaikaAI {
  private memories = new Map<number, AiMemory>();

  public reset(): void {
    this.memories.clear();
  }

  private getMemory(tank: Tank): AiMemory {
    let mem = this.memories.get(tank.id);
    if (!mem) {
      mem = {
        path: [],
        pathTimer: 0,
        aimAngle: null,
        aimHoldTimer: 0,
        shotSearchTimer: 0,
        shootCooldown: 0.35,
        stuckTimer: 0,
        lastX: tank.x,
        lastY: tank.y,
        unstuckTimer: 0,
        unstuckTurnDir: 1,
      };
      this.memories.set(tank.id, mem);
    }
    return mem;
  }

  public computeInput(
    tank: Tank,
    tanks: Tank[],
    maze: Maze,
    bullets: Bullet[],
    fragBombs: FragBomb[],
    missiles: Missile[],
    crates: Crate[],
    dt: number
  ): PlayerInputState {
    const empty: PlayerInputState = {
      forward: false,
      backward: false,
      left: false,
      right: false,
      fireHeld: false,
      firePressed: false,
      useMouse: false,
      mouseX: 0,
      mouseY: 0,
      mouseActive: false,
      mouseReverse: false,
    };

    if (!tank.alive) return empty;
    const mem = this.getMemory(tank);

    mem.pathTimer -= dt;
    mem.shootCooldown -= dt;
    mem.aimHoldTimer -= dt;
    mem.shotSearchTimer -= dt;

    // 0. If flying an active RC Missile, steer it toward closest enemy!
    if (tank.activeRcMissileId !== null) {
      const m = missiles.find((ms) => ms.id === tank.activeRcMissileId);
      const enemy = findNearestEnemy(tank, tanks);
      if (m && enemy) {
        const mCell = worldToCell(maze, m.x, m.y);
        const eCell = worldToCell(maze, enemy.x, enemy.y);
        const path = findMazePath(maze, mCell.col, mCell.row, eCell.col, eCell.row);
        const target = path.length > 0 ? path[0]! : { x: enemy.x, y: enemy.y };
        const diff = angleDiff(m.angle, Math.atan2(target.y - m.y, target.x - m.x));
        if (diff < -0.1) empty.left = true;
        else if (diff > 0.1) empty.right = true;
        if (dist(m.x, m.y, enemy.x, enemy.y) < 26) empty.firePressed = true;
      }
      return empty;
    }

    // 0b. If we have a Frag Bomb in flight near an enemy (and far from self), detonate it!
    if (tank.activeFragId !== null) {
      const bomb = fragBombs.find((b) => b.id === tank.activeFragId);
      const enemy = findNearestEnemy(tank, tanks);
      if (bomb && enemy) {
        const dEnemy = dist(bomb.x, bomb.y, enemy.x, enemy.y);
        const dSelf = dist(bomb.x, bomb.y, tank.x, tank.y);
        if (dEnemy < 95 && dSelf > 70) {
          empty.firePressed = true;
          return empty;
        }
      }
    }

    const enemy = findNearestEnemy(tank, tanks);
    if (!enemy) return empty;

    // 1. Stuck detection & quick wiggle recovery (paused while deliberately aiming in place)
    const moved = dist(tank.x, tank.y, mem.lastX, mem.lastY);
    mem.lastX = tank.x;
    mem.lastY = tank.y;
    const isAimingInPlace = mem.aimAngle !== null && mem.aimHoldTimer > 0;
    if (
      moved < 0.25 &&
      !tank.gatlingCharging &&
      !tank.deathRayCharging &&
      !isAimingInPlace
    ) {
      mem.stuckTimer += dt;
      if (mem.stuckTimer > 0.55) {
        mem.unstuckTimer = 0.42;
        mem.unstuckTurnDir = random() < 0.5 ? -1 : 1;
        mem.stuckTimer = 0;
      }
    } else {
      mem.stuckTimer = Math.max(0, mem.stuckTimer - dt * 2);
    }

    if (mem.unstuckTimer > 0) {
      mem.unstuckTimer -= dt;
      empty.backward = true;
      if (mem.unstuckTurnDir < 0) empty.left = true;
      else empty.right = true;
      return empty;
    }

    // 2. Bullet & missile evasion (ignores projectiles behind walls)
    const threat = findImmediateBulletThreat(tank, bullets, missiles, maze);
    if (threat) {
      // Steer perpendicular or reverse away from threat line
      const perpA = threat.bulletAngle + Math.PI * 0.5;
      const perpB = threat.bulletAngle - Math.PI * 0.5;
      // Pick the escape side with more open space
      const probeDist = 42;
      const ax = tank.x + Math.cos(perpA) * probeDist;
      const ay = tank.y + Math.sin(perpA) * probeDist;
      const bx = tank.x + Math.cos(perpB) * probeDist;
      const by = tank.y + Math.sin(perpB) * probeDist;
      const clearA = hasLineOfSight(tank.x, tank.y, ax, ay, maze);
      const clearB = hasLineOfSight(tank.x, tank.y, bx, by, maze);

      let dodgeAngle = perpA;
      if (clearA && !clearB) dodgeAngle = perpA;
      else if (clearB && !clearA) dodgeAngle = perpB;
      else {
        dodgeAngle =
          Math.abs(angleDiff(tank.angle, perpA)) < Math.abs(angleDiff(tank.angle, perpB))
            ? perpA
            : perpB;
      }

      const diffFwd = angleDiff(tank.angle, dodgeAngle);
      const diffRev = angleDiff(tank.angle, dodgeAngle + Math.PI);
      if (Math.abs(diffRev) < Math.abs(diffFwd) - 0.35) {
        if (diffRev < -0.14) empty.left = true;
        else if (diffRev > 0.14) empty.right = true;
        empty.backward = true;
      } else {
        if (diffFwd < -0.14) empty.left = true;
        else if (diffFwd > 0.14) empty.right = true;
        empty.forward = true;
      }
      return empty;
    }

    // 3. Offensive Shot Check (Direct, Laser Bounce, Death Ray, or 1-2 Wall Ricochet!)
    const canFireMore =
      tank.weapon !== 'standard' ||
      bullets.filter((b) => b.ownerId === tank.id && b.countsTowardCap).length <
        MAX_STANDARD_BULLETS - 1;

    if (canFireMore && mem.shootCooldown <= 0) {
      // Special case: Booby Trap drops when enemy is behind or in corridor
      if (tank.weapon === 'booby_trap' && dist(tank.x, tank.y, enemy.x, enemy.y) < 220) {
        empty.firePressed = true;
        mem.shootCooldown = 0.7;
        return empty;
      }

      // Special case: Death Ray aims directly through walls!
      if (tank.weapon === 'death_ray') {
        const directAngle = Math.atan2(enemy.y - tank.y, enemy.x - tank.x);
        const test = traceDeathRay(tank.x, tank.y, directAngle, maze, tanks, tank.id);
        if (test.hitTankIds.includes(enemy.id)) {
          const diff = angleDiff(tank.angle, directAngle);
          if (Math.abs(diff) < 0.08) {
            empty.firePressed = true;
            mem.shootCooldown = 0.6;
          } else {
            if (diff < 0) empty.left = true;
            else empty.right = true;
          }
          return empty;
        }
      }

      // Throttled fine-angle search for direct & ricochet bank shots
      if (mem.shotSearchTimer <= 0) {
        mem.shotSearchTimer = 0.14;
        const shot = findBestShotAngle(tank, enemy, tanks, maze);
        if (shot !== null) {
          mem.aimAngle = shot;
          mem.aimHoldTimer = 0.42;
        }
      }
    }

    // Execute aimed shot (stops and pivots cleanly to line up shot)
    if (mem.aimAngle !== null && mem.aimHoldTimer > 0 && mem.shootCooldown <= 0) {
      const diff = angleDiff(tank.angle, mem.aimAngle);
      const tolerance = tank.weapon === 'laser' ? 0.04 : 0.085;
      if (Math.abs(diff) <= tolerance) {
        // Final safety verification so Laika doesn't blow herself up
        if (isShotSafeForSelf(tank, tank.angle, maze, tanks)) {
          empty.firePressed = true;
          mem.shootCooldown = tank.weapon === 'laser' ? 0.45 : 0.52 + random() * 0.25;
          mem.aimAngle = null;
          mem.aimHoldTimer = 0;
        } else {
          mem.aimAngle = null;
        }
      } else {
        if (diff < 0) empty.left = true;
        else empty.right = true;
      }
      return empty;
    }

    // 4. Navigation via BFS (chase nearby crate if standard weapon, otherwise hunt enemy!)
    if (mem.pathTimer <= 0) {
      mem.pathTimer = 0.28 + random() * 0.12;
      const myCell = worldToCell(maze, tank.x, tank.y);

      let goalCell = worldToCell(maze, enemy.x, enemy.y);
      if (tank.weapon === 'standard' && crates.length > 0) {
        let bestCrate: Crate | null = null;
        let bestD = Infinity;
        for (const c of crates) {
          const d = dist(tank.x, tank.y, c.x, c.y);
          if (d < bestD && d < dist(tank.x, tank.y, enemy.x, enemy.y) * 1.15) {
            bestD = d;
            bestCrate = c;
          }
        }
        if (bestCrate) {
          goalCell = { col: bestCrate.col, row: bestCrate.row };
        }
      }

      mem.path = findMazePath(maze, myCell.col, myCell.row, goalCell.col, goalCell.row);
    }

    // Advance along waypoints
    while (mem.path.length > 1 && dist(tank.x, tank.y, mem.path[0]!.x, mem.path[0]!.y) < 26) {
      mem.path.shift();
    }

    const wp = mem.path.length > 0 ? mem.path[0]! : { x: enemy.x, y: enemy.y };
    const distToEnemy = dist(tank.x, tank.y, enemy.x, enemy.y);

    // Don't ram blindly face-first into the player at point-blank distance
    if (distToEnemy < 70 && hasLineOfSight(tank.x, tank.y, enemy.x, enemy.y, maze)) {
      const aimToEnemy = Math.atan2(enemy.y - tank.y, enemy.x - tank.x);
      const diff = angleDiff(tank.angle, aimToEnemy);
      if (diff < -0.1) empty.left = true;
      else if (diff > 0.1) empty.right = true;
      empty.backward = true;
      return empty;
    }

    const desired = Math.atan2(wp.y - tank.y, wp.x - tank.x);
    const diff = angleDiff(tank.angle, desired);
    if (diff < -0.14) empty.left = true;
    else if (diff > 0.14) empty.right = true;

    if (Math.abs(diff) < 0.85) {
      empty.forward = true;
    }

    return empty;
  }
}

function findNearestEnemy(self: Tank, tanks: Tank[]): Tank | null {
  let best: Tank | null = null;
  let bestD = Infinity;
  for (const t of tanks) {
    if (!t.alive || t.id === self.id) continue;
    const d = dist(self.x, self.y, t.x, t.y);
    if (d < bestD) {
      bestD = d;
      best = t;
    }
  }
  return best;
}

function findImmediateBulletThreat(
  tank: Tank,
  bullets: Bullet[],
  missiles: Missile[],
  maze: Maze
): { bulletAngle: number } | null {
  const lookahead = 0.72;
  const dangerRadius = TANK_LENGTH * 0.72;

  for (const b of bullets) {
    if (b.ownerId === tank.id && b.kind !== 'shrapnel' && !b.leftOwnerHull) continue;
    const rx = tank.x - b.x;
    const ry = tank.y - b.y;
    const vSq = b.vx * b.vx + b.vy * b.vy;
    if (vSq < 1) continue;
    const tClosest = (rx * b.vx + ry * b.vy) / vSq;
    if (tClosest < 0 || tClosest > lookahead) continue;
    const cx = b.x + b.vx * tClosest;
    const cy = b.y + b.vy * tClosest;
    if (dist(cx, cy, tank.x, tank.y) < dangerRadius && hasLineOfSight(b.x, b.y, tank.x, tank.y, maze)) {
      return { bulletAngle: Math.atan2(b.vy, b.vx) };
    }
  }

  for (const m of missiles) {
    if (m.ownerId === tank.id && !m.leftOwnerHull) continue;
    if (dist(m.x, m.y, tank.x, tank.y) < 120 && hasLineOfSight(m.x, m.y, tank.x, tank.y, maze)) {
      return { bulletAngle: m.angle };
    }
  }

  return null;
}

function findBestShotAngle(
  tank: Tank,
  enemy: Tank,
  tanks: Tank[],
  maze: Maze
): number | null {
  const isLaser = tank.weapon === 'laser';
  const maxLen = isLaser ? LASER_BEAM_LENGTH * 0.92 : 440;
  const maxBounces = isLaser ? Math.min(8, LASER_MAX_BOUNCES) : 2;
  const radius = isLaser ? 1.5 : STANDARD_BULLET_RADIUS;

  const traceFromMuzzle = (a: number, bounces: number) => {
    const sp = computeSafeMuzzleSpawn(tank, a, radius, maze);
    const launchAngle = Math.atan2(sp.dirY, sp.dirX);
    return traceBouncingRay(
      sp.x,
      sp.y,
      launchAngle,
      maxLen,
      bounces,
      maze,
      tanks,
      sp.bouncedImmediately ? null : tank.id,
      true,
      radius
    );
  };

  // 1. Direct line of sight first
  const direct = Math.atan2(enemy.y - tank.y, enemy.x - tank.x);
  const directRay = traceFromMuzzle(direct, 0);
  if (directRay.hitTankId === enemy.id && isShotSafeForSelf(tank, direct, maze, tanks)) {
    return direct;
  }

  // 2. Finer sweep (5 deg for Laser, 7.5 deg for bullets) for ricochet bank shots
  const steps = isLaser ? 72 : 48;
  let bestAngle: number | null = null;
  let bestDist = Infinity;

  for (let i = 0; i < steps; i++) {
    const a = direct + (i / steps) * Math.PI * 2;
    const res = traceFromMuzzle(a, maxBounces);
    if (res.hitTankId === enemy.id && res.totalLength < bestDist) {
      if (isShotSafeForSelf(tank, a, maze, tanks)) {
        bestDist = res.totalLength;
        bestAngle = a;
      }
    }
  }

  return bestAngle;
}

/**
 * Ensures Laika doesn't fire a shot that immediately bounces back into herself.
 */
function isShotSafeForSelf(tank: Tank, angle: number, maze: Maze, tanks: Tank[]): boolean {
  const isLaser = tank.weapon === 'laser';
  const radius = isLaser ? 1.5 : STANDARD_BULLET_RADIUS;
  const sp = computeSafeMuzzleSpawn(tank, angle, radius, maze);
  const launchAngle = Math.atan2(sp.dirY, sp.dirX);
  const checkLen = isLaser ? LASER_BEAM_LENGTH : 260;
  const checkBounces = isLaser ? LASER_MAX_BOUNCES : 2;
  const res = traceBouncingRay(
    sp.x,
    sp.y,
    launchAngle,
    checkLen,
    checkBounces,
    maze,
    tanks,
    sp.bouncedImmediately ? null : tank.id,
    true,
    radius
  );
  return res.hitTankId !== tank.id;
}
