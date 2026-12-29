import { RUNWAY_FLATTEN_GLSL } from '../world/runwayMask';

export interface TerrainShaderOptions {
  manualBilinear: boolean;
  packedRgba8: boolean;
  coreSize: number;
  heightmapRes: number;
}

export function createTerrainVertexShader(opts: TerrainShaderOptions): string {
  const sampleFn = opts.packedRgba8
    ? /* glsl */ `
      vec4 decodeRgba8(vec4 c) {
        float h = (c.r * 255.0 * 256.0 + c.g * 255.0) / 65535.0 * 512.0 - 64.0;
        return vec4(h, c.b, 0.0, c.a);
      }
      vec4 sampleHeightTex(vec2 uv) {
        float maxIdx = uHeightRes - 1.0;
        vec2 texCoord = clamp(clamp(uv, 0.0, 1.0) * uHeightRes - 0.5, vec2(0.0), vec2(maxIdx));
        vec2 i0 = floor(texCoord);
        vec2 f = texCoord - i0;
        vec2 i1 = min(i0 + 1.0, vec2(maxIdx));
        vec2 uv00 = (i0 + 0.5) / uHeightRes;
        vec2 uv10 = (vec2(i1.x, i0.y) + 0.5) / uHeightRes;
        vec2 uv01 = (vec2(i0.x, i1.y) + 0.5) / uHeightRes;
        vec2 uv11 = (i1 + 0.5) / uHeightRes;
        vec4 t00 = decodeRgba8(texture2D(uHeightMap, uv00));
        vec4 t10 = decodeRgba8(texture2D(uHeightMap, uv10));
        vec4 t01 = decodeRgba8(texture2D(uHeightMap, uv01));
        vec4 t11 = decodeRgba8(texture2D(uHeightMap, uv11));
        return mix(mix(t00, t10, f.x), mix(t01, t11, f.x), f.y);
      }
    `
    : opts.manualBilinear
      ? /* glsl */ `
        vec4 sampleHeightTex(vec2 uv) {
          float maxIdx = uHeightRes - 1.0;
          vec2 texCoord = clamp(clamp(uv, 0.0, 1.0) * uHeightRes - 0.5, vec2(0.0), vec2(maxIdx));
          vec2 i0 = floor(texCoord);
          vec2 f = texCoord - i0;
          vec2 i1 = min(i0 + 1.0, vec2(maxIdx));
          vec2 uv00 = (i0 + 0.5) / uHeightRes;
          vec2 uv10 = (vec2(i1.x, i0.y) + 0.5) / uHeightRes;
          vec2 uv01 = (vec2(i0.x, i1.y) + 0.5) / uHeightRes;
          vec2 uv11 = (i1 + 0.5) / uHeightRes;
          vec4 t00 = texture2D(uHeightMap, uv00);
          vec4 t10 = texture2D(uHeightMap, uv10);
          vec4 t01 = texture2D(uHeightMap, uv01);
          vec4 t11 = texture2D(uHeightMap, uv11);
          return mix(mix(t00, t10, f.x), mix(t01, t11, f.x), f.y);
        }
      `
      : /* glsl */ `
        vec4 sampleHeightTex(vec2 uv) {
          return texture2D(uHeightMap, clamp(uv, 0.0, 1.0));
        }
      `;

  return /* glsl */ `
    uniform sampler2D uHeightMap;
    uniform vec2 uRingOrigin;
    uniform float uScale;
    uniform float uHalfExtent;
    uniform float uCoreHalf;
    uniform float uHeightRes;
    uniform float uIsInner;

    varying vec3 vWorldPos;
    varying vec3 vNormal;
    varying vec4 vErosion; // x=height, y=flow, z=sediment, w=creviceAO
    varying float vViewDist;

    ${RUNWAY_FLATTEN_GLSL}
    ${sampleFn}

    float hash2(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash2(i), hash2(i + vec2(1.0, 0.0)), u.x),
        mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }
    float outerSkirtHeight(vec2 xz) {
      float r = length(xz);
      float fade = 1.0 - smoothstep(1400.0, 3400.0, r);
      float f = 0.0;
      float amp = 0.5;
      vec2 p = xz * 0.00055;
      for (int i = 0; i < 3; i++) {
        f += amp * vnoise(p);
        p *= 2.03;
        amp *= 0.5;
      }
      float island = smoothstep(0.45, 0.72, f) * fade;
      return -24.0 + island * 165.0;
    }

    vec4 evalTerrain(vec2 xz) {
      vec4 result = vec4(0.0, 0.0, 0.0, 1.0);
      if (abs(xz.x) >= uCoreHalf || abs(xz.y) >= uCoreHalf) {
        result = vec4(outerSkirtHeight(xz), 0.0, 0.0, 1.0);
      } else {
        vec2 uv = (xz + uCoreHalf) / (uCoreHalf * 2.0);
        vec4 s = sampleHeightTex(uv);
        float edgeFade = smoothstep(uCoreHalf - 160.0, uCoreHalf, max(abs(xz.x), abs(xz.y)));
        float h = mix(s.x, outerSkirtHeight(xz), edgeFade);
        h = applyRunwayFlatten(h, xz);
        result = vec4(h, s.y, s.z, s.w);
      }
      return result;
    }

    void main() {
      // Grid local coords are in [-uHalfExtent .. uHalfExtent] unit grid scaled by uScale
      vec2 localXZ = position.xz * uScale;
      vec2 worldXZ = uRingOrigin + localXZ;

      // Smooth morph toward coarser parent grid at outer fringe to eliminate T-junctions
      float distFromOrigin = max(abs(localXZ.x), abs(localXZ.y));
      float maxDist = uHalfExtent * uScale;
      float morph = smoothstep(maxDist * 0.72, maxDist * 0.98, distFromOrigin);
      vec2 fracOdd = mod(floor(worldXZ / uScale + 0.5), 2.0);
      worldXZ -= fracOdd * uScale * morph * (1.0 - uIsInner * 0.0);

      vec4 data = evalTerrain(worldXZ);
      float eps = max(2.2, uScale * 0.9);
      float hL = evalTerrain(worldXZ + vec2(-eps, 0.0)).x;
      float hR = evalTerrain(worldXZ + vec2(eps, 0.0)).x;
      float hD = evalTerrain(worldXZ + vec2(0.0, -eps)).x;
      float hU = evalTerrain(worldXZ + vec2(0.0, eps)).x;

      vec3 nrm = normalize(vec3(hL - hR, 2.0 * eps, hD - hU));
      vec3 worldPos = vec3(worldXZ.x, data.x, worldXZ.y);
      vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);

      vWorldPos = worldPos;
      vNormal = nrm;
      vErosion = data;
      vViewDist = -mvPos.z;

      gl_Position = projectionMatrix * mvPos;
    }
  `;
}

