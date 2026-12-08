// SPDX-License-Identifier: GPL-3.0-or-later
// Procedural maze generator and grid BFS pathfinding.

import { CELL_SIZE, WALL_THICKNESS } from './constants';
import { randInt, random } from './rng';
import type { Maze, MazeCell, Vec2, WallRect } from './types';

function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Generates an authentic Tank Trouble Classic procedural maze:
 * - Variable grid dimensions each round (compact arenas to sprawling labyrinths)
 * - Optional solid white corner/edge cutouts (blocked to tanks & Death Ray)
 * - Single connected spanning tree via randomized DFS + ~15% tactical loop braiding
 * - Crisp thin interior walls (`solid: false`) vs outer/cutout boundary walls (`solid: true`)
 */
export function generateMaze(playerCount: number): Maze {
  const minCols = playerCount >= 3 ? 7 : 6;
  const maxCols = playerCount >= 3 ? 11 : 10;
  const minRows = playerCount >= 3 ? 5 : 4;
  const maxRows = playerCount >= 3 ? 7 : 7;

  const cols = randInt(minCols, maxCols);
  const rows = randInt(minRows, Math.min(maxRows, cols));
  const cellSize = CELL_SIZE;
  const wt = WALL_THICKNESS;

  const cells: MazeCell[][] = [];
  for (let r = 0; r < rows; r++) {
    const row: MazeCell[] = [];
    for (let c = 0; c < cols; c++) {
      row.push({
        col: c,
        row: r,
        active: true,
        walls: { top: true, right: true, bottom: true, left: true },
      });
    }
    cells.push(row);
  }

  // Carve solid white cutouts on larger mazes (~60% of rounds)
  if (cols >= 6 && rows >= 5 && random() < 0.6) {
    const cutoutAttempts = randInt(1, 3);
    for (let k = 0; k < cutoutAttempts; k++) {
      const bw = randInt(1, Math.min(2, cols - 4));
      const bh = randInt(1, Math.min(2, rows - 3));
      // Place cutouts on corners or edges so the arena stays organic like Tank Trouble Classic
      const corner = randInt(0, 5);
      let startC = 0;
      let startR = 0;
      if (corner === 0) {
        startC = 0;
        startR = 0;
      } else if (corner === 1) {
        startC = cols - bw;
        startR = 0;
      } else if (corner === 2) {
        startC = 0;
        startR = rows - bh;
      } else if (corner === 3) {
        startC = cols - bw;
        startR = rows - bh;
      } else if (corner === 4) {
        startC = randInt(1, cols - bw - 1);
        startR = random() < 0.5 ? 0 : rows - bh;
      } else {
        startC = random() < 0.5 ? 0 : cols - bw;
        startR = randInt(1, rows - bh - 1);
      }

      // Tentatively deactivate block and verify single connectivity + minimum active cells
      const changed: Array<{ c: number; r: number }> = [];
      for (let r = startR; r < startR + bh; r++) {
        for (let c = startC; c < startC + bw; c++) {
          if (cells[r]![c]!.active) {
            cells[r]![c]!.active = false;
            changed.push({ c, r });
          }
        }
      }

      if (!isActiveRegionConnected(cells, cols, rows, Math.max(14, playerCount * 5))) {
        for (const p of changed) {
          cells[p.r]![p.c]!.active = true;
        }
      }
    }
  }

  const activeCells: Array<{ col: number; row: number }> = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (cells[r]![c]!.active) {
        activeCells.push({ col: c, row: r });
      }
    }
  }

  // Randomized Depth-First Search spanning tree over active cells
  const visited = new Set<string>();
  const key = (c: number, r: number): string => `${c},${r}`;
  const start = activeCells[randInt(0, activeCells.length - 1)]!;
  const stack: Array<{ col: number; row: number }> = [start];
  visited.add(key(start.col, start.row));

  const dirs: Array<{
    dc: number;
    dr: number;
    wall: 'top' | 'right' | 'bottom' | 'left';
    opp: 'top' | 'right' | 'bottom' | 'left';
  }> = [
    { dc: 0, dr: -1, wall: 'top', opp: 'bottom' },
    { dc: 1, dr: 0, wall: 'right', opp: 'left' },
    { dc: 0, dr: 1, wall: 'bottom', opp: 'top' },
    { dc: -1, dr: 0, wall: 'left', opp: 'right' },
  ];

  while (stack.length > 0) {
    const cur = stack[stack.length - 1]!;
    const neighbors = shuffle([...dirs]).filter((d) => {
      const nc = cur.col + d.dc;
      const nr = cur.row + d.dr;
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) return false;
      if (!cells[nr]![nc]!.active) return false;
      return !visited.has(key(nc, nr));
    });

    if (neighbors.length === 0) {
      stack.pop();
      continue;
    }

    const chosen = neighbors[0]!;
    const nc = cur.col + chosen.dc;
    const nr = cur.row + chosen.dr;
    cells[cur.row]![cur.col]!.walls[chosen.wall] = false;
    cells[nr]![nc]!.walls[chosen.opp] = false;
    visited.add(key(nc, nr));
    stack.push({ col: nc, row: nr });
  }

  // Braid ~15% of interior walls to create authentic Tank Trouble tactical loops
  const interiorEdges: Array<{
    c: number;
    r: number;
    wall: 'right' | 'bottom';
    nc: number;
    nr: number;
    opp: 'left' | 'top';
  }> = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cell = cells[r]![c]!;
      if (!cell.active) continue;
      if (c + 1 < cols && cells[r]![c + 1]!.active && cell.walls.right) {
        interiorEdges.push({ c, r, wall: 'right', nc: c + 1, nr: r, opp: 'left' });
      }
      if (r + 1 < rows && cells[r + 1]![c]!.active && cell.walls.bottom) {
        interiorEdges.push({ c, r, wall: 'bottom', nc: c, nr: r + 1, opp: 'top' });
      }
    }
  }

  shuffle(interiorEdges);
  const removeCount = Math.max(1, Math.floor(interiorEdges.length * 0.16));
  for (let i = 0; i < removeCount && i < interiorEdges.length; i++) {
    const e = interiorEdges[i]!;
    cells[e.r]![e.c]!.walls[e.wall] = false;
    cells[e.nr]![e.nc]!.walls[e.opp] = false;
  }

  // Build crisp WallRect geometry (merging contiguous segments cleanly, plus solid cutouts)
  const walls = buildWallRects(cells, cols, rows, cellSize, wt);

  return {
    cols,
    rows,
    cellSize,
    wallThickness: wt,
    width: cols * cellSize + wt,
    height: rows * cellSize + wt,
    cells,
    walls,
    activeCells,
  };
}

