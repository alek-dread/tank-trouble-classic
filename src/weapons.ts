// SPDX-License-Identifier: GPL-3.0-or-later
// Weapons, projectiles, crates, and particle effects.

import {
  ALL_SPECIAL_WEAPONS,
  BOOBY_TRAP_AMMO,
  BOOBY_TRAP_ARM_TIME,
  BOOBY_TRAP_SHRAPNEL_COUNT,
  BOOBY_TRAP_SHRAPNEL_LIFETIME,
  BOOBY_TRAP_SHRAPNEL_SPEED,
  BOOBY_TRAP_TRIGGER_DELAY,
  BOOBY_TRAP_TRIGGER_RADIUS,
  COLORS,
  CRATE_MAX_ACTIVE,
  CRATE_PICKUP_RADIUS,
  DEATH_RAY_BEAM_WIDTH,
  DEATH_RAY_CHARGE_TIME,
  DEATH_RAY_EFFECT_DURATION,
  FRAG_BOMB_FUSE,
  FRAG_BOMB_RADIUS,
  FRAG_BOMB_SPEED,
  FRAG_SHRAPNEL_COUNT,
  FRAG_SHRAPNEL_LIFETIME,
  FRAG_SHRAPNEL_RADIUS,
  FRAG_SHRAPNEL_SPEED,
  GATLING_BULLET_LIFETIME,
  GATLING_BULLET_RADIUS,
  GATLING_BULLET_SPEED,
  GATLING_CHARGE_TIME,
  GATLING_SHOT_COUNT,
  GATLING_SHOT_INTERVAL,
  GATLING_SPREAD_RAD,
  HOMING_MISSILE_ARMED_SPEED,
  HOMING_MISSILE_ARM_TIME,
  HOMING_MISSILE_LIFETIME,
  HOMING_MISSILE_RADIUS,
  HOMING_MISSILE_SPEED,
  HOMING_MISSILE_TURN_SPEED,
  LASER_BEAM_LENGTH,
  LASER_EFFECT_DURATION,
  LASER_FREEZE_TIME,
  LASER_MAX_BOUNCES,
  MAX_STANDARD_BULLETS,
  RC_MISSILE_LIFETIME,
  RC_MISSILE_RADIUS,
  RC_MISSILE_SPEED,
  RC_MISSILE_TURN_SPEED,
  SHOTGUN_PELLET_COUNT,
  SHOTGUN_PELLET_LIFETIME,
  SHOTGUN_PELLET_RADIUS,
  SHOTGUN_PELLET_SPEED,
  SHOTGUN_SPREAD_RAD,
  STANDARD_BULLET_LIFETIME,
  STANDARD_BULLET_RADIUS,
  STANDARD_BULLET_SPEED,
  STANDARD_FIRE_COOLDOWN,
  TANK_LENGTH,
  WEAPON_LABELS,
} from './constants';
import type { SoundSink } from './audio';
import { angleDiff, clamp, dist } from './math';
import { cellCenter, findMazePath, worldToCell } from './maze';
import {
  computeSafeMuzzleSpawn,
  computeSafeRearDrop,
  hasLineOfSight,
  isCircleHittingTank,
  isTrailHittingTank,
  stepBouncingProjectile,
  traceBouncingRay,
  traceDeathRay,
} from './physics';
import { random } from './rng';
import type {
  BeamEffect,
  Bullet,
  Crate,
  FloatingCallout,
  FragBomb,
  GameMode,
  GameSettings,
  LandMine,
  Maze,
  Missile,
  Particle,
  PlayerInputState,
  ScorchMark,
  SpecialWeaponType,
  Tank,
} from './types';

export interface WorldContext {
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
  sound: SoundSink;
  nextEntityId: () => number;
  killTank: (tank: Tank, killerOwnerId: number | null) => void;
  addShake: (amount: number) => void;
}

const MAX_PARTICLES = 320;
const MAX_SCORCHES = 60;
const MAX_CALLOUTS = 16;

function pushParticle(particles: Particle[], p: Particle): void {
  if (particles.length >= MAX_PARTICLES) {
    particles.shift();
  }
  particles.push(p);
}

function pushScorch(scorches: ScorchMark[], s: ScorchMark): void {
  if (scorches.length >= MAX_SCORCHES) {
    scorches.shift();
  }
  scorches.push(s);
}

export function pushCallout(
  callouts: FloatingCallout[],
  x: number,
  y: number,
  text: string,
  color: string
): void {
  if (callouts.length >= MAX_CALLOUTS) {
    callouts.shift();
  }
  callouts.push({ x, y, text, color, age: 0, maxAge: 0.95 });
}

/**
 * Handles fire input and active weapon charge/firing state for a tank.
 */
