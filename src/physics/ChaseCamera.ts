import * as THREE from 'three';
import { clamp, lerp } from '../core/SeededRandom';
import type { TerrainSampler } from '../world/TerrainSampler';
import { SCRATCH } from './scratch';

/**
 * Smooth quaternion-slerped chase camera with accumulator interpolation,
 * speed-driven FOV kick, G-force micro-shake, and terrain clearance clamp.
 */
export class ChaseCamera {
  readonly currentPos = new THREE.Vector3();
  readonly currentQuat = new THREE.Quaternion();
  readonly prevPos = new THREE.Vector3();
  readonly prevQuat = new THREE.Quaternion();

  private shakeTime = 0;
  private impactShake = 0;
  private ignitionShake = 0;
  private buffetLevel = 0;
  private gateFovKick = 0;
  private currentFov = 64;
  private initialized = false;

  resetPulses(): void {
    this.impactShake = 0;
    this.ignitionShake = 0;
    this.buffetLevel = 0;
    this.gateFovKick = 0;
  }

  reset(jetPos: THREE.Vector3, jetQuat: THREE.Quaternion): void {
    const offset = SCRATCH.v0.set(0, 4.4, 16.5).applyQuaternion(jetQuat);
    this.currentPos.copy(jetPos).add(offset);
    this.prevPos.copy(this.currentPos);

    const lookAt = SCRATCH.v1.set(0, 0.8, -42).applyQuaternion(jetQuat).add(jetPos);
    const up = SCRATCH.v2.set(0, 1, 0).applyQuaternion(jetQuat);
    SCRATCH.m0.lookAt(this.currentPos, lookAt, up);
    this.currentQuat.setFromRotationMatrix(SCRATCH.m0);
    this.prevQuat.copy(this.currentQuat);
    this.currentFov = 64;
    this.resetPulses();
    this.initialized = true;
  }

  addImpactShake(amount: number): void {
    this.impactShake = Math.min(1.5, this.impactShake + amount);
  }

  triggerIgnitionShake(): void {
    this.ignitionShake = Math.min(1.0, this.ignitionShake + 0.55);
  }

  triggerGateFovKick(): void {
    this.gateFovKick = 6.0;
  }

  step(
    jetPos: THREE.Vector3,
    jetQuat: THREE.Quaternion,
    speed: number,
    boosting: boolean,
    gLoad: number,
    dt: number,
    sampler: TerrainSampler | null,
    aglM = 100,
    reducedMotion = false,
  ): void {
    if (!this.initialized) {
      this.reset(jetPos, jetQuat);
      return;
    }

    this.prevPos.copy(this.currentPos);
    this.prevQuat.copy(this.currentQuat);
    this.shakeTime += dt;
    if (reducedMotion) {
      this.resetPulses();
    } else {
      this.impactShake *= Math.exp(-5.5 * dt);
      this.ignitionShake *= Math.exp(-7.2 * dt);
      this.gateFovKick *= Math.exp(-3.4 * dt);
      this.buffetLevel = aglM < 25 ? clamp((25 - aglM) / 25, 0, 1) * 0.24 : 0;
    }

    const distBack = boosting ? 19.2 : 16.2 + clamp((speed - 140) * 0.008, 0, 2.2);
    const targetOffset = SCRATCH.v0.set(0, 4.2, distBack).applyQuaternion(jetQuat);
    const desiredPos = SCRATCH.v1.copy(jetPos).add(targetOffset);

    if (sampler) {
      const groundH = sampler.sampleHeight(desiredPos.x, desiredPos.z);
      const minCamY = Math.max(groundH + 4.5, 3.2);
      if (desiredPos.y < minCamY) {
        desiredPos.y = minCamY;
      }
    }

    const posFollow = 1 - Math.exp(-10.5 * dt);
    this.currentPos.lerp(desiredPos, posFollow);

    const lookTarget = SCRATCH.v2.set(0, 0.9, -46).applyQuaternion(jetQuat).add(jetPos);
    const worldUpMix = SCRATCH.v3.set(0, 1, 0).applyQuaternion(jetQuat);
    worldUpMix.y = Math.max(worldUpMix.y, 0.15);
    worldUpMix.lerp(SCRATCH.v4.set(0, 1, 0), 0.25).normalize();

    SCRATCH.m0.lookAt(this.currentPos, lookTarget, worldUpMix);
    const desiredQuat = SCRATCH.q0.setFromRotationMatrix(SCRATCH.m0);
    const rotFollow = 1 - Math.exp(-9.0 * dt);
    this.currentQuat.slerp(desiredQuat, rotFollow).normalize();

    const aspect = typeof window !== 'undefined' ? window.innerWidth / Math.max(1, window.innerHeight) : 1.77;
    const baseFov = aspect < 1 ? 82 : 62;
    const boostFov = reducedMotion ? 0 : (boosting ? 5.0 : 0) + this.gateFovKick;
    const targetFov =
      baseFov + clamp((speed - 100) / 380, 0, 1) * 18 + boostFov + clamp(gLoad - 2, 0, 3) * 0.8;
    this.currentFov = lerp(this.currentFov, targetFov, 1 - Math.exp(-6.5 * dt));
  }

  applyToCamera(
    camera: THREE.PerspectiveCamera,
    alpha: number,
    speed: number,
    boosting: boolean,
    reducedMotion = false,
  ): void {
    const t = clamp(alpha, 0, 1);
    camera.position.lerpVectors(this.prevPos, this.currentPos, t);
    camera.quaternion.slerpQuaternions(this.prevQuat, this.currentQuat, t);

    // Subtle high-frequency G / boost / ignition / low-altitude buffet / impact shake
    if (!reducedMotion) {
      const mag =
        (boosting ? 0.14 : 0) +
        clamp((speed - 310) * 0.001, 0, 0.16) +
        this.impactShake * 0.42 +
        this.ignitionShake * 0.34 +
        this.buffetLevel;
      if (mag > 0.002) {
        const sx = Math.sin(this.shakeTime * 47.3) * mag;
        const sy = Math.cos(this.shakeTime * 59.1) * mag * 0.75;
        SCRATCH.v0.set(sx, sy, 0).applyQuaternion(camera.quaternion);
        camera.position.add(SCRATCH.v0);
      }
    }

    if (Math.abs(camera.fov - this.currentFov) > 0.04) {
      camera.fov = this.currentFov;
      camera.updateProjectionMatrix();
    }
  }
}
