import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { WORLD_CONFIG } from '../config/worldConfig';
import { SeededRandom } from '../core/SeededRandom';
import { createSssInstancedMaterial } from '../shaders/sssFoliage.glsl';
import { computeRunwayFlattenFactor } from './runwayMask';
import type { TerrainSampler } from './TerrainSampler';
import type { CullableBatch } from './wfc/StructureBuilder';

const LOD_NEAR_DIST_SQ = 920 * 920;
const LOD_FAR_DIST_SQ = 980 * 980; // 60m hysteresis band prevents flicker near boundary
const TURBINE_HUB_Y = 44.0;

export interface InstancedWorldResult {
  group: THREE.Group;
  cullables: CullableBatch[];
  sssMaterials: THREE.ShaderMaterial[];
  setInstanceScale(scale: number): void;
  setSssEnabled(enabled: boolean): void;
  setForceFarLod(enabled: boolean): void;
  update(timeSec: number, playerX: number, playerZ: number): void;
  dispose(): void;
}

interface PlacedInstance {
  matrix: THREE.Matrix4;
  color: THREE.Color;
  phase?: number;
  speed?: number;
}

interface LodChunkEntry {
  cx: number;
  cz: number;
  nearGroup: THREE.Group;
  farGroup: THREE.Group;
  isFar: boolean;
  savedNearVis: boolean;
  savedFarVis: boolean;
}

function normalizeForMerge(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIdx = g.index ? g.toNonIndexed() : g.clone();
  g.dispose();
  if (!nonIdx.getAttribute('normal')) nonIdx.computeVertexNormals();
  if (!nonIdx.getAttribute('uv')) {
    const count = nonIdx.getAttribute('position').count;
    nonIdx.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  return nonIdx;
}

function buildPineCrownGeometry(): THREE.BufferGeometry {
  const tiers: THREE.BufferGeometry[] = [];
  const specs = [
    { r: 5.4, h: 9.0, y: 8.2 },
    { r: 4.2, h: 8.0, y: 12.8 },
    { r: 2.7, h: 6.5, y: 16.8 },
  ];
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    const g = new THREE.ConeGeometry(s.r, s.h, 7);
    g.translate(0, s.y, 0);
    tiers.push(normalizeForMerge(g));
  }
  const merged = mergeGeometries(tiers, false)!;
  tiers.forEach((t) => t.dispose());
  return merged;
}

function buildCrossQuadImpostorGeometry(width: number, height: number, yCenter: number): THREE.BufferGeometry {
  const a = new THREE.PlaneGeometry(width, height);
  a.translate(0, yCenter, 0);
  const b = new THREE.PlaneGeometry(width, height);
  b.rotateY(Math.PI / 2);
  b.translate(0, yCenter, 0);
  const merged = mergeGeometries([normalizeForMerge(a), normalizeForMerge(b)], false)!;
  return merged;
}

function buildScrubGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const tufts = [
    { r: 1.9, h: 1.5, x: 0, z: 0 },
    { r: 1.4, h: 1.2, x: 1.2, z: 0.7 },
    { r: 1.3, h: 1.1, x: -1.1, z: -0.6 },
  ];
  for (let i = 0; i < tufts.length; i++) {
    const t = tufts[i];
    const g = new THREE.DodecahedronGeometry(t.r, 0);
    g.scale(1.15, t.h / t.r, 1.0);
    g.translate(t.x, t.h * 0.55, t.z);
    parts.push(normalizeForMerge(g));
  }
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  return merged;
}

function buildHoodooGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const layers = [
    { rTop: 2.8, rBot: 4.5, h: 10.0, y: 5.0 },
    { rTop: 1.8, rBot: 2.7, h: 11.0, y: 15.5 },
    { rTop: 3.6, rBot: 2.1, h: 4.8, y: 23.0 }, // Classic eroded caprock
    { rTop: 2.2, rBot: 3.4, h: 2.6, y: 26.6 },
  ];
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i];
    const g = new THREE.CylinderGeometry(l.rTop, l.rBot, l.h, 8);
    g.translate(0, l.y, 0);
    parts.push(normalizeForMerge(g));
  }
  const merged = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  return merged;
}

function buildHoodooFarGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(2.6, 4.4, 27.0, 5);
  g.translate(0, 13.5, 0);
  return g;
}

