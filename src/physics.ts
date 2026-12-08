// SPDX-License-Identifier: GPL-3.0-or-later
// Tank movement, wall sliding, projectile CCD and ray tracing.

import {
  TANK_BARREL_LENGTH,
  TANK_FORWARD_SPEED,
  TANK_LENGTH,
  TANK_REVERSE_SPEED,
  TANK_TURN_SPEED,
  TANK_WIDTH,
} from './constants';
import {
  angleDiff,
  circleIntersectsObb,
  clamp,
  dist,
  rayVsAabb,
  rayVsObb,
  satObbVsAabb,
  satObbVsObb,
  sweptCircleVsRect,
} from './math';
import type {
  Maze,
  PierceRayResult,
  PlayerInputState,
  ProjectileStepResult,
  RayBounceResult,
  Tank,
  Vec2,
} from './types';

const HALF_LEN = TANK_LENGTH * 0.5;
const HALF_WID = TANK_WIDTH * 0.5;

/**
 * Applies one tick of driving/turning input, then resolves wall overlap so the
 * tank slides along walls instead of stopping dead.
 */
export function updateTankMovement(
  tank: Tank,
  input: PlayerInputState,
  maze: Maze,
  dt: number
): void {
  if (!tank.alive) return;

  // Tank cannot move while frozen (Laser fire recoil, Death Ray charge, or steering RC Missile)
  if (
    tank.freezeTimer > 0 ||
    tank.activeRcMissileId !== null ||
    tank.deathRayCharging
  ) {
    tank.vx = 0;
    tank.vy = 0;
    return;
  }

  let turnRate = 0;
  let driveSpeed = 0;
  const prevAngle = tank.angle;

  if (input.useMouse) {
    if (input.mouseActive) {
      const dx = input.mouseX - tank.x;
      const dy = input.mouseY - tank.y;
      const d = Math.hypot(dx, dy);

      if (d > 10) {
        const targetAngle = Math.atan2(dy, dx);
        const diff = angleDiff(tank.angle, targetAngle);

        if (input.mouseReverse) {
          // Right button: back away from the cursor while keeping it behind the tank
          const revDiff = angleDiff(tank.angle, targetAngle + Math.PI);
          const maxTurn = TANK_TURN_SPEED * dt;
          tank.angle += clamp(revDiff, -maxTurn, maxTurn);
          driveSpeed = -TANK_REVERSE_SPEED;
        } else {
          // Turn toward the cursor; drive once it is roughly ahead
          const maxTurn = TANK_TURN_SPEED * 1.15 * dt;
          tank.angle += clamp(diff, -maxTurn, maxTurn);
          if (d > 18 && Math.abs(diff) < Math.PI * 0.62) {
            driveSpeed = TANK_FORWARD_SPEED * clamp((d - 16) / 36, 0.35, 1);
          }
        }
      }
    }
    turnRate = angleDiff(prevAngle, tank.angle) / dt;
  } else {
    if (input.left) turnRate -= TANK_TURN_SPEED;
    if (input.right) turnRate += TANK_TURN_SPEED;
    if (input.forward) driveSpeed += TANK_FORWARD_SPEED;
    if (input.backward) driveSpeed -= TANK_REVERSE_SPEED;
    tank.angle += turnRate * dt;
  }

  // Rotating next to a wall can overlap it; push out before translating
  if (turnRate !== 0) resolveTankWalls(tank, maze, 3);

  const vx = Math.cos(tank.angle) * driveSpeed;
  const vy = Math.sin(tank.angle) * driveSpeed;
  tank.vx = vx;
  tank.vy = vy;
  tank.x += vx * dt;
  tank.y += vy * dt;

  if (Math.abs(driveSpeed) > 1 || Math.abs(turnRate) > 0.1) {
    tank.treadOffset = (tank.treadOffset + driveSpeed * dt + turnRate * 4 * dt) % 12;
  }

  resolveTankWalls(tank, maze, 5);
}

export function resolveTankWalls(tank: Tank, maze: Maze, iterations = 4): void {
  for (let iter = 0; iter < iterations; iter++) {
    let anyHit = false;
    for (let i = 0; i < maze.walls.length; i++) {
      const wall = maze.walls[i]!;
      const mtv = satObbVsAabb(tank.x, tank.y, tank.angle, HALF_LEN, HALF_WID, wall);
      if (mtv) {
        tank.x += mtv.x;
        tank.y += mtv.y;
        anyHit = true;
      }
    }
    if (!anyHit) break;
  }

  // Keep inside overall maze bounding box safety clamp
  tank.x = clamp(tank.x, maze.wallThickness + HALF_WID, maze.width - maze.wallThickness - HALF_WID);
  tank.y = clamp(tank.y, maze.wallThickness + HALF_WID, maze.height - maze.wallThickness - HALF_WID);
}