function isActiveRegionConnected(
  cells: MazeCell[][],
  cols: number,
  rows: number,
  minCells: number
): boolean {
  let total = 0;
  let start: { c: number; r: number } | null = null;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (cells[r]![c]!.active) {
        total++;
        if (!start) start = { c, r };
      }
    }
  }
  if (!start || total < minCells) return false;

  const seen = new Set<string>();
  const q: Array<{ c: number; r: number }> = [start];
  seen.add(`${start.c},${start.r}`);
  while (q.length > 0) {
    const cur = q.shift()!;
    const dirs: Array<[number, number]> = [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ];
    for (const [dc, dr] of dirs) {
      const nc = cur.c + dc;
      const nr = cur.r + dr;
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      if (!cells[nr]![nc]!.active) continue;
      const k = `${nc},${nr}`;
      if (!seen.has(k)) {
        seen.add(k);
        q.push({ c: nc, r: nr });
      }
    }
  }
  return seen.size === total;
}

function buildWallRects(
  cells: MazeCell[][],
  cols: number,
  rows: number,
  cs: number,
  wt: number
): WallRect[] {
  const walls: WallRect[] = [];

  // Horizontal wall edges: row boundary r in [0..rows], column c in [0..cols-1]
  for (let r = 0; r <= rows; r++) {
    let runStart = -1;
    let runSolid = false;

    const flush = (endCol: number): void => {
      if (runStart < 0) return;
      walls.push({
        x: runStart * cs,
        y: r * cs,
        w: (endCol - runStart) * cs + wt,
        h: wt,
        solid: runSolid,
      });
      runStart = -1;
    };

    for (let c = 0; c < cols; c++) {
      const aboveActive = r > 0 && cells[r - 1]![c]!.active;
      const belowActive = r < rows && cells[r]![c]!.active;
      let hasWall = false;
      let isSolid = false;

      if (aboveActive && belowActive) {
        hasWall = cells[r - 1]![c]!.walls.bottom;
        isSolid = false; // thin interior wall (Death Ray pierces!)
      } else if (aboveActive || belowActive) {
        hasWall = true;
        isSolid = true; // outer or white-cutout boundary (Death Ray stops!)
      }

      if (hasWall) {
        if (runStart < 0) {
          runStart = c;
          runSolid = isSolid;
        } else if (runSolid !== isSolid) {
          flush(c);
          runStart = c;
          runSolid = isSolid;
        }
      } else {
        flush(c);
      }
    }
    flush(cols);
  }

  // Vertical wall edges: col boundary c in [0..cols], row r in [0..rows-1]
  for (let c = 0; c <= cols; c++) {
    let runStart = -1;
    let runSolid = false;

    const flush = (endRow: number): void => {
      if (runStart < 0) return;
      walls.push({
        x: c * cs,
        y: runStart * cs,
        w: wt,
        h: (endRow - runStart) * cs + wt,
        solid: runSolid,
      });
      runStart = -1;
    };

    for (let r = 0; r < rows; r++) {
      const leftActive = c > 0 && cells[r]![c - 1]!.active;
      const rightActive = c < cols && cells[r]![c]!.active;
      let hasWall = false;
      let isSolid = false;

      if (leftActive && rightActive) {
        hasWall = cells[r]![c - 1]!.walls.right;
        isSolid = false; // thin interior wall
      } else if (leftActive || rightActive) {
        hasWall = true;
        isSolid = true; // solid outer or cutout boundary
      }

      if (hasWall) {
        if (runStart < 0) {
          runStart = r;
          runSolid = isSolid;
        } else if (runSolid !== isSolid) {
          flush(r);
          runStart = r;
          runSolid = isSolid;
        }
      } else {
        flush(r);
      }
    }
    flush(rows);
  }

  return walls;
}

