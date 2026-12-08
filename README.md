# Tank Trouble Classic (Open-Source Reimplementation)

A lightweight, entirely client-side open-source reimplementation of classic top-down ricochet tank maze combat, built with **TypeScript**, **Canvas 2D**, **HTML/CSS**, and the **Web Audio API**, targeting **Firefox / Gecko** and static hosting (including **GitHub Pages** and direct `file://`).

> **Non-Affiliation Notice:** This project is an independent open-source reimplementation released under GNU GPLv3. It is not affiliated with, endorsed by, or derived from Subterranean Software or TankTrouble.com. All source code, vector artwork, and procedural audio were authored independently.

## Features

- **Deterministic Physics & Collision**
  - Fixed 60 Hz headless simulation ([src/simulation.ts](src/simulation.ts)) decoupled from browser rendering and DOM.
  - Oriented Bounding Box (SAT) tank-vs-wall sliding and exact OBB-vs-OBB tank separation.
  - Continuous swept circle-vs-wall collision detection with speed-preserving reflections, swept trail tank hit checks, and safe barrel muzzle / rear-drop raycasting so shots and mines never clip through walls.
  - Up to **5 active standard bullets** per tank (with live HUD ammo pips), ~10-second lifetimes, self-kill ricochets, and a **3-second round-over grace window** in which lingering projectiles can force a **DRAW!**.
- **Procedural Mazes & Offscreen Rendering**
  - Variable-dimension landscape-balanced mazes with randomized DFS spanning trees, ~16% tactical loop braiding, solid white cutout blocks, and max-min BFS spawn separation.
  - Static maze floor and unified wall shadow layers cached to offscreen canvases per round for crisp junctions and smooth HiDPI performance in Firefox.
- **All 8 Classic Power-Up Weapons** (each individually toggleable in Options)
  - **Laser** — Dotted reflection sight and instant ricocheting beam.
  - **Gatling Gun** — Spin-up charge (with heat glow) followed by a rapid 22-pellet spray.
  - **Frag Bomb** — Bouncing bomb; press Fire again (or wait for the fuse) to burst into radial shrapnel.
  - **RC Missile** — Steer a rocket manually while your tank holds position (with live radio-wave indicator; Fire to detonate).
  - **Homing Missile** — Neutral gray-smoke bouncing arming phase, then locks onto the nearest tank via BFS pathfinding (with direct line-of-sight shortcut and target-colored smoke).
  - **Death Ray** — Pulsing cyan charge telegraph followed by a wall-piercing beam stopped only by solid white cutouts and outer borders.
  - **Booby Trap** — Drops up to 3 wall-safe mines behind your tank that turn invisible once armed and burst into shrapnel when triggered.
  - **Shotgun** — Discharges a wide 7-shell fan of bouncing pellets at close range.
- **Local Multiplayer (1–3 Players), Gamepads & Laika AI**
  - **1 Player vs. Laika**: Configurable AI difficulty (**Normal**, **Classic (Laika)**, **Ace**) with BFS navigation, threat evasion (bullets, missiles, frag bombs, triggered mines), and radius-aware bank-shot aiming (defaults to Laser-only crates in 1P mode, toggleable in Options).
  - **2 Players**: Shared keyboard (`Arrow Keys + M` vs. `E/S/D/F + Q`).
  - **3 Players**: Adds Player 3 with **Mouse Steering + Left-Click** (Right-Click reverse, live arena reticle; optional Numpad `8/4/5/6 + 0` toggle in Options).
  - **Standard Gamepad API**: Automatic local support for up to 3 USB/Bluetooth gamepads (Left Stick / D-Pad + A/X/RT to fire, Start to pause).
  - **Match Modes & Customization**: Endless Classic or **First to 5 / 10 / 20** with a Match Victory & Stats screen, 8-color Tank Color pickers, full P1/P2 key rebinding (duplicate & reserved-key checks), in-game Weapons & Controls Guide, Fullscreen toggle, and optional Impact Screen Shake (honors `prefers-reduced-motion`).
- **Procedural Web Audio & Security**
  - All sound effects synthesized in real time via Web Audio API with a master `DynamicsCompressorNode` limiter and cancellable charge oscillators on tank death or pause.
  - Strict Content-Security-Policy (no inline scripts, zero external network requests, zero runtime dependencies), strictly validated `localStorage` settings, and safe DOM rendering with zero dynamic `innerHTML`.

> **Fidelity Note:** The original Flash SWF binary was not available for frame-by-frame measurement. Core rules (5-bullet cap, classic weapon roster, Laser sight, Laika Laser-only 1P rule, controls, maze cutouts, and round-over draw window) follow community documentation; exact speeds, timings, and proportions are tuned by feel in [src/constants.ts](src/constants.ts).

## Architecture

- `src/simulation.ts` — Pure headless simulation loop (zero DOM/Canvas dependencies).
- `src/physics.ts`, `src/math.ts`, `src/maze.ts` — SAT OBB collision, swept CCD, raycasting, and procedural maze + BFS solver.
- `src/weapons.ts`, `src/ai.ts`, `src/rng.ts` — All 8 special weapons, crate spawning, particle/scorch/callout caps, Laika AI, and seedable PRNG.
- `src/renderer.ts`, `src/audio.ts`, `src/input.ts` — Offscreen-cached HiDPI Canvas 2D renderer, Web Audio procedural synthesizer, and keyboard/mouse/gamepad manager.
- `src/game.ts`, `src/ui.ts`, `src/settings.ts`, `src/main.ts` — Browser shell, validated persistence, accessible HUD/modals, and entry point.
- `tests/simulation.test.ts` — Deterministic Node unit & 120-second multi-difficulty headless AI soak test suite.

## Build, Test & Run

```bash
npm install
npm test           # Typecheck + deterministic unit & AI soak tests
npm run build      # Development bundle with sourcemaps
npm run build:prod # Minified single-file production bundle (dist/game.js)
```

Open `index.html` directly in **Firefox**, or serve locally:

```bash
npm run serve
# Open http://localhost:8080 in Firefox
```

GitHub Pages deployment is automated via [.github/workflows/deploy.yml](.github/workflows/deploy.yml), publishing static assets (`index.html`, `styles.css`, `dist/game.js`, `LICENSE`, and a full GPLv3 source archive `source.tar.gz`).

## License

Released under the **GNU General Public License v3.0 or later** (`GPL-3.0-or-later`). See [LICENSE](LICENSE) for full text. Contributions welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).
