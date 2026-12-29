import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { OcclusionCuller } from '../src/render/OcclusionCuller';
import type { TerrainSampler } from '../src/world/TerrainSampler';
import type { CullableBatch } from '../src/world/wfc/StructureBuilder';

function makeMockSampler(heightFn: (x: number, z: number) => number): TerrainSampler {
  return {
    sampleHeight: heightFn,
  } as unknown as TerrainSampler;
}

describe('OcclusionCuller (frustum + Box3 AABB + 5-top-corner + 85m bypass)', () => {
  it('frustum-culls batches behind the camera while keeping visible batches drawn', () => {
    const culler = new OcclusionCuller();
    const cam = new THREE.PerspectiveCamera(65, 16 / 9, 1, 2000);
    cam.position.set(0, 20, 0);
    cam.lookAt(0, 20, -100);
    cam.updateMatrixWorld();

    const aheadObj = new THREE.Object3D();
    const behindObj = new THREE.Object3D();
    const batches: CullableBatch[] = [
      { object: aheadObj, boundingSphere: new THREE.Sphere(new THREE.Vector3(0, 20, -300), 20), heightHint: 40 },
      { object: behindObj, boundingSphere: new THREE.Sphere(new THREE.Vector3(0, 20, 300), 20), heightHint: 40 },
    ];

    const stats = culler.update(cam, batches, null, false);
    expect(aheadObj.visible).toBe(true);
    expect(behindObj.visible).toBe(false);
    expect(stats.visibleCount).toBe(1);
    expect(stats.culledFrustum).toBe(1);
  });

  it('bypasses occlusion when camera is inside or within 85m of sector Box3 AABB', () => {
    const culler = new OcclusionCuller();
    const cam = new THREE.PerspectiveCamera(65, 16 / 9, 1, 2000);
    cam.position.set(0, 20, 0);
    cam.lookAt(0, 20, -100);
    cam.updateMatrixWorld();

    const nearObj = new THREE.Object3D();
    const box = new THREE.Box3(new THREE.Vector3(-40, 0, -120), new THREE.Vector3(40, 60, -60));
    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);

    // Tall wall everywhere in sampler, yet camera is 60m from box.max.z (< 85m)
    const wallSampler = makeMockSampler(() => 500);
    const stats = culler.update(
      cam,
      [{ object: nearObj, boundingSphere: sphere, boundingBox: box, heightHint: 60 }],
      wallSampler,
      true,
    );
    expect(nearObj.visible).toBe(true);
    expect(stats.culledOccluded).toBe(0);
  });

  it('keeps sector visible if any of the 5 top-corner rays clears the ridge, and culls only when all 5 are blocked', () => {
    const culler = new OcclusionCuller();
    const cam = new THREE.PerspectiveCamera(65, 16 / 9, 1, 2000);
    cam.position.set(0, 20, 0);
    cam.lookAt(0, 20, -500);
    cam.updateMatrixWorld();

    const sectorObj = new THREE.Object3D();
    const box = new THREE.Box3(new THREE.Vector3(-80, 0, -540), new THREE.Vector3(80, 50, -460));
    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    const batch: CullableBatch = { object: sectorObj, boundingSphere: sphere, boundingBox: box, heightHint: 50 };

    // Narrow ridge only blocks x < 20 -> right top corners (+80) clear the ridge
    const partialRidge = makeMockSampler((x, z) => (z < -150 && z > -350 && x < 20 ? 300 : 0));
    culler.update(cam, [batch], partialRidge, true);
    expect(sectorObj.visible).toBe(true);

    // Full ridge across all X blocks all 5 rays -> occluded
    const fullRidge = makeMockSampler((_x, z) => (z < -150 && z > -350 ? 300 : 0));
    const stats = culler.update(cam, [batch], fullRidge, true);
    expect(sectorObj.visible).toBe(false);
    expect(stats.culledOccluded).toBe(1);
  });
});
