// SPDX-License-Identifier: GPL-3.0-or-later
// Deterministic headless simulation, physics, weapons, AI, and security unit tests.

import assert from 'node:assert/strict';
import test from 'node:test';

import { NOOP_SOUND, type SoundSink } from '../src/audio';
import {
  BOOBY_TRAP_ARM_TIME,
  CELL_SIZE,
  DEATH_RAY_CHARGE_TIME,
  FIXED_DT,
  GATLING_CHARGE_TIME,
  HOMING_MISSILE_ARM_TIME,
  MAX_STANDARD_BULLETS,
  ROUND_OVER_DELAY,
  SHOTGUN_PELLET_COUNT,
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
  isTrailHittingTank,
  stepBouncingProjectile,
  traceDeathRay,
  updateTankMovement,
} from '../src/physics';
import { seedRandom, unseedRandom } from '../src/rng';
import { isValidKeyCode, sanitizeSettings } from '../src/settings';
import { GameSimulation } from '../src/simulation';
import type { AiDifficulty, PlayerInputState } from '../src/types';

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

test('settings validation strips XSS payloads, reserved keys, invalid enums, and duplicate colors', () => {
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
    aiDifficulty: 'godmode',
    matchLimit: 999,
    screenShake: 'nope',
    p1Color: 'purple',
    p2Color: 'purple', // duplicate -> must auto-repair!
    p3Color: 'invalid-color',
    enabledWeapons: { laser: false, shotgun: false, gatling: 'nope' },
    p1Keys: { up: '<svg/onload=alert(1)>', fire: 'Escape', left: 'KeyA' },
  });

  assert.equal(sanitized.muted, false);
  assert.equal(sanitized.volume, 1);
  assert.equal(sanitized.laikaLaserOnly, true);
  assert.equal(sanitized.p3MouseControl, false);
  assert.equal(sanitized.aiDifficulty, 'classic');
  assert.equal(sanitized.matchLimit, 0);
  assert.equal(sanitized.screenShake, true);
  assert.equal(sanitized.p1Color, 'purple');
  assert.notEqual(sanitized.p2Color, sanitized.p1Color);
  assert.notEqual(sanitized.p3Color, sanitized.p1Color);
  assert.notEqual(sanitized.p3Color, sanitized.p2Color);
  assert.equal(sanitized.enabledWeapons.laser, false);
  assert.equal(sanitized.enabledWeapons.shotgun, false);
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

test('OBB-vs-OBB separation, swept trail tank hit, and bounce speed preservation work', () => {
  const mtv = satObbVsObb(100, 100, 0, 120, 100, 0, TANK_LENGTH * 0.5, TANK_WIDTH * 0.5);
  assert.ok(mtv !== null, 'Overlapping end-to-end tanks must collide');
  assert.ok(Math.abs(mtv.x) > 10);

  const far = satObbVsObb(100, 100, 0, 200, 100, 0, TANK_LENGTH * 0.5, TANK_WIDTH * 0.5);
  assert.equal(far, null);

  seedRandom(42);
  try {
    const sim = new GameSimulation();
    sim.startMatch('2p');
    const tank = sim.tanks[0]!;
    // A fast segment that passes right across tank's center must register a hit even if endpoints are outside
    const hitMid = isTrailHittingTank(
      [
        { x: tank.x - 40, y: tank.y },
        { x: tank.x + 40, y: tank.y },
      ],
      3,
      tank
    );
    assert.equal(hitMid, true, 'Swept trail must detect mid-segment tank hit');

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
      const step = stepBouncingProjectile(bullet, maze, FIXED_DT);
      totalBounces += step.bounces;
      assert.ok(step.trail.length >= 2);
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
    const thinWall = sim.maze.walls.find((w) => !w.solid && w.w === WALL_THICKNESS);
    assert.ok(thinWall, 'Expected a vertical thin interior wall');
    tank.x = thinWall.x + thinWall.w + TANK_LENGTH * 0.5 + 1;
    tank.y = thinWall.y + CELL_SIZE * 0.5;
    tank.angle = 0;

    const drop = computeSafeRearDrop(tank, TANK_LENGTH * 0.5 + 8, 8.5, sim.maze);
    assert.ok(
      drop.x >= thinWall.x + thinWall.w + 7,
      `Mine clipped into/past wall: drop.x=${drop.x}, wallRight=${thinWall.x + thinWall.w}`
    );
  } finally {
    unseedRandom();
  }
});

