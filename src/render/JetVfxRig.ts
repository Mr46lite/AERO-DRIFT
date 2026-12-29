import * as THREE from 'three';
import type { JetRig } from '../assets/JetModelProvider';
import { clamp } from '../core/SeededRandom';
import { SCRATCH } from '../physics/scratch';
import {
  createShockDiamondMaterial,
  createSonicBoomRingMaterial,
  createVapourConeMaterial,
  createVortexRibbonMaterial,
} from '../shaders/jetVfx.glsl';

const TRAIL_POINTS = 64;
const SONIC_RING_LIFE_S = 0.65;
const SONIC_REARM_HYSTERESIS_S = 1.8;

/**
 * Zero-allocation Jet VFX manager:
 * - Twin outer + inner animated Mach shock-diamond exhaust plumes (LDR-safe)
 * - Transonic Prandtl-Glauert condensation vapour cone around Mach 1
 * - Expanding Fresnel sonic-boom shockwave ring (with 1.8s re-arm hysteresis)
 * - Dual ring-buffer wingtip vortex ribbons scaling with G-load / angular velocity curl
 */
export class JetVfxRig {
  readonly vortexGroup = new THREE.Group();
  private readonly diamondMeshes: THREE.Mesh[] = [];
  private readonly innerDiamondMeshes: THREE.Mesh[] = [];
  private readonly diamondMat: THREE.ShaderMaterial;
  private readonly innerDiamondMat: THREE.ShaderMaterial;
  private readonly vapourMesh: THREE.Mesh;
  private readonly vapourMat: THREE.ShaderMaterial;
  private readonly sonicRingMesh: THREE.Mesh;
  private readonly sonicRingMat: THREE.ShaderMaterial;
  private readonly vortexMat: THREE.ShaderMaterial;
  private readonly rigVapourAnchor: THREE.Object3D;
  private readonly ribbons: Array<{
    anchor: THREE.Object3D;
    mesh: THREE.Mesh;
    posAttr: THREE.BufferAttribute;
    alphaAttr: THREE.BufferAttribute;
    history: Float32Array;
    strengths: Float32Array;
    curls: Float32Array;
    head: number;
    filled: number;
    side: number;
  }> = [];
  private readonly geos: THREE.BufferGeometry[] = [];
  private sampleTimer = 0;

  // Sonic boom shockwave ring state
  private ringActive = false;
  private ringAge = 99;
  private machHysteresisTimer = 0;
  private wasSupersonicBoost = false;

  constructor(rig: JetRig) {
    this.vortexGroup.name = 'JetWingtipVortices';
    this.rigVapourAnchor = rig.vapourAnchor;

    // Outer & inner shock diamond cones anchored at twin exhaust nozzles
    this.diamondMat = createShockDiamondMaterial(false);
    this.innerDiamondMat = createShockDiamondMaterial(true);

    const coneGeo = new THREE.ConeGeometry(0.38, 5.4, 14, 1, true);
    coneGeo.rotateX(Math.PI / 2);
    coneGeo.translate(0, 0, 2.7);
    const innerConeGeo = new THREE.ConeGeometry(0.21, 3.6, 12, 1, true);
    innerConeGeo.rotateX(Math.PI / 2);
    innerConeGeo.translate(0, 0, 1.85);
    this.geos.push(coneGeo, innerConeGeo);

    for (let i = 0; i < rig.nozzleAnchors.length; i++) {
      const m = new THREE.Mesh(coneGeo, this.diamondMat);
      m.renderOrder = 4;
      rig.nozzleAnchors[i].add(m);
      this.diamondMeshes.push(m);

      const core = new THREE.Mesh(innerConeGeo, this.innerDiamondMat);
      core.renderOrder = 5;
      rig.nozzleAnchors[i].add(core);
      this.innerDiamondMeshes.push(core);
    }

    // Prandtl-Glauert transonic vapour cone
    this.vapourMat = createVapourConeMaterial();
    const vapGeo = new THREE.CylinderGeometry(0.8, 6.2, 6.4, 24, 1, true);
    vapGeo.rotateX(Math.PI / 2);
    this.geos.push(vapGeo);
    this.vapourMesh = new THREE.Mesh(vapGeo, this.vapourMat);
    this.vapourMesh.renderOrder = 5;
    rig.vapourAnchor.add(this.vapourMesh);

    // World-space expanding sonic-boom Fresnel shockwave ring
    this.sonicRingMat = createSonicBoomRingMaterial();
    const ringGeo = new THREE.PlaneGeometry(1, 1);
    this.geos.push(ringGeo);
    this.sonicRingMesh = new THREE.Mesh(ringGeo, this.sonicRingMat);
    this.sonicRingMesh.visible = false;
    this.sonicRingMesh.frustumCulled = false;
    this.sonicRingMesh.renderOrder = 6;
    this.vortexGroup.add(this.sonicRingMesh);

    // Wingtip vortex ribbon geometries (fixed-size buffers, zero runtime alloc)
    this.vortexMat = createVortexRibbonMaterial();
    for (let i = 0; i < rig.wingtipAnchors.length; i++) {
      const vertCount = TRAIL_POINTS * 2;
      const positions = new Float32Array(vertCount * 3);
      const alphas = new Float32Array(vertCount);
      const indices: number[] = [];
      for (let s = 0; s < TRAIL_POINTS - 1; s++) {
        const a = s * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, c, b, b, c, d);
      }

      const geo = new THREE.BufferGeometry();
      const posAttr = new THREE.BufferAttribute(positions, 3);
      posAttr.setUsage(THREE.DynamicDrawUsage);
      const alphaAttr = new THREE.BufferAttribute(alphas, 1);
      alphaAttr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', posAttr);
      geo.setAttribute('aAlpha', alphaAttr);
      geo.setIndex(indices);
      this.geos.push(geo);

      const mesh = new THREE.Mesh(geo, this.vortexMat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      this.vortexGroup.add(mesh);

      this.ribbons.push({
        anchor: rig.wingtipAnchors[i],
        mesh,
        posAttr,
        alphaAttr,
        history: new Float32Array(TRAIL_POINTS * 3),
        strengths: new Float32Array(TRAIL_POINTS),
        curls: new Float32Array(TRAIL_POINTS),
        head: 0,
        filled: 0,
        side: i === 0 ? -1 : 1,
      });
    }
  }