export function cellCenter(maze: Maze, col: number, row: number): Vec2 {
  return {
    x: col * maze.cellSize + maze.wallThickness * 0.5 + maze.cellSize * 0.5,
    y: row * maze.cellSize + maze.wallThickness * 0.5 + maze.cellSize * 0.5,
  };
}

export function worldToCell(maze: Maze, x: number, y: number): { col: number; row: number } {
  const col = Math.max(
    0,
    Math.min(maze.cols - 1, Math.floor((x - maze.wallThickness * 0.5) / maze.cellSize))
  );
  const row = Math.max(
    0,
    Math.min(maze.rows - 1, Math.floor((y - maze.wallThickness * 0.5) / maze.cellSize))
  );
  return { col, row };
}

/**
 * Computes shortest path of cell centers from (startCol, startRow) to (goalCol, goalRow) using BFS.
 */
export function findMazePath(
  maze: Maze,
  startCol: number,
  startRow: number,
  goalCol: number,
  goalRow: number
): Vec2[] {
  if (startCol === goalCol && startRow === goalRow) {
    return [cellCenter(maze, goalCol, goalRow)];
  }
  const startCell = maze.cells[startRow]?.[startCol];
  const goalCell = maze.cells[goalRow]?.[goalCol];
  if (!startCell?.active || !goalCell?.active) return [];

  const total = maze.cols * maze.rows;
  const parent = new Int32Array(total).fill(-1);
  const visited = new Uint8Array(total);
  const idx = (c: number, r: number): number => r * maze.cols + c;

  const startIdx = idx(startCol, startRow);
  const goalIdx = idx(goalCol, goalRow);

  const queue: number[] = [startIdx];
  visited[startIdx] = 1;

  let head = 0;
  let found = false;

  while (head < queue.length) {
    const cur = queue[head++]!;
    if (cur === goalIdx) {
      found = true;
      break;
    }
    const c = cur % maze.cols;
    const r = Math.floor(cur / maze.cols);
    const cell = maze.cells[r]![c]!;

    const tryStep = (nc: number, nr: number, blocked: boolean): void => {
      if (blocked || nc < 0 || nc >= maze.cols || nr < 0 || nr >= maze.rows) return;
      if (!maze.cells[nr]![nc]!.active) return;
      const nIdx = idx(nc, nr);
      if (visited[nIdx]) return;
      visited[nIdx] = 1;
      parent[nIdx] = cur;
      queue.push(nIdx);
    };

    tryStep(c, r - 1, cell.walls.top);
    tryStep(c + 1, r, cell.walls.right);
    tryStep(c, r + 1, cell.walls.bottom);
    tryStep(c - 1, r, cell.walls.left);
  }

  if (!found) return [];

  const path: Vec2[] = [];
  let cur = goalIdx;
  while (cur !== -1 && cur !== startIdx) {
    const c = cur % maze.cols;
    const r = Math.floor(cur / maze.cols);
    path.push(cellCenter(maze, c, r));
    cur = parent[cur]!;
  }
  path.reverse();
  return path;
}