export function updateTankWeapons(
  tank: Tank,
  input: PlayerInputState,
  world: WorldContext,
  dt: number
): void {
  if (!tank.alive) return;

  if (tank.fireCooldown > 0) tank.fireCooldown = Math.max(0, tank.fireCooldown - dt);
  if (tank.freezeTimer > 0) tank.freezeTimer = Math.max(0, tank.freezeTimer - dt);
  if (tank.recoil > 0) tank.recoil = Math.max(0, tank.recoil - dt * 26);

  // Ongoing Gatling Gun spin-up or rapid burst
  if (tank.gatlingCharging) {
    tank.gatlingChargeTimer += dt;
    tank.gatlingBarrelAngle += dt * (8 + tank.gatlingChargeTimer * 24);
    if (tank.gatlingChargeTimer >= GATLING_CHARGE_TIME) {
      tank.gatlingCharging = false;
      tank.gatlingFiring = true;
      tank.gatlingShotsLeft = GATLING_SHOT_COUNT;
      tank.gatlingShotTimer = 0;
    }
    return;
  }

  if (tank.gatlingFiring) {
    tank.gatlingBarrelAngle += dt * 32;
    tank.gatlingShotTimer -= dt;
    while (tank.gatlingShotTimer <= 0 && tank.gatlingShotsLeft > 0) {
      fireGatlingPellet(tank, world);
      tank.gatlingShotsLeft--;
      tank.gatlingShotTimer += GATLING_SHOT_INTERVAL;
    }
    if (tank.gatlingShotsLeft <= 0) {
      tank.gatlingFiring = false;
      tank.weapon = 'standard';
      tank.weaponAmmo = 0;
    }
    return;
  }

  // Ongoing Death Ray charge-up
  if (tank.deathRayCharging) {
    tank.deathRayChargeTimer += dt;
    if (tank.deathRayChargeTimer >= DEATH_RAY_CHARGE_TIME) {
      tank.deathRayCharging = false;
      tank.deathRayChargeTimer = 0;
      fireDeathRay(tank, world);
      tank.weapon = 'standard';
      tank.weaponAmmo = 0;
      tank.freezeTimer = 0.2;
    }
    return;
  }

  // Manual detonation of active RC Missile on Fire press
  if (tank.activeRcMissileId !== null) {
    if (input.firePressed) {
      const idx = world.missiles.findIndex((ms) => ms.id === tank.activeRcMissileId);
      if (idx !== -1) {
        const m = world.missiles[idx]!;
        world.missiles.splice(idx, 1);
        detonateMissile(m, world);
      }
      tank.activeRcMissileId = null;
    }
    return;
  }

  // Manual detonation of in-flight Frag Bomb on Fire press
  if (tank.activeFragId !== null) {
    if (input.firePressed) {
      const idx = world.fragBombs.findIndex((b) => b.id === tank.activeFragId);
      if (idx !== -1) {
        const bomb = world.fragBombs[idx]!;
        world.fragBombs.splice(idx, 1);
        detonateFragBomb(bomb, world);
      }
      tank.activeFragId = null;
      return;
    }
  }

  if (!input.firePressed || tank.fireCooldown > 0) return;

  switch (tank.weapon) {
    case 'standard':
      fireStandardBullet(tank, world);
      break;
    case 'laser':
      fireLaser(tank, world);
      break;
    case 'gatling':
      tank.gatlingCharging = true;
      tank.gatlingChargeTimer = 0;
      tank.stats.shotsFired++;
      world.sound.playGatlingCharge(tank.id);
      break;
    case 'frag':
      launchFragBomb(tank, world);
      break;
    case 'rc_missile':
      launchRcMissile(tank, world);
      break;
    case 'homing_missile':
      launchHomingMissile(tank, world);
      break;
    case 'death_ray':
      tank.deathRayCharging = true;
      tank.deathRayChargeTimer = 0;
      tank.stats.shotsFired++;
      world.sound.playDeathRayCharge(tank.id);
      break;
    case 'booby_trap':
      placeBoobyTrap(tank, world);
      break;
    case 'shotgun':
      fireShotgun(tank, world);
      break;
  }
}

function fireStandardBullet(tank: Tank, world: WorldContext): void {
  const activeCount = world.bullets.filter(
    (b) => b.ownerId === tank.id && b.countsTowardCap
  ).length;
  if (activeCount >= MAX_STANDARD_BULLETS) return;

  const spawn = computeSafeMuzzleSpawn(tank, tank.angle, STANDARD_BULLET_RADIUS, world.maze);
  world.bullets.push({
    id: world.nextEntityId(),
    ownerId: tank.id,
    x: spawn.x,
    y: spawn.y,
    vx: spawn.dirX * STANDARD_BULLET_SPEED,
    vy: spawn.dirY * STANDARD_BULLET_SPEED,
    radius: STANDARD_BULLET_RADIUS,
    age: 0,
    maxAge: STANDARD_BULLET_LIFETIME,
    bounces: spawn.bouncedImmediately ? 1 : 0,
    kind: 'standard',
    color: COLORS.bullet,
    countsTowardCap: true,
    leftOwnerHull: spawn.bouncedImmediately,
  });

  tank.stats.shotsFired++;
  tank.fireCooldown = STANDARD_FIRE_COOLDOWN;
  tank.recoil = 3.5;
  spawnMuzzleFlash(spawn.x, spawn.y, tank.angle, world.particles, '#444444');
  world.sound.playCannonFire();
}

