import * as THREE from 'three';
import { WORLD_CONFIG } from '../config/worldConfig';
import { SCRATCH } from '../physics/scratch';
import type { CullableBatch } from '../world/wfc/StructureBuilder';
import type { OcclusionCuller } from './OcclusionCuller';

/**
 * Half-resolution planar reflection render pass strictly fixed on the y = 0 ocean plane.
 * Uses Lengyel's oblique near-plane clipping matrix so underwater terrain never leaks
 * into the reflection. The y = 1.2m runway uses PMREM IBL/roughness instead (zero plane popping).
 */
export class PlanarReflectionPass {
  readonly target: THREE.WebGLRenderTarget;
  readonly virtualCamera = new THREE.PerspectiveCamera();
  readonly textureMatrix = new THREE.Matrix4();

  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -WORLD_CONFIG.seaLevel);
  private readonly clipPlane = new THREE.Plane();
  private readonly q = new THREE.Vector4();
  private readonly prevVis: boolean[] = [];
  private readonly prevCullVis: boolean[] = [];
  private readonly biasMatrix = new THREE.Matrix4().set(
    0.5, 0.0, 0.0, 0.5,
    0.0, 0.5, 0.0, 0.5,
    0.0, 0.0, 0.5, 0.5,
    0.0, 0.0, 0.0, 1.0,
  );

  constructor(width: number, height: number, targetType: THREE.TextureDataType) {
    this.target = new THREE.WebGLRenderTarget(
      Math.max(256, Math.floor(width * 0.5)),
      Math.max(144, Math.floor(height * 0.5)),
      {
        type: targetType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
      },
    );
  }

  resize(width: number, height: number): void {
    const rw = Math.max(256, Math.floor(width * 0.5));
    const rh = Math.max(144, Math.floor(height * 0.5));
    if (this.target.width !== rw || this.target.height !== rh) {
      this.target.setSize(rw, rh);
    }
  }

  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    mainCamera: THREE.PerspectiveCamera,
    hiddenObjects: readonly THREE.Object3D[],
    culler?: OcclusionCuller,
    cullables?: readonly CullableBatch[],
    setForceFarLod?: (enabled: boolean) => void,
  ): void {
    // Only reflect when camera is above sea level
    if (mainCamera.position.y <= WORLD_CONFIG.seaLevel + 0.5) return;

    mainCamera.updateMatrixWorld();

    // Mirror camera position & look-target strictly across y = SEA_LEVEL (0)
    const camPos = SCRATCH.v0.copy(mainCamera.position);
    const camDir = SCRATCH.v1.set(0, 0, -1).applyQuaternion(mainCamera.quaternion);
    const camUp = SCRATCH.v2.set(0, 1, 0).applyQuaternion(mainCamera.quaternion);
    const lookTarget = SCRATCH.v3.copy(camPos).add(camDir);

    const sea = WORLD_CONFIG.seaLevel;
    this.virtualCamera.position.set(camPos.x, 2 * sea - camPos.y, camPos.z);
    SCRATCH.v4.set(lookTarget.x, 2 * sea - lookTarget.y, lookTarget.z);
    SCRATCH.v5.set(camUp.x, -camUp.y, camUp.z).normalize();

    this.virtualCamera.fov = mainCamera.fov;
    this.virtualCamera.aspect = mainCamera.aspect;
    this.virtualCamera.near = mainCamera.near;
    this.virtualCamera.far = mainCamera.far;
    this.virtualCamera.up.copy(SCRATCH.v5);
    this.virtualCamera.lookAt(SCRATCH.v4);
    this.virtualCamera.updateMatrixWorld();
    this.virtualCamera.updateProjectionMatrix();

    // Build texture projection matrix before modifying projection for oblique clip
    this.textureMatrix.copy(this.biasMatrix);
    this.textureMatrix.multiply(this.virtualCamera.projectionMatrix);
    this.textureMatrix.multiply(this.virtualCamera.matrixWorldInverse);

    // Apply Lengyel's oblique near-plane clipping (prevents underwater terrain bleed)
    this.clipPlane.copy(this.plane);
    this.clipPlane.applyMatrix4(this.virtualCamera.matrixWorldInverse);
    const proj = this.virtualCamera.projectionMatrix;
    const elems = proj.elements;

    this.q.x = (Math.sign(this.clipPlane.normal.x) + elems[8]) / elems[0];
    this.q.y = (Math.sign(this.clipPlane.normal.y) + elems[9]) / elems[5];
    this.q.z = -1.0;
    this.q.w = (1.0 + elems[10]) / elems[14];

    const dot =
      this.clipPlane.normal.x * this.q.x +
      this.clipPlane.normal.y * this.q.y +
      this.clipPlane.normal.z * this.q.z +
      this.clipPlane.constant * this.q.w;
    const scale = 2.0 / (Math.abs(dot) < 1e-5 ? 1e-5 : dot);

    elems[2] = this.clipPlane.normal.x * scale;
    elems[6] = this.clipPlane.normal.y * scale;
    elems[10] = this.clipPlane.normal.z * scale + 1.0 - 0.002;
    elems[14] = this.clipPlane.constant * scale;

    const hasCullables = Boolean(culler && cullables && cullables.length > 0);
    const prevTarget = renderer.getRenderTarget();
    const prevShadowAuto = renderer.shadowMap.autoUpdate;

    // Frustum-only reflection bypass + forced far LOD + hidden canopy streaks, strictly restored in finally
    if (hasCullables && cullables && culler) {
      this.prevCullVis.length = cullables.length;
      for (let i = 0; i < cullables.length; i++) {
        this.prevCullVis[i] = cullables[i].object.visible;
      }
    }

    this.prevVis.length = hiddenObjects.length;
    for (let i = 0; i < hiddenObjects.length; i++) {
      this.prevVis[i] = hiddenObjects[i].visible;
    }

    try {
      if (setForceFarLod) setForceFarLod(true);
      if (hasCullables && cullables && culler) {
        culler.update(this.virtualCamera, cullables, null, false);
      }
      for (let i = 0; i < hiddenObjects.length; i++) {
        hiddenObjects[i].visible = false;
      }

      renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(this.target);
      renderer.clear();
      renderer.render(scene, this.virtualCamera);
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.shadowMap.autoUpdate = prevShadowAuto;

      for (let i = hiddenObjects.length - 1; i >= 0; i--) {
        hiddenObjects[i].visible = this.prevVis[i];
      }

      if (hasCullables && cullables) {
        for (let i = 0; i < cullables.length; i++) {
          cullables[i].object.visible = this.prevCullVis[i];
        }
      }
      if (setForceFarLod) setForceFarLod(false);
    }
  }

  dispose(): void {
    this.target.dispose();
  }
}