/**
 * Separates overlapping tanks using their real oriented boxes, then re-resolves
 * walls so a push can never shove a tank into geometry.
 */
export function resolveTankPairs(tanks: Tank[], maze: Maze): void {
  for (let i = 0; i < tanks.length; i++) {
    const a = tanks[i]!;
    if (!a.alive) continue;
    for (let j = i + 1; j < tanks.length; j++) {
      const b = tanks[j]!;
      if (!b.alive) continue;
      const mtv = satObbVsObb(a.x, a.y, a.angle, b.x, b.y, b.angle, HALF_LEN, HALF_WID);
      if (!mtv) continue;
      a.x -= mtv.x * 0.5;
      a.y -= mtv.y * 0.5;
      b.x += mtv.x * 0.5;
      b.y += mtv.y * 0.5;
      resolveTankWalls(a, maze, 5);
      resolveTankWalls(b, maze, 5);
    }
  }
}

/**
 * Computes a safe projectile spawn position & direction from a tank's barrel.
 * Traces from turret center to muzzle tip; if the barrel pokes into a wall,
 * reflects the spawn point & velocity immediately so shots NEVER clip through walls!
 */
export function computeSafeMuzzleSpawn(
  tank: Tank,
  angle: number,
  radius: number,
  maze: Maze
): { x: number; y: number; dirX: number; dirY: number; bouncedImmediately: boolean } {
  const dirX = Math.cos(angle);
  const dirY = Math.sin(angle);
  const distToTip = TANK_BARREL_LENGTH + 1.5;

  const dx = dirX * distToTip;
  const dy = dirY * distToTip;

  let bestT = Infinity;
  let bestNx = 0;
  let bestNy = 0;

  for (let i = 0; i < maze.walls.length; i++) {
    const hit = sweptCircleVsRect(tank.x, tank.y, dx, dy, radius, maze.walls[i]!);
    if (hit && hit.t < bestT) {
      bestT = hit.t;
      bestNx = hit.nx;
      bestNy = hit.ny;
    }
  }

  if (bestT <= 1) {
    // Barrel tip is against/inside a wall -> reflect off the wall cleanly!
    const eps = 0.6;
    const hx = tank.x + dx * bestT + bestNx * eps;
    const hy = tank.y + dy * bestT + bestNy * eps;
    const dot = dirX * bestNx + dirY * bestNy;
    const rdx = dirX - 2 * dot * bestNx;
    const rdy = dirY - 2 * dot * bestNy;
    const remDist = distToTip * (1 - bestT) * 0.35;
    return {
      x: hx + rdx * remDist,
      y: hy + rdy * remDist,
      dirX: rdx,
      dirY: rdy,
      bouncedImmediately: true,
    };
  }

  return {
    x: tank.x + dx,
    y: tank.y + dy,
    dirX,
    dirY,
    bouncedImmediately: false,
  };
}

/**
 * Computes a wall-safe drop position directly behind a tank (used by Booby Trap)
 * so mines never clip into or across an interior maze wall.
 */
export function computeSafeRearDrop(
  tank: Tank,
  dropDist: number,
  radius: number,
  maze: Maze
): Vec2 {
  const dx = -Math.cos(tank.angle) * dropDist;
  const dy = -Math.sin(tank.angle) * dropDist;

  let bestT = Infinity;
  let bestNx = 0;
  let bestNy = 0;

  for (let i = 0; i < maze.walls.length; i++) {
    const hit = sweptCircleVsRect(tank.x, tank.y, dx, dy, radius, maze.walls[i]!);
    if (hit && hit.t < bestT) {
      bestT = hit.t;
      bestNx = hit.nx;
      bestNy = hit.ny;
    }
  }

  if (bestT <= 1) {
    const safeT = Math.max(0, bestT - 0.02);
    return {
      x: tank.x + dx * safeT + bestNx * 0.5,
      y: tank.y + dy * safeT + bestNy * 0.5,
    };
  }

  return {
    x: clamp(tank.x + dx, maze.wallThickness + radius, maze.width - maze.wallThickness - radius),
    y: clamp(tank.y + dy, maze.wallThickness + radius, maze.height - maze.wallThickness - radius),
  };
}

/**
 * Advances a bouncing circle projectile with exact continuous collision detection (CCD).
 * Returns bounce count and the exact traversed polyline (used for swept tank hit detection).
 */