function fireShotgun(tank: Tank, world: WorldContext): void {
  for (let i = 0; i < SHOTGUN_PELLET_COUNT; i++) {
    const frac = SHOTGUN_PELLET_COUNT > 1 ? i / (SHOTGUN_PELLET_COUNT - 1) - 0.5 : 0;
    const jitter = (random() - 0.5) * 0.06;
    const angle = tank.angle + frac * SHOTGUN_SPREAD_RAD * 2 + jitter;
    const speed = SHOTGUN_PELLET_SPEED * (0.92 + random() * 0.16);
    const spawn = computeSafeMuzzleSpawn(tank, angle, SHOTGUN_PELLET_RADIUS, world.maze);

    world.bullets.push({
      id: world.nextEntityId(),
      ownerId: tank.id,
      x: spawn.x,
      y: spawn.y,
      vx: spawn.dirX * speed,
      vy: spawn.dirY * speed,
      radius: SHOTGUN_PELLET_RADIUS,
      age: 0,
      maxAge: SHOTGUN_PELLET_LIFETIME,
      bounces: spawn.bouncedImmediately ? 1 : 0,
      kind: 'shotgun',
      color: '#1b1b1b',
      countsTowardCap: false,
      leftOwnerHull: spawn.bouncedImmediately,
    });
  }

  const centerSpawn = computeSafeMuzzleSpawn(tank, tank.angle, 2, world.maze);
  spawnMuzzleFlash(centerSpawn.x, centerSpawn.y, tank.angle, world.particles, '#ff7043');
  spawnSparkBurst(centerSpawn.x, centerSpawn.y, '#ffab40', 6, world.particles);

  tank.stats.shotsFired++;
  tank.weapon = 'standard';
  tank.weaponAmmo = 0;
  tank.fireCooldown = 0.24;
  tank.recoil = 6.5;
  world.addShake(2.2);
  world.sound.playShotgunFire();
}

function fireLaser(tank: Tank, world: WorldContext): void {
  const spawn = computeSafeMuzzleSpawn(tank, tank.angle, 1.5, world.maze);
  const launchAngle = Math.atan2(spawn.dirY, spawn.dirX);
  const res = traceBouncingRay(
    spawn.x,
    spawn.y,
    launchAngle,
    LASER_BEAM_LENGTH,
    LASER_MAX_BOUNCES,
    world.maze,
    world.tanks,
    spawn.bouncedImmediately ? null : tank.id,
    true
  );

  world.beams.push({
    kind: 'laser',
    points: res.points,
    age: 0,
    maxAge: LASER_EFFECT_DURATION,
    width: 4.5,
    piercePoints: [],
  });

  for (let i = 1; i < res.points.length; i++) {
    const pt = res.points[i]!;
    spawnSparkBurst(pt.x, pt.y, '#ff3333', 5, world.particles);
  }

  if (res.hitTankId !== null) {
    const victim = world.tanks.find((t) => t.id === res.hitTankId);
    if (victim && victim.alive) {
      world.killTank(victim, tank.id);
    }
  }

  tank.stats.shotsFired++;
  tank.weapon = 'standard';
  tank.weaponAmmo = 0;
  tank.freezeTimer = LASER_FREEZE_TIME;
  tank.recoil = 5;
  world.addShake(2.0);
  world.sound.playLaserFire();
}

function fireGatlingPellet(tank: Tank, world: WorldContext): void {
  const spread = (random() - 0.5) * 2 * GATLING_SPREAD_RAD;
  const angle = tank.angle + spread;
  const spawn = computeSafeMuzzleSpawn(tank, angle, GATLING_BULLET_RADIUS, world.maze);

  world.bullets.push({
    id: world.nextEntityId(),
    ownerId: tank.id,
    x: spawn.x,
    y: spawn.y,
    vx: spawn.dirX * GATLING_BULLET_SPEED,
    vy: spawn.dirY * GATLING_BULLET_SPEED,
    radius: GATLING_BULLET_RADIUS,
    age: 0,
    maxAge: GATLING_BULLET_LIFETIME,
    bounces: spawn.bouncedImmediately ? 1 : 0,
    kind: 'gatling',
    color: '#222222',
    countsTowardCap: false,
    leftOwnerHull: spawn.bouncedImmediately,
  });

  tank.recoil = 2.5;
  spawnMuzzleFlash(spawn.x, spawn.y, angle, world.particles, '#ff9800');
  world.sound.playGatlingShot();
}

function launchFragBomb(tank: Tank, world: WorldContext): void {
  const spawn = computeSafeMuzzleSpawn(tank, tank.angle, FRAG_BOMB_RADIUS, world.maze);
  const id = world.nextEntityId();
  world.fragBombs.push({
    id,
    ownerId: tank.id,
    x: spawn.x,
    y: spawn.y,
    vx: spawn.dirX * FRAG_BOMB_SPEED,
    vy: spawn.dirY * FRAG_BOMB_SPEED,
    radius: FRAG_BOMB_RADIUS,
    age: 0,
    maxAge: FRAG_BOMB_FUSE,
    leftOwnerHull: spawn.bouncedImmediately,
  });

  tank.stats.shotsFired++;
  tank.activeFragId = id;
  tank.weapon = 'standard';
  tank.weaponAmmo = 0;
  tank.fireCooldown = 0.16;
  tank.recoil = 5;
  world.sound.playFragLaunch();
}

