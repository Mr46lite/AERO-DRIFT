import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WORLD_CONFIG } from '../../config/worldConfig';
import type { CheckpointDef } from '../../gameplay/RaceManager';
import { createInteriorMappingMaterial } from '../../shaders/interiorMap.glsl';
import type { TerrainSampler } from '../TerrainSampler';
import { GATE_MODULE_TILES, OUTPOST_TILES } from './tileRules';
import { solveWfc2D } from './wfcSolver';

export interface CullableBatch {
  object: THREE.Object3D;
  boundingSphere: THREE.Sphere;
  boundingBox?: THREE.Box3;
  heightHint: number;
  occlusionExempt?: boolean;
}

export interface BuiltStructures {
  group: THREE.Group;
  interiorMaterial: THREE.ShaderMaterial;
  checkpointGlowMeshes: THREE.Mesh[];
  cullables: CullableBatch[];
  dispose(): void;
}

function normalizeGeo(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  return g;
}

function pushBox(
  bucket: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  m: THREE.Matrix4,
): void {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.applyMatrix4(m);
  bucket.push(normalizeGeo(geo));
  geo.dispose();
}

function pushWindowQuad(
  bucket: THREE.BufferGeometry[],
  w: number,
  h: number,
  m: THREE.Matrix4,
): void {
  const geo = new THREE.PlaneGeometry(w, h);
  geo.applyMatrix4(m);
  bucket.push(normalizeGeo(geo));
  geo.dispose();
}

/**
 * Generates WFC modular Coastal Airbase, Canyon Outposts, and Checkpoint Gate Arches.
 * Batches static geometry per material bucket (Draw-Call Batching!) while exposing
 * per-structure bounding spheres for Frustum + Horizon Occlusion Culling.
 */