export function createTerrainFragmentShader(): string {
  return /* glsl */ `
    uniform sampler2D uSandMap;
    uniform sampler2D uGrassMap;
    uniform sampler2D uRockMap;
    uniform sampler2D uSnowMap;
    uniform sampler2D uRockNormal;
    uniform vec3 uSunDir;
    uniform vec3 uSunColor;
    uniform vec3 uSkyZenith;
    uniform vec3 uSkyHorizon;
    uniform float uTime;
    uniform float uSeaLevel;
    uniform float uUseSss;

    varying vec3 vWorldPos;
    varying vec3 vNormal;
    varying vec4 vErosion;
    varying float vViewDist;

    float hashCloud(vec2 p) {
      return fract(sin(dot(p, vec2(41.1, 289.7))) * 43758.5453);
    }
    float cloudNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hashCloud(i), hashCloud(i + vec2(1.0, 0.0)), u.x),
        mix(hashCloud(i + vec2(0.0, 1.0)), hashCloud(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    vec3 triplanarSample(sampler2D tex, vec3 p, vec3 n, float tileScale) {
      vec3 w = abs(n);
      w = pow(w, vec3(4.0));
      w /= max(w.x + w.y + w.z, 0.0001);
      vec3 cx = texture2D(tex, p.zy * tileScale).rgb;
      vec3 cy = texture2D(tex, p.xz * tileScale).rgb;
      vec3 cz = texture2D(tex, p.xy * tileScale).rgb;
      return cx * w.x + cy * w.y + cz * w.z;
    }

    void main() {
      vec3 N = normalize(vNormal);
      float h = vWorldPos.y;
      float slope = N.y;
      float flow = vErosion.y;
      float sediment = vErosion.z;
      float creviceAO = clamp(vErosion.w, 0.32, 1.0);

      // Triplanar rock prevents UV stretching on sheer canyon walls
      vec3 sandCol = texture2D(uSandMap, vWorldPos.xz * 0.022).rgb;
      vec3 grassCol = texture2D(uGrassMap, vWorldPos.xz * 0.018).rgb;
      vec3 rockCol = triplanarSample(uRockMap, vWorldPos, N, 0.015);
      vec3 snowCol = texture2D(uSnowMap, vWorldPos.xz * 0.019).rgb;

      // Height & slope splat weights modulated by hydraulic erosion flow/sediment
      float wSand = (1.0 - smoothstep(uSeaLevel + 2.0, uSeaLevel + 24.0, h)) * smoothstep(0.58, 0.85, slope);
      wSand = max(wSand, clamp(sediment * 1.4, 0.0, 0.7) * smoothstep(0.68, 0.9, slope) * (1.0 - smoothstep(60.0, 140.0, h)));

      float wRock = 1.0 - smoothstep(0.56, 0.82, slope);
      wRock = clamp(wRock + flow * 0.65, 0.0, 1.0);

      float wSnow = smoothstep(145.0, 205.0, h) * smoothstep(0.45, 0.76, slope);

      float wGrass = clamp(1.0 - max(wSand, max(wRock, wSnow)), 0.0, 1.0);
      wGrass *= smoothstep(uSeaLevel + 10.0, uSeaLevel + 32.0, h);

      float wSum = max(wSand + wGrass + wRock + wSnow, 0.001);
      vec3 albedo = (sandCol * wSand + grassCol * wGrass + rockCol * wRock + snowCol * wSnow) / wSum;

      // Darken wet shoreline band near sea level
      float wetBand = 1.0 - smoothstep(uSeaLevel - 1.0, uSeaLevel + 4.8, h);
      albedo *= mix(1.0, 0.56, wetBand);

      // Subtle strata detail normal perturbation on rock faces
      vec3 microN = triplanarSample(uRockNormal, vWorldPos, N, 0.03) * 2.0 - 1.0;
      N = normalize(N + vec3(microN.x, 0.0, microN.y) * (wRock * 0.32));

      // Moving procedural cloud shadows for vast scale & depth
      vec2 cloudUv = vWorldPos.xz * 0.00085 + vec2(uTime * 0.006, uTime * 0.004);
      float cMask = smoothstep(0.46, 0.74, cloudNoise(cloudUv) * 0.65 + cloudNoise(cloudUv * 2.3) * 0.35);
      float cloudShadow = mix(1.0, 0.62, cMask);

      // Physically inspired hemisphere + directional sunlight
      vec3 L = normalize(uSunDir);
      vec3 V = normalize(cameraPosition - vWorldPos);
      vec3 H = normalize(L + V);

      float ndl = max(dot(N, L), 0.0);
      float hemi = N.y * 0.5 + 0.5;
      vec3 ambient = mix(vec3(0.18, 0.22, 0.28), uSkyZenith * 0.55 + vec3(0.2, 0.24, 0.3), hemi) * creviceAO;

      // Snow / wet shoreline specular glint
      float specPower = mix(16.0, 72.0, max(wSnow, wetBand));
      float specStrength = mix(0.06, 0.45, max(wSnow, wetBand));
      float spec = pow(max(dot(N, H), 0.0), specPower) * specStrength * ndl * cloudShadow;

      // Optional mild SSS warmth on snow crests / grass ridges
      float sss = uUseSss * pow(max(dot(V, -L), 0.0), 3.0) * (wSnow * 0.22 + wGrass * 0.14) * (1.0 - wRock * 0.8);

      vec3 lit = albedo * (ambient * 0.95 + uSunColor * ndl * 1.48 * cloudShadow * mix(0.65, 1.0, creviceAO))
               + uSunColor * (spec + sss);

      // Aerial perspective / volumetric height fog synced to Rayleigh sky horizon
      float fogDist = 1.0 - exp(-pow(vViewDist * 0.00024, 1.25));
      float heightFog = exp(-max(h - uSeaLevel, 0.0) * 0.012) * (1.0 - exp(-vViewDist * 0.00042)) * 0.42;
      float fogFactor = clamp(max(fogDist, heightFog), 0.0, 0.92);
      vec3 sunHaze = uSunColor * pow(max(dot(-V, L), 0.0), 6.0) * 0.32;
      vec3 fogColor = mix(uSkyHorizon, uSkyZenith, 0.14) + sunHaze;

      vec3 finalCol = mix(lit, fogColor, fogFactor);
      gl_FragColor = vec4(finalCol, 1.0);
    }
  `;
}
