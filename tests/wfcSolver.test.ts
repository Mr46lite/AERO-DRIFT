import { describe, expect, it } from 'vitest';
import { GATE_MODULE_TILES, OUTPOST_TILES, validateWfcGrid } from '../src/world/wfc/tileRules';
import { solveWfc2D } from '../src/world/wfc/wfcSolver';

describe('Wave Function Collapse solver', () => {
  it('solves deterministic outpost layouts satisfying every directional socket constraint', () => {
    const a = solveWfc2D(5, 6, OUTPOST_TILES, 42077, 16, 'T');
    const b = solveWfc2D(5, 6, OUTPOST_TILES, 42077, 16, 'T');

    expect(a.grid).toEqual(b.grid);
    expect(validateWfcGrid(a.grid, OUTPOST_TILES)).toBe(true);
  });

  it('solves valid modular checkpoint gate sequences', () => {
    const gate = solveWfc2D(6, 1, GATE_MODULE_TILES, 9911, 10);
    expect(gate.grid.length).toBe(1);
    expect(gate.grid[0].length).toBe(6);
    expect(validateWfcGrid(gate.grid, GATE_MODULE_TILES)).toBe(true);
  });
});
