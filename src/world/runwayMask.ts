import { WORLD_CONFIG } from '../config/worldConfig';
import { smoothstep } from '../core/SeededRandom';

/**
 * Signed-distance box in 2D XZ coordinates.
 * Negative inside box, positive outside.
 */
function sdBox2D(px: number, pz: number, cx: number, cz: number, hx: number, hz: number): number {
  const dx = Math.abs(px - cx) - hx;
  const dz = Math.abs(pz - cz) - hz;
  const ox = Math.max(dx, 0);
  const oz = Math.max(dz, 0);
  return Math.hypot(ox, oz) + Math.min(Math.max(dx, dz), 0);
}

/**
 * Analytic flatten weight [0..1] for the coastal runway strip and adjacent outpost apron.
 * Applied identically on CPU (TerrainSampler + erosion) and GPU (clipmap vertex shader)
 * so 2.5m clipmap vertices over an 8m/texel heightfield stay razor-flat with zero berms.
 */
export function computeRunwayFlattenFactor(x: number, z: number): number {
  const dRunway = sdBox2D(
    x,
    z,
    WORLD_CONFIG.runwayCenterX,
    WORLD_CONFIG.runwayCenterZ,
    WORLD_CONFIG.runwayHalfWidth + 14,
    WORLD_CONFIG.runwayHalfLength + 20,
  );
  const wRunway = 1 - smoothstep(0, WORLD_CONFIG.runwayBlendMargin, dRunway);

  const dApron = sdBox2D(
    x,
    z,
    WORLD_CONFIG.outpostApronCenterX,
    WORLD_CONFIG.outpostApronCenterZ,
    WORLD_CONFIG.outpostApronHalfWidth + 12,
    WORLD_CONFIG.outpostApronHalfLength + 12,
  );
  const wApron = 1 - smoothstep(0, WORLD_CONFIG.outpostApronBlend, dApron);

  return wRunway > wApron ? wRunway : wApron;
}

export function applyRunwayFlatten(rawHeight: number, x: number, z: number): number {
  const w = computeRunwayFlattenFactor(x, z);
  if (w <= 0) return rawHeight;
  return rawHeight * (1 - w) + WORLD_CONFIG.runwayElevation * w;
}

/**
 * Exact GLSL twin of computeRunwayFlattenFactor / applyRunwayFlatten.
 */
export const RUNWAY_FLATTEN_GLSL = /* glsl */ `
float sdBox2D(vec2 p, vec2 c, vec2 h) {
  vec2 d = abs(p - c) - h;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

float computeRunwayFlattenFactor(vec2 xz) {
  float dRunway = sdBox2D(
    xz,
    vec2(${WORLD_CONFIG.runwayCenterX.toFixed(1)}, ${WORLD_CONFIG.runwayCenterZ.toFixed(1)}),
    vec2(${(WORLD_CONFIG.runwayHalfWidth + 14).toFixed(1)}, ${(WORLD_CONFIG.runwayHalfLength + 20).toFixed(1)})
  );
  float wRunway = 1.0 - smoothstep(0.0, ${WORLD_CONFIG.runwayBlendMargin.toFixed(1)}, dRunway);

  float dApron = sdBox2D(
    xz,
    vec2(${WORLD_CONFIG.outpostApronCenterX.toFixed(1)}, ${WORLD_CONFIG.outpostApronCenterZ.toFixed(1)}),
    vec2(${(WORLD_CONFIG.outpostApronHalfWidth + 12).toFixed(1)}, ${(WORLD_CONFIG.outpostApronHalfLength + 12).toFixed(1)})
  );
  float wApron = 1.0 - smoothstep(0.0, ${WORLD_CONFIG.outpostApronBlend.toFixed(1)}, dApron);

  return max(wRunway, wApron);
}

float applyRunwayFlatten(float rawH, vec2 xz) {
  float w = computeRunwayFlattenFactor(xz);
  return mix(rawH, ${WORLD_CONFIG.runwayElevation.toFixed(2)}, w);
}
`;