export function stepBouncingProjectile(
  proj: { x: number; y: number; vx: number; vy: number; radius: number },
  maze: Maze,
  dt: number
): ProjectileStepResult {
  const trail: Vec2[] = [{ x: proj.x, y: proj.y }];
  let remTime = dt;
  let bounces = 0;
  const maxSubBounces = 5;

  for (let b = 0; b < maxSubBounces && remTime > 1e-6; b++) {
    const dx = proj.vx * remTime;
    const dy = proj.vy * remTime;

    let bestT = Infinity;
    let bestNx = 0;
    let bestNy = 0;

    for (let i = 0; i < maze.walls.length; i++) {
      const hit = sweptCircleVsRect(proj.x, proj.y, dx, dy, proj.radius, maze.walls[i]!);
      if (hit && hit.t < bestT) {
        bestT = hit.t;
        bestNx = hit.nx;
        bestNy = hit.ny;
      }
    }

    if (bestT <= 1) {
      // Advance to contact point with tiny separation bias
      const safeT = Math.max(0, bestT - 1e-4);
      proj.x += dx * safeT + bestNx * 0.25;
      proj.y += dy * safeT + bestNy * 0.25;
      trail.push({ x: proj.x, y: proj.y });

      // Exact specular reflection with speed preservation across repeated bounces
      const speedBefore = Math.hypot(proj.vx, proj.vy);
      const dot = proj.vx * bestNx + proj.vy * bestNy;
      if (dot < 0) {
        proj.vx -= 2 * dot * bestNx;
        proj.vy -= 2 * dot * bestNy;
        const speedAfter = Math.hypot(proj.vx, proj.vy);
        if (speedAfter > 1e-6 && speedBefore > 1e-6) {
          const k = speedBefore / speedAfter;
          proj.vx *= k;
          proj.vy *= k;
        }
      }

      bounces++;
      remTime *= 1 - bestT;
    } else {
      proj.x += dx;
      proj.y += dy;
      trail.push({ x: proj.x, y: proj.y });
      break;
    }
  }

  return { bounces, trail };
}

export function isCircleHittingTank(
  px: number,
  py: number,
  radius: number,
  tank: Tank
): boolean {
  if (!tank.alive) return false;
  return circleIntersectsObb(
    px,
    py,
    radius,
    tank.x,
    tank.y,
    tank.angle,
    HALF_LEN - 1,
    HALF_WID - 1
  );
}

/**
 * Checks whether any segment of a projectile's swept path intersected a tank's OBB,
 * catching fast grazing and corner-bounce hits that endpoint-only checks can miss.
 */
export function isTrailHittingTank(
  trail: Vec2[],
  radius: number,
  tank: Tank
): boolean {
  if (!tank.alive || trail.length === 0) return false;
  if (trail.length === 1) {
    return isCircleHittingTank(trail[0]!.x, trail[0]!.y, radius, tank);
  }
  for (let i = 0; i < trail.length - 1; i++) {
    const a = trail[i]!;
    const b = trail[i + 1]!;
    const segDx = b.x - a.x;
    const segDy = b.y - a.y;
    const segLen = Math.hypot(segDx, segDy);
    if (segLen < 1e-4) {
      if (isCircleHittingTank(b.x, b.y, radius, tank)) return true;
      continue;
    }
    const hit = rayVsObb(
      a.x,
      a.y,
      segDx / segLen,
      segDy / segLen,
      segLen,
      tank.x,
      tank.y,
      tank.angle,
      HALF_LEN - 1,
      HALF_WID - 1,
      radius
    );
    if (hit !== null) return true;
  }
  return false;
}

/**
 * Traces a bouncing ray (Laser sight, Laser beam, Laika shot planning).
 * `wallPad` inflates walls so a ray can approximate a projectile of that radius.
 */
