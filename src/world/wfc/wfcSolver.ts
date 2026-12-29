import { SeededRandom } from '../../core/SeededRandom';

export interface WfcTileDef {
  id: string;
  weight: number;
  /** Directional socket identifiers: must match neighbor's opposite socket */
  sockets: {
    n: string;
    e: string;
    s: string;
    w: string;
  };
}

export interface WfcSolveResult {
  width: number;
  height: number;
  grid: string[][];
  attempts: number;
}

/**
 * Lightweight deterministic 2D Wave Function Collapse solver.
 * Uses minimum-entropy cell selection, iterative socket propagation,
 * and seeded restart rollback upon contradiction.
 */
export function solveWfc2D(
  width: number,
  height: number,
  tiles: readonly WfcTileDef[],
  seed: number,
  maxAttempts = 16,
  borderSocket?: string,
): WfcSolveResult {
  const numTiles = tiles.length;
  if (numTiles === 0 || width <= 0 || height <= 0) {
    throw new Error('Invalid WFC dimensions or empty tile set.');
  }

  // Precompute compatibility bitmasks (supports up to 31 tiles safely)
  const compatN: number[] = new Array(numTiles).fill(0);
  const compatE: number[] = new Array(numTiles).fill(0);
  const compatS: number[] = new Array(numTiles).fill(0);
  const compatW: number[] = new Array(numTiles).fill(0);

  for (let a = 0; a < numTiles; a++) {
    for (let b = 0; b < numTiles; b++) {
      if (tiles[a].sockets.n === tiles[b].sockets.s) compatN[a] |= 1 << b;
      if (tiles[a].sockets.e === tiles[b].sockets.w) compatE[a] |= 1 << b;
      if (tiles[a].sockets.s === tiles[b].sockets.n) compatS[a] |= 1 << b;
      if (tiles[a].sockets.w === tiles[b].sockets.e) compatW[a] |= 1 << b;
    }
  }

  const fullMask = (1 << numTiles) - 1;
  const dirs = [
    { dx: 0, dy: -1, compat: compatN },
    { dx: 1, dy: 0, compat: compatE },
    { dx: 0, dy: 1, compat: compatS },
    { dx: -1, dy: 0, compat: compatW },
  ];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const rng = new SeededRandom(seed + attempt * 7919);
    const wave = new Int32Array(width * height);
    wave.fill(fullMask);
    const stack: number[] = [];

    // Optional border socket constraint (e.g., keep outpost perimeters open/walled)
    if (borderSocket !== undefined) {
      let nOk = 0;
      let sOk = 0;
      let eOk = 0;
      let wOk = 0;
      for (let i = 0; i < numTiles; i++) {
        if (tiles[i].sockets.n === borderSocket) nOk |= 1 << i;
        if (tiles[i].sockets.s === borderSocket) sOk |= 1 << i;
        if (tiles[i].sockets.e === borderSocket) eOk |= 1 << i;
        if (tiles[i].sockets.w === borderSocket) wOk |= 1 << i;
      }
      for (let x = 0; x < width; x++) {
        wave[x] &= nOk || fullMask;
        wave[(height - 1) * width + x] &= sOk || fullMask;
        stack.push(x, (height - 1) * width + x);
      }
      for (let y = 0; y < height; y++) {
        wave[y * width] &= wOk || fullMask;
        wave[y * width + (width - 1)] &= eOk || fullMask;
        stack.push(y * width, y * width + (width - 1));
      }
    }

    let failed = false;

    const propagate = (): boolean => {
      while (stack.length > 0) {
        const idx = stack.pop()!;
        const mask = wave[idx];
        if (mask === 0) return false;
        const cx = idx % width;
        const cy = Math.floor(idx / width);

        for (let d = 0; d < 4; d++) {
          const nx = cx + dirs[d].dx;
          const ny = cy + dirs[d].dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;

          const nIdx = ny * width + nx;
          let allowed = 0;
          for (let t = 0; t < numTiles; t++) {
            if ((mask & (1 << t)) !== 0) allowed |= dirs[d].compat[t];
          }
          const nextMask = wave[nIdx] & allowed;
          if (nextMask === 0) return false;
          if (nextMask !== wave[nIdx]) {
            wave[nIdx] = nextMask;
            stack.push(nIdx);
          }
        }
      }
      return true;
    };

    if (!propagate()) {
      continue;
    }

    while (true) {
      // Pick uncollapsed cell with lowest Shannon entropy (+ tiny deterministic jitter)
      let bestIdx = -1;
      let bestEntropy = Infinity;
      for (let i = 0; i < wave.length; i++) {
        const m = wave[i];
        const count = popcount(m);
        if (count === 0) {
          failed = true;
          break;
        }
        if (count === 1) continue;

        let sumW = 0;
        let sumWLogW = 0;
        for (let t = 0; t < numTiles; t++) {
          if ((m & (1 << t)) !== 0) {
            const w = tiles[t].weight;
            sumW += w;
            sumWLogW += w * Math.log(Math.max(w, 1e-4));
          }
        }
        const ent = Math.log(Math.max(sumW, 1e-4)) - sumWLogW / Math.max(sumW, 1e-4) + rng.next() * 1e-3;
        if (ent < bestEntropy) {
          bestEntropy = ent;
          bestIdx = i;
        }
      }

      if (failed) break;
      if (bestIdx === -1) {
        // Every cell collapsed cleanly!
        const grid: string[][] = [];
        for (let y = 0; y < height; y++) {
          const row: string[] = [];
          for (let x = 0; x < width; x++) {
            const m = wave[y * width + x];
            const tileIdx = firstSetBit(m);
            row.push(tiles[tileIdx].id);
          }
          grid.push(row);
        }
        return { width, height, grid, attempts: attempt };
      }

      // Weighted random collapse
      const mask = wave[bestIdx];
      let totalW = 0;
      for (let t = 0; t < numTiles; t++) {
        if ((mask & (1 << t)) !== 0) totalW += tiles[t].weight;
      }
      let r = rng.next() * totalW;
      let chosen = firstSetBit(mask);
      for (let t = 0; t < numTiles; t++) {
        if ((mask & (1 << t)) !== 0) {
          r -= tiles[t].weight;
          if (r <= 0) {
            chosen = t;
            break;
          }
        }
      }
      wave[bestIdx] = 1 << chosen;
      stack.push(bestIdx);
      if (!propagate()) {
        failed = true;
        break;
      }
    }
  }

  // Deterministic safe fallback (first tile) should extreme constraints exhaust retries
  const fallbackGrid: string[][] = [];
  for (let y = 0; y < height; y++) {
    fallbackGrid.push(new Array(width).fill(tiles[0].id));
  }
  return { width, height, grid: fallbackGrid, attempts: maxAttempts };
}

function popcount(x: number): number {
  let n = 0;
  let v = x;
  while (v !== 0) {
    v &= v - 1;
    n++;
  }
  return n;
}

function firstSetBit(x: number): number {
  for (let i = 0; i < 31; i++) {
    if ((x & (1 << i)) !== 0) return i;
  }
  return 0;
}