export function detonateFragBomb(bomb: FragBomb, world: WorldContext): void {
  const baseAngle = random() * Math.PI * 2;
  for (let i = 0; i < FRAG_SHRAPNEL_COUNT; i++) {
    const a = baseAngle + (i / FRAG_SHRAPNEL_COUNT) * Math.PI * 2 + (random() - 0.5) * 0.12;
    const spd = FRAG_SHRAPNEL_SPEED * (0.85 + random() * 0.3);
    world.bullets.push({
      id: world.nextEntityId(),
      ownerId: bomb.ownerId,
      x: bomb.x,
      y: bomb.y,
      vx: Math.cos(a) * spd,
      vy: Math.sin(a) * spd,
      radius: FRAG_SHRAPNEL_RADIUS,
      age: 0,
      maxAge: FRAG_SHRAPNEL_LIFETIME,
      bounces: 0,
      kind: 'shrapnel',
      color: '#1b1b1b',
      countsTowardCap: false,
      leftOwnerHull: true,
    });
  }

  pushScorch(world.scorches, { x: bomb.x, y: bomb.y, radius: 16, alpha: 0.25 });
  spawnSparkBurst(bomb.x, bomb.y, '#ff6d00', 14, world.particles);
  pushParticle(world.particles, {
    x: bomb.x,
    y: bomb.y,
    vx: 0,
    vy: 0,
    size: 8,
    angle: 0,
    vAngle: 0,
    age: 0,
    maxAge: 0.25,
    color: '#ffab00',
    shape: 'ring',
    alpha: 0.9,
    drag: 0,
  });

  const owner = world.tanks.find((t) => t.id === bomb.ownerId);
  if (owner && owner.activeFragId === bomb.id) {
    owner.activeFragId = null;
  }
  world.addShake(3.0);
  world.sound.playFragExplode();
}

function launchRcMissile(tank: Tank, world: WorldContext): void {
  const spawn = computeSafeMuzzleSpawn(tank, tank.angle, RC_MISSILE_RADIUS, world.maze);
  const id = world.nextEntityId();
  world.missiles.push({
    id,
    ownerId: tank.id,
    kind: 'rc',
    x: spawn.x,
    y: spawn.y,
    angle: Math.atan2(spawn.dirY, spawn.dirX),
    speed: RC_MISSILE_SPEED,
    age: 0,
    maxAge: RC_MISSILE_LIFETIME,
    armed: true,
    targetTankId: null,
    smokeColor: tank.palette.smoke,
    smokeTimer: 0,
    leftOwnerHull: spawn.bouncedImmediately,
    pathRecalcTimer: 0,
    waypoints: [],
  });

  tank.stats.shotsFired++;
  tank.activeRcMissileId = id;
  tank.weapon = 'standard';
  tank.weaponAmmo = 0;
  tank.fireCooldown = 0.2;
  tank.recoil = 4;
  world.sound.playMissileLaunch();
}

function launchHomingMissile(tank: Tank, world: WorldContext): void {
  const spawn = computeSafeMuzzleSpawn(tank, tank.angle, HOMING_MISSILE_RADIUS, world.maze);
  world.missiles.push({
    id: world.nextEntityId(),
    ownerId: tank.id,
    kind: 'homing',
    x: spawn.x,
    y: spawn.y,
    angle: Math.atan2(spawn.dirY, spawn.dirX),
    speed: HOMING_MISSILE_SPEED,
    age: 0,
    maxAge: HOMING_MISSILE_LIFETIME,
    armed: false,
    targetTankId: null,
    smokeColor: '#9e9e9e',
    smokeTimer: 0,
    leftOwnerHull: spawn.bouncedImmediately,
    pathRecalcTimer: 0,
    waypoints: [],
  });

  tank.stats.shotsFired++;
  tank.weapon = 'standard';
  tank.weaponAmmo = 0;
  tank.fireCooldown = 0.25;
  tank.recoil = 4.5;
  world.sound.playMissileLaunch();
}

function fireDeathRay(tank: Tank, world: WorldContext): void {
  const res = traceDeathRay(tank.x, tank.y, tank.angle, world.maze, world.tanks, tank.id);
  world.beams.push({
    kind: 'death_ray',
    points: [res.start, res.end],
    age: 0,
    maxAge: DEATH_RAY_EFFECT_DURATION,
    width: DEATH_RAY_BEAM_WIDTH,
    piercePoints: res.piercePoints,
  });

  for (const pt of res.piercePoints) {
    spawnSparkBurst(pt.x, pt.y, '#22d3ee', 6, world.particles);
  }
  spawnSparkBurst(res.end.x, res.end.y, '#ffffff', 10, world.particles);

  for (const vid of res.hitTankIds) {
    const victim = world.tanks.find((t) => t.id === vid);
    if (victim && victim.alive) {
      world.killTank(victim, tank.id);
    }
  }

  tank.recoil = 7;
  world.addShake(4.2);
  world.sound.playDeathRayBlast();
}

