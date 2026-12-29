import type * as THREE from 'three';
import { clamp, lerp } from '../core/SeededRandom';
import { applyRunwayFlatten } from './runwayMask';
import { sampleOuterAnalyticHeight } from './erosionCore';

/**
 * Fast O(1) CPU bilinear sampler sharing the exact eroded heightfield +
 * analytic runway flatten mask used by the GPU Geometry Clipmaps shader.
 */
export class TerrainSampler {
  readonly res: number;
  readonly coreSize: number;
  readonly halfSize: number;
  readonly heights: Float32Array;
  readonly flow: Float32Array;
  readonly sediment: Float32Array;
  readonly ao: Float32Array;
  private readonly invCell: number;

  constructor(
    res: number,
    coreSize: number,
    heights: Float32Array,
    flow: Float32Array,
    sediment: Float32Array,
    ao: Float32Array,
  ) {
    this.res = res;
    this.coreSize = coreSize;
    this.halfSize = coreSize * 0.5;
    this.heights = heights;
    this.flow = flow;
    this.sediment = sediment;
    this.ao = ao;
    this.invCell = (res - 1) / coreSize;
  }

  sampleHeight(x: number, z: number): number {
    const half = this.halfSize;
    if (x <= -half || x >= half || z <= -half || z >= half) {
      return sampleOuterAnalyticHeight(x, z);
    }

    const gx = (x + half) * this.invCell;
    const gz = (z + half) * this.invCell;
    const ix = clamp(Math.floor(gx), 0, this.res - 2);
    const iz = clamp(Math.floor(gz), 0, this.res - 2);
    const fx = gx - ix;
    const fz = gz - iz;
    const idx = iz * this.res + ix;
    const h00 = this.heights[idx];
    const h10 = this.heights[idx + 1];
    const h01 = this.heights[idx + this.res];
    const h11 = this.heights[idx + this.res + 1];
    const rawH = lerp(lerp(h00, h10, fx), lerp(h01, h11, fx), fz);

    // Identical analytic runway flattening as GPU vertex shader
    return applyRunwayFlatten(rawH, x, z);
  }

  sampleAO(x: number, z: number): number {
    const half = this.halfSize;
    if (x <= -half || x >= half || z <= -half || z >= half) return 1;
    const ix = clamp(Math.round((x + half) * this.invCell), 0, this.res - 1);
    const iz = clamp(Math.round((z + half) * this.invCell), 0, this.res - 1);
    return this.ao[iz * this.res + ix];
  }

  sampleNormal(x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    const eps = 3.0;
    const hL = this.sampleHeight(x - eps, z);
    const hR = this.sampleHeight(x + eps, z);
    const hD = this.sampleHeight(x, z - eps);
    const hU = this.sampleHeight(x, z + eps);
    return out.set(hL - hR, 2 * eps, hD - hU).normalize();
  }
}
