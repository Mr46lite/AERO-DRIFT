import type * as THREE from 'three';
import { SCRATCH } from '../physics/scratch';
import type { TerrainSampler } from '../world/TerrainSampler';
import type { CullableBatch } from '../world/wfc/StructureBuilder';

export interface CullStats {
  culledFrustum: number;
  culledOccluded: number;
  visibleCount: number;
}

const NEAR_AABB_BYPASS_M = 85;

/**
 * Combined Frustum + Terrain-Ridge Horizon Occlusion Culler.
 * - Uses combined sector Box3 AABBs when available (fallback to Sphere).
 * - 85m inside/near AABB bypass prevents popping when flying near/inside large sectors.
 * - 5-top-corner ray occlusion checks (top center + 4 top corners): occluded ONLY if all 5 rays are blocked.
 * - Zero GPU readback stall and zero per-frame allocations!
 */
export class OcclusionCuller {
  readonly stats: CullStats = {
    culledFrustum: 0,
    culledOccluded: 0,
    visibleCount: 0,
  };

  update(
    camera: THREE.PerspectiveCamera,
    items: readonly CullableBatch[],
    sampler: TerrainSampler | null,
    enableOcclusion: boolean,
  ): CullStats {
    camera.updateMatrixWorld();
    SCRATCH.m0.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    SCRATCH.frustum0.setFromProjectionMatrix(SCRATCH.m0);

    let frustumCulled = 0;
    let occCulled = 0;
    let visible = 0;

    const camX = camera.position.x;
    const camY = camera.position.y;
    const camZ = camera.position.z;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const inFrustum = item.boundingBox
        ? SCRATCH.frustum0.intersectsBox(item.boundingBox)
        : SCRATCH.frustum0.intersectsSphere(item.boundingSphere);

      if (!inFrustum) {
        item.object.visible = false;
        frustumCulled++;
        continue;
      }

      if (enableOcclusion && sampler && !item.occlusionExempt) {
        if (this.isOccludedByTerrain(camX, camY, camZ, item, sampler)) {
          item.object.visible = false;
          occCulled++;
          continue;
        }
      }

      item.object.visible = true;
      visible++;
    }

    this.stats.culledFrustum = frustumCulled;
    this.stats.culledOccluded = occCulled;
    this.stats.visibleCount = visible;
    return this.stats;
  }

  private isRayBlocked(
    camX: number,
    camY: number,
    camZ: number,
    tx: number,
    ty: number,
    tz: number,
    sampler: TerrainSampler,
  ): boolean {
    const steps = 8;
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const sx = camX + (tx - camX) * t;
      const sz = camZ + (tz - camZ) * t;
      const rayY = camY + (ty - camY) * t;
      const h = sampler.sampleHeight(sx, sz);
      if (h > rayY + 14) {
        return true;
      }
    }
    return false;
  }

  private isOccludedByTerrain(
    camX: number,
    camY: number,
    camZ: number,
    item: CullableBatch,
    sampler: TerrainSampler,
  ): boolean {
    const box = item.boundingBox;
    if (box) {
      // 85m inside/near AABB bypass: never occlusion-cull sectors the camera is inside or close to
      if (
        camX >= box.min.x - NEAR_AABB_BYPASS_M &&
        camX <= box.max.x + NEAR_AABB_BYPASS_M &&
        camY >= box.min.y - NEAR_AABB_BYPASS_M &&
        camY <= box.max.y + NEAR_AABB_BYPASS_M &&
        camZ >= box.min.z - NEAR_AABB_BYPASS_M &&
        camZ <= box.max.z + NEAR_AABB_BYPASS_M
      ) {
        return false;
      }

      const topY = Math.max(box.max.y, item.heightHint) + 12;
      const cx = (box.min.x + box.max.x) * 0.5;
      const cz = (box.min.z + box.max.z) * 0.5;

      // 5-top-corner ray occlusion check: visible if ANY of the 5 top points clears terrain
      if (!this.isRayBlocked(camX, camY, camZ, cx, topY, cz, sampler)) return false;
      if (!this.isRayBlocked(camX, camY, camZ, box.min.x, topY, box.min.z, sampler)) return false;
      if (!this.isRayBlocked(camX, camY, camZ, box.max.x, topY, box.min.z, sampler)) return false;
      if (!this.isRayBlocked(camX, camY, camZ, box.min.x, topY, box.max.z, sampler)) return false;
      if (!this.isRayBlocked(camX, camY, camZ, box.max.x, topY, box.max.z, sampler)) return false;
      return true;
    }

    const tx = item.boundingSphere.center.x;
    const tz = item.boundingSphere.center.z;
    const dist = Math.hypot(tx - camX, tz - camZ);
    if (dist < item.boundingSphere.radius + NEAR_AABB_BYPASS_M) return false;

    const topY = item.heightHint + 12;
    return this.isRayBlocked(camX, camY, camZ, tx, topY, tz, sampler);
  }
}
