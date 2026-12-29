import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { PbrMaterialMaps } from './ProceduralTextures';

export interface JetControlSurfaces {
  aileronL?: THREE.Object3D;
  aileronR?: THREE.Object3D;
  elevatorL?: THREE.Object3D;
  elevatorR?: THREE.Object3D;
  rudderL?: THREE.Object3D;
  rudderR?: THREE.Object3D;
}

export interface JetRig {
  root: THREE.Group;
  nozzleAnchors: THREE.Object3D[];
  wingtipAnchors: THREE.Object3D[];
  vapourAnchor: THREE.Object3D;
  controlSurfaces: JetControlSurfaces;
  canopyMaterials: THREE.MeshPhysicalMaterial[];
  hullMaterials: THREE.MeshStandardMaterial[];
  dispose(): void;
}

export function createProceduralJetRig(
  hullMaps: PbrMaterialMaps,
  accentColorHex = 0x38bdf8,
): JetRig {
  const root = new THREE.Group();
  root.name = 'VX9_Kestrel';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0xd9e4f0,
    map: hullMaps.map,
    normalMap: hullMaps.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: hullMaps.roughnessMap,
    metalnessMap: hullMaps.metalnessMap,
    roughness: 0.48,
    metalness: 0.56,
  });
  materials.push(hullMat);

  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: 0x1e2631,
    roughness: 0.45,
    metalness: 0.85,
  });
  materials.push(darkTrimMat);

  const accentMat = new THREE.MeshStandardMaterial({
    color: accentColorHex,
    emissive: accentColorHex,
    emissiveIntensity: 0.75,
    roughness: 0.3,
    metalness: 0.5,
  });
  materials.push(accentMat);

  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: 0x18344c,
    emissive: 0x0a2438,
    emissiveIntensity: 0.35,
    metalness: 0.2,
    roughness: 0.08,
    transmission: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    reflectivity: 1.0,
  });
  materials.push(canopyMat);

  // Main sleek blended-wing fuselage (facing -Z)
  const fuselageGeo = new THREE.ConeGeometry(1.18, 12.6, 6);
  fuselageGeo.rotateX(-Math.PI / 2);
  fuselageGeo.scale(1.22, 0.56, 1.0);
  geometries.push(fuselageGeo);
  const fuselage = new THREE.Mesh(fuselageGeo, hullMat);
  fuselage.position.set(0, 0, -1.6);
  fuselage.castShadow = true;
  fuselage.receiveShadow = true;
  root.add(fuselage);

  // Aft engine deck spine
  const spineGeo = new THREE.BoxGeometry(2.35, 0.82, 5.4);
  geometries.push(spineGeo);
  const spine = new THREE.Mesh(spineGeo, hullMat);
  spine.position.set(0, 0.04, 2.35);
  spine.castShadow = true;
  spine.receiveShadow = true;
  root.add(spine);

  // Bubble canopy with golden-cyan glass sheen
  const canopyGeo = new THREE.SphereGeometry(0.76, 16, 12);
  canopyGeo.scale(0.84, 0.62, 2.65);
  geometries.push(canopyGeo);
  const canopy = new THREE.Mesh(canopyGeo, canopyMat);
  canopy.position.set(0, 0.48, -1.75);
  root.add(canopy);

  // Side intake nacelles
  const intakeGeo = new THREE.BoxGeometry(0.68, 0.62, 4.4);
  geometries.push(intakeGeo);
  for (const side of [-1, 1]) {
    const intake = new THREE.Mesh(intakeGeo, darkTrimMat);
    intake.position.set(side * 1.18, -0.1, 0.2);
    intake.castShadow = true;
    root.add(intake);
  }

  // Swept delta wings (extruded clean silhouette)
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0);
  wingShape.lineTo(5.9, 3.6);
  wingShape.lineTo(5.9, 4.8);
  wingShape.lineTo(0.8, 5.2);
  wingShape.lineTo(0, 4.8);
  wingShape.closePath();

  const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
    depth: 0.16,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  wingGeo.rotateX(Math.PI / 2);
  geometries.push(wingGeo);

  const rightWing = new THREE.Mesh(wingGeo, hullMat);
  rightWing.position.set(0.85, 0.02, -0.8);
  rightWing.castShadow = true;
  rightWing.receiveShadow = true;
  root.add(rightWing);

  const leftWing = rightWing.clone();
  leftWing.scale.x = -1;
  leftWing.position.set(-0.85, 0.02, -0.8);
  root.add(leftWing);

  // Wing accent trim strips
  const stripGeo = new THREE.BoxGeometry(0.18, 0.1, 1.35);
  geometries.push(stripGeo);
  for (const side of [-1, 1]) {
    const strip = new THREE.Mesh(stripGeo, accentMat);
    strip.position.set(side * 6.55, 0.02, 3.4);
    root.add(strip);
  }

  // Forward canards
  const canardShape = new THREE.Shape();
  canardShape.moveTo(0, 0);
  canardShape.lineTo(1.8, 1.15);
  canardShape.lineTo(1.6, 1.75);
  canardShape.lineTo(0, 1.5);
  canardShape.closePath();
  const canardGeo = new THREE.ExtrudeGeometry(canardShape, {
    depth: 0.09,
    bevelEnabled: false,
  });
  canardGeo.rotateX(Math.PI / 2);
  geometries.push(canardGeo);
  for (const side of [-1, 1]) {
    const canard = new THREE.Mesh(canardGeo, hullMat);
    canard.position.set(side * 0.72, 0.08, -4.1);
    if (side < 0) canard.scale.x = -1;
    root.add(canard);
  }

  // Canted twin vertical stabilizers + articulated rudders
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(2.4, 0);
  finShape.lineTo(1.4, 2.35);
  finShape.lineTo(0.4, 2.35);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.1,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.03,
    bevelSegments: 1,
  });
  finGeo.rotateY(Math.PI / 2);
  geometries.push(finGeo);

  const rudderGeo = new THREE.BoxGeometry(0.08, 1.85, 0.65);
  geometries.push(rudderGeo);
  let rudderL: THREE.Object3D | undefined;
  let rudderR: THREE.Object3D | undefined;

  for (const side of [-1, 1]) {
    const finGroup = new THREE.Group();
    finGroup.position.set(side * 1.28, 0.28, 2.55);
    finGroup.rotation.z = side * -0.34;
    const fin = new THREE.Mesh(finGeo, hullMat);
    fin.position.set(-0.05, 0, 2.4);
    fin.castShadow = true;
    finGroup.add(fin);

    const rudderPivot = new THREE.Group();
    rudderPivot.position.set(0, 1.15, 2.15);
    const rudder = new THREE.Mesh(rudderGeo, accentMat);
    rudder.position.z = 0.28;
    rudderPivot.add(rudder);
    finGroup.add(rudderPivot);
    if (side < 0) rudderL = rudderPivot;
    else rudderR = rudderPivot;

    root.add(finGroup);
  }

  // Articulated ailerons
  const aileronGeo = new THREE.BoxGeometry(2.1, 0.09, 0.62);
  geometries.push(aileronGeo);
  const aileronLPivot = new THREE.Group();
  aileronLPivot.position.set(-4.35, -0.02, 3.85);
  const aileronLMesh = new THREE.Mesh(aileronGeo, darkTrimMat);
  aileronLMesh.position.z = 0.28;
  aileronLPivot.add(aileronLMesh);
  root.add(aileronLPivot);

  const aileronRPivot = new THREE.Group();
  aileronRPivot.position.set(4.35, -0.02, 3.85);
  const aileronRMesh = new THREE.Mesh(aileronGeo, darkTrimMat);
  aileronRMesh.position.z = 0.28;
  aileronRPivot.add(aileronRMesh);
  root.add(aileronRPivot);

  // Articulated elevators (horizontal tail flaps)
  const elevGeo = new THREE.BoxGeometry(1.45, 0.09, 0.85);
  geometries.push(elevGeo);
  const elevatorLPivot = new THREE.Group();
  elevatorLPivot.position.set(-2.1, 0.0, 4.4);
  const elL = new THREE.Mesh(elevGeo, darkTrimMat);
  elL.position.z = 0.35;
  elevatorLPivot.add(elL);
  root.add(elevatorLPivot);

  const elevatorRPivot = new THREE.Group();
  elevatorRPivot.position.set(2.1, 0.0, 4.4);
  const elR = new THREE.Mesh(elevGeo, darkTrimMat);
  elR.position.z = 0.35;
  elevatorRPivot.add(elR);
  root.add(elevatorRPivot);

  // Twin afterburner nozzles
  const nozzleGeo = new THREE.CylinderGeometry(0.46, 0.56, 1.05, 16);
  nozzleGeo.rotateX(Math.PI / 2);
  geometries.push(nozzleGeo);

  const coreGeo = new THREE.CircleGeometry(0.4, 16);
  geometries.push(coreGeo);
  const coreMat = new THREE.MeshBasicMaterial({ color: 0x93f5ff });
  materials.push(coreMat);

  const nozzleAnchors: THREE.Object3D[] = [];
  for (const side of [-1, 1]) {
    const nozzle = new THREE.Mesh(nozzleGeo, darkTrimMat);
    nozzle.position.set(side * 0.62, 0.02, 5.15);
    root.add(nozzle);

    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.set(0, 0, 0.53);
    nozzle.add(core);

    const anchor = new THREE.Object3D();
    anchor.name = side < 0 ? 'Socket_Nozzle_L' : 'Socket_Nozzle_R';
    anchor.position.set(side * 0.62, 0.02, 5.65);
    root.add(anchor);
    nozzleAnchors.push(anchor);
  }

  // Wingtip vortex anchors
  const wingtipL = new THREE.Object3D();
  wingtipL.name = 'Socket_Wingtip_L';
  wingtipL.position.set(-6.75, 0.04, 3.8);
  root.add(wingtipL);

  const wingtipR = new THREE.Object3D();
  wingtipR.name = 'Socket_Wingtip_R';
  wingtipR.position.set(6.75, 0.04, 3.8);
  root.add(wingtipR);

  // Transonic vapour cone anchor
  const vapourAnchor = new THREE.Object3D();
  vapourAnchor.name = 'Socket_Vapour';
  vapourAnchor.position.set(0, 0.08, 0.35);
  root.add(vapourAnchor);

  return {
    root,
    nozzleAnchors,
    wingtipAnchors: [wingtipL, wingtipR],
    vapourAnchor,
    controlSurfaces: {
      aileronL: aileronLPivot,
      aileronR: aileronRPivot,
      elevatorL: elevatorLPivot,
      elevatorR: elevatorRPivot,
      rudderL,
      rudderR,
    },
    canopyMaterials: [canopyMat],
    hullMaterials: [hullMat],
    dispose(): void {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}

/**
 * Drop-in hook to load an external custom `.glb` jet model at runtime.
 * Never called during default offline startup — falls back to procedural VX-9 Kestrel on error.
 */
export async function loadCustomJetRig(
  url: string,
  fallbackMaps: PbrMaterialMaps,
): Promise<JetRig> {
  const loader = new GLTFLoader();
  try {
    const gltf = await loader.loadAsync(url);
    const root = gltf.scene;
    const findOrCreate = (name: string, fallbackPos: [number, number, number]): THREE.Object3D => {
      const existing = root.getObjectByName(name);
      if (existing) return existing;
      const anchor = new THREE.Object3D();
      anchor.name = name;
      anchor.position.set(fallbackPos[0], fallbackPos[1], fallbackPos[2]);
      root.add(anchor);
      return anchor;
    };

    const canopyMaterials: THREE.MeshPhysicalMaterial[] = [];
    const hullMaterials: THREE.MeshStandardMaterial[] = [];
    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (mesh.material instanceof THREE.MeshPhysicalMaterial && mesh.name.toLowerCase().includes('canopy')) {
          canopyMaterials.push(mesh.material);
        } else if (mesh.material instanceof THREE.MeshStandardMaterial) {
          hullMaterials.push(mesh.material);
        }
      }
    });

    return {
      root,
      nozzleAnchors: [
        findOrCreate('Socket_Nozzle_L', [-0.62, 0.02, 5.65]),
        findOrCreate('Socket_Nozzle_R', [0.62, 0.02, 5.65]),
      ],
      wingtipAnchors: [
        findOrCreate('Socket_Wingtip_L', [-6.75, 0.04, 3.8]),
        findOrCreate('Socket_Wingtip_R', [6.75, 0.04, 3.8]),
      ],
      vapourAnchor: findOrCreate('Socket_Vapour', [0, 0.08, 0.35]),
      controlSurfaces: {
        aileronL: root.getObjectByName('Surface_Aileron_L'),
        aileronR: root.getObjectByName('Surface_Aileron_R'),
        elevatorL: root.getObjectByName('Surface_Elevator_L'),
        elevatorR: root.getObjectByName('Surface_Elevator_R'),
        rudderL: root.getObjectByName('Surface_Rudder_L'),
        rudderR: root.getObjectByName('Surface_Rudder_R'),
      },
      canopyMaterials,
      hullMaterials,
      dispose(): void {
        root.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const m = obj as THREE.Mesh;
            m.geometry.dispose();
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            mats.forEach((mat) => mat.dispose());
          }
        });
      },
    };
  } catch {
    return createProceduralJetRig(fallbackMaps);
  }
}
