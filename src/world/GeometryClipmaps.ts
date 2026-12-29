import * as THREE from 'three';
import { WORLD_CONFIG } from '../config/worldConfig';
import type { GpuCapabilities } from '../core/gpuCaps';
import type { TerrainTexturePack } from '../assets/ProceduralTextures';
import { createTerrainFragmentShader, createTerrainVertexShader } from '../shaders/terrainSplat.glsl';
import { packHeightToRgba8, type TerrainGenerationResult } from './erosionCore';

/**
 * Pure snap math helper (shared with Vitest tests).
 * Snaps clipmap ring center to multiples of `2 * spacing` so vertices never swim.
 */
export function computeClipmapRingOrigin(pos: number, spacing: number): number {
  const snap = spacing * 2;
  return Math.floor(pos / snap + 0.5) * snap;
}

/**
 * Pure pre-floor() clamped manual bilinear index math matching terrainSplat.glsl.ts.
 * Guarantees i0 and i1 are independently clamped to [0, res - 1] with zero edge wrap.
 */
export function computeManualBilinearIndices(
  uv: number,
  res: number,
): { i0: number; i1: number; frac: number; uv0: number; uv1: number } {
  const maxIdx = Math.max(0, res - 1);
  const clampedUv = Math.max(0, Math.min(1, uv));
  const texCoord = Math.max(0, Math.min(maxIdx, clampedUv * res - 0.5));
  const i0 = Math.floor(texCoord);
  const frac = texCoord - i0;
  const i1 = Math.min(i0 + 1, maxIdx);
  return {
    i0,
    i1,
    frac,
    uv0: (i0 + 0.5) / res,
    uv1: (i1 + 0.5) / res,
  };
}

/**
 * Builds either the solid inner grid or a hollow square outer ring with zero overdraw.
 * Vertices lie in unit-spacing grid coords `[-half .. +half]`.
 */
export function buildClipmapRingGeometry(gridSize: number, isInner: boolean): THREE.BufferGeometry {
  const half = (gridSize - 1) * 0.5;
  // Subtract 1 quad margin so maximum snap offset between child (2*s) and parent (4*s) never leaves a seam gap
  const innerCut = Math.max(0, Math.floor(half * 0.5) - 1);
  const positions: number[] = [];
  const indices: number[] = [];

  for (let iz = 0; iz < gridSize; iz++) {
    const z = iz - half;
    for (let ix = 0; ix < gridSize; ix++) {
      const x = ix - half;
      positions.push(x, 0, z);
    }
  }

  for (let iz = 0; iz < gridSize - 1; iz++) {
    const cz = iz - half + 0.5;
    for (let ix = 0; ix < gridSize - 1; ix++) {
      const cx = ix - half + 0.5;
      if (!isInner && Math.abs(cx) < innerCut && Math.abs(cz) < innerCut) {
        continue; // Hollow cutout covered seamlessly by finer child level
      }
      const a = iz * gridSize + ix;
      const b = a + 1;
      const c = a + gridSize;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  // Generous static bounding box; dynamically shifted inside update() for frustum culling
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 80, 0), half * Math.SQRT2 + 400);
  return geo;
}