function placeBoobyTrap(tank: Tank, world: WorldContext): void {
  const dropDist = TANK_LENGTH * 0.5 + 8;
  const pos = computeSafeRearDrop(tank, dropDist, 8.5, world.maze);

  world.mines.push({
    id: world.nextEntityId(),
    ownerId: tank.id,
    x: pos.x,
    y: pos.y,
    age: 0,
    armTime: BOOBY_TRAP_ARM_TIME,
    armed: false,
    triggered: false,
    triggerTimer: 0,
    ownerCleared: false,
  });

  tank.stats.shotsFired++;
  tank.weaponAmmo--;
  tank.fireCooldown = 0.3;
  if (tank.weaponAmmo <= 0) {
    tank.weapon = 'standard';
    tank.weaponAmmo = 0;
  }
  world.sound.playMinePlace();
}

/**
 * Updates all active bullets, frag bombs, missiles, mines, beams, crates, callouts, and particles.
 */
export function updateProjectilesAndEntities(
  world: WorldContext,
  inputsByTankId: Map<number, PlayerInputState>,
  dt: number
): void {
  // 1. Bullets (standard, gatling, shotgun, shrapnel)
  for (let i = world.bullets.length - 1; i >= 0; i--) {
    const b = world.bullets[i]!;
    b.age += dt;
    if (b.age >= b.maxAge) {
      world.bullets.splice(i, 1);
      continue;
    }

    const step = stepBouncingProjectile(b, world.maze, dt);
    if (step.bounces > 0) {
      b.bounces += step.bounces;
      b.leftOwnerHull = true;
      world.sound.playBounce(b.kind !== 'standard');
    }

    if (!b.leftOwnerHull) {
      const owner = world.tanks.find((t) => t.id === b.ownerId);
      if (!owner || !owner.alive || !isCircleHittingTank(b.x, b.y, b.radius + 2, owner)) {
        b.leftOwnerHull = true;
      }
    }

    // Swept tank collision catches fast grazing & corner-bounce impacts cleanly
    let hit = false;
    for (let tIdx = 0; tIdx < world.tanks.length; tIdx++) {
      const tank = world.tanks[tIdx]!;
      if (!tank.alive) continue;
      if (
        tank.id === b.ownerId &&
        b.kind !== 'shrapnel' &&
        (!b.leftOwnerHull || b.age < 0.085)
      ) {
        continue;
      }
      if (isTrailHittingTank(step.trail, b.radius, tank)) {
        world.killTank(tank, b.ownerId);
        hit = true;
        break;
      }
    }

    if (hit) {
      world.bullets.splice(i, 1);
    }
  }

  // 2. Frag Bombs
  for (let i = world.fragBombs.length - 1; i >= 0; i--) {
    const bomb = world.fragBombs[i]!;
    bomb.age += dt;

    const step = stepBouncingProjectile(bomb, world.maze, dt);
    if (step.bounces > 0) {
      bomb.leftOwnerHull = true;
      world.sound.playBounce(false);
    }

    if (!bomb.leftOwnerHull) {
      const owner = world.tanks.find((t) => t.id === bomb.ownerId);
      if (!owner || !owner.alive || !isCircleHittingTank(bomb.x, bomb.y, bomb.radius + 3, owner)) {
        bomb.leftOwnerHull = true;
      }
    }

    let shouldDetonate = bomb.age >= bomb.maxAge;
    if (!shouldDetonate) {
      for (const tank of world.tanks) {
        if (!tank.alive) continue;
        if (tank.id === bomb.ownerId && !bomb.leftOwnerHull && bomb.age < 0.22) continue;
        if (isTrailHittingTank(step.trail, bomb.radius, tank)) {
          shouldDetonate = true;
          break;
        }
      }
    }

    if (shouldDetonate) {
      detonateFragBomb(bomb, world);
      world.fragBombs.splice(i, 1);
    }
  }

  // 3. Missiles (RC & Homing)
  for (let i = world.missiles.length - 1; i >= 0; i--) {
    const m = world.missiles[i]!;
    m.age += dt;
    if (m.age >= m.maxAge) {
      detonateMissile(m, world);
      world.missiles.splice(i, 1);
      continue;
    }

    if (m.kind === 'rc') {
      const owner = world.tanks.find((t) => t.id === m.ownerId);
      if (owner && owner.alive) {
        const inp = inputsByTankId.get(owner.id);
        if (inp) {
          if (inp.useMouse && inp.mouseActive) {
            const targetAngle = Math.atan2(inp.mouseY - m.y, inp.mouseX - m.x);
            const diff = angleDiff(m.angle, targetAngle);
            m.angle += clamp(diff, -RC_MISSILE_TURN_SPEED * dt, RC_MISSILE_TURN_SPEED * dt);
          } else {
            if (inp.left) m.angle -= RC_MISSILE_TURN_SPEED * dt;
            if (inp.right) m.angle += RC_MISSILE_TURN_SPEED * dt;
          }
        }
      }
    } else {
      // Homing Missile: neutral gray bounce for 1.8s, then lock onto closest alive tank
      if (!m.armed && m.age >= HOMING_MISSILE_ARM_TIME) {
        m.armed = true;
        m.speed = HOMING_MISSILE_ARMED_SPEED;
        m.pathRecalcTimer = 0;
        updateHomingTarget(m, world, true);
      }

      if (m.armed) {
        m.pathRecalcTimer -= dt;
        if (m.pathRecalcTimer <= 0) {
          m.pathRecalcTimer = 0.12;
          updateHomingTarget(m, world, false);
        }

        if (m.waypoints.length > 0) {
          while (
            m.waypoints.length > 1 &&
            dist(m.x, m.y, m.waypoints[0]!.x, m.waypoints[0]!.y) < 26
          ) {
            m.waypoints.shift();
          }
          const wp = m.waypoints[0]!;
          const desired = Math.atan2(wp.y - m.y, wp.x - m.x);
          const diff = angleDiff(m.angle, desired);
          m.angle += clamp(
            diff,
            -HOMING_MISSILE_TURN_SPEED * dt,
            HOMING_MISSILE_TURN_SPEED * dt
          );
        }
      }
    }

    const mover = {
      x: m.x,
      y: m.y,
      vx: Math.cos(m.angle) * m.speed,
      vy: Math.sin(m.angle) * m.speed,
      radius: m.kind === 'rc' ? RC_MISSILE_RADIUS : HOMING_MISSILE_RADIUS,
    };
    const step = stepBouncingProjectile(mover, world.maze, dt);
    m.x = mover.x;
    m.y = mover.y;
    if (step.bounces > 0) {
      m.angle = Math.atan2(mover.vy, mover.vx);
      m.leftOwnerHull = true;
      world.sound.playBounce(true);
    }

    m.smokeTimer -= dt;
    if (m.smokeTimer <= 0) {
      m.smokeTimer = 0.032;
      pushParticle(world.particles, {
        x: m.x - Math.cos(m.angle) * 7,
        y: m.y - Math.sin(m.angle) * 7,
        vx: (random() - 0.5) * 18,
        vy: (random() - 0.5) * 18,
        size: 4.5 + random() * 2.5,
        angle: 0,
        vAngle: 0,
        age: 0,
        maxAge: 0.42,
        color: m.smokeColor,
        shape: 'circle',
        alpha: 0.72,
        drag: 3,
      });
    }

    if (!m.leftOwnerHull) {
      const owner = world.tanks.find((t) => t.id === m.ownerId);
      if (!owner || !owner.alive || !isCircleHittingTank(m.x, m.y, mover.radius + 4, owner)) {
        m.leftOwnerHull = true;
      }
    }

    let hitTank: Tank | null = null;
    for (const tank of world.tanks) {
      if (!tank.alive) continue;
      if (tank.id === m.ownerId && !m.leftOwnerHull && m.age < 0.25) continue;
      if (isTrailHittingTank(step.trail, mover.radius + 1, tank)) {
        hitTank = tank;
        break;
      }
    }

    if (hitTank) {
      world.killTank(hitTank, m.ownerId);
      detonateMissile(m, world);
      world.missiles.splice(i, 1);
    }
  }

  // 4. Booby Trap Mines
  for (let i = world.mines.length - 1; i >= 0; i--) {
    const mine = world.mines[i]!;
    mine.age += dt;

    if (!mine.armed && mine.age >= mine.armTime) {
      mine.armed = true;
    }

    if (!mine.ownerCleared) {
      const owner = world.tanks.find((t) => t.id === mine.ownerId);
      if (
        !owner ||
        !owner.alive ||
        dist(mine.x, mine.y, owner.x, owner.y) > BOOBY_TRAP_TRIGGER_RADIUS + 14
      ) {
        mine.ownerCleared = true;
      }
    }

    if (mine.armed && !mine.triggered) {
      for (const tank of world.tanks) {
        if (!tank.alive) continue;
        if (tank.id === mine.ownerId && !mine.ownerCleared) continue;
        if (dist(mine.x, mine.y, tank.x, tank.y) <= BOOBY_TRAP_TRIGGER_RADIUS) {
          mine.triggered = true;
          mine.triggerTimer = BOOBY_TRAP_TRIGGER_DELAY;
          world.sound.playMineTrigger();
          break;
        }
      }
    }

    if (mine.triggered) {
      mine.triggerTimer -= dt;
      if (mine.triggerTimer <= 0) {
        detonateMine(mine, world);
        world.mines.splice(i, 1);
      }
    }
  }

  // 5. Beam visual effects (Laser & Death Ray)
  for (let i = world.beams.length - 1; i >= 0; i--) {
    const beam = world.beams[i]!;
    beam.age += dt;
    if (beam.age >= beam.maxAge) {
      world.beams.splice(i, 1);
    }
  }

  // 6. Crates (pickup check)
  for (let i = world.crates.length - 1; i >= 0; i--) {
    const crate = world.crates[i]!;
    crate.age += dt;
    for (const tank of world.tanks) {
      if (!tank.alive) continue;
      if (
        tank.weapon !== 'standard' ||
        tank.gatlingCharging ||
        tank.gatlingFiring ||
        tank.deathRayCharging ||
        tank.activeRcMissileId !== null ||
        tank.activeFragId !== null
      ) {
        continue;
      }
      if (dist(crate.x, crate.y, tank.x, tank.y) <= CRATE_PICKUP_RADIUS) {
        tank.weapon = crate.weapon;
        tank.weaponAmmo = crate.weapon === 'booby_trap' ? BOOBY_TRAP_AMMO : 1;
        tank.stats.cratesPickedUp++;
        spawnSparkBurst(crate.x, crate.y, tank.palette.body, 8, world.particles);
        pushCallout(
          world.callouts,
          tank.x,
          tank.y - 20,
          WEAPON_LABELS[crate.weapon].name.toUpperCase(),
          tank.palette.dark
        );
        world.sound.playPickup();
        world.crates.splice(i, 1);
        break;
      }
    }
  }

  // 7. Floating callouts
  for (let i = world.callouts.length - 1; i >= 0; i--) {
    const c = world.callouts[i]!;
    c.age += dt;
    c.y -= 24 * dt;
    if (c.age >= c.maxAge) {
      world.callouts.splice(i, 1);
    }
  }

  // 8. Particles
  for (let i = world.particles.length - 1; i >= 0; i--) {
    const p = world.particles[i]!;
    p.age += dt;
    if (p.age >= p.maxAge) {
      world.particles.splice(i, 1);
      continue;
    }
    const damp = Math.max(0, 1 - p.drag * dt);
    p.vx *= damp;
    p.vy *= damp;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.angle += p.vAngle * dt;
  }
}

