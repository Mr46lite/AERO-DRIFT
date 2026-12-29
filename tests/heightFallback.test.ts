import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { selectHeightTextureMode } from '../src/core/gpuCaps';
import { computeManualBilinearIndices } from '../src/world/GeometryClipmaps';
import { createTerrainVertexShader } from '../src/shaders/terrainSplat.glsl';

describe('Heightmap fallback & pre-floor clamped manual bilinear', () => {
  it('clamps texCoord before floor() and independently clamps i0/i1 at UV boundaries', () => {
    const res = 256;

    // Lower edge (uv = 0 -> texCoord = -0.5 -> clamped to 0)
    const lo = computeManualBilinearIndices(0, res);
    expect(lo.i0).toBe(0);
    expect(lo.i1).toBe(1);
    expect(lo.frac).toBe(0);
    expect(lo.uv0).toBeCloseTo(0.5 / res, 6);

    // Negative out-of-bounds UV still clamps cleanly
    const neg = computeManualBilinearIndices(-0.25, res);
    expect(neg.i0).toBe(0);
    expect(neg.i1).toBe(1);
    expect(neg.frac).toBe(0);

    // Upper edge (uv = 1 -> texCoord = res - 0.5 -> clamped to res - 1)
    const hi = computeManualBilinearIndices(1, res);
    expect(hi.i0).toBe(res - 1);
    expect(hi.i1).toBe(res - 1);
    expect(hi.frac).toBe(0);
    expect(hi.uv0).toBeCloseTo((res - 0.5) / res, 6);
    expect(hi.uv1).toBeCloseTo((res - 0.5) / res, 6);

    // Mid-texel interpolation
    const mid = computeManualBilinearIndices(10.0 / res, res);
    expect(mid.i0).toBe(9);
    expect(mid.i1).toBe(10);
    expect(mid.frac).toBeCloseTo(0.5, 6);
  });

  it('generates pre-floor clamped i0/i1 GLSL for both packedRgba8 and manualBilinear modes', () => {
    const packedGlsl = createTerrainVertexShader({
      manualBilinear: true,
      packedRgba8: true,
      coreSize: 2048,
      heightmapRes: 256,
    });
    expect(packedGlsl).toContain('decodeRgba8');
    expect(packedGlsl).toContain('vec2 i0 = floor(texCoord);');
    expect(packedGlsl).toContain('vec2 i1 = min(i0 + 1.0, vec2(maxIdx));');

    const manualGlsl = createTerrainVertexShader({
      manualBilinear: true,
      packedRgba8: false,
      coreSize: 2048,
      heightmapRes: 256,
    });
    expect(manualGlsl).not.toContain('decodeRgba8');
    expect(manualGlsl).toContain('vec2 i0 = floor(texCoord);');
    expect(manualGlsl).toContain('vec2 i1 = min(i0 + 1.0, vec2(maxIdx));');

    // NearestFilter & generateMipmaps: false sanity on DataTexture
    const tex = new THREE.DataTexture(new Uint8Array(16), 2, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    expect(tex.minFilter).toBe(THREE.NearestFilter);
    expect(tex.generateMipmaps).toBe(false);
    tex.dispose();
  });

  it('selects all 4 heightmap texture precision branches accurately (keeping WebGL2 HalfFloat core linear)', () => {
    expect(selectHeightTextureMode(true, true, true)).toEqual({
      heightTextureType: THREE.FloatType,
      heightNeedsManualBilinear: false,
      heightPackedRgba8: false,
    });
    expect(selectHeightTextureMode(true, false, true)).toEqual({
      heightTextureType: THREE.HalfFloatType,
      heightNeedsManualBilinear: false,
      heightPackedRgba8: false,
    });
    expect(selectHeightTextureMode(true, false, false)).toEqual({
      heightTextureType: THREE.FloatType,
      heightNeedsManualBilinear: true,
      heightPackedRgba8: false,
    });
    expect(selectHeightTextureMode(false, true, true)).toEqual({
      heightTextureType: THREE.UnsignedByteType,
      heightNeedsManualBilinear: true,
      heightPackedRgba8: true,
    });
  });
});
