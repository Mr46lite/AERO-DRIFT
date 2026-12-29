import { describe, expect, it } from 'vitest';
import { buildClipmapRingGeometry, computeClipmapRingOrigin } from '../src/world/GeometryClipmaps';

describe('GeometryClipmaps math', () => {
  it('snaps ring origins strictly to multiples of 2*spacing to stop vertex swimming', () => {
    const spacing = 5;
    expect(computeClipmapRingOrigin(12.3, spacing)).toBe(10);
    expect(computeClipmapRingOrigin(15.1, spacing)).toBe(20);
    expect(computeClipmapRingOrigin(-14.9, spacing)).toBe(-10);
  });

  it('builds solid inner grid and hollow outer rings with fewer indices', () => {
    const inner65 = buildClipmapRingGeometry(65, true);
    const outer65 = buildClipmapRingGeometry(65, false);

    expect(inner65.index).not.toBeNull();
    expect(outer65.index).not.toBeNull();
    expect(outer65.index!.count).toBeLessThan(inner65.index!.count);
    expect(inner65.index!.count).toBe(64 * 64 * 6);

    inner65.dispose();
    outer65.dispose();
  });
});