function updateHomingTarget(
  m: Missile,
  world: WorldContext,
  forceLockBeep: boolean
): void {
  const mCell = worldToCell(world.maze, m.x, m.y);
  let bestTank: Tank | null = null;
  let bestPath: Array<{ x: number; y: number }> = [];
  let bestScore = Infinity;

  for (const tank of world.tanks) {
    if (!tank.alive) continue;
    const tCell = worldToCell(world.maze, tank.x, tank.y);
    const path = findMazePath(world.maze, mCell.col, mCell.row, tCell.col, tCell.row);
    const pathLen = path.length * world.maze.cellSize + dist(m.x, m.y, tank.x, tank.y) * 0.25;
    if (pathLen < bestScore) {
      bestScore = pathLen;
      bestTank = tank;
      bestPath = path;
    }
  }

  if (bestTank) {
    const targetChanged = m.targetTankId !== bestTank.id;
    m.targetTankId = bestTank.id;
    m.smokeColor = bestTank.palette.smoke;

    // Direct line-of-sight shortcut prevents unnecessary cell-center zig-zagging
    if (hasLineOfSight(m.x, m.y, bestTank.x, bestTank.y, world.maze)) {
      m.waypoints = [{ x: bestTank.x, y: bestTank.y }];
    } else {
      m.waypoints = [...bestPath, { x: bestTank.x, y: bestTank.y }];
    }

    if (forceLockBeep || targetChanged) {
      world.sound.playHomingLock();
    }
  }
}

