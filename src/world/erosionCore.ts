import { WORLD_CONFIG } from '../config/worldConfig';
import { clamp, hash2D, lerp, smoothstep } from '../core/SeededRandom';
import { applyRunwayFlatten, computeRunwayFlattenFactor } from './runwayMask';

export interface TerrainGenerationResult {
  res: number;
  coreSize: number;
  heights: Float32Array;
  flow: Float32Array;
  sediment: Float32Array;
  ao: Float32Array;
  /** Packed RGBA float buffer (R=height, G=flow, B=sediment, A=ao) */
  packedRgba: Float32Array;
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix + 1, iy, seed);
  const c = hash2D(ix, iy + 1, seed);
  const d = hash2D(ix + 1, iy + 1, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

export function fbm2D(x: number, y: number, seed: number, octaves = 5): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, y * freq, seed + i * 97);
    norm += amp;
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum / norm;
}

export function ridged2D(x: number, y: number, seed: number, octaves = 5): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2D(x * freq, y * freq, seed + 313 + i * 131);
    const ridge = 1 - Math.abs(n * 2 - 1);
    sum += amp * ridge * ridge;
    norm += amp;
    freq *= 2.11;
    amp *= 0.48;
  }
  return sum / norm;
}

/**
 * Analytic outer-skirt elevation used beyond the eroded core so clipmap rings
 * blend seamlessly into distant island silhouettes without a hard seam wall.
 */
export function sampleOuterAnalyticHeight(x: number, z: number, seed = WORLD_CONFIG.seed): number {
  const r = Math.hypot(x, z);
  const coastFade = 1 - smoothstep(1400, 3400, r);
  const f = fbm2D(x * 0.00055, z * 0.00055, seed, 4);
  const rg = ridged2D(x * 0.0009, z * 0.0009, seed + 77, 3);
  const islandMask = smoothstep(0.45, 0.72, f) * coastFade;
  return -24 + islandMask * (48 + rg * 190);
}

/**
 * Shapes the dramatic central canyon racing loop, coastal bay/strait,
 * volcano/alpine peaks, and flat runway shelf before hydraulic erosion runs.
 */
export function sampleBaseHeight(x: number, z: number, seed: number = WORLD_CONFIG.seed): number {
  const nx = x / WORLD_CONFIG.halfCoreSize;
  const nz = z / WORLD_CONFIG.halfCoreSize;
  const radial = Math.hypot(nx, nz);

  // Archipelago outer ocean falloff so water surrounds the dramatic island basin
  const islandEnvelope = 1 - smoothstep(0.58, 0.96, radial);

  // Domain-warped fBM + ridged peaks
  const warpX = (fbm2D(x * 0.0006, z * 0.0006, seed + 17, 3) - 0.5) * 420;
  const warpZ = (fbm2D(x * 0.0006, z * 0.0006, seed + 59, 3) - 0.5) * 420;

  const baseNoise = fbm2D((x + warpX) * 0.00075, (z + warpZ) * 0.00075, seed, 6);
  const ridgeNoise = ridged2D((x + warpX * 0.5) * 0.0011, (z + warpZ * 0.5) * 0.0011, seed + 211, 5);
  const detailNoise = fbm2D(x * 0.0036, z * 0.0036, seed + 409, 3) - 0.5;

  let h = (baseNoise * 165 + ridgeNoise * 210 - 52) * islandEnvelope - (1 - islandEnvelope) * 32;

  // Dramatic racing canyon channel carving an iconic oval/figure canyon loop over water
  const loopAngle = Math.atan2(z * 0.92, x * 1.08);
  const targetRadius = 620 + Math.sin(loopAngle * 2) * 140 + Math.cos(loopAngle * 3) * 80;
  const distToLoop = Math.abs(Math.hypot(x * 1.08, z * 0.92) - targetRadius);
  const canyonCut = 1 - smoothstep(55, 220, distToLoop);
  h = lerp(h, -9 + detailNoise * 10, canyonCut * 0.88);

  // Coastal bay strait directly north of the runway so planar reflections shine on frame 1
  const bayDist = Math.hypot((x - 0) / 360, (z - 160) / 340);
  const bayCut = 1 - smoothstep(0.45, 1.0, bayDist);
  h = lerp(h, -16, bayCut * 0.96);

  // Elevate flanking canyon mesa walls along the northern strait for dramatic framing
  const westPeak = Math.exp(-(((x + 420) / 280) ** 2 + ((z - 40) / 360) ** 2));
  const eastPeak = Math.exp(-(((x - 460) / 290) ** 2 + ((z + 60) / 380) ** 2));
  const northPeak = Math.exp(-(((x - 60) / 420) ** 2 + ((z + 820) / 300) ** 2));
  h += (westPeak * 155 + eastPeak * 170 + northPeak * 235) * (0.65 + 0.55 * ridgeNoise);

  // Fine geological strata noise
  h += detailNoise * 18 * Math.max(0.15, islandEnvelope);

  // Clamp before flattening runway
  h = clamp(h, WORLD_CONFIG.minTerrainHeight, WORLD_CONFIG.maxTerrainHeight);
  return applyRunwayFlatten(h, x, z);
}

