# Tank Trouble Classic (Open-Source Reimplementation)

A lightweight, entirely client-side open-source reimplementation of classic top-down ricochet tank maze combat, built with **TypeScript**, **Canvas 2D**, **HTML/CSS**, and the **Web Audio API**, targeting **Firefox / Gecko**.

> **Non-Affiliation Notice:** This project is an independent open-source reimplementation released under GNU GPLv3. It is not affiliated with, endorsed by, or derived from Subterranean Software or TankTrouble.com. All source code, vector artwork, and procedural audio were written independently.

## Features

- **Deterministic Physics & Collision**
  - Fixed 60 Hz simulation (`src/simulation.ts`) decoupled from browser rendering and DOM.
  - Oriented Bounding Box (SAT) tank-vs-wall sliding and tank-vs-tank separation.
  - Continuous swept circle-vs-wall collision detection with speed-preserving reflections and safe barrel muzzle raycasting so shots never clip through walls.
  - Up to **5 active standard bullets** per tank with ~10-second lifetimes, self-kill ricochets, and a **3-second round-over grace window** in which lingering projectiles can force a **DRAW!**.
- **Procedural Mazes**
  - Variable-dimension landscape-balanced mazes with randomized DFS spanning trees, ~16% loop braiding, solid white cutout blocks, and max-min BFS spawn separation.
- **All 7 Classic Power-Up Weapons**
  - **Laser** — Dotted reflection sight and instant ricocheting beam.
  - **Gatling Gun** — Spin-up charge followed by a rapid spray of tiny bouncing pellets.
  - **Frag Bomb** — Bouncing bomb; press Fire again (or wait for the fuse) to burst into radial shrapnel.
  - **RC Missile** — Steer a rocket manually while your tank holds position (Fire to detonate).
  - **Homing Missile** — Neutral gray-smoke bouncing arming phase, then locks onto the nearest tank via BFS pathfinding with target-colored smoke.
  - **Death Ray** — Pierces straight through thin interior walls, stopping only at solid white cutouts and outer borders.
  - **Booby Trap** — Drops up to 3 wall-safe mines behind your tank that turn invisible once armed and burst into shrapnel when triggered.
- **Local Multiplayer (1–3 Players) & Laika AI**
  - **1 Player vs. Laika**: BFS navigation, line-of-sight bullet evasion, and radius-aware bank-shot aiming (defaults to Laser-only crates in 1P mode, toggleable in Options).
  - **2 Players**: Shared keyboard (`Arrow Keys + M` vs. `E/S/D/F + Q`).
  - **3 Players**: Adds Player 3 with **Mouse Steering + Left-Click** (Right-Click reverse; optional Numpad `8/4/5/6 + 0` toggle in Options), plus full P1/P2 key rebinding with duplicate and reserved-key checks.
- **Firefox / Gecko Hardening & Security**
  - Strict Content-Security-Policy (no inline scripts, no external network requests, zero runtime dependencies).
  - Strict validation of persisted `localStorage` settings and safe DOM construction (no dynamic `innerHTML`).
  - `ResizeObserver`-driven HiDPI (`devicePixelRatio`) Canvas 2D rendering, auto-pause on tab hide (`visibilitychange`), and Firefox quick-find key suppression during active matches.
  - Works identically over HTTP or directly via `file://` in Firefox.

> **Fidelity Note:** The original Flash SWF binary was not available for frame-by-frame measurement. Core rules (5-bullet cap, 7-weapon roster, Laser sight, Laika Laser-only 1P rule, controls, maze cutouts, and round-over draw window) follow community documentation; exact speeds, timings, and proportions are tuned by feel in `src/constants.ts`.

## Architecture

- `src/simulation.ts` — Pure headless simulation loop (zero DOM/Canvas dependencies).
- `src/physics.ts`, `src/math.ts`, `src/maze.ts` — SAT collision, swept CCD, raycasting, and procedural maze + BFS solver.
- `src/weapons.ts`, `src/ai.ts`, `src/rng.ts` — Weapons, crate spawning, particle/scorch caps, Laika AI, and seedable PRNG.
- `src/renderer.ts`, `src/audio.ts`, `src/input.ts` — HiDPI Canvas 2D vector renderer, Web Audio procedural SFX synthesizer, and Firefox-safe input manager.
- `src/game.ts`, `src/ui.ts`, `src/settings.ts`, `src/main.ts` — Browser loop shell, validated persistence, accessible HUD/modals, and entry point.
- `tests/simulation.test.ts` — Deterministic Node unit & 120-second headless AI soak test suite.

## Build, Test & Run

```bash
npm install
npm test          # Typecheck + deterministic unit & AI soak tests
npm run build     # Development bundle with sourcemaps
npm run build:prod # Minified single-file production bundle (dist/game.js)
```

Open `index.html` directly in **Firefox**, or serve locally:

```bash
npm run serve
# Open http://localhost:8080 in Firefox
```

## License

Released under the **GNU General Public License v3.0 or later** (`GPL-3.0-or-later`). See [LICENSE](LICENSE) for full text.