function detonateMissile(m: Missile, world: WorldContext): void {
  const owner = world.tanks.find((t) => t.id === m.ownerId);
  if (owner && owner.activeRcMissileId === m.id) {
    owner.activeRcMissileId = null;
  }

  for (const tank of world.tanks) {
    if (!tank.alive) continue;
    if (dist(m.x, m.y, tank.x, tank.y) < 22) {
      world.killTank(tank, m.ownerId);
    }
  }

  pushScorch(world.scorches, { x: m.x, y: m.y, radius: 13, alpha: 0.22 });
  spawnSparkBurst(m.x, m.y, '#ff5722', 12, world.particles);
  pushParticle(world.particles, {
    x: m.x,
    y: m.y,
    vx: 0,
    vy: 0,
    size: 6,
    angle: 0,
    vAngle: 0,
    age: 0,
    maxAge: 0.22,
    color: '#ff9800',
    shape: 'ring',
    alpha: 0.85,
    drag: 0,
  });
  world.addShake(2.6);
  world.sound.playFragExplode();
}

function detonateMine(mine: LandMine, world: WorldContext): void {
  const baseAngle = random() * Math.PI * 2;
  for (let i = 0; i < BOOBY_TRAP_SHRAPNEL_COUNT; i++) {
    const a = baseAngle + (i / BOOBY_TRAP_SHRAPNEL_COUNT) * Math.PI * 2;
    world.bullets.push({
      id: world.nextEntityId(),
      ownerId: mine.ownerId,
      x: mine.x,
      y: mine.y,
      vx: Math.cos(a) * BOOBY_TRAP_SHRAPNEL_SPEED,
      vy: Math.sin(a) * BOOBY_TRAP_SHRAPNEL_SPEED,
      radius: FRAG_SHRAPNEL_RADIUS,
      age: 0,
      maxAge: BOOBY_TRAP_SHRAPNEL_LIFETIME,
      bounces: 0,
      kind: 'shrapnel',
      color: '#1b1b1b',
      countsTowardCap: false,
      leftOwnerHull: true,
    });
  }

  for (const tank of world.tanks) {
    if (!tank.alive) continue;
    if (dist(mine.x, mine.y, tank.x, tank.y) <= BOOBY_TRAP_TRIGGER_RADIUS + 8) {
      world.killTank(tank, mine.ownerId);
    }
  }

  pushScorch(world.scorches, { x: mine.x, y: mine.y, radius: 15, alpha: 0.26 });
  spawnSparkBurst(mine.x, mine.y, '#ff3d00', 12, world.particles);
  world.addShake(3.0);
  world.sound.playFragExplode();
}