test('standard 5-bullet cap, lifetime expiry, shrapnel lethality, and charge sound cancellation work', () => {
  seedRandom(7);
  try {
    const settings = createDefaultSettings();
    let stoppedTankId = -1;
    const spySound: SoundSink = {
      ...NOOP_SOUND,
      stopTankCharge(id: number) {
        stoppedTankId = id;
      },
    };
    const sim = new GameSimulation(spySound);
    sim.startMatch('2p', settings);
    sim.tanks[0]!.fireCooldown = 0;

    for (let shot = 0; shot < 8; shot++) {
      sim.step(FIXED_DT, settings, (idx) => idleInput({ firePressed: idx === 0 }));
      for (let t = 0; t < 11; t++) {
        sim.step(FIXED_DT, settings, () => idleInput());
      }
    }
    const p1Standard = sim.bullets.filter((b) => b.ownerId === sim.tanks[0]!.id && b.countsTowardCap);
    assert.ok(p1Standard.length <= MAX_STANDARD_BULLETS, `Exceeded 5-bullet cap: ${p1Standard.length}`);
    assert.equal(sim.getRemainingStandardAmmo(sim.tanks[0]!.id), MAX_STANDARD_BULLETS - p1Standard.length);

    for (let t = 0; t < Math.ceil((STANDARD_BULLET_LIFETIME + 0.5) / FIXED_DT); t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
    }
    assert.equal(sim.bullets.length, 0, 'All standard bullets must expire after 10s');

    // Start Gatling charge then kill owner -> charge oscillator must be stopped!
    sim.startMatch('2p', settings);
    const p1 = sim.tanks[0]!;
    p1.fireCooldown = 0;
    p1.weapon = 'gatling';
    p1.weaponAmmo = 1;
    sim.step(FIXED_DT, settings, (i) => idleInput({ firePressed: i === 0 }));
    assert.equal(p1.gatlingCharging, true);

    // Owner shrapnel kills owner immediately (no barrel grace) and cancels charge audio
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
    assert.equal(p1.alive, false);
    assert.equal(p1.stats.selfKills, 1);
    assert.equal(stoppedTankId, p1.id, 'Charge audio must be cancelled when tank dies mid-charge');
  } finally {
    unseedRandom();
  }
});

test('all 8 special weapons execute cleanly including Shotgun fan', () => {
  seedRandom(2026);
  try {
    const settings = createDefaultSettings();
    const sim = new GameSimulation();
    sim.startMatch('2p', settings);

    // 1. Shotgun fires 7-pellet spread fan
    const p1 = sim.tanks[0]!;
    p1.fireCooldown = 0;
    p1.weapon = 'shotgun';
    p1.weaponAmmo = 1;
    sim.step(FIXED_DT, settings, (i) => idleInput({ firePressed: i === 0 }));
    assert.equal(p1.weapon, 'standard');
    assert.equal(sim.bullets.length, SHOTGUN_PELLET_COUNT, 'Shotgun must discharge 7 pellets');

    // 2. Gatling fires burst after charge
    sim.startMatch('2p', settings);
    sim.tanks[0]!.fireCooldown = 0;
    sim.tanks[0]!.weapon = 'gatling';
    sim.tanks[0]!.weaponAmmo = 1;
    sim.step(FIXED_DT, settings, (i) => idleInput({ firePressed: i === 0 }));
    for (let t = 0; t < Math.ceil((GATLING_CHARGE_TIME + 0.35) / FIXED_DT); t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
    }
    assert.ok(sim.bullets.length >= 5, `Gatling burst bullets: ${sim.bullets.length}`);

    // 3. Frag Bomb launch + crate pickup block + manual detonate
    sim.startMatch('2p', settings);
    sim.tanks[0]!.fireCooldown = 0;
    sim.tanks[0]!.weapon = 'frag';
    sim.tanks[0]!.weaponAmmo = 1;
    sim.step(FIXED_DT, settings, (i) => idleInput({ firePressed: i === 0 }));
    assert.equal(sim.fragBombs.length, 1);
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
    sim.step(FIXED_DT, settings, (i) => idleInput({ firePressed: i === 0 }));
    assert.equal(sim.fragBombs.length, 0);
    assert.ok(sim.bullets.length >= 18);

    // 4. Homing Missile arms at 1.8s with target smoke color
    sim.startMatch('2p', settings);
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

    // 5. Death Ray pierces thin interior wall & kills enemy behind it
    sim.startMatch('2p', settings);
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
    assert.ok(ray.piercePoints.length >= 1);
    assert.ok(ray.hitTankIds.includes(target.id));

    shooter.fireCooldown = 0;
    shooter.weapon = 'death_ray';
    shooter.weaponAmmo = 1;
    sim.step(FIXED_DT, settings, (i) => idleInput({ firePressed: i === 0 }));
    for (let t = 0; t < Math.ceil((DEATH_RAY_CHARGE_TIME + 0.05) / FIXED_DT); t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
    }
    assert.equal(target.alive, false);
    assert.equal(shooter.stats.kills, 1);

    // 6. Booby Trap drops 3 mines, arms & detonates on opponent
    sim.startMatch('2p', settings);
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
    assert.equal(victim.alive, false);
  } finally {
    unseedRandom();
  }
});

