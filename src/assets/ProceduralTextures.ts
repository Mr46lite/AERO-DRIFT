import * as THREE from 'three';
import { clamp, hash2D, lerp } from '../core/SeededRandom';

export interface PbrMaterialMaps {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  metalnessMap: THREE.CanvasTexture;
}

export interface TerrainTexturePack {
  sand: THREE.CanvasTexture;
  grass: THREE.CanvasTexture;
  rock: THREE.CanvasTexture;
  snow: THREE.CanvasTexture;
  rockNormal: THREE.CanvasTexture;
}

export interface ProceduralTextureLibrary {
  terrain: TerrainTexturePack;
  hull: PbrMaterialMaps;
  runway: PbrMaterialMaps;
  concrete: THREE.CanvasTexture;
  dispose(): void;
}

function tileableValueNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % period) + period) % period;
  const y0 = ((iy % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const a = hash2D(x0, y0, seed);
  const b = hash2D(x1, y0, seed);
  const c = hash2D(x0, y1, seed);
  const d = hash2D(x1, y1, seed);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uy);
}

function tileFbm(u: number, v: number, basePeriod: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileableValueNoise(u, v, basePeriod << i, seed + i * 71);
    norm += amp;
    amp *= 0.5;
  }
  return sum / norm;
}

function configureTexture(
  canvas: HTMLCanvasElement,
  colorSpace: THREE.ColorSpace,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.colorSpace = colorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function buildNormalFromHeight(heightField: Float32Array, size: number, strength: number, anisotropy: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (heightField[y * size + xp] - heightField[y * size + xm]) * strength;
      const dy = (heightField[yp * size + x] - heightField[ym * size + x]) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      const o = (y * size + x) * 4;
      d[o] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      d[o + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      d[o + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return configureTexture(c, THREE.NoColorSpace, anisotropy);
}

function generateTerrainTex(
  size: number,
  seed: number,
  anisotropy: number,
  mode: 'sand' | 'grass' | 'rock' | 'snow',
): { map: THREE.CanvasTexture; heights: Float32Array } {
  const [c, ctx] = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const heights = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n1 = tileFbm(u, v, 8, seed, 4);
      const n2 = tileFbm(u, v, 24, seed + 19, 3);
      const o = (y * size + x) * 4;

      let r = 128;
      let g = 128;
      let b = 128;
      let h = n1;

      if (mode === 'sand') {
        const ripple = Math.sin((u * 12 + n1 * 1.4) * Math.PI * 2) * 0.5 + 0.5;
        h = lerp(n1, ripple, 0.35) * 0.7 + n2 * 0.3;
        r = 196 + h * 36;
        g = 172 + h * 32;
        b = 124 + h * 26;
      } else if (mode === 'grass') {
        const clump = tileFbm(u, v, 16, seed + 55, 3);
        h = n1 * 0.55 + n2 * 0.45;
        r = 72 + clump * 38 + n2 * 16;
        g = 104 + h * 46 + clump * 12;
        b = 56 + clump * 18;
      } else if (mode === 'rock') {
        // Horizontal sedimentary canyon strata with vertical crack modulation
        const strata = Math.sin((v * 14 + n1 * 1.2) * Math.PI * 2) * 0.5 + 0.5;
        const crack = Math.abs(tileFbm(u, v, 12, seed + 91, 4) * 2 - 1);
        h = strata * 0.45 + n1 * 0.35 + crack * 0.2;
        const warm = tileFbm(u, v, 4, seed + 141, 2);
        r = 98 + h * 68 + warm * 24;
        g = 86 + h * 54 + warm * 14;
        b = 76 + h * 44;
      } else {
        const sparkle = hash2D(x, y, seed + 7) > 0.96 ? 18 : 0;
        h = n1 * 0.7 + n2 * 0.3;
        r = 216 + h * 28 + sparkle;
        g = 224 + h * 26 + sparkle;
        b = 236 + h * 18 + sparkle;
      }

      heights[y * size + x] = h;
      d[o] = clamp(Math.round(r), 0, 255);
      d[o + 1] = clamp(Math.round(g), 0, 255);
      d[o + 2] = clamp(Math.round(b), 0, 255);
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    map: configureTexture(c, THREE.SRGBColorSpace, anisotropy),
    heights,
  };
}

function generateHullMaps(size: number, anisotropy: number): PbrMaterialMaps {
  const [cMap, ctxMap] = makeCanvas(size);
  const [cRough, ctxRough] = makeCanvas(size);
  const [cMetal, ctxMetal] = makeCanvas(size);
  const heights = new Float32Array(size * size);

  // Base tactical titanium-slate hull paint
  ctxMap.fillStyle = '#384658';
  ctxMap.fillRect(0, 0, size, size);
  ctxRough.fillStyle = '#5c5c5c';
  ctxRough.fillRect(0, 0, size, size);
  ctxMetal.fillStyle = '#c8c8c8';
  ctxMetal.fillRect(0, 0, size, size);

  // Subtle stealth geometric camo facets
  ctxMap.fillStyle = 'rgba(26, 34, 44, 0.55)';
  ctxMap.beginPath();
  ctxMap.moveTo(0, size * 0.35);
  ctxMap.lineTo(size * 0.52, 0);
  ctxMap.lineTo(size * 0.72, size * 0.45);
  ctxMap.lineTo(0, size * 0.65);
  ctxMap.closePath();
  ctxMap.fill();

  // Accent racing stripe (burnt cyan-orange chevron feel)
  ctxMap.fillStyle = '#38bdf8';
  ctxMap.fillRect(0, Math.floor(size * 0.8), size, Math.floor(size * 0.035));
  ctxRough.fillStyle = '#383838';
  ctxRough.fillRect(0, Math.floor(size * 0.8), size, Math.floor(size * 0.035));

  // Panel grid seams
  ctxMap.strokeStyle = 'rgba(12, 16, 22, 0.75)';
  ctxMap.lineWidth = 2;
  ctxRough.strokeStyle = '#a8a8a8';
  ctxRough.lineWidth = 2;
  ctxMetal.strokeStyle = '#505050';
  ctxMetal.lineWidth = 2;

  const panels = [0, 0.25, 0.5, 0.75];
  for (let i = 0; i < panels.length; i++) {
    const p = Math.floor(panels[i] * size);
    ctxMap.beginPath();
    ctxMap.moveTo(p, 0);
    ctxMap.lineTo(p, size);
    ctxMap.moveTo(0, p);
    ctxMap.lineTo(size, p);
    ctxMap.stroke();

    ctxRough.beginPath();
    ctxRough.moveTo(p, 0);
    ctxRough.lineTo(p, size);
    ctxRough.moveTo(0, p);
    ctxRough.lineTo(size, p);
    ctxRough.stroke();

    ctxMetal.beginPath();
    ctxMetal.moveTo(p, 0);
    ctxMetal.lineTo(p, size);
    ctxMetal.moveTo(0, p);
    ctxMetal.lineTo(size, p);
    ctxMetal.stroke();
  }

  // Fill height field from panel seams for crisp normal relief
  const mapImg = ctxMap.getImageData(0, 0, size, size).data;
  for (let i = 0; i < size * size; i++) {
    const lum = (mapImg[i * 4] + mapImg[i * 4 + 1] + mapImg[i * 4 + 2]) / (3 * 255);
    heights[i] = lum * 0.6 + tileFbm((i % size) / size, Math.floor(i / size) / size, 16, 12, 2) * 0.4;
  }

  return {
    map: configureTexture(cMap, THREE.SRGBColorSpace, anisotropy),
    normalMap: buildNormalFromHeight(heights, size, 2.2, anisotropy),
    roughnessMap: configureTexture(cRough, THREE.NoColorSpace, anisotropy),
    metalnessMap: configureTexture(cMetal, THREE.NoColorSpace, anisotropy),
  };
}

function generateRunwayMaps(size: number, anisotropy: number): PbrMaterialMaps {
  const [cMap, ctxMap] = makeCanvas(size);
  const [cRough, ctxRough] = makeCanvas(size);
  const [cMetal, ctxMetal] = makeCanvas(size);
  const heights = new Float32Array(size * size);

  const img = ctxMap.createImageData(size, size);
  const rImg = ctxRough.createImageData(size, size);
  const mImg = ctxMetal.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const grit = tileFbm(u, v, 32, 303, 3);
      const puddle = smoothStepLocal(0.58, 0.72, tileFbm(u, v, 4, 707, 3));
      const o = (y * size + x) * 4;
      const base = 36 + grit * 26 - puddle * 10;
      img.data[o] = base;
      img.data[o + 1] = base + 2;
      img.data[o + 2] = base + 6;
      img.data[o + 3] = 255;

      // Damp patches give crisp IBL tarmac reflections without plane height switching!
      const rough = Math.round(clamp(lerp(200 + grit * 35, 38, puddle * 0.82), 24, 245));
      rImg.data[o] = rough;
      rImg.data[o + 1] = rough;
      rImg.data[o + 2] = rough;
      rImg.data[o + 3] = 255;

      const metal = Math.round(puddle * 42);
      mImg.data[o] = metal;
      mImg.data[o + 1] = metal;
      mImg.data[o + 2] = metal;
      mImg.data[o + 3] = 255;

      heights[y * size + x] = grit;
    }
  }
  ctxMap.putImageData(img, 0, 0);
  ctxRough.putImageData(rImg, 0, 0);
  ctxMetal.putImageData(mImg, 0, 0);

  // Edge stripes
  ctxMap.fillStyle = '#e5e7eb';
  ctxMap.fillRect(Math.floor(size * 0.04), 0, Math.floor(size * 0.025), size);
  ctxMap.fillRect(Math.floor(size * 0.935), 0, Math.floor(size * 0.025), size);

  // Dashed amber centerline
  ctxMap.fillStyle = '#fbbf24';
  for (let i = 0; i < 4; i++) {
    ctxMap.fillRect(Math.floor(size * 0.488), Math.floor((i * 0.25 + 0.04) * size), Math.floor(size * 0.024), Math.floor(size * 0.14));
  }

  // Subtle tire rubber tracks
  ctxMap.fillStyle = 'rgba(10, 12, 16, 0.35)';
  ctxMap.fillRect(Math.floor(size * 0.34), 0, Math.floor(size * 0.08), size);
  ctxMap.fillRect(Math.floor(size * 0.58), 0, Math.floor(size * 0.08), size);

  return {
    map: configureTexture(cMap, THREE.SRGBColorSpace, anisotropy, 1, 10),
    normalMap: buildNormalFromHeight(heights, size, 1.5, anisotropy),
    roughnessMap: configureTexture(cRough, THREE.NoColorSpace, anisotropy, 1, 10),
    metalnessMap: configureTexture(cMetal, THREE.NoColorSpace, anisotropy, 1, 10),
  };
}

