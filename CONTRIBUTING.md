# Contributing

Thank you for your interest in contributing to **Tank Trouble Classic (Open-Source Reimplementation)**!

## Guidelines

- **License**: All contributions must be original work licensed under **GNU GPLv3 or later** (`GPL-3.0-or-later`). Include `// SPDX-License-Identifier: GPL-3.0-or-later` at the top of new source files. Do not submit proprietary assets, decompiled Flash code, or third-party copyrighted artwork/audio.
- **Zero Runtime Dependencies**: Keep the game 100% client-side using TypeScript, Canvas 2D, HTML, CSS, and the Web Audio API.
- **Firefox / Gecko First**: Verify changes in Firefox over both HTTP (including subpath hosting for GitHub Pages) and direct `file://` loading, with strict CSP compliance and zero console errors.

## Local Workflow

```bash
npm install
npm test           # Strict TypeScript check + deterministic simulation unit tests
npm run build      # Development build with sourcemaps
npm run build:prod # Minified production bundle (dist/game.js)
npm run serve      # Local static server at http://localhost:8080
```

## Coding Conventions

- Keep gameplay simulation pure and DOM-free inside `src/simulation.ts`, `src/physics.ts`, `src/weapons.ts`, `src/maze.ts`, and `src/ai.ts`.
- Use `random()` / `randInt()` from `src/rng.ts` in simulation code so headless tests remain deterministic.
- Never pass dynamic or stored values into `innerHTML`; build DOM nodes with `document.createElement` and `textContent`.
- Add or update tests in `tests/simulation.test.ts` for any bug fix or gameplay feature.