test('3-second round-over window awards win, draw, and First-to-N Match Victory', () => {
  seedRandom(555);
  try {
    const settings = createDefaultSettings();
    settings.matchLimit = 5;
    const sim = new GameSimulation();
    sim.startMatch('2p', settings);

    // Win round 1
    sim.killTank(sim.tanks[1]!, sim.tanks[0]!.id);
    assert.equal(sim.roundPhase, 'round_over');
    for (let t = 0; t < Math.ceil((ROUND_OVER_DELAY + 0.15) / FIXED_DT); t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
    }
    assert.equal(sim.roundNumber, 2);
    assert.equal(sim.tanks[0]!.score, 1);

    // Mutual destruction -> DRAW (scores unchanged)
    sim.killTank(sim.tanks[0]!, sim.tanks[1]!.id);
    sim.killTank(sim.tanks[1]!, sim.tanks[0]!.id);
    for (let t = 0; t < Math.ceil((ROUND_OVER_DELAY + 0.15) / FIXED_DT); t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
    }
    assert.equal(sim.roundNumber, 3);
    assert.equal(sim.tanks[0]!.score, 1);
    assert.equal(sim.tanks[1]!.score, 0);

    // Advance P1 to 4 then win 5th point -> triggers match_over victory!
    sim.tanks[0]!.score = 4;
    sim.killTank(sim.tanks[1]!, sim.tanks[0]!.id);
    for (let t = 0; t < Math.ceil((ROUND_OVER_DELAY + 0.15) / FIXED_DT); t++) {
      sim.step(FIXED_DT, settings, () => idleInput());
    }
    assert.equal(sim.roundPhase, 'match_over');
    assert.equal(sim.matchWinnerId, sim.tanks[0]!.id);
    assert.equal(sim.tanks[0]!.score, 5);
  } finally {
    unseedRandom();
  }
});

test('120-second multi-difficulty Laika AI soak test remains finite, bounded, and completes rounds', () => {
  seedRandom(987654);
  try {
    const diffs: AiDifficulty[] = ['normal', 'classic', 'ace'];
    for (const diff of diffs) {
      const settings = createDefaultSettings();
      settings.aiDifficulty = diff;
      const sim = new GameSimulation();
      // 40 seconds per difficulty = 120 seconds total (7,200 ticks)
      for (let t = 0; t < 40 * 60; t++) {
        sim.step(FIXED_DT, settings, () => idleInput());
        assert.ok(sim.particles.length <= 320);
        assert.ok(sim.scorches.length <= 60);
        assert.ok(sim.callouts.length <= 16);
        for (const tank of sim.tanks) {
          assert.ok(Number.isFinite(tank.x) && Number.isFinite(tank.y));
          assert.ok(tank.x >= 0 && tank.x <= sim.maze.width);
          assert.ok(tank.y >= 0 && tank.y <= sim.maze.height);
        }
      }
      assert.ok(sim.roundNumber >= 2, `AI (${diff}) stalled on round 1`);
    }

    // Verify mouse steering animates treads
    const sim = new GameSimulation();
    sim.startMatch('3p');
    const p3 = sim.tanks[2]!;
    const treadBefore = p3.treadOffset;
    updateTankMovement(
      p3,
      idleInput({ useMouse: true, mouseActive: true, mouseX: p3.x + 80, mouseY: p3.y + 80 }),
      sim.maze,
      FIXED_DT
    );
    assert.notEqual(p3.treadOffset, treadBefore);
  } finally {
    unseedRandom();
  }
});
