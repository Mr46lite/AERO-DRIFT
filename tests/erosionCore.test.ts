import { describe, expect, it } from 'vitest';
import { WORLD_CONFIG } from '../src/config/worldConfig';
import { generateErodedTerrain, sampleBaseHeight } from '../src/world/erosionCore';
import { TerrainSampler } from '../src/world/TerrainSampler';

describe('erosionCore & analytic runway flattening', () => {
  it('produces deterministic heights, finite values, crevice AO in [0.35..1], and visibly erodes terrain', () => {
    const r1 = generateErodedTerrain(65, 2000, 1234);
    const r2 = generateErodedTerrain(65, 2000, 1234);

    expect(r1.heights).toEqual(r2.heights);

    let maxDelta = 0;
    for (let i = 0; i < r1.heights.length; i++) {
      expect(Number.isFinite(r1.heights[i])).toBe(true);
      expect(r1.ao[i]).toBeGreaterThanOrEqual(0.35 - 1e-4);
      expect(r1.ao[i]).toBeLessThanOrEqual(1.0 + 1e-4);
      maxDelta = Math.max(maxDelta, Math.abs(r1.flow[i]));
    }
    expect(maxDelta).toBeGreaterThan(0);
  });

  it('flattens the coastal runway analytically to exact runwayElevation with zero berms', () => {
    const terrain = generateErodedTerrain(65, 1000, WORLD_CONFIG.seed);
    const sampler = new TerrainSampler(
      terrain.res,
      terrain.coreSize,
      terrain.heights,
      terrain.flow,
      terrain.sediment,
      terrain.ao,
    );

    const xs = [-20, 0, 20];
    const zs = [440, 700, 960];
    for (const x of xs) {
      for (const z of zs) {
        const h = sampler.sampleHeight(x, z);
        expect(Math.abs(h - WORLD_CONFIG.runwayElevation)).toBeLessThan(1e-3);
        expect(Math.abs(sampleBaseHeight(x, z) - WORLD_CONFIG.runwayElevation)).toBeLessThan(1e-3);
      }
    }
  });
});