/**
 * Spawns a new weapon crate in an unoccupied maze cell if under max cap.
 */
export function trySpawnCrate(
  world: WorldContext,
  mode: GameMode,
  settings: GameSettings
): void {
  if (world.crates.length >= CRATE_MAX_ACTIVE) return;

  let pool: SpecialWeaponType[];
  if (mode === '1p' && settings.laikaLaserOnly) {
    pool = settings.enabledWeapons.laser ? ['laser'] : [];
  } else {
    pool = ALL_SPECIAL_WEAPONS.filter((w) => settings.enabledWeapons[w]);
  }
  if (pool.length === 0) return;

  const candidates = world.maze.activeCells.filter((cell) => {
    const pos = cellCenter(world.maze, cell.col, cell.row);
    for (const c of world.crates) {
      if (c.col === cell.col && c.row === cell.row) return false;
    }
    for (const t of world.tanks) {
      if (t.alive && dist(pos.x, pos.y, t.x, t.y) < world.maze.cellSize * 0.9) return false;
    }
    return true;
  });

  if (candidates.length === 0) return;
  const chosen = candidates[Math.floor(random() * candidates.length)]!;
  const weapon = pool[Math.floor(random() * pool.length)]!;
  const pos = cellCenter(world.maze, chosen.col, chosen.row);

  world.crates.push({
    id: world.nextEntityId(),
    x: pos.x,
    y: pos.y,
    col: chosen.col,
    row: chosen.row,
    weapon,
    age: 0,
  });
}

/**
 * Spawns tank destruction debris, smoke clouds, and floor scorch mark.
 */
export function spawnTankExplosion(tank: Tank, world: WorldContext): void {
  pushScorch(world.scorches, { x: tank.x, y: tank.y, radius: 22, alpha: 0.28 });

  pushParticle(world.particles, {
    x: tank.x,
    y: tank.y,
    vx: 0,
    vy: 0,
    size: 10,
    angle: 0,
    vAngle: 0,
    age: 0,
    maxAge: 0.32,
    color: '#ff9100',
    shape: 'ring',
    alpha: 0.95,
    drag: 0,
  });

  for (let i = 0; i < 16; i++) {
    const a = random() * Math.PI * 2;
    const spd = 65 + random() * 190;
    const col = i % 3 === 0 ? tank.palette.dark : i % 4 === 0 ? '#333333' : tank.palette.body;
    pushParticle(world.particles, {
      x: tank.x + (random() - 0.5) * 14,
      y: tank.y + (random() - 0.5) * 14,
      vx: Math.cos(a) * spd,
      vy: Math.sin(a) * spd,
      size: 4 + random() * 5,
      angle: random() * Math.PI * 2,
      vAngle: (random() - 0.5) * 14,
      age: 0,
      maxAge: 0.55 + random() * 0.45,
      color: col,
      shape: 'rect',
      alpha: 1,
      drag: 3.4,
    });
  }

  for (let i = 0; i < 14; i++) {
    const a = random() * Math.PI * 2;
    const spd = 20 + random() * 90;
    const isFire = i < 6;
    pushParticle(world.particles, {
      x: tank.x + (random() - 0.5) * 10,
      y: tank.y + (random() - 0.5) * 10,
      vx: Math.cos(a) * spd,
      vy: Math.sin(a) * spd,
      size: isFire ? 7 + random() * 6 : 9 + random() * 8,
      angle: 0,
      vAngle: 0,
      age: 0,
      maxAge: isFire ? 0.25 + random() * 0.15 : 0.6 + random() * 0.45,
      color: isFire ? (i % 2 === 0 ? '#ffea00' : '#ff6d00') : '#555555',
      shape: 'circle',
      alpha: isFire ? 0.95 : 0.65,
      drag: 2.8,
    });
  }
}

function spawnMuzzleFlash(
  x: number,
  y: number,
  angle: number,
  particles: Particle[],
  color: string
): void {
  for (let i = 0; i < 4; i++) {
    const a = angle + (random() - 0.5) * 0.7;
    const spd = 45 + random() * 65;
    pushParticle(particles, {
      x,
      y,
      vx: Math.cos(a) * spd,
      vy: Math.sin(a) * spd,
      size: 2.5 + random() * 2,
      angle: 0,
      vAngle: 0,
      age: 0,
      maxAge: 0.14 + random() * 0.08,
      color,
      shape: 'circle',
      alpha: 0.75,
      drag: 6,
    });
  }
}

function spawnSparkBurst(
  x: number,
  y: number,
  color: string,
  count: number,
  particles: Particle[]
): void {
  for (let i = 0; i < count; i++) {
    const a = random() * Math.PI * 2;
    const spd = 70 + random() * 140;
    pushParticle(particles, {
      x,
      y,
      vx: Math.cos(a) * spd,
      vy: Math.sin(a) * spd,
      size: 2.5 + random() * 2.5,
      angle: a,
      vAngle: 0,
      age: 0,
      maxAge: 0.22 + random() * 0.16,
      color,
      shape: 'spark',
      alpha: 1,
      drag: 5,
    });
  }
}