function buildRockOutcropGeometry(seed: number): THREE.BufferGeometry {
  const g = new THREE.DodecahedronGeometry(9.0, 1);
  const pos = g.getAttribute('position');
  // Hash quantized corner positions so non-indexed triangles sharing a vertex move together
  const cornerCache = new Map<string, number>();
  const rng = new SeededRandom(seed);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`;
    let jitter = cornerCache.get(key);
    if (jitter === undefined) {
      jitter = 0.8 + rng.next() * 0.36;
      cornerCache.set(key, jitter);
    }
    const mesaFlat = y > 3.5 ? 0.72 : 1.0;
    pos.setXYZ(i, x * jitter * 1.15, (y + 5.5) * jitter * mesaFlat * 1.4, z * jitter * 1.05);
  }
  g.computeVertexNormals();
  return g;
}

function buildRadarMastTowerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const pole = new THREE.CylinderGeometry(0.45, 1.35, 34, 6);
  pole.translate(0, 17, 0);
  parts.push(normalizeForMerge(pole));

  const collar = new THREE.BoxGeometry(4.4, 2.2, 4.4);
  collar.translate(0, 29, 0);
  parts.push(normalizeForMerge(collar));

  const dish = new THREE.BoxGeometry(8.5, 1.8, 0.7);
  dish.translate(0, 32.8, 0.8);
  parts.push(normalizeForMerge(dish));

  const merged = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  return merged;
}

function buildTurbineTowerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const mast = new THREE.CylinderGeometry(0.85, 2.15, TURBINE_HUB_Y, 8);
  mast.translate(0, TURBINE_HUB_Y * 0.5, 0);
  parts.push(normalizeForMerge(mast));

  const nacelle = new THREE.BoxGeometry(2.6, 2.8, 7.6);
  nacelle.translate(0, TURBINE_HUB_Y, -1.6);
  parts.push(normalizeForMerge(nacelle));

  const merged = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * 3-blade rotor centered strictly at local origin (0, 0, 0) — the nacelle hub!
 * Rotates in local XY around Z axis so blades never orbit ground level y = 0.
 */
function buildTurbineRotorGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const nose = new THREE.ConeGeometry(1.15, 2.8, 8);
  nose.rotateX(Math.PI / 2);
  nose.translate(0, 0, 0.9);
  parts.push(normalizeForMerge(nose));

  for (let b = 0; b < 3; b++) {
    const ang = (b * Math.PI * 2) / 3;
    const blade = new THREE.BoxGeometry(1.15, 19.5, 0.34);
    blade.translate(0, 10.6, 0.35);
    blade.rotateZ(ang);
    parts.push(normalizeForMerge(blade));
  }

  const merged = mergeGeometries(parts, false)!;
  parts.forEach((p) => p.dispose());
  return merged;
}

function createTurbineRotorMaterial(sunDir: THREE.Vector3): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uFogColor: { value: new THREE.Color(0x9fc2de) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      attribute float aPhase;
      attribute float aSpeed;
      varying vec3 vNormalW;
      varying float vDist;
      void main() {
        float ang = uTime * aSpeed + aPhase;
        float c = cos(ang);
        float s = sin(ang);
        mat2 rot = mat2(c, -s, s, c);

        vec3 p = position;
        p.xy = rot * p.xy;
        vec3 n = normal;
        n.xy = rot * n.xy;

        vec4 worldPos = modelMatrix * instanceMatrix * vec4(p, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * n);
        vec4 mvPos = viewMatrix * worldPos;
        vDist = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      varying vec3 vNormalW;
      varying float vDist;
      void main() {
        vec3 N = normalize(vNormalW);
        float ndl = max(dot(N, normalize(uSunDir)), 0.0);
        vec3 base = vec3(0.9, 0.93, 0.96);
        vec3 col = base * (0.42 + ndl * 0.82);
        float fog = clamp(1.0 - exp(-vDist * 0.0002), 0.0, 0.85);
        col = mix(col, uFogColor, fog);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

function createBlinkingBeaconMaterial(colorHex: number, pulseSpeed: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(colorHex) },
      uPulseSpeed: { value: pulseSpeed },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      varying float vPhase;
      void main() {
        vPhase = aPhase;
        vec4 worldPos = modelMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uPulseSpeed;
      varying float vPhase;
      void main() {
        float wave = sin(uTime * uPulseSpeed - vPhase * 6.28318);
        float pulse = smoothstep(0.35, 0.98, wave);
        float intensity = 0.45 + pulse * 2.8;
        gl_FragColor = vec4(uColor * intensity, 1.0);
      }
    `,
  });
}

