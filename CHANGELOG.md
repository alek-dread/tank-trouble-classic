# Changelog

All notable changes to this project are documented here.

## [1.1.0] - 2026-12-08

### Added
- **Shotgun** power-up weapon (7-pellet spread fan, double-barrel turret artwork, crate silhouette, procedural double-blast SFX, and Laika AI tactics).
- **Laika AI Difficulty** selector (**Normal**, **Classic (Laika)**, **Ace** with bank-shot angle refinement) plus Frag Bomb and triggered Booby Trap evasion.
- **Match Target Modes** (**Endless Classic**, **First to 5 / 10 / 20**) with a **Match Victory & Stats** modal (Score, Kills, Self-KOs, Crates, Shots).
- **Tank Color Pickers** (8 classic palettes for Players 1–3 with automatic swap to prevent duplicates).
- **Standard Gamepad API** support for up to 3 local controllers alongside keyboard and mouse.
- **Weapons & Controls Guide** modal, **Fullscreen** toolbar button, `P` pause shortcut, live **5-bullet ammo pips** on player HUD cards, **Player 3 mouse reticle**, floating pickup & `SELF-KO!` callouts, Death Ray charge telegraph, Gatling spin-up glow, RC Missile radio-wave indicator, and optional damped impact screen-shake (honoring `prefers-reduced-motion`).
- Deterministic unit & 120-second headless multi-difficulty AI soak test suite (`npm test`).

### Changed & Fixed
- Cached static maze floor and unified wall shadow layers onto offscreen canvases to eliminate T-junction double-darkened shadows and cut per-frame Canvas 2D draw calls.
- Upgraded tank-vs-tank separation to exact oriented-box `satObbVsObb`, added swept projectile trail hit detection (`isTrailHittingTank`), preserved bounce velocity magnitude, and added wall-safe rear Booby Trap placement (`computeSafeRearDrop`).
- Added Web Audio `DynamicsCompressorNode` master limiter and cancellable Gatling/Death Ray charge oscillators when tanks die or the match pauses.
- Hardened `localStorage` sanitization, eliminated all dynamic `innerHTML`, added strict CSP and inline SVG favicon, fixed HiDPI 2× menu preview sizing, and gated browser test hooks behind `?test=1`.

## [1.0.0] - 2026-12-08

### Added
- Initial GPLv3 TypeScript + Canvas 2D + Web Audio reimplementation of Tank Trouble Classic supporting 1–3 local players, procedural cutout mazes, Laika AI, 7 special weapons, and Firefox/Gecko compatibility.
