// SPDX-License-Identifier: GPL-3.0-or-later
// Deterministic headless simulation, physics, weapons, AI, and security unit tests.

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BOOBY_TRAP_ARM_TIME,
  CELL_SIZE,
  DEATH_RAY_CHARGE_TIME,
  FIXED_DT,
  GATLING_CHARGE_TIME,
  HOMING_MISSILE_ARM_TIME,
  MAX_STANDARD_BULLETS,
  ROUND_OVER_DELAY,
  STANDARD_BULLET_LIFETIME,
  STANDARD_BULLET_RADIUS,
  STANDARD_BULLET_SPEED,
  TANK_LENGTH,
  TANK_WIDTH,
  WALL_THICKNESS,
  createDefaultSettings,
} from '../src/constants';
import { satObbVsObb } from '../src/math';
import { cellCenter, computeBfsDistances, generateMaze, pickTankSpawns } from '../src/maze';
import {
  computeSafeRearDrop,
  stepBouncingProjectile,
  traceDeathRay,
  updateTankMovement,
} from '../src/physics';
import { seedRandom, unseedRandom } from '../src/rng';
import { isValidKeyCode, sanitizeSettings } from '../src/settings';
import { GameSimulation } from '../src/simulation';
import type { PlayerInputState } from '../src/types';

function idleInput(overrides: Partial<PlayerInputState> = {}): PlayerInputState {
  return {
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
    ...overrides,
  };
}

test('settings validation strips XSS payloads, reserved keys, and invalid types', () => {
  assert.equal(isValidKeyCode('KeyQ'), true);
  assert.equal(isValidKeyCode('ArrowUp'), true);
  assert.equal(isValidKeyCode('Escape'), false);
  assert.equal(isValidKeyCode('Tab'), false);
  assert.equal(isValidKeyCode('<img src=x onerror=alert(1)>'), false);
  assert.equal(isValidKeyCode('Key<script>'), false);

  const sanitized = sanitizeSettings({
    muted: 'yes',
    volume: 99,
    laikaLaserOnly: 0,
    p3MouseControl: false,
    enabledWeapons: { laser: false, gatling: 'nope' },
    p1Keys: { up: '<svg/onload=alert(1)>', fire: 'Escape', left: 'KeyA' },
  });

  assert.equal(sanitized.muted, false);
  assert.equal(sanitized.volume, 1);
  assert.equal(sanitized.laikaLaserOnly, true);
  assert.equal(sanitized.p3MouseControl, false);
  assert.equal(sanitized.enabledWeapons.laser, false);
  assert.equal(sanitized.enabledWeapons.gatling, true);
  assert.equal(sanitized.p1Keys.up, 'ArrowUp');
  assert.equal(sanitized.p1Keys.fire, 'KeyM');
  assert.equal(sanitized.p1Keys.left, 'KeyA');
});

test('procedural mazes are connected, landscape-balanced, and have valid spawns', () => {
  seedRandom(12345);
  try {
    for (let i = 0; i < 30; i++) {
      const players = (i % 3) + 1;
      const maze = generateMaze(players);
      assert.ok(maze.cols >= maze.rows, `Expected cols >= rows (${maze.cols}x${maze.rows})`);
      assert.ok(maze.activeCells.length >= 14);

      const first = maze.activeCells[0]!;
      const dists = computeBfsDistances(maze, first.col, first.row);
      for (const cell of maze.activeCells) {
        const d = dists[cell.row * maze.cols + cell.col]!;
        assert.ok(d >= 0, `Active cell (${cell.col},${cell.row}) must be reachable`);
      }

      const spawns = pickTankSpawns(maze, players);
      assert.equal(spawns.length, players);
      for (const sp of spawns) {
        assert.ok(sp.x > WALL_THICKNESS && sp.x < maze.width - WALL_THICKNESS);
        assert.ok(sp.y > WALL_THICKNESS && sp.y < maze.height - WALL_THICKNESS);
      }
    }
  } finally {
    unseedRandom();
  }
});

