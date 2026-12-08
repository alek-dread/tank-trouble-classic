// SPDX-License-Identifier: GPL-3.0-or-later
// Seedable random source. Gameplay code calls `random()` instead of
// Math.random() so headless tests can reproduce exact rounds.

let source: () => number = Math.random;

/** Returns a float in [0, 1). */
export function random(): number {
  return source();
}

/** Integer in [min, max] inclusive. */
export function randInt(min: number, max: number): number {
  return min + Math.floor(source() * (max - min + 1));
}

/** Switches to a deterministic mulberry32 generator (tests only). */
export function seedRandom(seed: number): void {
  let a = seed >>> 0;
  source = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Restores Math.random as the source. */
export function unseedRandom(): void {
  source = Math.random;
}
