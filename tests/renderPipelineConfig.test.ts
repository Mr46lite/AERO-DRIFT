import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { resolveBloomConfig } from '../src/render/RenderPipeline';
import { BLOOM_BRIGHT_FRAGMENT_SHADER } from '../src/shaders/bloom.glsl';
import { COMPOSITE_FRAGMENT_SHADER } from '../src/shaders/composite.glsl';
import { FXAA_FRAGMENT_SHADER } from '../src/shaders/fxaa.glsl';

describe('RenderPipeline bloom adaptation, IEC sRGB, and Rec.709 FXAA config', () => {
  it('resolves HDR bloom for HalfFloat/Float targets and LDR-Safe bloom for UnsignedByteType', () => {
    const hdrHalf = resolveBloomConfig(THREE.HalfFloatType);
    expect(hdrHalf.mode).toBe('HDR');
    expect(hdrHalf.ldrMode).toBe(false);
    expect(hdrHalf.threshold).toBeGreaterThan(1.0);

    const hdrFloat = resolveBloomConfig(THREE.FloatType);
    expect(hdrFloat.mode).toBe('HDR');
    expect(hdrFloat.ldrMode).toBe(false);

    const ldr = resolveBloomConfig(THREE.UnsignedByteType);
    expect(ldr.mode).toBe('LDR-Safe');
    expect(ldr.ldrMode).toBe(true);
    expect(ldr.threshold).toBeLessThan(1.0);
    expect(ldr.skyCutoff).toBeLessThan(1.0);
  });

  it('uses linearized depth in bloom shader, exact IEC 61966-2-1 linearToSrgb without colorspace_fragment, and Rec.709 luma in FXAA', () => {
    expect(BLOOM_BRIGHT_FRAGMENT_SHADER).toContain('linearizeDepth');
    expect(BLOOM_BRIGHT_FRAGMENT_SHADER).toContain('uLdrMode');

    expect(COMPOSITE_FRAGMENT_SHADER).toContain('0.0031308');
    expect(COMPOSITE_FRAGMENT_SHADER).toContain('12.92');
    expect(COMPOSITE_FRAGMENT_SHADER).toContain('1.055');
    expect(COMPOSITE_FRAGMENT_SHADER).not.toContain('#include <colorspace_fragment>');

    expect(FXAA_FRAGMENT_SHADER).toContain('0.2126, 0.7152, 0.0722');
    expect(FXAA_FRAGMENT_SHADER).not.toContain('#include <colorspace_fragment>');
  });
});