export class GeometryClipmaps {
  readonly group = new THREE.Group();
  readonly materials: THREE.ShaderMaterial[] = [];
  private readonly meshes: THREE.Mesh[] = [];
  private readonly spacings: number[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private heightTexture: THREE.DataTexture;

  constructor(
    terrainData: TerrainGenerationResult,
    textures: TerrainTexturePack,
    caps: GpuCapabilities,
    levels = 7,
    gridSize = 65,
  ) {
    this.group.name = 'GeometryClipmaps';
    this.heightTexture = this.createHeightTexture(terrainData, caps);

    const sunDir = new THREE.Vector3(...WORLD_CONFIG.sunDirection).normalize();
    const vertSrc = createTerrainVertexShader({
      manualBilinear: caps.heightNeedsManualBilinear,
      packedRgba8: caps.heightPackedRgba8,
      coreSize: terrainData.coreSize,
      heightmapRes: terrainData.res,
    });
    const fragSrc = createTerrainFragmentShader();

    this.rebuildRings(levels, gridSize, vertSrc, fragSrc, terrainData, textures, sunDir);
  }

  private createHeightTexture(data: TerrainGenerationResult, caps: GpuCapabilities): THREE.DataTexture {
    const count = data.res * data.res;
    let tex: THREE.DataTexture;

    if (caps.heightPackedRgba8) {
      const packed = packHeightToRgba8(data.packedRgba, count);
      tex = new THREE.DataTexture(packed, data.res, data.res, THREE.RGBAFormat, THREE.UnsignedByteType);
      tex.minFilter = THREE.NearestFilter;
      tex.magFilter = THREE.NearestFilter;
    } else if (caps.heightTextureType === THREE.HalfFloatType) {
      const half = new Uint16Array(count * 4);
      const src = data.packedRgba;
      for (let i = 0; i < src.length; i++) {
        half[i] = THREE.DataUtils.toHalfFloat(src[i]);
      }
      tex = new THREE.DataTexture(half, data.res, data.res, THREE.RGBAFormat, THREE.HalfFloatType);
      const useLinear = !caps.heightNeedsManualBilinear && caps.extHalfFloatLinear;
      tex.minFilter = useLinear ? THREE.LinearFilter : THREE.NearestFilter;
      tex.magFilter = useLinear ? THREE.LinearFilter : THREE.NearestFilter;
    } else {
      tex = new THREE.DataTexture(data.packedRgba, data.res, data.res, THREE.RGBAFormat, THREE.FloatType);
      const useLinear = !caps.heightNeedsManualBilinear && caps.extFloatLinear;
      tex.minFilter = useLinear ? THREE.LinearFilter : THREE.NearestFilter;
      tex.magFilter = useLinear ? THREE.LinearFilter : THREE.NearestFilter;
    }

    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;
    return tex;
  }

  private rebuildRings(
    levels: number,
    gridSize: number,
    vertSrc: string,
    fragSrc: string,
    terrainData: TerrainGenerationResult,
    textures: TerrainTexturePack,
    sunDir: THREE.Vector3,
  ): void {
    const halfExtent = (gridSize - 1) * 0.5;
    const innerGeo = buildClipmapRingGeometry(gridSize, true);
    const outerGeo = buildClipmapRingGeometry(gridSize, false);
    this.geometries.push(innerGeo, outerGeo);

    for (let l = 0; l < levels; l++) {
      const spacing = WORLD_CONFIG.clipmapBaseSpacing * (1 << l);
      this.spacings.push(spacing);

      const mat = new THREE.ShaderMaterial({
        vertexShader: vertSrc,
        fragmentShader: fragSrc,
        uniforms: {
          uHeightMap: { value: this.heightTexture },
          uRingOrigin: { value: new THREE.Vector2(0, 0) },
          uScale: { value: spacing },
          uHalfExtent: { value: halfExtent },
          uCoreHalf: { value: terrainData.coreSize * 0.5 },
          uHeightRes: { value: terrainData.res },
          uIsInner: { value: l === 0 ? 1.0 : 0.0 },
          uSandMap: { value: textures.sand },
          uGrassMap: { value: textures.grass },
          uRockMap: { value: textures.rock },
          uSnowMap: { value: textures.snow },
          uRockNormal: { value: textures.rockNormal },
          uSunDir: { value: sunDir.clone() },
          uSunColor: { value: new THREE.Color(1.0, 0.9, 0.72) },
          uSkyZenith: { value: new THREE.Color(0.18, 0.42, 0.78) },
          uSkyHorizon: { value: new THREE.Color(0.68, 0.8, 0.92) },
          uTime: { value: 0 },
          uSeaLevel: { value: WORLD_CONFIG.seaLevel },
          uUseSss: { value: 1.0 },
        },
        side: THREE.FrontSide,
      });

      const mesh = new THREE.Mesh(l === 0 ? innerGeo : outerGeo, mat);
      mesh.name = `ClipmapRing_${l}`;
      mesh.frustumCulled = false; // Vertex shader displaces ring around player every frame
      mesh.receiveShadow = true;
      this.materials.push(mat);
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
  }

  /**
   * Zero-allocation per-frame ring update.
   */
  update(playerX: number, playerZ: number, timeSec: number, useSss: boolean): void {
    const sssVal = useSss ? 1.0 : 0.0;
    for (let i = 0; i < this.meshes.length; i++) {
      const mat = this.materials[i];
      const spacing = this.spacings[i];
      const ox = computeClipmapRingOrigin(playerX, spacing);
      const oz = computeClipmapRingOrigin(playerZ, spacing);
      mat.uniforms.uRingOrigin.value.set(ox, oz);
      mat.uniforms.uTime.value = timeSec;
      mat.uniforms.uUseSss.value = sssVal;
    }
  }

  setVisibleLevels(levels: number): void {
    for (let i = 0; i < this.meshes.length; i++) {
      this.meshes[i].visible = i < levels;
    }
  }

  dispose(): void {
    this.heightTexture.dispose();
    this.geometries.forEach((g) => g.dispose());
    this.materials.forEach((m) => m.dispose());
  }
}