/**
 * Generates eroded terrain heightfield + flow + sediment + baked crevice AO.
 * Pure deterministic function shared between Web Worker and Vitest tests.
 */
export function generateErodedTerrain(
  res: number = WORLD_CONFIG.heightmapRes,
  dropletCount: number = WORLD_CONFIG.erosionDroplets,
  seed: number = WORLD_CONFIG.seed,
  onProgress?: (fraction: number, label: string) => void,
): TerrainGenerationResult {
  const coreSize = WORLD_CONFIG.coreSize;
  const half = coreSize * 0.5;
  const count = res * res;
  const heights = new Float32Array(count);
  const flow = new Float32Array(count);
  const sediment = new Float32Array(count);
  const ao = new Float32Array(count);

  const cellSize = coreSize / (res - 1);

  onProgress?.(0.05, 'Synthesizing canyon archipelago heightfield');
  for (let iz = 0; iz < res; iz++) {
    const z = iz * cellSize - half;
    const row = iz * res;
    for (let ix = 0; ix < res; ix++) {
      const x = ix * cellSize - half;
      heights[row + ix] = sampleBaseHeight(x, z, seed);
    }
  }

  // Build erosion protection mask around runway + apron + sea floor
  const protection = new Float32Array(count);
  for (let iz = 0; iz < res; iz++) {
    const z = iz * cellSize - half;
    const row = iz * res;
    for (let ix = 0; ix < res; ix++) {
      const x = ix * cellSize - half;
      protection[row + ix] = 1 - computeRunwayFlattenFactor(x, z);
    }
  }

  // Fast particle droplet hydraulic erosion (Mei / Lague formulation)
  const inertia = 0.08;
  const sedimentCapacityFactor = 4.2;
  const minSedimentCapacity = 0.02;
  const erodeSpeed = 0.28;
  const depositSpeed = 0.26;
  const evaporateSpeed = 0.018;
  const gravity = 4.0;
  const maxSteps = 32;
  const initWater = 1.0;
  const initSpeed = 1.0;

  let rng = (seed ^ 0x9e3779b9) >>> 0;
  const nextRand = (): number => {
    rng = (rng + 0x6d2b79f5) >>> 0;
    let t = Math.imul(rng ^ (rng >>> 15), 1 | rng);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const progressStep = Math.max(1, Math.floor(dropletCount / 10));
  for (let d = 0; d < dropletCount; d++) {
    if (d % progressStep === 0) {
      onProgress?.(0.15 + 0.65 * (d / dropletCount), 'Carving valleys via hydraulic erosion');
    }

    let posX = nextRand() * (res - 3) + 1;
    let posZ = nextRand() * (res - 3) + 1;
    let dirX = 0;
    let dirZ = 0;
    let speed = initSpeed;
    let water = initWater;
    let carried = 0;

    for (let step = 0; step < maxSteps; step++) {
      const nodeX = Math.floor(posX);
      const nodeZ = Math.floor(posZ);
      const cellOffsetX = posX - nodeX;
      const cellOffsetZ = posZ - nodeZ;
      const idx = nodeZ * res + nodeX;

      const hNW = heights[idx];
      const hNE = heights[idx + 1];
      const hSW = heights[idx + res];
      const hSE = heights[idx + res + 1];

      const gradX = (hNE - hNW) * (1 - cellOffsetZ) + (hSE - hSW) * cellOffsetZ;
      const gradZ = (hSW - hNW) * (1 - cellOffsetX) + (hSE - hNE) * cellOffsetX;
      const curH =
        hNW * (1 - cellOffsetX) * (1 - cellOffsetZ) +
        hNE * cellOffsetX * (1 - cellOffsetZ) +
        hSW * (1 - cellOffsetX) * cellOffsetZ +
        hSE * cellOffsetX * cellOffsetZ;

      // Skip droplets sitting underwater
      if (curH < WORLD_CONFIG.seaLevel - 2) break;

      dirX = dirX * inertia - gradX * (1 - inertia);
      dirZ = dirZ * inertia - gradZ * (1 - inertia);
      const len = Math.hypot(dirX, dirZ);
      if (len < 1e-6) break;
      dirX /= len;
      dirZ /= len;

      posX += dirX;
      posZ += dirZ;
      if (posX < 1 || posX >= res - 2 || posZ < 1 || posZ >= res - 2) break;

      const nNodeX = Math.floor(posX);
      const nNodeZ = Math.floor(posZ);
      const nOffX = posX - nNodeX;
      const nOffZ = posZ - nNodeZ;
      const nIdx = nNodeZ * res + nNodeX;
      const newH =
        heights[nIdx] * (1 - nOffX) * (1 - nOffZ) +
        heights[nIdx + 1] * nOffX * (1 - nOffZ) +
        heights[nIdx + res] * (1 - nOffX) * nOffZ +
        heights[nIdx + res + 1] * nOffX * nOffZ;

      const deltaH = newH - curH;
      const capacity = Math.max(-deltaH * speed * water * sedimentCapacityFactor, minSedimentCapacity);
      const prot = protection[idx];

      if (carried > capacity || deltaH > 0) {
        const amountToDeposit =
          (deltaH > 0 ? Math.min(deltaH, carried) : (carried - capacity) * depositSpeed) * prot;
        carried -= amountToDeposit;
        const wNW = (1 - cellOffsetX) * (1 - cellOffsetZ);
        const wNE = cellOffsetX * (1 - cellOffsetZ);
        const wSW = (1 - cellOffsetX) * cellOffsetZ;
        const wSE = cellOffsetX * cellOffsetZ;
        heights[idx] += amountToDeposit * wNW;
        heights[idx + 1] += amountToDeposit * wNE;
        heights[idx + res] += amountToDeposit * wSW;
        heights[idx + res + 1] += amountToDeposit * wSE;
        sediment[idx] = Math.min(1, sediment[idx] + amountToDeposit * 0.25);
      } else {
        const amountToErode = Math.min((capacity - carried) * erodeSpeed, -deltaH) * prot;
        const wNW = (1 - cellOffsetX) * (1 - cellOffsetZ);
        const wNE = cellOffsetX * (1 - cellOffsetZ);
        const wSW = (1 - cellOffsetX) * cellOffsetZ;
        const wSE = cellOffsetX * cellOffsetZ;
        heights[idx] -= amountToErode * wNW;
        heights[idx + 1] -= amountToErode * wNE;
        heights[idx + res] -= amountToErode * wSW;
        heights[idx + res + 1] -= amountToErode * wSE;
        carried += amountToErode;
        flow[idx] = Math.min(1, flow[idx] + amountToErode * 0.35 + water * 0.015);
      }

      speed = Math.sqrt(Math.max(0.05, speed * speed + Math.max(0, -deltaH) * gravity));
      water *= 1 - evaporateSpeed;
      if (water < 0.04) break;
    }
  }

  // Re-enforce analytic runway flatness post-erosion
  onProgress?.(0.84, 'Baking crevice AO and runway apron');
  for (let iz = 0; iz < res; iz++) {
    const z = iz * cellSize - half;
    const row = iz * res;
    for (let ix = 0; ix < res; ix++) {
      const x = ix * cellSize - half;
      const idx = row + ix;
      heights[idx] = clamp(
        applyRunwayFlatten(heights[idx], x, z),
        WORLD_CONFIG.minTerrainHeight,
        WORLD_CONFIG.maxTerrainHeight,
      );
    }
  }

  // Multi-radius crevice AO directly from eroded heightfield (fast 8-direction horizon probe)
  const radii = [2, 5];
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ];
  for (let iz = 0; iz < res; iz++) {
    const row = iz * res;
    for (let ix = 0; ix < res; ix++) {
      const h0 = heights[row + ix];
      let occ = 0;
      let taps = 0;
      for (let r = 0; r < radii.length; r++) {
        const rad = radii[r];
        const dist = rad * cellSize;
        for (let k = 0; k < dirs.length; k++) {
          const sx = clamp(ix + dirs[k][0] * rad, 0, res - 1);
          const sz = clamp(iz + dirs[k][1] * rad, 0, res - 1);
          const dh = heights[sz * res + sx] - h0;
          if (dh > 0) {
            occ += clamp(dh / (dist * 1.15), 0, 1);
          }
          taps++;
        }
      }
      ao[row + ix] = clamp(1 - (occ / taps) * 1.45, 0.35, 1.0);
    }
  }

  // Pack RGBA buffer for single GPU texture upload
  const packedRgba = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    packedRgba[o] = heights[i];
    packedRgba[o + 1] = flow[i];
    packedRgba[o + 2] = sediment[i];
    packedRgba[o + 3] = ao[i];
  }

  onProgress?.(0.98, 'Uploading terrain buffers');
  return { res, coreSize, heights, flow, sediment, ao, packedRgba };
}

/**
 * Fallback encoder for GPUs lacking Float/HalfFloat texture support.
 * Encodes height [-64..448m] across RG (16-bit), flow in B, AO in A.
 */
export function packHeightToRgba8(packedRgba: Float32Array, count: number): Uint8Array {
  const out = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const o = i * 4;
    const hNorm = clamp((packedRgba[o] + 64) / 512, 0, 1);
    const h16 = Math.round(hNorm * 65535);
    out[o] = (h16 >> 8) & 255;
    out[o + 1] = h16 & 255;
    out[o + 2] = Math.round(clamp(packedRgba[o + 1], 0, 1) * 255);
    out[o + 3] = Math.round(clamp(packedRgba[o + 3], 0, 1) * 255);
  }
  return out;
}