function generateConcrete(size: number, anisotropy: number): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(size);
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n = tileFbm(u, v, 12, 911, 3);
      const panel = (x % 64 < 2 || y % 64 < 2) ? 0.8 : 1.0;
      const val = Math.round(clamp((142 + n * 42) * panel, 0, 255));
      const o = (y * size + x) * 4;
      img.data[o] = val;
      img.data[o + 1] = val;
      img.data[o + 2] = Math.round(val * 0.96);
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return configureTexture(c, THREE.SRGBColorSpace, anisotropy, 2, 2);
}

function smoothStepLocal(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function createProceduralTextureLibrary(anisotropy = 4): ProceduralTextureLibrary {
  const sand = generateTerrainTex(256, 101, anisotropy, 'sand');
  const grass = generateTerrainTex(256, 202, anisotropy, 'grass');
  const rock = generateTerrainTex(256, 303, anisotropy, 'rock');
  const snow = generateTerrainTex(256, 404, anisotropy, 'snow');
  const rockNormal = buildNormalFromHeight(rock.heights, 256, 3.2, anisotropy);
  const hull = generateHullMaps(256, anisotropy);
  const runway = generateRunwayMaps(256, anisotropy);
  const concrete = generateConcrete(256, anisotropy);

  return {
    terrain: {
      sand: sand.map,
      grass: grass.map,
      rock: rock.map,
      snow: snow.map,
      rockNormal,
    },
    hull,
    runway,
    concrete,
    dispose(): void {
      sand.map.dispose();
      grass.map.dispose();
      rock.map.dispose();
      snow.map.dispose();
      rockNormal.dispose();
      hull.map.dispose();
      hull.normalMap.dispose();
      hull.roughnessMap.dispose();
      hull.metalnessMap.dispose();
      runway.map.dispose();
      runway.normalMap.dispose();
      runway.roughnessMap.dispose();
      runway.metalnessMap.dispose();
      concrete.dispose();
    },
  };
}