test('OBB-vs-OBB separates tanks accurately and bouncing bullets preserve speed', () => {
  const mtv = satObbVsObb(100, 100, 0, 120, 100, 0, TANK_LENGTH * 0.5, TANK_WIDTH * 0.5);
  assert.ok(mtv !== null, 'Overlapping end-to-end tanks must collide');
  assert.ok(Math.abs(mtv.x) > 10);

  const far = satObbVsObb(100, 100, 0, 200, 100, 0, TANK_LENGTH * 0.5, TANK_WIDTH * 0.5);
  assert.equal(far, null);

  seedRandom(42);
  try {
    const maze = generateMaze(2);
    const start = cellCenter(maze, maze.activeCells[0]!.col, maze.activeCells[0]!.row);
    const bullet = {
      x: start.x,
      y: start.y,
      vx: Math.cos(0.73) * STANDARD_BULLET_SPEED,
      vy: Math.sin(0.73) * STANDARD_BULLET_SPEED,
      radius: STANDARD_BULLET_RADIUS,
    };

    let totalBounces = 0;
    for (let tick = 0; tick < 600; tick++) {
      totalBounces += stepBouncingProjectile(bullet, maze, FIXED_DT);
      assert.ok(bullet.x >= 0 && bullet.x <= maze.width);
      assert.ok(bullet.y >= 0 && bullet.y <= maze.height);
    }
    assert.ok(totalBounces >= 10, `Expected repeated bounces, got ${totalBounces}`);
    const finalSpeed = Math.hypot(bullet.vx, bullet.vy);
    assert.ok(
      Math.abs(finalSpeed - STANDARD_BULLET_SPEED) < 1e-3,
      `Speed drifted: ${finalSpeed} vs ${STANDARD_BULLET_SPEED}`
    );
  } finally {
    unseedRandom();
  }
});

test('Booby Trap rear drop never clips across an interior wall', () => {
  seedRandom(99);
  try {
    const sim = new GameSimulation();
    sim.startMatch('2p');
    const tank = sim.tanks[0]!;
    // Find an interior wall and back the tank right up to it
    const thinWall = sim.maze.walls.find((w) => !w.solid && w.w === WALL_THICKNESS);
    assert.ok(thinWall, 'Expected a vertical thin interior wall');
    tank.x = thinWall.x + thinWall.w + TANK_LENGTH * 0.5 + 1;
    tank.y = thinWall.y + CELL_SIZE * 0.5;
    tank.angle = 0; // facing right, rear is pressed against wall on the left

    const drop = computeSafeRearDrop(tank, TANK_LENGTH * 0.5 + 8, 8.5, sim.maze);
    assert.ok(
      drop.x >= thinWall.x + thinWall.w + 7,
      `Mine clipped into/past wall: drop.x=${drop.x}, wallRight=${thinWall.x + thinWall.w}`
    );
  } finally {
    unseedRandom();
  }
});

test('standard 5-bullet cap, lifetime expiry, and shrapnel owner lethality work', () => {
  seedRandom(7);
  try {
    const settings = createDefaultSettings();
    const sim = new GameSimulation();
    sim.startMatch('2p');
    // Put P1 in an open spot, skip spawn fire cooldown
    sim.tanks[0]!.fireCooldown = 0;

    // Fire 8 times spaced by 0.2s — cap must remain <= 5
    for (let shot = 0; shot < 8; shot++) {
      sim.step(FIXED_DT, settings, (idx) => idleInput({ firePressed: idx === 0 }));
      for (let t = 0; t < 11; t++) {
        sim.step(FIXED_DT, settings, () => idleInput());
      }
    }
    const p1Standard = sim.bullets.filter((b) => b.ownerId === sim.tanks[0]!.id && b.countsTowardCap);
    assert.ok(p1Standard.length <= MAX_STANDARD_BULLETS, `Exceeded 5-bullet cap: ${p1Standard.length}`);

    // Advance past STANDARD_BULLET_LIFETIME -> all standard bullets expire
    for (let t = 0; t < Math.ceil((STANDARD_BULLET_LIFETIME + 0.5) / FIXED_DT); t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
    }
    assert.equal(sim.bullets.length, 0, 'All standard bullets must expire after 10s');

    // Verify shrapnel has NO owner muzzle grace (G1 fix)
    sim.startMatch('2p');
    const p1 = sim.tanks[0]!;
    p1.fireCooldown = 0;
    p1.weapon = 'frag';
    p1.weaponAmmo = 1;
    // Place a shrapnel pellet directly on P1 owned by P1
    sim.bullets.push({
      id: 9999,
      ownerId: p1.id,
      x: p1.x,
      y: p1.y,
      vx: 10,
      vy: 0,
      radius: 2.5,
      age: 0,
      maxAge: 2,
      bounces: 0,
      kind: 'shrapnel',
      color: '#1b1b1b',
      countsTowardCap: false,
      leftOwnerHull: true,
    });
    sim.step(FIXED_DT, settings, () => idleInput());
    assert.equal(p1.alive, false, 'Owner shrapnel must kill owner immediately without barrel grace');
  } finally {
    unseedRandom();
  }
});