/**
 * Computes BFS grid distance from a source cell to all reachable cells.
 */
export function computeBfsDistances(maze: Maze, srcCol: number, srcRow: number): Int32Array {
  const total = maze.cols * maze.rows;
  const dists = new Int32Array(total).fill(-1);
  const idx = (c: number, r: number): number => r * maze.cols + c;

  if (!maze.cells[srcRow]?.[srcCol]?.active) return dists;

  const startIdx = idx(srcCol, srcRow);
  dists[startIdx] = 0;
  const queue: number[] = [startIdx];
  let head = 0;

  while (head < queue.length) {
    const cur = queue[head++]!;
    const d = dists[cur]!;
    const c = cur % maze.cols;
    const r = Math.floor(cur / maze.cols);
    const cell = maze.cells[r]![c]!;

    const tryStep = (nc: number, nr: number, blocked: boolean): void => {
      if (blocked || nc < 0 || nc >= maze.cols || nr < 0 || nr >= maze.rows) return;
      if (!maze.cells[nr]![nc]!.active) return;
      const nIdx = idx(nc, nr);
      if (dists[nIdx] !== -1) return;
      dists[nIdx] = d + 1;
      queue.push(nIdx);
    };

    tryStep(c, r - 1, cell.walls.top);
    tryStep(c + 1, r, cell.walls.right);
    tryStep(c, r + 1, cell.walls.bottom);
    tryStep(c - 1, r, cell.walls.left);
  }

  return dists;
}

/**
 * Picks well-separated spawn cells for tanks using greedy max-min BFS distance
 * so players never spawn face-to-face at round start.
 */
export function pickTankSpawns(
  maze: Maze,
  count: number
): Array<{ x: number; y: number; angle: number }> {
  const pool = shuffle([...maze.activeCells]);
  const chosen: Array<{ col: number; row: number }> = [];

  if (pool.length === 0) return [];

  chosen.push(pool[0]!);

  for (let k = 1; k < count; k++) {
    let bestCell = pool[k % pool.length]!;
    let bestScore = -1;

    const distMaps = chosen.map((ch) => computeBfsDistances(maze, ch.col, ch.row));

    for (const cand of pool) {
      if (chosen.some((ch) => ch.col === cand.col && ch.row === cand.row)) continue;
      let minBfs = Infinity;
      for (const dm of distMaps) {
        const d = dm[cand.row * maze.cols + cand.col]!;
        if (d >= 0 && d < minBfs) minBfs = d;
      }
      // Small jitter so spawn positions feel varied every round
      const score = minBfs + random() * 0.45;
      if (score > bestScore) {
        bestScore = score;
        bestCell = cand;
      }
    }
    chosen.push(bestCell);
  }

  // Face each tank toward an open corridor (cardinal + slight variation)
  const cardinalAngles = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5];
  return chosen.map((cell) => {
    const pos = cellCenter(maze, cell.col, cell.row);
    const mc = maze.cells[cell.row]![cell.col]!;
    const openDirs: number[] = [];
    if (!mc.walls.right) openDirs.push(0);
    if (!mc.walls.bottom) openDirs.push(Math.PI * 0.5);
    if (!mc.walls.left) openDirs.push(Math.PI);
    if (!mc.walls.top) openDirs.push(-Math.PI * 0.5);

    const baseAngle =
      openDirs.length > 0
        ? openDirs[randInt(0, openDirs.length - 1)]!
        : cardinalAngles[randInt(0, 3)]!;

    return {
      x: pos.x,
      y: pos.y,
      angle: baseAngle,
    };
  });
}