export function traceBouncingRay(
  originX: number,
  originY: number,
  angle: number,
  maxLength: number,
  maxBounces: number,
  maze: Maze,
  tanks: Tank[],
  ignoreOwnerId: number | null,
  checkTanks: boolean,
  wallPad = 0.5
): RayBounceResult {
  const points: Vec2[] = [{ x: originX, y: originY }];
  let ox = originX;
  let oy = originY;
  let dx = Math.cos(angle);
  let dy = Math.sin(angle);
  let remaining = maxLength;
  let totalLength = 0;

  for (let bounce = 0; bounce <= maxBounces && remaining > 0.5; bounce++) {
    let wallT = remaining;
    let wallNx = 0;
    let wallNy = 0;
    let hitWall = false;

    for (let i = 0; i < maze.walls.length; i++) {
      const hit = rayVsAabb(ox, oy, dx, dy, wallT, maze.walls[i]!, wallPad);
      if (hit && hit.t < wallT) {
        wallT = hit.t;
        wallNx = hit.nx;
        wallNy = hit.ny;
        hitWall = true;
      }
    }

    let tankT = wallT;
    let hitTankId: number | null = null;

    if (checkTanks) {
      for (let i = 0; i < tanks.length; i++) {
        const t = tanks[i]!;
        if (!t.alive) continue;
        // Ignore owner on the very first segment so the beam doesn't hit our own turret
        if (bounce === 0 && ignoreOwnerId === t.id) continue;
        const hitDist = rayVsObb(
          ox,
          oy,
          dx,
          dy,
          tankT,
          t.x,
          t.y,
          t.angle,
          HALF_LEN,
          HALF_WID,
          1.5
        );
        if (hitDist !== null && hitDist < tankT) {
          tankT = hitDist;
          hitTankId = t.id;
        }
      }
    }

    if (hitTankId !== null) {
      const hx = ox + dx * tankT;
      const hy = oy + dy * tankT;
      points.push({ x: hx, y: hy });
      totalLength += tankT;
      return { points, hitTankId, totalLength };
    }

    const segEnd = { x: ox + dx * wallT, y: oy + dy * wallT };
    points.push(segEnd);
    totalLength += wallT;
    remaining -= wallT;

    if (!hitWall || remaining <= 0.5) {
      break;
    }

    // Reflect ray off wall
    const dot = dx * wallNx + dy * wallNy;
    dx -= 2 * dot * wallNx;
    dy -= 2 * dot * wallNy;
    ox = segEnd.x + wallNx * 0.6;
    oy = segEnd.y + wallNy * 0.6;
  }
  return { points, hitTankId: null, totalLength };
}

/**
 * Traces the Death Ray: passes STRAIGHT through thin interior walls (`solid === false`),
 * collecting scorch intersection points, and terminates ONLY at solid outer/cutout
 * boundaries (`solid === true`)! Destroys ALL tanks intersected along the ray!
 */
export function traceDeathRay(
  originX: number,
  originY: number,
  angle: number,
  maze: Maze,
  tanks: Tank[],
  ownerId: number
): PierceRayResult {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const maxDist = Math.hypot(maze.width, maze.height) + 60;

  // Find earliest solid wall hit
  let solidT = maxDist;
  for (let i = 0; i < maze.walls.length; i++) {
    const w = maze.walls[i]!;
    if (!w.solid) continue;
    const hit = rayVsAabb(originX, originY, dx, dy, solidT, w, 0);
    if (hit && hit.t < solidT) {
      solidT = hit.t;
    }
  }

  // Visual beam starts at the emitter tip (unless a solid block is closer)
  const emitterOffset = Math.min(TANK_BARREL_LENGTH - 3, Math.max(0, solidT - 1));

  // Record every thin interior wall intersection ahead of the emitter before solidT
  const piercePoints: Vec2[] = [];
  for (let i = 0; i < maze.walls.length; i++) {
    const w = maze.walls[i]!;
    if (w.solid) continue;
    const hit = rayVsAabb(originX, originY, dx, dy, solidT, w, 0);
    if (hit && hit.t > emitterOffset && hit.t < solidT) {
      piercePoints.push({ x: hit.x, y: hit.y });
    }
  }

  // Check every alive tank (except the shooter) against the thick beam
  const hitTankIds: number[] = [];
  for (let i = 0; i < tanks.length; i++) {
    const t = tanks[i]!;
    if (!t.alive || t.id === ownerId) continue;
    const hitDist = rayVsObb(
      originX,
      originY,
      dx,
      dy,
      solidT,
      t.x,
      t.y,
      t.angle,
      HALF_LEN,
      HALF_WID,
      5.0
    );
    if (hitDist !== null && hitDist <= solidT) {
      hitTankIds.push(t.id);
    }
  }

  return {
    start: { x: originX + dx * emitterOffset, y: originY + dy * emitterOffset },
    end: { x: originX + dx * solidT, y: originY + dy * solidT },
    piercePoints,
    hitTankIds,
  };
}

/**
 * Checks whether a straight line-of-sight exists between two world points without hitting any wall.
 */
export function hasLineOfSight(ax: number, ay: number, bx: number, by: number, maze: Maze): boolean {
  const d = dist(ax, ay, bx, by);
  if (d < 1e-3) return true;
  const dx = (bx - ax) / d;
  const dy = (by - ay) / d;
  for (let i = 0; i < maze.walls.length; i++) {
    const hit = rayVsAabb(ax, ay, dx, dy, d - 1, maze.walls[i]!, 0.5);
    if (hit) return false;
  }
  return true;
}
