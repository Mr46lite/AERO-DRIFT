import type { WfcTileDef } from './wfcSolver';

/**
 * Modular Outpost / Airbase tileset using N/E/S/W socket compatibility:
 * 'T' = tarmac/open apron
 * 'C' = structural corridor / catwalk
 * 'H' = hangar bay wall seam
 */
export const OUTPOST_TILES: readonly WfcTileDef[] = [
  { id: 'tarmac', weight: 2.6, sockets: { n: 'T', e: 'T', s: 'T', w: 'T' } },
  { id: 'hangar_ew', weight: 1.5, sockets: { n: 'T', e: 'H', s: 'T', w: 'H' } },
  { id: 'hangar_cap_e', weight: 1.2, sockets: { n: 'T', e: 'T', s: 'T', w: 'H' } },
  { id: 'hangar_cap_w', weight: 1.2, sockets: { n: 'T', e: 'H', s: 'T', w: 'T' } },
  { id: 'tower', weight: 0.9, sockets: { n: 'T', e: 'T', s: 'T', w: 'T' } },
  { id: 'radar', weight: 0.85, sockets: { n: 'T', e: 'T', s: 'T', w: 'T' } },
  { id: 'fuel_depot', weight: 1.15, sockets: { n: 'T', e: 'C', s: 'T', w: 'T' } },
  { id: 'catwalk_ew', weight: 1.0, sockets: { n: 'T', e: 'C', s: 'T', w: 'C' } },
  { id: 'catwalk_cap_w', weight: 1.0, sockets: { n: 'T', e: 'T', s: 'T', w: 'C' } },
  { id: 'beacon_pylon', weight: 0.95, sockets: { n: 'T', e: 'T', s: 'T', w: 'T' } },
  { id: 'helipad', weight: 0.8, sockets: { n: 'T', e: 'T', s: 'T', w: 'T' } },
];

/**
 * Modular Checkpoint Arch ring segments solved via WFC for visual variety per gate.
 * 'A' = primary structural truss arc
 * 'B' = energy chevron bay
 */
export const GATE_MODULE_TILES: readonly WfcTileDef[] = [
  { id: 'truss_core', weight: 2.0, sockets: { n: 'A', e: 'A', s: 'A', w: 'A' } },
  { id: 'chevron_lit', weight: 1.8, sockets: { n: 'A', e: 'A', s: 'A', w: 'A' } },
  { id: 'stabilizer_fin', weight: 1.3, sockets: { n: 'A', e: 'B', s: 'A', w: 'A' } },
  { id: 'stabilizer_cap', weight: 1.3, sockets: { n: 'A', e: 'A', s: 'A', w: 'B' } },
  { id: 'beacon_pod', weight: 1.1, sockets: { n: 'A', e: 'A', s: 'A', w: 'A' } },
];

/**
 * Verifies every adjacent cell pair in a solved WFC grid satisfies directional socket matching.
 */
export function validateWfcGrid(grid: string[][], tiles: readonly WfcTileDef[]): boolean {
  const map = new Map<string, WfcTileDef>();
  tiles.forEach((t) => map.set(t.id, t));
  const h = grid.length;
  const w = h > 0 ? grid[0].length : 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const a = map.get(grid[y][x]);
      if (!a) return false;
      if (x + 1 < w) {
        const b = map.get(grid[y][x + 1]);
        if (!b || a.sockets.e !== b.sockets.w) return false;
      }
      if (y + 1 < h) {
        const c = map.get(grid[y + 1][x]);
        if (!c || a.sockets.s !== c.sockets.n) return false;
      }
    }
  }
  return true;
}
