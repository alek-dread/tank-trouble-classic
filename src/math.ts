// SPDX-License-Identifier: GPL-3.0-or-later
// Tank Trouble Classic - Geometry, SAT OBB, Continuous Swept Collision & Raycast Math

import type { Vec2, WallRect } from './types';

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function normalizeAngle(a: number): number {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export function angleDiff(from: number, to: number): number {
  return normalizeAngle(to - from);
}

export function distSq(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

export function getTankCorners(
  x: number,
  y: number,
  angle: number,
  halfLen: number,
  halfWid: number
): [Vec2, Vec2, Vec2, Vec2] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const fx = c * halfLen;
  const fy = s * halfLen;
  const rx = -s * halfWid;
  const ry = c * halfWid;
  return [
    { x: x + fx + rx, y: y + fy + ry },
    { x: x + fx - rx, y: y + fy - ry },
    { x: x - fx - rx, y: y - fy - ry },
    { x: x - fx + rx, y: y - fy + ry },
  ];
}

/**
 * Separating Axis Theorem (SAT) collision between an Oriented Bounding Box (tank)
 * and an Axis-Aligned Bounding Box (wall).
 * Returns Minimum Translation Vector (pushing OBB out of AABB) or null if separated.
 */
export function satObbVsAabb(
  cx: number,
  cy: number,
  angle: number,
  halfLen: number,
  halfWid: number,
  rect: WallRect
): Vec2 | null {
  // Fast broadphase rejection using bounding radius
  const maxR = Math.hypot(halfLen, halfWid);
  if (
    cx + maxR < rect.x ||
    cx - maxR > rect.x + rect.w ||
    cy + maxR < rect.y ||
    cy - maxR > rect.y + rect.h
  ) {
    return null;
  }

  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  const rcx = rect.x + rect.w * 0.5;
  const rcy = rect.y + rect.h * 0.5;
  const rhw = rect.w * 0.5;
  const rhh = rect.h * 0.5;

  const dx = cx - rcx;
  const dy = cy - rcy;

  // 4 candidate separating axes: world X, world Y, OBB forward, OBB right
  const axes: Array<[number, number]> = [
    [1, 0],
    [0, 1],
    [cos, sin],
    [-sin, cos],
  ];

  let minOverlap = Infinity;
  let bestAxisX = 0;
  let bestAxisY = 0;

  for (let i = 0; i < 4; i++) {
    const axis = axes[i]!;
    const ax = axis[0];
    const ay = axis[1];

    // Projection of OBB half-extents onto axis
    const projObb =
      Math.abs(ax * cos + ay * sin) * halfLen +
      Math.abs(-ax * sin + ay * cos) * halfWid;

    // Projection of AABB half-extents onto axis
    const projAabb = Math.abs(ax) * rhw + Math.abs(ay) * rhh;

    const centerDist = dx * ax + dy * ay;
    const overlap = projObb + projAabb - Math.abs(centerDist);

    if (overlap <= 0) {
      return null;
    }

    if (overlap < minOverlap) {
      minOverlap = overlap;
      const sign = centerDist >= 0 ? 1 : -1;
      bestAxisX = ax * sign;
      bestAxisY = ay * sign;
    }
  }

  return { x: bestAxisX * minOverlap, y: bestAxisY * minOverlap };
}

/**
 * SAT test between two oriented boxes with identical half extents (tank vs tank).
 * Returns the minimum translation vector that pushes box B away from box A, or null.
 */
export function satObbVsObb(
  ax: number,
  ay: number,
  aAngle: number,
  bx: number,
  by: number,
  bAngle: number,
  halfLen: number,
  halfWid: number
): Vec2 | null {
  const maxR = Math.hypot(halfLen, halfWid) * 2;
  const dx = bx - ax;
  const dy = by - ay;
  if (dx * dx + dy * dy > maxR * maxR) return null;

  const ac = Math.cos(aAngle);
  const as = Math.sin(aAngle);
  const bc = Math.cos(bAngle);
  const bs = Math.sin(bAngle);
  const axes: Array<[number, number]> = [
    [ac, as],
    [-as, ac],
    [bc, bs],
    [-bs, bc],
  ];

  const project = (c: number, s: number, nx: number, ny: number): number =>
    Math.abs(nx * c + ny * s) * halfLen + Math.abs(-nx * s + ny * c) * halfWid;

  let minOverlap = Infinity;
  let bestX = 0;
  let bestY = 0;
  for (const [nx, ny] of axes) {
    const centerDist = dx * nx + dy * ny;
    const overlap = project(ac, as, nx, ny) + project(bc, bs, nx, ny) - Math.abs(centerDist);
    if (overlap <= 0) return null;
    if (overlap < minOverlap) {
      minOverlap = overlap;
      const sign = centerDist >= 0 ? 1 : -1;
      bestX = nx * sign;
      bestY = ny * sign;
    }
  }
  return { x: bestX * minOverlap, y: bestY * minOverlap };
}

/**
 * Point-in-OBB test (with optional radius padding for circle-vs-tank hits).
 */
export function circleIntersectsObb(
  px: number,
  py: number,
  radius: number,
  tx: number,
  ty: number,
  angle: number,
  halfLen: number,
  halfWid: number
): boolean {
  const dx = px - tx;
  const dy = py - ty;
  const c = Math.cos(-angle);
  const s = Math.sin(-angle);
  const localX = dx * c - dy * s;
  const localY = dx * s + dy * c;

  const closestX = clamp(localX, -halfLen, halfLen);
  const closestY = clamp(localY, -halfWid, halfWid);
  const distX = localX - closestX;
  const distY = localY - closestY;
  return distX * distX + distY * distY <= radius * radius;
}

export interface RayHit {
  t: number; // 0..1 fraction along segment (or distance if unit dir)
  nx: number;
  ny: number;
  x: number;
  y: number;
}

/**
 * Ray-vs-AABB intersection. Ray: P(t) = (ox + dx*t, oy + dy*t), t in [0, maxT].
 * Supports expanded AABB by `pad` (Minkowski sum for swept circle).
 */
export function rayVsAabb(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  maxT: number,
  rect: WallRect,
  pad = 0
): RayHit | null {
  const minX = rect.x - pad;
  const minY = rect.y - pad;
  const maxX = rect.x + rect.w + pad;
  const maxY = rect.y + rect.h + pad;

  let tmin = 0;
  let tmax = maxT;
  let hitNx = 0;
  let hitNy = 0;

  if (Math.abs(dx) < 1e-9) {
    if (ox < minX || ox > maxX) return null;
  } else {
    const invD = 1 / dx;
    let t1 = (minX - ox) * invD;
    let t2 = (maxX - ox) * invD;
    let nx = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      nx = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      hitNx = nx;
      hitNy = 0;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  if (Math.abs(dy) < 1e-9) {
    if (oy < minY || oy > maxY) return null;
  } else {
    const invD = 1 / dy;
    let t1 = (minY - oy) * invD;
    let t2 = (maxY - oy) * invD;
    let ny = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      ny = 1;
    }
    if (t1 > tmin) {
      tmin = t1;
      hitNx = 0;
      hitNy = ny;
    }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  if (tmin < 0 || tmin > maxT) return null;

  // If ray started inside expanded AABB (tmin === 0 and normal unset), compute push-out normal
  if (hitNx === 0 && hitNy === 0) {
    const dLeft = Math.abs(ox - minX);
    const dRight = Math.abs(maxX - ox);
    const dTop = Math.abs(oy - minY);
    const dBottom = Math.abs(maxY - oy);
    const m = Math.min(dLeft, dRight, dTop, dBottom);
    if (m === dLeft) hitNx = -1;
    else if (m === dRight) hitNx = 1;
    else if (m === dTop) hitNy = -1;
    else hitNy = 1;
    // Only consider a hit if moving INTO the wall
    if (dx * hitNx + dy * hitNy >= 0) return null;
  }

  return {
    t: tmin,
    nx: hitNx,
    ny: hitNy,
    x: ox + dx * tmin,
    y: oy + dy * tmin,
  };
}

/**
 * Exact swept circle (radius r) against an axis-aligned rectangle (rounded Minkowski sum:
 * 4 face slabs + 4 corner circles of radius r). Prevents sticking on corners and produces
 * accurate 45-degree corner bounces just like original Tank Trouble!
 */
export function sweptCircleVsRect(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  radius: number,
  rect: WallRect
): RayHit | null {
  const minX = rect.x;
  const minY = rect.y;
  const maxX = rect.x + rect.w;
  const maxY = rect.y + rect.h;

  // Fast broadphase check
  const segMinX = Math.min(ox, ox + dx) - radius;
  const segMaxX = Math.max(ox, ox + dx) + radius;
  const segMinY = Math.min(oy, oy + dy) - radius;
  const segMaxY = Math.max(oy, oy + dy) + radius;
  if (segMaxX < minX || segMinX > maxX || segMaxY < minY || segMinY > maxY) {
    return null;
  }

  let bestT = Infinity;
  let bestNx = 0;
  let bestNy = 0;

  // Check 4 straight faces (only when moving toward the face)
  if (dx > 1e-9) {
    const t = (minX - radius - ox) / dx;
    if (t >= 0 && t <= 1 && t < bestT) {
      const y = oy + dy * t;
      if (y >= minY && y <= maxY) {
        bestT = t;
        bestNx = -1;
        bestNy = 0;
      }
    }
  } else if (dx < -1e-9) {
    const t = (maxX + radius - ox) / dx;
    if (t >= 0 && t <= 1 && t < bestT) {
      const y = oy + dy * t;
      if (y >= minY && y <= maxY) {
        bestT = t;
        bestNx = 1;
        bestNy = 0;
      }
    }
  }

  if (dy > 1e-9) {
    const t = (minY - radius - oy) / dy;
    if (t >= 0 && t <= 1 && t < bestT) {
      const x = ox + dx * t;
      if (x >= minX && x <= maxX) {
        bestT = t;
        bestNx = 0;
        bestNy = -1;
      }
    }
  } else if (dy < -1e-9) {
    const t = (maxY + radius - oy) / dy;
    if (t >= 0 && t <= 1 && t < bestT) {
      const x = ox + dx * t;
      if (x >= minX && x <= maxX) {
        bestT = t;
        bestNx = 0;
        bestNy = 1;
      }
    }
  }

  // Check 4 rounded corners (swept ray against circle of radius `radius`)
  const corners: Array<[number, number]> = [
    [minX, minY],
    [maxX, minY],
    [minX, maxY],
    [maxX, maxY],
  ];
  const a = dx * dx + dy * dy;
  if (a > 1e-12) {
    for (let i = 0; i < 4; i++) {
      const corner = corners[i]!;
      const fx = ox - corner[0];
      const fy = oy - corner[1];
      const b = 2 * (fx * dx + fy * dy);
      const c = fx * fx + fy * fy - radius * radius;
      const disc = b * b - 4 * a * c;
      if (disc < 0) continue;
      const sqrtD = Math.sqrt(disc);
      const t = (-b - sqrtD) / (2 * a);
      if (t >= 0 && t <= 1 && t < bestT) {
        const hx = ox + dx * t;
        const hy = oy + dy * t;
        const nx = hx - corner[0];
        const ny = hy - corner[1];
        const nLen = Math.hypot(nx, ny);
        if (nLen > 1e-6) {
          const unx = nx / nLen;
          const uny = ny / nLen;
          if (dx * unx + dy * uny < 0) {
            bestT = t;
            bestNx = unx;
            bestNy = uny;
          }
        }
      }
    }
  }

  if (bestT <= 1) {
    return {
      t: bestT,
      nx: bestNx,
      ny: bestNy,
      x: ox + dx * bestT,
      y: oy + dy * bestT,
    };
  }

  // Fallback if circle started slightly overlapping the rect
  const closestX = clamp(ox, minX, maxX);
  const closestY = clamp(oy, minY, maxY);
  const diffX = ox - closestX;
  const diffY = oy - closestY;
  const dSq = diffX * diffX + diffY * diffY;
  if (dSq < radius * radius) {
    let nx = 0;
    let ny = 0;
    if (dSq > 1e-9) {
      const d = Math.sqrt(dSq);
      nx = diffX / d;
      ny = diffY / d;
    } else {
      const dL = Math.abs(ox - minX);
      const dR = Math.abs(maxX - ox);
      const dT = Math.abs(oy - minY);
      const dB = Math.abs(maxY - oy);
      const m = Math.min(dL, dR, dT, dB);
      if (m === dL) nx = -1;
      else if (m === dR) nx = 1;
      else if (m === dT) ny = -1;
      else ny = 1;
    }
    if (dx * nx + dy * ny < 0) {
      return { t: 0, nx, ny, x: ox, y: oy };
    }
  }

  return null;
}

/**
 * Ray-vs-OBB intersection (for Laser & Death Ray hitscan against tanks).
 * Returns parametric t in [0, maxT] or null.
 */
export function rayVsObb(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  maxT: number,
  tx: number,
  ty: number,
  angle: number,
  halfLen: number,
  halfWid: number,
  pad = 0
): number | null {
  const cos = Math.cos(-angle);
  const sin = Math.sin(-angle);
  const relOx = ox - tx;
  const relOy = oy - ty;
  const lOx = relOx * cos - relOy * sin;
  const lOy = relOx * sin + relOy * cos;
  const lDx = dx * cos - dy * sin;
  const lDy = dx * sin + dy * cos;

  const box: WallRect = {
    x: -halfLen - pad,
    y: -halfWid - pad,
    w: (halfLen + pad) * 2,
    h: (halfWid + pad) * 2,
    solid: true,
  };

  const hit = rayVsAabb(lOx, lOy, lDx, lDy, maxT, box, 0);
  return hit ? hit.t : null;
}
