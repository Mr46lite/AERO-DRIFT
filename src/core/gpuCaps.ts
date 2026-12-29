import * as THREE from 'three';
import type { GraphicsPresetId } from '../config/graphicsPresets';
import { detectMobileEnvironment } from '../config/mobileConfig';

export interface GpuCapabilities {
  isWebGL2: boolean;
  extColorBufferFloat: boolean;
  extColorBufferHalfFloat: boolean;
  extFloatLinear: boolean;
  extHalfFloatLinear: boolean;
  extParallelShaderCompile: boolean;
  maxTextureSize: number;
  maxAnisotropy: number;
  rendererString: string;
  renderTargetType: THREE.TextureDataType;
  heightTextureType: THREE.TextureDataType;
  heightNeedsManualBilinear: boolean;
  heightPackedRgba8: boolean;
  recommendedPreset: Exclude<GraphicsPresetId, 'custom'>;
  isMobileViewport: boolean;
}

export interface HeightTextureMode {
  heightTextureType: THREE.TextureDataType;
  heightNeedsManualBilinear: boolean;
  heightPackedRgba8: boolean;
}

/**
 * Pure heightmap texture precision selection:
 * Float linear -> HalfFloat core linear (WebGL2) -> Float manual -> RGBA8 packed manual.
 */
export function selectHeightTextureMode(
  isWebGL2: boolean,
  extFloatLinear: boolean,
  extHalfFloatLinear: boolean,
): HeightTextureMode {
  if (isWebGL2 && extFloatLinear) {
    return {
      heightTextureType: THREE.FloatType,
      heightNeedsManualBilinear: false,
      heightPackedRgba8: false,
    };
  }
  if (isWebGL2 && extHalfFloatLinear) {
    // HalfFloat fits terrain heights (-48..340m) with ~0.125m precision at 256m
    return {
      heightTextureType: THREE.HalfFloatType,
      heightNeedsManualBilinear: false,
      heightPackedRgba8: false,
    };
  }
  if (isWebGL2) {
    return {
      heightTextureType: THREE.FloatType,
      heightNeedsManualBilinear: true,
      heightPackedRgba8: false,
    };
  }
  return {
    heightTextureType: THREE.UnsignedByteType,
    heightNeedsManualBilinear: true,
    heightPackedRgba8: true,
  };
}

export function probeGpuCapabilities(renderer: THREE.WebGLRenderer): GpuCapabilities {
  const gl = renderer.getContext();
  const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;

  const extColorBufferFloat = Boolean(gl.getExtension('EXT_color_buffer_float'));
  const extColorBufferHalfFloat = Boolean(
    gl.getExtension('EXT_color_buffer_half_float') || extColorBufferFloat,
  );
  const extFloatLinear = Boolean(gl.getExtension('OES_texture_float_linear'));
  // In WebGL 2, HalfFloat linear filtering is core (OES_texture_half_float_linear always returns null).
  const extHalfFloatLinear = Boolean(
    gl.getExtension('OES_texture_half_float_linear') || isWebGL2,
  );
  const extParallelShaderCompile = Boolean(gl.getExtension('KHR_parallel_shader_compile'));

  let rendererString = 'unknown';
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  if (dbg) {
    try {
      rendererString = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) ?? 'unknown');
    } catch {
      rendererString = 'restricted';
    }
  }

  // HDR render target selection with strict fallback chain
  let renderTargetType: THREE.TextureDataType = THREE.UnsignedByteType;
  if (extColorBufferHalfFloat) {
    renderTargetType = THREE.HalfFloatType;
  } else if (extColorBufferFloat) {
    renderTargetType = THREE.FloatType;
  }

  const { heightTextureType, heightNeedsManualBilinear, heightPackedRgba8 } =
    selectHeightTextureMode(isWebGL2, extFloatLinear, extHalfFloatLinear);

  const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE) ?? 2048);
  const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const isMobileViewport = detectMobileEnvironment();

  const recommendedPreset = detectRecommendedPreset(
    rendererString,
    isMobileViewport,
    extColorBufferHalfFloat,
  );

  return {
    isWebGL2,
    extColorBufferFloat,
    extColorBufferHalfFloat,
    extFloatLinear,
    extHalfFloatLinear,
    extParallelShaderCompile,
    maxTextureSize,
    maxAnisotropy,
    rendererString,
    renderTargetType,
    heightTextureType,
    heightNeedsManualBilinear,
    heightPackedRgba8,
    recommendedPreset,
    isMobileViewport,
  };
}

export function detectRecommendedPreset(
  rendererString: string,
  isMobileViewport: boolean,
  hasHdrTarget: boolean,
): Exclude<GraphicsPresetId, 'custom'> {
  const lower = rendererString.toLowerCase();
  const isSoftware =
    lower.includes('swiftshader') ||
    lower.includes('llvmpipe') ||
    lower.includes('software') ||
    lower.includes('microsoft basic');
  const isMobileGpu =
    lower.includes('mali') ||
    lower.includes('adreno') ||
    lower.includes('powervr') ||
    lower.includes('apple a');
  const isLowIntegrated =
    lower.includes('intel(r) hd') ||
    lower.includes('intel(r) uhd 6') ||
    lower.includes('vega 3');

  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;

  if (!hasHdrTarget || isSoftware) {
    return 'low';
  }
  if (isMobileViewport || isMobileGpu || cores <= 2) {
    return 'low';
  }
  if (isLowIntegrated || cores <= 4) {
    return 'medium';
  }
  return 'high';
}

/**
 * Selects the initial graphics preset for GameEngine startup.
 * Keeps `detectRecommendedPreset` 3-arg contract intact for desktop & existing tests,
 * while auto-selecting the tuned `mobile` preset (DPR <= 1.5, heavy post-FX off)
 * on Android/touch/mobile devices when HDR WebGL2 is available.
 */
export function selectInitialPreset(caps: GpuCapabilities): Exclude<GraphicsPresetId, 'custom'> {
  const lower = caps.rendererString.toLowerCase();
  const isSoftware =
    lower.includes('swiftshader') ||
    lower.includes('llvmpipe') ||
    lower.includes('software') ||
    lower.includes('microsoft basic');
  const isMobileGpu =
    lower.includes('mali') ||
    lower.includes('adreno') ||
    lower.includes('powervr') ||
    lower.includes('apple a');

  if (!caps.extColorBufferHalfFloat || isSoftware) {
    return 'low';
  }
  if (caps.isMobileViewport || isMobileGpu) {
    return 'mobile';
  }
  return caps.recommendedPreset;
}