  setLdrMode(isLdr: boolean): void {
    const v = isLdr ? 1.0 : 0.0;
    this.diamondMat.uniforms.uLdrMode.value = v;
    this.innerDiamondMat.uniforms.uLdrMode.value = v;
    this.sonicRingMat.uniforms.uLdrMode.value = v;
  }

  reset(): void {
    for (let i = 0; i < this.ribbons.length; i++) {
      const r = this.ribbons[i];
      r.head = 0;
      r.filled = 0;
      r.strengths.fill(0);
      r.curls.fill(0);
      (r.alphaAttr.array as Float32Array).fill(0);
      r.alphaAttr.needsUpdate = true;
    }
    this.ringActive = false;
    this.ringAge = 99;
    this.machHysteresisTimer = 0;
    this.wasSupersonicBoost = false;
    this.sonicRingMesh.visible = false;
    this.sonicRingMat.uniforms.uAlpha.value = 0;
  }

  update(
    timeSec: number,
    dt: number,
    throttle: number,
    boosting: boolean,
    mach: number,
    gLoad: number,
    enableDiamonds: boolean,
    enableVapour: boolean,
    enableVortices: boolean,
    angularVelocityLen = 0,
  ): boolean {
    // 1. Shock Diamonds (outer plume + inner Mach core)
    const boostF = boosting ? 1.0 : 0.0;
    const inten = 0.25 + throttle * 0.75 + boostF * 0.65;
    this.diamondMat.uniforms.uTime.value = timeSec;
    this.diamondMat.uniforms.uIntensity.value = inten;
    this.diamondMat.uniforms.uBoost.value = boostF;
    this.innerDiamondMat.uniforms.uTime.value = timeSec;
    this.innerDiamondMat.uniforms.uIntensity.value = inten * 1.05;
    this.innerDiamondMat.uniforms.uBoost.value = boostF;

    const lenScale = 0.55 + throttle * 0.7 + boostF * 0.9;
    const radScale = 0.72 + throttle * 0.25 + boostF * 0.22;
    const coreFlicker = 0.92 + Math.sin(timeSec * 52.0) * 0.08 * (0.4 + boostF * 0.6);
    for (let i = 0; i < this.diamondMeshes.length; i++) {
      this.diamondMeshes[i].visible = enableDiamonds;
      this.diamondMeshes[i].scale.set(radScale, radScale, lenScale);
      this.innerDiamondMeshes[i].visible = enableDiamonds && (throttle > 0.25 || boosting);
      this.innerDiamondMeshes[i].scale.set(radScale * coreFlicker, radScale * coreFlicker, lenScale * coreFlicker);
    }

    // 2. Prandtl-Glauert Vapour Cone peaking between Mach 0.94 and 1.08
    const machDist = Math.abs(mach - 1.01);
    const transonic = clamp(1 - machDist / 0.14, 0, 1);
    const vapStrength = transonic * transonic * (boosting ? 1.0 : 0.72);
    this.vapourMesh.visible = enableVapour && vapStrength > 0.015;
    this.vapourMat.uniforms.uTime.value = timeSec;
    this.vapourMat.uniforms.uStrength.value = vapStrength;
    const vcScale = 0.85 + (1 - transonic) * 0.25;
    this.vapourMesh.scale.set(vcScale, vcScale, 1 + transonic * 0.35);

    // 3. Sonic Boom Shockwave Ring (Mach >= 0.99 while boosting, 1.8s hysteresis)
    this.machHysteresisTimer = Math.max(0, this.machHysteresisTimer - dt);
    const supersonicBoostNow = mach >= 0.99 && boosting;
    let triggered = false;
    if (enableVapour && supersonicBoostNow && !this.wasSupersonicBoost && this.machHysteresisTimer <= 0) {
      triggered = true;
      this.machHysteresisTimer = SONIC_REARM_HYSTERESIS_S;
      this.ringActive = true;
      this.ringAge = 0;
      this.rigVapourAnchor.getWorldPosition(this.sonicRingMesh.position);
      this.rigVapourAnchor.getWorldQuaternion(this.sonicRingMesh.quaternion);
      this.sonicRingMesh.visible = true;
    }
    this.wasSupersonicBoost = supersonicBoostNow;

    if (this.ringActive) {
      this.ringAge += dt;
      if (this.ringAge >= SONIC_RING_LIFE_S) {
        this.ringActive = false;
        this.sonicRingMesh.visible = false;
        this.sonicRingMat.uniforms.uAlpha.value = 0;
      } else {
        const t = this.ringAge / SONIC_RING_LIFE_S;
        const size = 6.5 + Math.pow(t, 0.58) * 62.0;
        this.sonicRingMesh.scale.set(size, size, 1);
        this.sonicRingMat.uniforms.uAlpha.value = (1 - t) * (1 - t) * 0.88;
      }
    }

    // 4. Wingtip Vortex Ribbons (scaled by real G-load & angular velocity, helical curl)
    this.vortexGroup.visible = enableVortices;
    if (!enableVortices) return triggered;

    this.sampleTimer += dt;
    const emitNow = this.sampleTimer >= 0.016;
    if (emitNow) this.sampleTimer = 0;

    const gFactor = clamp((gLoad - 1.25) / 2.2, 0, 1);
    const angFactor = clamp(angularVelocityLen / 2.2, 0, 1);
    const vortexLoad = clamp(gFactor * 0.78 + angFactor * 0.45, 0, 1) * clamp((mach - 0.22) / 0.48, 0, 1);

    for (let i = 0; i < this.ribbons.length; i++) {
      const r = this.ribbons[i];
      if (emitNow) {
        r.anchor.getWorldPosition(SCRATCH.v0);
        const hIdx = r.head * 3;
        r.history[hIdx] = SCRATCH.v0.x;
        r.history[hIdx + 1] = SCRATCH.v0.y;
        r.history[hIdx + 2] = SCRATCH.v0.z;
        r.strengths[r.head] = vortexLoad;
        r.curls[r.head] = vortexLoad * (0.4 + angFactor * 0.85);
        r.head = (r.head + 1) % TRAIL_POINTS;
        if (r.filled < TRAIL_POINTS) r.filled++;
      }

      const posArr = r.posAttr.array as Float32Array;
      const alphaArr = r.alphaAttr.array as Float32Array;

      for (let s = 0; s < TRAIL_POINTS; s++) {
        const ageFrac = s / (TRAIL_POINTS - 1);
        const idx = (r.head - 1 - s + TRAIL_POINTS * 2) % TRAIL_POINTS;
        const hOff = idx * 3;
        const curlAmt = r.curls[idx] * ageFrac * 0.95;
        const phase = s * 0.52 * r.side + timeSec * 7.5;
        const px = r.history[hOff] + Math.cos(phase) * curlAmt;
        const py = r.history[hOff + 1] + Math.sin(phase) * curlAmt;
        const pz = r.history[hOff + 2];
        const vOff = s * 6;
        const w = (0.24 + r.strengths[idx] * 0.34) * (0.4 + ageFrac * 1.55);

        posArr[vOff] = px;
        posArr[vOff + 1] = py - w;
        posArr[vOff + 2] = pz;
        posArr[vOff + 3] = px;
        posArr[vOff + 4] = py + w;
        posArr[vOff + 5] = pz;

        const a = s < r.filled ? r.strengths[idx] * (1 - ageFrac) * (1 - ageFrac) : 0;
        alphaArr[s * 2] = a;
        alphaArr[s * 2 + 1] = a;
      }

      r.posAttr.needsUpdate = true;
      r.alphaAttr.needsUpdate = true;
    }

    return triggered;
  }

  dispose(): void {
    this.geos.forEach((g) => g.dispose());
    this.diamondMat.dispose();
    this.innerDiamondMat.dispose();
    this.vapourMat.dispose();
    this.sonicRingMat.dispose();
    this.vortexMat.dispose();
  }
}