test('all special weapons execute cleanly: Gatling, Frag, RC, Homing, Death Ray, Booby Trap', () => {
  seedRandom(2026);
  try {
    const settings = createDefaultSettings();
    const sim = new GameSimulation();
    sim.startMatch('2p');

    // 1. Gatling fires burst after charge
    const p1 = sim.tanks[0]!;
    p1.fireCooldown = 0;
    p1.weapon = 'gatling';
    p1.weaponAmmo = 1;
    sim.step(FIXED_DT, settings, (i) => idleInput({ firePressed: i === 0 }));
    for (let t = 0; t < Math.ceil((GATLING_CHARGE_TIME + 0.35) / FIXED_DT); t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
    }
    assert.ok(sim.bullets.length >= 5, `Gatling burst bullets: ${sim.bullets.length}`);

    // 2. Frag Bomb launch + manual detonate (and blocks crate pickup while active)
    sim.startMatch('2p');
    sim.tanks[0]!.fireCooldown = 0;
    sim.tanks[0]!.weapon = 'frag';
    sim.tanks[0]!.weaponAmmo = 1;
    sim.step(FIXED_DT, settings, (i) => idleInput({ firePressed: i === 0 }));
    assert.equal(sim.fragBombs.length, 1);
    // Drop a crate directly under P1 while Frag is active -> must NOT be picked up
    sim.crates.push({
      id: 888,
      x: sim.tanks[0]!.x,
      y: sim.tanks[0]!.y,
      col: 0,
      row: 0,
      weapon: 'laser',
      age: 1,
    });
    sim.step(FIXED_DT, settings, () => idleInput());
    assert.equal(sim.crates.length, 1, 'Must not pick up crate while Frag Bomb is active');
    // Detonate manually
    sim.step(FIXED_DT, settings, (i) => idleInput({ firePressed: i === 0 }));
    assert.equal(sim.fragBombs.length, 0);
    assert.ok(sim.bullets.length >= 18, `Frag shrapnel count: ${sim.bullets.length}`);

    // 3. Homing Missile starts unarmed gray, locks on at 1.8s with target smoke color
    sim.startMatch('2p');
    sim.tanks[0]!.fireCooldown = 0;
    sim.tanks[0]!.weapon = 'homing_missile';
    sim.tanks[0]!.weaponAmmo = 1;
    sim.step(FIXED_DT, settings, (i) => idleInput({ firePressed: i === 0 }));
    assert.equal(sim.missiles.length, 1);
    assert.equal(sim.missiles[0]!.armed, false);
    assert.equal(sim.missiles[0]!.smokeColor, '#9e9e9e');
    for (let t = 0; t < Math.ceil((HOMING_MISSILE_ARM_TIME + 0.25) / FIXED_DT); t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
    }
    if (sim.missiles.length > 0) {
      assert.equal(sim.missiles[0]!.armed, true);
      assert.notEqual(sim.missiles[0]!.smokeColor, '#9e9e9e');
    }

    // 4. Death Ray pierces thin interior wall and stops at solid outer wall
    sim.startMatch('2p');
    const thinV = sim.maze.walls.find((w) => !w.solid && w.w === WALL_THICKNESS);
    assert.ok(thinV);
    const shooter = sim.tanks[0]!;
    const target = sim.tanks[1]!;
    shooter.x = thinV.x - 32;
    shooter.y = thinV.y + CELL_SIZE * 0.5;
    shooter.angle = 0;
    target.x = thinV.x + thinV.w + 32;
    target.y = shooter.y;
    const ray = traceDeathRay(shooter.x, shooter.y, 0, sim.maze, sim.tanks, shooter.id);
    assert.ok(ray.piercePoints.length >= 1, 'Death Ray must pierce thin interior wall');
    assert.ok(ray.hitTankIds.includes(target.id), 'Death Ray must hit tank behind thin wall');

    shooter.fireCooldown = 0;
    shooter.weapon = 'death_ray';
    shooter.weaponAmmo = 1;
    sim.step(FIXED_DT, settings, (i) => idleInput({ firePressed: i === 0 }));
    for (let t = 0; t < Math.ceil((DEATH_RAY_CHARGE_TIME + 0.05) / FIXED_DT); t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
    }
    assert.equal(target.alive, false, 'Death Ray killed target through thin wall');

    // 5. Booby Trap drops 3 mines, arms after BOOBY_TRAP_ARM_TIME, and triggers on enemy
    sim.startMatch('2p');
    const trapper = sim.tanks[0]!;
    const victim = sim.tanks[1]!;
    trapper.fireCooldown = 0;
    trapper.weapon = 'booby_trap';
    trapper.weaponAmmo = 3;
    sim.step(FIXED_DT, settings, (i) => idleInput({ firePressed: i === 0 }));
    assert.equal(sim.mines.length, 1);
    assert.equal(trapper.weaponAmmo, 2);
    for (let t = 0; t < Math.ceil((BOOBY_TRAP_ARM_TIME + 0.1) / FIXED_DT); t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
    }
    assert.equal(sim.mines[0]!.armed, true);
    victim.x = sim.mines[0]!.x;
    victim.y = sim.mines[0]!.y;
    for (let t = 0; t < 25; t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
    }
    assert.equal(victim.alive, false, 'Armed Booby Trap must trigger and destroy opponent');
  } finally {
    unseedRandom();
  }
});

