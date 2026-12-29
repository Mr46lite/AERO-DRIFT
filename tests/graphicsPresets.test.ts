import { describe, expect, it } from 'vitest';
import { GRAPHICS_PRESETS } from '../src/config/graphicsPresets';
import { detectRecommendedPreset } from '../src/core/gpuCaps';

describe('graphicsPresets & GPU auto-tiering', () => {
  it('orders presets monotonically from Low to Ultra budgets', () => {
    const { low, medium, high, ultra } = GRAPHICS_PRESETS;
    expect(low.clipmapLevels).toBeLessThanOrEqual(medium.clipmapLevels);
    expect(medium.clipmapLevels).toBeLessThanOrEqual(high.clipmapLevels);
    expect(low.particleScale).toBeLessThan(medium.particleScale);
    expect(medium.particleScale).toBeLessThan(high.particleScale);
    expect(high.particleScale).toBeLessThan(ultra.particleScale);
    expect(low.planarReflections).toBe(false);
    expect(high.planarReflections).toBe(true);
    expect(ultra.ssaoTaps).toBeGreaterThanOrEqual(high.ssaoTaps);
  });

  it('auto-defaults mobile, software, and no-HDR GPUs to low preset', () => {
    expect(detectRecommendedPreset('NVIDIA GeForce RTX 4080', true, true)).toBe('low');
    expect(detectRecommendedPreset('Google SwiftShader', false, true)).toBe('low');
    expect(detectRecommendedPreset('NVIDIA GeForce RTX 4080', false, false)).toBe('low');
    expect(detectRecommendedPreset('Adreno 740', false, true)).toBe('low');
  });
});
