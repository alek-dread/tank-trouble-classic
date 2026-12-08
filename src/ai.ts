// SPDX-License-Identifier: GPL-3.0-or-later
// Laika AI engine: BFS navigation, threat evasion, weapon tactics, and difficulty tuning.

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
  AiDifficulty,
  Bullet,
  Crate,
  FragBomb,
  LandMine,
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

interface DifficultyProfile {
  baseCooldown: number;
  laserCooldown: number;
  threatLookahead: number;
  maxBulletBounces: number;
  bulletSweepSteps: number;
  laserSweepSteps: number;
  aimTolerance: number;
  laserTolerance: number;
  searchInterval: number;
  refineAim: boolean;
  crateWeight: number;
}

const DIFFICULTY_PROFILES: Record<AiDifficulty, DifficultyProfile> = {
  normal: {
    baseCooldown: 0.78,
    laserCooldown: 0.65,
    threatLookahead: 0.52,
    maxBulletBounces: 1,
    bulletSweepSteps: 32,
    laserSweepSteps: 48,
    aimTolerance: 0.11,
    laserTolerance: 0.06,
    searchInterval: 0.2,
    refineAim: false,
    crateWeight: 0.9,
  },
  classic: {
    baseCooldown: 0.52,
    laserCooldown: 0.45,
    threatLookahead: 0.74,
    maxBulletBounces: 2,
    bulletSweepSteps: 48,
    laserSweepSteps: 84,
    aimTolerance: 0.085,
    laserTolerance: 0.04,
    searchInterval: 0.14,
    refineAim: false,
    crateWeight: 1.15,
  },
  ace: {
    baseCooldown: 0.36,
    laserCooldown: 0.32,
    threatLookahead: 0.9,
    maxBulletBounces: 2,
    bulletSweepSteps: 64,
    laserSweepSteps: 120,
    aimTolerance: 0.065,
    laserTolerance: 0.03,
    searchInterval: 0.1,
    refineAim: true,
    crateWeight: 1.4,
  },
};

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
    mines: LandMine[],
    crates: Crate[],
    difficulty: AiDifficulty,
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
    const prof = DIFFICULTY_PROFILES[difficulty];

    mem.pathTimer -= dt;
    mem.shootCooldown -= dt;
    mem.aimHoldTimer -= dt;
    mem.shotSearchTimer -= dt;

    // 0. Active RC Missile guidance via BFS pathfinding
    if (tank.activeRcMissileId !== null) {
      const m = missiles.find((ms) => ms.id === tank.activeRcMissileId);
      const enemy = findNearestEnemy(tank, tanks);
      if (m && enemy) {
        let target: Vec2 = { x: enemy.x, y: enemy.y };
        if (!hasLineOfSight(m.x, m.y, enemy.x, enemy.y, maze)) {
          const mCell = worldToCell(maze, m.x, m.y);
          const eCell = worldToCell(maze, enemy.x, enemy.y);
          const path = findMazePath(maze, mCell.col, mCell.row, eCell.col, eCell.row);
          if (path.length > 0) target = path[0]!;
        }
        const diff = angleDiff(m.angle, Math.atan2(target.y - m.y, target.x - m.x));
        if (diff < -0.1) empty.left = true;
        else if (diff > 0.1) empty.right = true;
        if (dist(m.x, m.y, enemy.x, enemy.y) < 28) empty.firePressed = true;
      }
      return empty;
    }

    // 0b. Active Frag Bomb detonation: only detonate when enemy is in LOS & safe from self
    if (tank.activeFragId !== null) {
      const bomb = fragBombs.find((b) => b.id === tank.activeFragId);
      const enemy = findNearestEnemy(tank, tanks);
      if (bomb && enemy) {
        const dEnemy = dist(bomb.x, bomb.y, enemy.x, enemy.y);
        const dSelf = dist(bomb.x, bomb.y, tank.x, tank.y);
        if (
          dEnemy < 105 &&
          dSelf > 75 &&
          hasLineOfSight(bomb.x, bomb.y, enemy.x, enemy.y, maze)
        ) {
          empty.firePressed = true;
          return empty;
        }
      }
    }

    const enemy = findNearestEnemy(tank, tanks);
    if (!enemy) return empty;

    // 1. Stuck detection & wiggle recovery (paused while deliberately aiming in place)
    const moved = dist(tank.x, tank.y, mem.lastX, mem.lastY);
    mem.lastX = tank.x;
    mem.lastY = tank.y;
    const isAimingInPlace = mem.aimAngle !== null && mem.aimHoldTimer > 0;
    if (moved < 0.25 && !tank.gatlingCharging && !tank.deathRayCharging && !isAimingInPlace) {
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

    // 2. Threat evasion (incoming bullets, missiles, nearby frag bombs & triggered mines)
    const threat = findImmediateThreat(tank, bullets, fragBombs, missiles, mines, maze, prof);
    if (threat) {
      const perpA = threat.escapeAxis + Math.PI * 0.5;
      const perpB = threat.escapeAxis - Math.PI * 0.5;
      const probeDist = 42;
      const clearA = hasLineOfSight(
        tank.x,
        tank.y,
        tank.x + Math.cos(perpA) * probeDist,
        tank.y + Math.sin(perpA) * probeDist,
        maze
      );
      const clearB = hasLineOfSight(
        tank.x,
        tank.y,
        tank.x + Math.cos(perpB) * probeDist,
        tank.y + Math.sin(perpB) * probeDist,
        maze
      );

      let dodgeAngle = threat.directEscape ? threat.escapeAxis : perpA;
      if (!threat.directEscape) {
        if (clearA && !clearB) dodgeAngle = perpA;
        else if (clearB && !clearA) dodgeAngle = perpB;
        else {
          dodgeAngle =
            Math.abs(angleDiff(tank.angle, perpA)) < Math.abs(angleDiff(tank.angle, perpB))
              ? perpA
              : perpB;
        }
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

    // 3. Offensive Shot Check
    const canFireMore =
      tank.weapon !== 'standard' ||
      bullets.filter((b) => b.ownerId === tank.id && b.countsTowardCap).length <
        MAX_STANDARD_BULLETS - 1;

    if (canFireMore && mem.shootCooldown <= 0) {
      // Booby Trap: lay mine in corridor when enemy is within hunting distance
      if (tank.weapon === 'booby_trap' && dist(tank.x, tank.y, enemy.x, enemy.y) < 230) {
        empty.firePressed = true;
        mem.shootCooldown = 0.7;
        return empty;
      }

      // Homing Missile: launch down an open corridor with clearance so it won't immediately rebound
      if (tank.weapon === 'homing_missile') {
        const clearAhead = hasLineOfSight(
          tank.x,
          tank.y,
          tank.x + Math.cos(tank.angle) * 76,
          tank.y + Math.sin(tank.angle) * 76,
          maze
        );
        if (clearAhead) {
          empty.firePressed = true;
          mem.shootCooldown = 0.6;
          return empty;
        }
      }

      // Death Ray: fire straight through thin interior walls!
      if (tank.weapon === 'death_ray') {
        const directAngle = Math.atan2(enemy.y - tank.y, enemy.x - tank.x);
        const test = traceDeathRay(tank.x, tank.y, directAngle, maze, tanks, tank.id);
        if (test.hitTankIds.includes(enemy.id)) {
          const diff = angleDiff(tank.angle, directAngle);
          if (Math.abs(diff) < 0.07) {
            empty.firePressed = true;
            mem.shootCooldown = 0.6;
          } else {
            if (diff < 0) empty.left = true;
            else empty.right = true;
          }
          return empty;
        }
      }

      // Shotgun: devastating on direct LOS within medium-close range
      if (
        tank.weapon === 'shotgun' &&
        dist(tank.x, tank.y, enemy.x, enemy.y) < 270 &&
        hasLineOfSight(tank.x, tank.y, enemy.x, enemy.y, maze)
      ) {
        const direct = Math.atan2(enemy.y - tank.y, enemy.x - tank.x);
        mem.aimAngle = direct;
        mem.aimHoldTimer = 0.4;
      } else if (mem.shotSearchTimer <= 0) {
        mem.shotSearchTimer = prof.searchInterval;
        const shot = findBestShotAngle(tank, enemy, tanks, maze, prof);
        if (shot !== null) {
          mem.aimAngle = shot;
          mem.aimHoldTimer = 0.42;
        }
      }
    }

    // Execute aimed shot
    if (mem.aimAngle !== null && mem.aimHoldTimer > 0 && mem.shootCooldown <= 0) {
      const diff = angleDiff(tank.angle, mem.aimAngle);
      const tolerance = tank.weapon === 'laser' ? prof.laserTolerance : prof.aimTolerance;
      if (Math.abs(diff) <= tolerance) {
        if (isShotSafeForSelf(tank, tank.angle, maze, tanks)) {
          empty.firePressed = true;
          mem.shootCooldown =
            tank.weapon === 'laser'
              ? prof.laserCooldown
              : prof.baseCooldown + random() * 0.22;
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

    // 4. BFS corridor navigation (contest nearby crates when holding standard cannon)
    if (mem.pathTimer <= 0) {
      mem.pathTimer = 0.26 + random() * 0.12;
      const myCell = worldToCell(maze, tank.x, tank.y);

      let goalCell = worldToCell(maze, enemy.x, enemy.y);
      if (tank.weapon === 'standard' && crates.length > 0) {
        let bestCrate: Crate | null = null;
        let bestD = Infinity;
        const dEnemy = dist(tank.x, tank.y, enemy.x, enemy.y);
        for (const c of crates) {
          const d = dist(tank.x, tank.y, c.x, c.y);
          if (d < bestD && d < dEnemy * prof.crateWeight) {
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

    while (mem.path.length > 1 && dist(tank.x, tank.y, mem.path[0]!.x, mem.path[0]!.y) < 26) {
      mem.path.shift();
    }

    const wp = mem.path.length > 0 ? mem.path[0]! : { x: enemy.x, y: enemy.y };
    const distToEnemy = dist(tank.x, tank.y, enemy.x, enemy.y);

    // Keep slight standoff spacing unless wielding Shotgun
    const minStandoff = tank.weapon === 'shotgun' ? 42 : 70;
    if (distToEnemy < minStandoff && hasLineOfSight(tank.x, tank.y, enemy.x, enemy.y, maze)) {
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

function findImmediateThreat(
  tank: Tank,
  bullets: Bullet[],
  fragBombs: FragBomb[],
  missiles: Missile[],
  mines: LandMine[],
  maze: Maze,
  prof: DifficultyProfile
): { escapeAxis: number; directEscape: boolean } | null {
  const dangerRadius = TANK_LENGTH * 0.74;

  // Triggered mine right nearby -> flee directly away
  for (const mine of mines) {
    if (!mine.triggered) continue;
    if (dist(mine.x, mine.y, tank.x, tank.y) < 82) {
      return {
        escapeAxis: Math.atan2(tank.y - mine.y, tank.x - mine.x),
        directEscape: true,
      };
    }
  }

  // Incoming bullets in clear line of sight
  for (const b of bullets) {
    if (b.ownerId === tank.id && b.kind !== 'shrapnel' && !b.leftOwnerHull) continue;
    const rx = tank.x - b.x;
    const ry = tank.y - b.y;
    const vSq = b.vx * b.vx + b.vy * b.vy;
    if (vSq < 1) continue;
    const tClosest = (rx * b.vx + ry * b.vy) / vSq;
    if (tClosest < 0 || tClosest > prof.threatLookahead) continue;
    const cx = b.x + b.vx * tClosest;
    const cy = b.y + b.vy * tClosest;
    if (
      dist(cx, cy, tank.x, tank.y) < dangerRadius &&
      hasLineOfSight(b.x, b.y, tank.x, tank.y, maze)
    ) {
      return { escapeAxis: Math.atan2(b.vy, b.vx), directEscape: false };
    }
  }

  // Nearby active Frag Bomb -> move away!
  for (const bomb of fragBombs) {
    if (bomb.ownerId === tank.id && !bomb.leftOwnerHull) continue;
    if (
      dist(bomb.x, bomb.y, tank.x, tank.y) < 92 &&
      hasLineOfSight(bomb.x, bomb.y, tank.x, tank.y, maze)
    ) {
      return {
        escapeAxis: Math.atan2(tank.y - bomb.y, tank.x - bomb.x),
        directEscape: true,
      };
    }
  }

  // Incoming missiles
  for (const m of missiles) {
    if (m.ownerId === tank.id && !m.leftOwnerHull) continue;
    if (
      dist(m.x, m.y, tank.x, tank.y) < 125 &&
      hasLineOfSight(m.x, m.y, tank.x, tank.y, maze)
    ) {
      return { escapeAxis: m.angle, directEscape: false };
    }
  }

  return null;
}

function findBestShotAngle(
  tank: Tank,
  enemy: Tank,
  tanks: Tank[],
  maze: Maze,
  prof: DifficultyProfile
): number | null {
  const isLaser = tank.weapon === 'laser';
  const maxLen = isLaser ? LASER_BEAM_LENGTH * 0.94 : 450;
  const maxBounces = isLaser ? Math.min(9, LASER_MAX_BOUNCES) : prof.maxBulletBounces;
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

  // 2. Angular sweep for 1-2 bounce bank shots (or multi-bounce Laser shots)
  const steps = isLaser ? prof.laserSweepSteps : prof.bulletSweepSteps;
  const stepSize = (Math.PI * 2) / steps;
  let bestAngle: number | null = null;
  let bestDist = Infinity;

  for (let i = 0; i < steps; i++) {
    const a = direct + i * stepSize;
    const res = traceFromMuzzle(a, maxBounces);
    if (res.hitTankId === enemy.id && res.totalLength < bestDist) {
      if (isShotSafeForSelf(tank, a, maze, tanks)) {
        bestDist = res.totalLength;
        bestAngle = a;
      }
    }
  }

  // Ace difficulty refines the winning bank-shot angle to center squarely on target
  if (bestAngle !== null && prof.refineAim) {
    const baseBest = bestAngle;
    const offsets = [-0.4, -0.2, 0.2, 0.4];
    for (const f of offsets) {
      const cand = baseBest + f * stepSize;
      const res = traceFromMuzzle(cand, maxBounces);
      if (res.hitTankId === enemy.id && res.totalLength < bestDist) {
        if (isShotSafeForSelf(tank, cand, maze, tanks)) {
          bestDist = res.totalLength;
          bestAngle = cand;
        }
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