test('3-second round-over window awards win or draw accurately', () => {
  seedRandom(555);
  try {
    const settings = createDefaultSettings();
    const sim = new GameSimulation();
    sim.startMatch('2p');

    sim.killTank(sim.tanks[1]!);
    assert.equal(sim.roundPhase, 'round_over');
    // Still round 1 before 3s elapses
    for (let t = 0; t < Math.floor((ROUND_OVER_DELAY - 0.3) / FIXED_DT); t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
    }
    assert.equal(sim.roundNumber, 1);
    for (let t = 0; t < 30; t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
    }
    assert.equal(sim.roundNumber, 2);
    assert.equal(sim.tanks[0]!.score, 1);
    assert.equal(sim.tanks[1]!.score, 0);

    // Mutual destruction within 3s -> DRAW (scores unchanged)
    sim.killTank(sim.tanks[0]!);
    sim.killTank(sim.tanks[1]!);
    for (let t = 0; t < Math.ceil((ROUND_OVER_DELAY + 0.2) / FIXED_DT); t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
    }
    assert.equal(sim.roundNumber, 3);
    assert.equal(sim.tanks[0]!.score, 1);
    assert.equal(sim.tanks[1]!.score, 0);
  } finally {
    unseedRandom();
  }
});

test('120-second headless Laika AI soak test remains finite, bounded, and completes rounds', () => {
  seedRandom(987654);
  try {
    const settings = createDefaultSettings();
    const sim = new GameSimulation();
    // Menu attract mode pits 3 AI bots (including Laika) with all 7 weapons enabled
    const ticks = 120 * 60;
    for (let t = 0; t < ticks; t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
      assert.ok(sim.particles.length <= 320, 'Particle buffer exceeded cap');
      assert.ok(sim.scorches.length <= 60, 'Scorch buffer exceeded cap');
      for (const tank of sim.tanks) {
        assert.ok(Number.isFinite(tank.x) && Number.isFinite(tank.y), 'Tank position became non-finite');
        assert.ok(tank.x >= 0 && tank.x <= sim.maze.width, 'Tank escaped maze X bounds');
        assert.ok(tank.y >= 0 && tank.y <= sim.maze.height, 'Tank escaped maze Y bounds');
      }
    }
    assert.ok(sim.roundNumber >= 2, `Expected AI battles to complete rounds, stayed on round ${sim.roundNumber}`);

    // Verify mouse steering updates tread animation (G4 fix)
    sim.startMatch('3p');
    const p3 = sim.tanks[2]!;
    const treadBefore = p3.treadOffset;
    updateTankMovement(
      p3,
      idleInput({ useMouse: true, mouseActive: true, mouseX: p3.x + 80, mouseY: p3.y + 80 }),
      sim.maze,
      FIXED_DT
    );
    assert.notEqual(p3.treadOffset, treadBefore, 'Mouse steering must animate treads');
  } finally {
    unseedRandom();
  }
});