function createSoftCloudMaterial(sunDir: THREE.Vector3): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uUseSss: { value: 1.0 },
      uLitColor: { value: new THREE.Color(1.0, 0.98, 0.94) },
      uShadeColor: { value: new THREE.Color(0.68, 0.79, 0.92) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying float vDist;
      varying vec3 vWorldDir;
      void main() {
        vUv = uv;
        vec4 center = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float scaleX = length(vec3(instanceMatrix[0][0], instanceMatrix[0][1], instanceMatrix[0][2]));
        float scaleY = length(vec3(instanceMatrix[1][0], instanceMatrix[1][1], instanceMatrix[1][2]));
        vec4 mvCenter = viewMatrix * center;
        mvCenter.xy += vec2(position.x * scaleX, position.y * scaleY);
        vDist = -mvCenter.z;
        vWorldDir = normalize(center.xyz - cameraPosition);
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uUseSss;
      uniform vec3 uLitColor;
      uniform vec3 uShadeColor;
      varying vec2 vUv;
      varying float vDist;
      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        p.y *= 1.35;
        float r = length(p);
        float n = noise(vUv * 5.0) * 0.65 + noise(vUv * 11.0) * 0.35;
        float shape = smoothstep(1.0, 0.22, r - (n - 0.5) * 0.42);
        if (shape <= 0.01) discard;

        float topLit = clamp(vUv.y * 0.85 + n * 0.3, 0.0, 1.0);
        float backScatter = pow(max(dot(normalize(vWorldDir), normalize(uSunDir)), 0.0), 4.0) * uUseSss;
        vec3 col = mix(uShadeColor, uLitColor, topLit) + vec3(1.0, 0.9, 0.72) * backScatter * 0.35;
        float distFade = 1.0 - smoothstep(2400.0, 4600.0, vDist);
        gl_FragColor = vec4(col, shape * 0.58 * distFade);
      }
    `,
  });
}

function attachInstanceColorAttr(geo: THREE.BufferGeometry, list: PlacedInstance[]): THREE.BufferGeometry {
  const cloned = geo.clone();
  const colors = new Float32Array(list.length * 3);
  for (let i = 0; i < list.length; i++) {
    colors[i * 3] = list[i].color.r;
    colors[i * 3 + 1] = list[i].color.g;
    colors[i * 3 + 2] = list[i].color.b;
  }
  cloned.setAttribute('aInstColor', new THREE.InstancedBufferAttribute(colors, 3));
  return cloned;
}

function attachPhaseSpeedAttr(
  geo: THREE.BufferGeometry,
  list: PlacedInstance[],
  includeSpeed: boolean,
): THREE.BufferGeometry {
  const cloned = geo.clone();
  const phases = new Float32Array(list.length);
  const speeds = includeSpeed ? new Float32Array(list.length) : null;
  for (let i = 0; i < list.length; i++) {
    phases[i] = list[i].phase ?? 0;
    if (speeds) speeds[i] = list[i].speed ?? 1.5;
  }
  cloned.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
  if (speeds) cloned.setAttribute('aSpeed', new THREE.InstancedBufferAttribute(speeds, 1));
  return cloned;
}

/**
 * Spatially chunked multi-biome `InstancedMesh` scatter (512m sectors):
 * - Single `CullableBatch` per chunk (`chunkGroup`) stays orthogonal to `OcclusionCuller`
 * - Internal `nearGroup` (< 920m) / `farGroup` (> 980m) hysteresis LOD with reflection-pass far override
 * - Pines (SSS + wind sway + cross-quad impostor), canyon scrub, desert hoodoo spires,
 *   cliffside radar masts, hub-pivoted spinning wind turbines, animated runway strobes,
 *   sandstone outcrops, grounded boulders, and SSS volumetric clouds.
 */
export function buildInstancedWorld(
  sampler: TerrainSampler,
  sunDir: THREE.Vector3,
  initialScale = 1.0,
): InstancedWorldResult {
  const group = new THREE.Group();
  group.name = 'InstancedWorld';
  const rng = new SeededRandom(WORLD_CONFIG.seed + 888);

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const sssMaterials: THREE.ShaderMaterial[] = [];
  const animatedMaterials: THREE.ShaderMaterial[] = [];
  const cullables: CullableBatch[] = [];
  const lodChunks: LodChunkEntry[] = [];
  const scalableMeshes: Array<{ mesh: THREE.InstancedMesh; maxCount: number }> = [];

  const rockGeo = buildRockOutcropGeometry(WORLD_CONFIG.seed + 42);
  const foliageGeo = buildPineCrownGeometry();
  const foliageFarGeo = buildCrossQuadImpostorGeometry(10.5, 19.0, 11.2);
  const scrubGeo = buildScrubGeometry();
  const hoodooGeo = buildHoodooGeometry();
  const hoodooFarGeo = buildHoodooFarGeometry();
  const radarTowerGeo = buildRadarMastTowerGeometry();
  const radarBeaconGeo = new THREE.OctahedronGeometry(1.15, 0);
  const turbineTowerGeo = buildTurbineTowerGeometry();
  const turbineRotorGeo = buildTurbineRotorGeometry();
  const pylonPostGeo = new THREE.CylinderGeometry(0.18, 0.28, 2.2, 6);
  const pylonLampGeo = new THREE.OctahedronGeometry(0.95, 0);
  const cloudGeo = new THREE.PlaneGeometry(240, 110);
  const boulderGeo = new THREE.DodecahedronGeometry(3.2, 0);
  geos.push(
    rockGeo,
    foliageGeo,
    foliageFarGeo,
    scrubGeo,
    hoodooGeo,
    hoodooFarGeo,
    radarTowerGeo,
    radarBeaconGeo,
    turbineTowerGeo,
    turbineRotorGeo,
    pylonPostGeo,
    pylonLampGeo,
    cloudGeo,
    boulderGeo,
  );

  const rockMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0.04,
  });
  const hoodooMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.03,
  });
  const foliageMat = createSssInstancedMaterial(0xffffff, sunDir, {
    sssStrength: 0.45,
    sssColor: 0x88b86a,
    useInstanceColor: true,
    windSway: 0.045,
  });
  const foliageFarMat = createSssInstancedMaterial(0xffffff, sunDir, {
    sssStrength: 0.35,
    sssColor: 0x88b86a,
    useInstanceColor: true,
    windSway: 0.0,
  });
  foliageFarMat.side = THREE.DoubleSide;
  const scrubMat = createSssInstancedMaterial(0xffffff, sunDir, {
    sssStrength: 0.38,
    sssColor: 0xc2b878,
    useInstanceColor: true,
    windSway: 0.06,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0xd0d7e0,
    roughness: 0.46,
    metalness: 0.52,
  });
  const pylonPostMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.7,
    metalness: 0.4,
  });
  const turbineRotorMat = createTurbineRotorMaterial(sunDir);
  const radarBeaconMat = createBlinkingBeaconMaterial(0xff3b30, 3.8);
  const runwayStrobeMat = createBlinkingBeaconMaterial(0x38bdf8, 5.2);
  const cloudMat = createSoftCloudMaterial(sunDir);
  const boulderMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.06,
  });
  mats.push(
    rockMat,
    hoodooMat,
    foliageMat,
    foliageFarMat,
    scrubMat,
    metalMat,
    pylonPostMat,
    turbineRotorMat,
    radarBeaconMat,
    runwayStrobeMat,
    cloudMat,
    boulderMat,
  );
  sssMaterials.push(foliageMat, foliageFarMat, scrubMat, cloudMat);
  animatedMaterials.push(foliageMat, scrubMat, turbineRotorMat, radarBeaconMat, runwayStrobeMat);

  interface Bucket {
    cx: number;
    cz: number;
    spires: PlacedInstance[];
    foliage: PlacedInstance[];
    scrub: PlacedInstance[];
    hoodoos: PlacedInstance[];
    radars: PlacedInstance[];
    radarBeacons: PlacedInstance[];
    turbineTowers: PlacedInstance[];
    turbineRotors: PlacedInstance[];
    pylonPosts: PlacedInstance[];
    pylonLamps: PlacedInstance[];
    boulders: PlacedInstance[];
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
  }

  const chunkBuckets = new Map<string, Bucket>();

  const getBucket = (x: number, z: number): Bucket => {
    const cs = WORLD_CONFIG.spatialChunkSize;
    const gx = Math.floor(x / cs);
    const gz = Math.floor(z / cs);
    const key = `${gx},${gz}`;
    let b = chunkBuckets.get(key);
    if (!b) {
      b = {
        cx: (gx + 0.5) * cs,
        cz: (gz + 0.5) * cs,
        spires: [],
        foliage: [],
        scrub: [],
        hoodoos: [],
        radars: [],
        radarBeacons: [],
        turbineTowers: [],
        turbineRotors: [],
        pylonPosts: [],
        pylonLamps: [],
        boulders: [],
        minX: Infinity,
        minY: Infinity,
        minZ: Infinity,
        maxX: -Infinity,
        maxY: -Infinity,
        maxZ: -Infinity,
      };
      chunkBuckets.set(key, b);
    }
    return b;
  };

  const expandBucketBounds = (b: Bucket, x: number, yMin: number, yMax: number, z: number, padXZ: number) => {
    if (x - padXZ < b.minX) b.minX = x - padXZ;
    if (x + padXZ > b.maxX) b.maxX = x + padXZ;
    if (yMin < b.minY) b.minY = yMin;
    if (yMax > b.maxY) b.maxY = yMax;
    if (z - padXZ < b.minZ) b.minZ = z - padXZ;
    if (z + padXZ > b.maxZ) b.maxZ = z + padXZ;
  };

  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const tmpN = new THREE.Vector3();

  // 1. Sculpted sandstone outcrops & sea stacks
  for (let i = 0; i < 240; i++) {
    const x = rng.range(-1800, 1800);
    const z = rng.range(-1800, 1800);
    if (computeRunwayFlattenFactor(x, z) > 0.05) continue;
    if (Math.abs(x) < 130 && z > 180 && z < 1100) continue;

    const h = sampler.sampleHeight(x, z);
    if (h < -14 || h > 155) continue;

    const sW = rng.range(0.9, 2.2);
    const sH = rng.range(0.75, 1.9);
    const m = new THREE.Matrix4();
    q.setFromAxisAngle(up, rng.range(0, Math.PI * 2));
    pos.set(x, h - 4, z);
    scale.set(sW, sH, sW * rng.range(0.75, 1.25));
    m.compose(pos, q, scale);
    const b = getBucket(x, z);
    const tint = rng.range(0.84, 1.14);
    b.spires.push({
      matrix: m,
      color: new THREE.Color(0x806a56).multiplyScalar(tint),
    });
    expandBucketBounds(b, x, h - 10, h + 26 * sH, z, 14 * sW);
  }

  // 2. Alpine pine stands (near 3D tiers / far cross-quad impostor)
  for (let i = 0; i < 960; i++) {
    const x = rng.range(-1750, 1750);
    const z = rng.range(-1750, 1750);
    if (computeRunwayFlattenFactor(x, z) > 0.05) continue;
    const h = sampler.sampleHeight(x, z);
    if (h < 18 || h > 130) continue;
    sampler.sampleNormal(x, z, tmpN);
    if (tmpN.y < 0.72) continue;

    const s = rng.range(0.75, 1.75);
    const m = new THREE.Matrix4();
    q.setFromAxisAngle(up, rng.range(0, Math.PI * 2));
    m.compose(pos.set(x, h - 4.2, z), q, scale.set(s, s * rng.range(0.9, 1.3), s));
    const b = getBucket(x, z);
    const hueShift = rng.range(-0.04, 0.04);
    const col = new THREE.Color(0x234c33).offsetHSL(hueShift, rng.range(-0.08, 0.08), rng.range(-0.04, 0.05));
    b.foliage.push({ matrix: m, color: col });
    expandBucketBounds(b, x, h - 5, h + 22 * s, z, 7 * s);
  }

  // 3. Canyon scrub / arid sage bushes (low-altitude slopes)
  for (let i = 0; i < 620; i++) {
    const x = rng.range(-1700, 1700);
    const z = rng.range(-1700, 1700);
    if (computeRunwayFlattenFactor(x, z) > 0.05) continue;
    const h = sampler.sampleHeight(x, z);
    if (h < 4 || h > 36) continue;
    sampler.sampleNormal(x, z, tmpN);
    if (tmpN.y < 0.68) continue;

    const s = rng.range(0.7, 1.65);
    const m = new THREE.Matrix4();
    q.setFromAxisAngle(up, rng.range(0, Math.PI * 2));
    m.compose(pos.set(x, h - 0.35, z), q, scale.set(s, s * rng.range(0.8, 1.2), s));
    const b = getBucket(x, z);
    const col = new THREE.Color(0x6b7044).offsetHSL(rng.range(-0.05, 0.05), rng.range(-0.08, 0.06), rng.range(-0.04, 0.05));
    b.scrub.push({ matrix: m, color: col });
    expandBucketBounds(b, x, h - 1, h + 4 * s, z, 3.5 * s);
  }

  // 4. Desert hoodoo spires (eroded layered sandstone columns on steep flanks)
  for (let i = 0; i < 190; i++) {
    const x = rng.range(-1780, 1780);
    const z = rng.range(-1780, 1780);
    if (computeRunwayFlattenFactor(x, z) > 0.05) continue;
    if (Math.abs(x) < 120 && z > 200 && z < 1100) continue;
    const h = sampler.sampleHeight(x, z);
    if (h < 8 || h > 135) continue;
    sampler.sampleNormal(x, z, tmpN);
    if (tmpN.y < 0.45 || tmpN.y > 0.72) continue;

    const sW = rng.range(0.85, 1.6);
    const sH = rng.range(0.8, 1.65);
    const m = new THREE.Matrix4();
    q.setFromAxisAngle(up, rng.range(0, Math.PI * 2));
    m.compose(pos.set(x, h - 2.6, z), q, scale.set(sW, sH, sW));
    const b = getBucket(x, z);
    const col = new THREE.Color(0x9e6a4a).offsetHSL(rng.range(-0.03, 0.03), rng.range(-0.05, 0.06), rng.range(-0.06, 0.06));
    b.hoodoos.push({ matrix: m, color: col });
    expandBucketBounds(b, x, h - 4, h + 30 * sH, z, 6 * sW);
  }

  // 5. Cliffside radar masts on high ridge crests
  for (let i = 0; i < 180; i++) {
    const x = rng.range(-1650, 1650);
    const z = rng.range(-1650, 1650);
    if (computeRunwayFlattenFactor(x, z) > 0.05) continue;
    const h = sampler.sampleHeight(x, z);
    if (h < 95 || h > 175) continue;
    sampler.sampleNormal(x, z, tmpN);
    if (tmpN.y < 0.8) continue;

    const yaw = rng.range(0, Math.PI * 2);
    q.setFromAxisAngle(up, yaw);
    const towerM = new THREE.Matrix4().compose(pos.set(x, h - 1.8, z), q, scale.set(1, 1, 1));
    const beaconM = new THREE.Matrix4().compose(pos.set(x, h + 33.4, z), q.identity(), scale.set(1, 1, 1));
    const b = getBucket(x, z);
    if (b.radars.length >= 2) continue;
    b.radars.push({ matrix: towerM, color: new THREE.Color(1, 1, 1) });
    b.radarBeacons.push({ matrix: beaconM, color: new THREE.Color(1, 1, 1), phase: rng.next() });
    expandBucketBounds(b, x, h - 3, h + 37, z, 6);
  }

  // 6. Coastal / ridge wind turbines (split static tower + hub-pivoted spinning 3-blade rotor)
  for (let i = 0; i < 160; i++) {
    const x = rng.range(-1680, 1680);
    const z = rng.range(-1680, 1680);
    if (computeRunwayFlattenFactor(x, z) > 0.05) continue;
    if (Math.abs(x) < 160 && z > 180 && z < 1150) continue;
    const h = sampler.sampleHeight(x, z);
    if (h < 22 || h > 140) continue;
    sampler.sampleNormal(x, z, tmpN);
    if (tmpN.y < 0.82) continue;

    const b = getBucket(x, z);
    if (b.turbineTowers.length >= 3) continue;

    const windYaw = 0.42 + rng.range(-0.18, 0.18);
    q.setFromAxisAngle(up, windYaw);
    const towerM = new THREE.Matrix4().compose(pos.set(x, h - 1.5, z), q, scale.set(1, 1, 1));
    // Rotor local (0, 0, 0) sits strictly at nacelle hub (towerBaseY + TURBINE_HUB_Y)
    const rotorM = new THREE.Matrix4().compose(
      pos.set(x, h - 1.5 + TURBINE_HUB_Y, z),
      q,
      scale.set(1, 1, 1),
    );
    b.turbineTowers.push({ matrix: towerM, color: new THREE.Color(1, 1, 1) });
    b.turbineRotors.push({
      matrix: rotorM,
      color: new THREE.Color(1, 1, 1),
      phase: rng.range(0, Math.PI * 2),
      speed: rng.range(1.2, 2.25),
    });
    expandBucketBounds(b, x, h - 3, h + TURBINE_HUB_Y + 23, z, 22);
  }

  // 7. Runway approach edge pylons with sequential animated lead-in glow
  for (let i = 0; i < 16; i++) {
    const z = WORLD_CONFIG.runwayCenterZ - WORLD_CONFIG.runwayHalfLength + i * 44;
    const phase = i / 16;
    for (const side of [-1, 1]) {
      const x = WORLD_CONFIG.runwayCenterX + side * (WORLD_CONFIG.runwayHalfWidth + 3.5);
      const postM = new THREE.Matrix4().compose(
        pos.set(x, WORLD_CONFIG.runwayElevation + 1.1, z),
        q.identity(),
        scale.set(1, 1, 1),
      );
      const lampM = new THREE.Matrix4().compose(
        pos.set(x, WORLD_CONFIG.runwayElevation + 2.7, z),
        q.identity(),
        scale.set(1, 1, 1),
      );
      const b = getBucket(x, z);
      b.pylonPosts.push({ matrix: postM, color: new THREE.Color(1, 1, 1) });
      b.pylonLamps.push({ matrix: lampM, color: new THREE.Color(1, 1, 1), phase });
      expandBucketBounds(b, x, WORLD_CONFIG.runwayElevation, WORLD_CONFIG.runwayElevation + 5, z, 3);
    }
  }

  // 8. Grounded shoreline & hillside boulders
  for (let i = 0; i < 320; i++) {
    const x = rng.range(-1650, 1650);
    const z = rng.range(-1650, 1650);
    if (computeRunwayFlattenFactor(x, z) > 0.05) continue;
    const h = sampler.sampleHeight(x, z);
    if (h < -2 || h > 175) continue;
    const s = rng.range(0.7, 2.1);
    const m = new THREE.Matrix4();
    q.setFromEuler(new THREE.Euler(rng.range(0, 6), rng.range(0, 6), rng.range(0, 6)));
    m.compose(pos.set(x, h - 0.8 * s, z), q, scale.set(s * 1.25, s * 0.72, s));
    const b = getBucket(x, z);
    b.boulders.push({
      matrix: m,
      color: new THREE.Color(0x6b6057).multiplyScalar(rng.range(0.78, 1.18)),
    });
    expandBucketBounds(b, x, h - 4 * s, h + 6 * s, z, 5 * s);
  }

  const attachStd = (
    parent: THREE.Group,
    list: PlacedInstance[],
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    castShadow: boolean,
    scalable = true,
  ) => {
    if (list.length === 0) return;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    for (let i = 0; i < list.length; i++) {
      im.setMatrixAt(i, list[i].matrix);
      im.setColorAt(i, list[i].color);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.castShadow = castShadow;
    im.receiveShadow = true;
    im.frustumCulled = false; // Parent chunkGroup owns frustum + horizon culling
    parent.add(im);
    if (scalable) scalableMeshes.push({ mesh: im, maxCount: list.length });
  };

  const attachColoredShader = (
    parent: THREE.Group,
    list: PlacedInstance[],
    baseGeo: THREE.BufferGeometry,
    mat: THREE.Material,
    scalable = true,
  ) => {
    if (list.length === 0) return;
    const g = attachInstanceColorAttr(baseGeo, list);
    geos.push(g);
    const im = new THREE.InstancedMesh(g, mat, list.length);
    for (let i = 0; i < list.length; i++) im.setMatrixAt(i, list[i].matrix);
    im.instanceMatrix.needsUpdate = true;
    im.frustumCulled = false;
    parent.add(im);
    if (scalable) scalableMeshes.push({ mesh: im, maxCount: list.length });
  };

  const attachAnimatedShader = (
    parent: THREE.Group,
    list: PlacedInstance[],
    baseGeo: THREE.BufferGeometry,
    mat: THREE.Material,
    includeSpeed: boolean,
    scalable = true,
  ) => {
    if (list.length === 0) return;
    const g = attachPhaseSpeedAttr(baseGeo, list, includeSpeed);
    geos.push(g);
    const im = new THREE.InstancedMesh(g, mat, list.length);
    for (let i = 0; i < list.length; i++) im.setMatrixAt(i, list[i].matrix);
    im.instanceMatrix.needsUpdate = true;
    im.frustumCulled = false;
    parent.add(im);
    if (scalable) scalableMeshes.push({ mesh: im, maxCount: list.length });
  };

  chunkBuckets.forEach((bucket, key) => {
    const chunkGroup = new THREE.Group();
    chunkGroup.name = `InstChunk_${key}`;

    // Orthogonal LOD children inside chunkGroup (OcclusionCuller ONLY touches chunkGroup.visible)
    const nearGroup = new THREE.Group();
    nearGroup.name = `Near_${key}`;
    const farGroup = new THREE.Group();
    farGroup.name = `Far_${key}`;
    farGroup.visible = false;

    // Shared mid/all-distance props
    attachStd(chunkGroup, bucket.spires, rockGeo, rockMat, true);
    attachStd(chunkGroup, bucket.boulders, boulderGeo, boulderMat, false);
    attachColoredShader(chunkGroup, bucket.scrub, scrubGeo, scrubMat);
    attachStd(chunkGroup, bucket.radars, radarTowerGeo, metalMat, false, false);
    attachAnimatedShader(chunkGroup, bucket.radarBeacons, radarBeaconGeo, radarBeaconMat, false, false);
    attachStd(chunkGroup, bucket.turbineTowers, turbineTowerGeo, metalMat, false, false);
    attachAnimatedShader(chunkGroup, bucket.turbineRotors, turbineRotorGeo, turbineRotorMat, true, false);
    attachStd(chunkGroup, bucket.pylonPosts, pylonPostGeo, pylonPostMat, false, false);
    attachAnimatedShader(chunkGroup, bucket.pylonLamps, pylonLampGeo, runwayStrobeMat, false, false);

    // High-poly LOD props (full 3D near, low-poly / cross-quad impostor far)
    attachColoredShader(nearGroup, bucket.foliage, foliageGeo, foliageMat);
    attachColoredShader(farGroup, bucket.foliage, foliageFarGeo, foliageFarMat);
    attachStd(nearGroup, bucket.hoodoos, hoodooGeo, hoodooMat, true);
    attachStd(farGroup, bucket.hoodoos, hoodooFarGeo, hoodooMat, false);

    const hasLod = bucket.foliage.length > 0 || bucket.hoodoos.length > 0;
    if (hasLod) {
      chunkGroup.add(nearGroup, farGroup);
      lodChunks.push({
        cx: bucket.cx,
        cz: bucket.cz,
        nearGroup,
        farGroup,
        isFar: false,
        savedNearVis: true,
        savedFarVis: false,
      });
    }

    group.add(chunkGroup);
    const box = new THREE.Box3(
      new THREE.Vector3(bucket.minX, bucket.minY, bucket.minZ),
      new THREE.Vector3(bucket.maxX, bucket.maxY, bucket.maxZ),
    );
    const sphere = new THREE.Sphere();
    box.getBoundingSphere(sphere);
    cullables.push({
      object: chunkGroup,
      boundingSphere: sphere,
      boundingBox: box,
      heightHint: bucket.maxY,
    });
  });

  // Soft volumetric-style billboarded cloud clusters across the upper sky
  const cloudCount = 135;
  const cloudMesh = new THREE.InstancedMesh(cloudGeo, cloudMat, cloudCount);
  cloudMesh.name = 'SSS_CloudDeck';
  for (let i = 0; i < cloudCount; i++) {
    const ang = rng.range(0, Math.PI * 2);
    const rad = rng.range(600, 3600);
    const x = Math.cos(ang) * rad;
    const z = Math.sin(ang) * rad;
    const y = rng.range(380, 680);
    const sx = rng.range(1.6, 3.6);
    const sy = rng.range(1.2, 2.5);
    const m = new THREE.Matrix4().compose(pos.set(x, y, z), q.identity(), scale.set(sx, sy, 1));
    cloudMesh.setMatrixAt(i, m);
  }
  cloudMesh.instanceMatrix.needsUpdate = true;
  cloudMesh.frustumCulled = false;
  cloudMesh.renderOrder = 1;
  group.add(cloudMesh);
  scalableMeshes.push({ mesh: cloudMesh, maxCount: cloudCount });

  let forceFarLodActive = false;

  const setInstanceScale = (sc: number) => {
    const clamped = Math.max(0.15, Math.min(1.5, sc));
    for (let i = 0; i < scalableMeshes.length; i++) {
      const entry = scalableMeshes[i];
      entry.mesh.count = Math.max(1, Math.min(entry.maxCount, Math.round(entry.maxCount * Math.min(1, clamped))));
    }
  };
  setInstanceScale(initialScale);

  const setForceFarLod = (enabled: boolean) => {
    if (enabled === forceFarLodActive) return;
    forceFarLodActive = enabled;
    for (let i = 0; i < lodChunks.length; i++) {
      const c = lodChunks[i];
      if (enabled) {
        c.savedNearVis = c.nearGroup.visible;
        c.savedFarVis = c.farGroup.visible;
        c.nearGroup.visible = false;
        c.farGroup.visible = true;
      } else {
        c.nearGroup.visible = c.savedNearVis;
        c.farGroup.visible = c.savedFarVis;
      }
    }
  };

  const update = (timeSec: number, playerX: number, playerZ: number) => {
    for (let i = 0; i < animatedMaterials.length; i++) {
      animatedMaterials[i].uniforms.uTime.value = timeSec;
    }

    if (forceFarLodActive) return;
    for (let i = 0; i < lodChunks.length; i++) {
      const c = lodChunks[i];
      const dx = playerX - c.cx;
      const dz = playerZ - c.cz;
      const dSq = dx * dx + dz * dz;
      if (!c.isFar && dSq > LOD_FAR_DIST_SQ) {
        c.isFar = true;
      } else if (c.isFar && dSq < LOD_NEAR_DIST_SQ) {
        c.isFar = false;
      }
      c.nearGroup.visible = !c.isFar;
      c.farGroup.visible = c.isFar;
    }
  };

  return {
    group,
    cullables,
    sssMaterials,
    setInstanceScale,
    setSssEnabled(enabled: boolean): void {
      const val = enabled ? 1.0 : 0.0;
      sssMaterials.forEach((m) => {
        m.uniforms.uUseSss.value = val;
      });
    },
    setForceFarLod,
    update,
    dispose(): void {
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
    },
  };
}