export function buildWfcStructures(
  concreteTex: THREE.Texture,
  sunDir: THREE.Vector3,
  checkpoints: readonly CheckpointDef[],
  sampler: TerrainSampler,
): BuiltStructures {
  const group = new THREE.Group();
  group.name = 'WFCStructures';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const cullables: CullableBatch[] = [];

  const concreteMat = new THREE.MeshStandardMaterial({
    map: concreteTex,
    color: 0xd0d8e2,
    roughness: 0.78,
    metalness: 0.14,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x2c3645,
    roughness: 0.36,
    metalness: 0.82,
  });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff8a3d,
    emissive: 0xff5e1a,
    emissiveIntensity: 2.2,
    roughness: 0.3,
  });
  const interiorMat = createInteriorMappingMaterial(sunDir);
  materials.push(concreteMat, metalMat, beaconMat, interiorMat);

  // Build 3 WFC outposts: Coastal Airbase (on flat apron!), West Canyon Mesa, East Ridge Pad
  const outpostSites: Array<{ cx: number; cz: number; cols: number; rows: number; cellSize: number; seed: number; baseY?: number }> = [
    {
      cx: WORLD_CONFIG.outpostApronCenterX,
      cz: WORLD_CONFIG.outpostApronCenterZ,
      cols: 5,
      rows: 8,
      cellSize: 22,
      seed: WORLD_CONFIG.seed + 101,
      baseY: WORLD_CONFIG.runwayElevation,
    },
    { cx: -320, cz: 300, cols: 4, rows: 4, cellSize: 20, seed: WORLD_CONFIG.seed + 202 },
    { cx: 340, cz: 180, cols: 4, rows: 4, cellSize: 20, seed: WORLD_CONFIG.seed + 303 },
  ];

  const mat = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();

  for (let siteIdx = 0; siteIdx < outpostSites.length; siteIdx++) {
    const site = outpostSites[siteIdx];
    const solved = solveWfc2D(site.cols, site.rows, OUTPOST_TILES, site.seed, 16, 'T');

    const concreteGeos: THREE.BufferGeometry[] = [];
    const metalGeos: THREE.BufferGeometry[] = [];
    const windowGeos: THREE.BufferGeometry[] = [];
    const beaconGeos: THREE.BufferGeometry[] = [];

    const siteY = site.baseY ?? Math.max(WORLD_CONFIG.seaLevel + 4, sampler.sampleHeight(site.cx, site.cz));
    const halfW = solved.width * site.cellSize * 0.5;
    const halfD = solved.height * site.cellSize * 0.5;
    let lowestCornerY = siteY - 3.2;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const ch = sampler.sampleHeight(site.cx + sx * halfW, site.cz + sz * halfD);
        if (ch - 4 < lowestCornerY) lowestCornerY = ch - 4;
      }
    }
    const foundationDepth = Math.min(36, Math.max(3.2, siteY - lowestCornerY));
    const outpostGroup = new THREE.Group();
    outpostGroup.name = `WFC_Outpost_${siteIdx}`;

    for (let r = 0; r < solved.height; r++) {
      for (let c = 0; c < solved.width; c++) {
        const tileId = solved.grid[r][c];
        const wx = site.cx + (c - (solved.width - 1) * 0.5) * site.cellSize;
        const wz = site.cz + (r - (solved.height - 1) * 0.5) * site.cellSize;
        const localY = siteY;

        // Concrete foundation pad extending down into sloped flanks so outposts never float
        mat.compose(p.set(wx, localY - foundationDepth * 0.5 + 0.1, wz), q.identity(), s);
        pushBox(concreteGeos, site.cellSize * 0.98, foundationDepth, site.cellSize * 0.98, mat);

        if (tileId.startsWith('hangar')) {
          // Hangar shell
          mat.compose(p.set(wx, localY + 6.5, wz), q.identity(), s);
          pushBox(metalGeos, 18.5, 13, 16.5, mat);
          // Roof overhang ribs
          mat.compose(p.set(wx, localY + 13.4, wz), q.identity(), s);
          pushBox(concreteGeos, 19.6, 1.2, 17.6, mat);
          // Interior-mapped panoramic window strips (east & west facades)
          q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
          mat.compose(p.set(wx + 9.32, localY + 6.6, wz), q, s);
          pushWindowQuad(windowGeos, 14.5, 8.2, mat);
          q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);
          mat.compose(p.set(wx - 9.32, localY + 6.6, wz), q, s);
          pushWindowQuad(windowGeos, 14.5, 8.2, mat);
          q.identity();
          mat.compose(p.set(wx, localY + 14.8, wz), q, s);
          pushBox(beaconGeos, 1.4, 1.4, 1.4, mat);
        } else if (tileId === 'tower') {
          // Tall control tower with interior-mapped observation deck
          mat.compose(p.set(wx, localY + 14, wz), q.identity(), s);
          pushBox(concreteGeos, 8.2, 28, 8.2, mat);
          mat.compose(p.set(wx, localY + 30.5, wz), q.identity(), s);
          pushBox(metalGeos, 13.4, 6.2, 13.4, mat);

          // 4-sided interior-mapped panoramic control windows
          for (let side = 0; side < 4; side++) {
            const ang = (side * Math.PI) / 2;
            q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang);
            const ox = Math.sin(ang) * 6.76;
            const oz = Math.cos(ang) * 6.76;
            mat.compose(p.set(wx + ox, localY + 30.5, wz + oz), q, s);
            pushWindowQuad(windowGeos, 11.4, 4.2, mat);
          }
          q.identity();
          mat.compose(p.set(wx, localY + 36, wz), q, s);
          pushBox(metalGeos, 0.8, 6.5, 0.8, mat);
          mat.compose(p.set(wx, localY + 39.8, wz), q, s);
          pushBox(beaconGeos, 1.5, 1.5, 1.5, mat);
        } else if (tileId === 'radar') {
          mat.compose(p.set(wx, localY + 8, wz), q.identity(), s);
          pushBox(metalGeos, 4.5, 16, 4.5, mat);
          mat.compose(p.set(wx, localY + 17.5, wz), q.identity(), s);
          pushBox(concreteGeos, 12.0, 2.2, 1.2, mat);
          mat.compose(p.set(wx, localY + 19.6, wz), q, s);
          pushBox(beaconGeos, 1.2, 1.2, 1.2, mat);
        } else if (tileId === 'fuel_depot') {
          mat.compose(p.set(wx - 4, localY + 3.2, wz), q.identity(), s);
          pushBox(metalGeos, 5.4, 6.4, 12.5, mat);
          mat.compose(p.set(wx + 4, localY + 3.2, wz), q.identity(), s);
          pushBox(metalGeos, 5.4, 6.4, 12.5, mat);
        } else if (tileId.startsWith('catwalk')) {
          mat.compose(p.set(wx, localY + 5.2, wz), q.identity(), s);
          pushBox(metalGeos, site.cellSize * 0.96, 1.0, 4.2, mat);
          mat.compose(p.set(wx, localY + 2.6, wz), q.identity(), s);
          pushBox(concreteGeos, 2.4, 5.2, 2.4, mat);
        } else if (tileId === 'beacon_pylon') {
          mat.compose(p.set(wx, localY + 10.5, wz), q.identity(), s);
          pushBox(metalGeos, 1.8, 21, 1.8, mat);
          mat.compose(p.set(wx, localY + 21.8, wz), q, s);
          pushBox(beaconGeos, 2.2, 2.2, 2.2, mat);
        }
      }
    }

    const addBucket = (bucket: THREE.BufferGeometry[], material: THREE.Material, castShadow: boolean, name: string) => {
      if (bucket.length === 0) return;
      const merged = mergeGeometries(bucket, false);
      bucket.forEach((g) => g.dispose());
      if (!merged) return;
      geometries.push(merged);
      const mesh = new THREE.Mesh(merged, material);
      mesh.name = name;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      outpostGroup.add(mesh);
    };

    addBucket(concreteGeos, concreteMat, true, `Outpost_${siteIdx}_Concrete`);
    addBucket(metalGeos, metalMat, true, `Outpost_${siteIdx}_Metal`);
    addBucket(windowGeos, interiorMat, false, `Outpost_${siteIdx}_InteriorWindows`);
    addBucket(beaconGeos, beaconMat, false, `Outpost_${siteIdx}_Beacons`);

    group.add(outpostGroup);
    outpostGroup.updateMatrixWorld(true);
    const outpostBox = new THREE.Box3().setFromObject(outpostGroup);
    const outpostSphere = new THREE.Sphere();
    outpostBox.getBoundingSphere(outpostSphere);
    cullables.push({
      object: outpostGroup,
      boundingSphere: outpostSphere,
      boundingBox: outpostBox,
      heightHint: outpostBox.max.y,
    });
  }

  // Modular WFC-assembled Checkpoint Gate Arches (merged trusses + pulsing emissive inner ring)
  const checkpointGlowMeshes: THREE.Mesh[] = [];
  const ringGeo = new THREE.TorusGeometry(42, 1.9, 10, 36);
  geometries.push(ringGeo);

  for (let i = 0; i < checkpoints.length; i++) {
    const cp = checkpoints[i];
    const gateSolve = solveWfc2D(6, 1, GATE_MODULE_TILES, WORLD_CONFIG.seed + 500 + i * 37, 8);
    const frameMetal: THREE.BufferGeometry[] = [];
    const gateBeacons: THREE.BufferGeometry[] = [];

    const gateGroup = new THREE.Group();
    gateGroup.name = `WFC_Gate_${i}`;
    gateGroup.position.copy(cp.position);
    gateGroup.quaternion.copy(cp.quaternion);

    // 6 WFC modular segments arranged radially around the gate ring
    for (let k = 0; k < 6; k++) {
      const tileId = gateSolve.grid[0][k];
      const ang = (k / 6) * Math.PI * 2;
      const rx = Math.cos(ang) * 46;
      const ry = Math.sin(ang) * 46;
      q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), ang);
      mat.compose(p.set(rx, ry, 0), q, s);
      pushBox(frameMetal, 7.5, 11.5, 6.2, mat);

      if (tileId === 'stabilizer_fin' || tileId === 'stabilizer_cap') {
        mat.compose(p.set(Math.cos(ang) * 53, Math.sin(ang) * 53, 0), q, s);
        pushBox(frameMetal, 10.5, 2.2, 4.4, mat);
      }
      if (tileId === 'beacon_pod' || tileId === 'chevron_lit') {
        mat.compose(p.set(Math.cos(ang) * 50, Math.sin(ang) * 50, 3.6), q, s);
        pushBox(gateBeacons, 2.2, 3.8, 1.4, mat);
      }
    }

    // Ground anchor struts for non-floating gates
    if (!cp.isFloating) {
      const groundY = Math.max(WORLD_CONFIG.seaLevel - 2, sampler.sampleHeight(cp.position.x, cp.position.z));
      const drop = Math.max(8, cp.position.y - 38 - groundY);
      q.identity();
      mat.compose(p.set(-34, -44 - drop * 0.5, 0), q, s);
      pushBox(frameMetal, 4.2, drop + 12, 4.2, mat);
      mat.compose(p.set(34, -44 - drop * 0.5, 0), q, s);
      pushBox(frameMetal, 4.2, drop + 12, 4.2, mat);
    }

    if (frameMetal.length > 0) {
      const mergedFrame = mergeGeometries(frameMetal, false);
      frameMetal.forEach((g) => g.dispose());
      if (mergedFrame) {
        geometries.push(mergedFrame);
        const frameMesh = new THREE.Mesh(mergedFrame, metalMat);
        frameMesh.castShadow = true;
        frameMesh.receiveShadow = true;
        gateGroup.add(frameMesh);
      }
    }

    if (gateBeacons.length > 0) {
      const mergedBeac = mergeGeometries(gateBeacons, false);
      gateBeacons.forEach((g) => g.dispose());
      if (mergedBeac) {
        geometries.push(mergedBeac);
        const beacMesh = new THREE.Mesh(mergedBeac, beaconMat);
        gateGroup.add(beacMesh);
      }
    }

    // Pulsing emissive guide ring (unique material so next gate pulses emerald)
    const glowMat = new THREE.MeshStandardMaterial({
      color: i === 0 ? 0x34d399 : 0x38bdf8,
      emissive: i === 0 ? 0x10b981 : 0x0284c7,
      emissiveIntensity: i === 0 ? 2.1 : 0.45,
      roughness: 0.2,
      metalness: 0.5,
    });
    materials.push(glowMat);
    const glowRing = new THREE.Mesh(ringGeo, glowMat);
    gateGroup.add(glowRing);
    checkpointGlowMeshes.push(glowRing);

    group.add(gateGroup);
    gateGroup.updateMatrixWorld(true);
    const gateBox = new THREE.Box3().setFromObject(gateGroup);
    const gateSphere = new THREE.Sphere();
    gateBox.getBoundingSphere(gateSphere);
    cullables.push({
      object: gateGroup,
      boundingSphere: gateSphere,
      boundingBox: gateBox,
      heightHint: gateBox.max.y,
      occlusionExempt: i === 0,
    });
  }

  return {
    group,
    interiorMaterial: interiorMat,
    checkpointGlowMeshes,
    cullables,
    dispose(): void {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
