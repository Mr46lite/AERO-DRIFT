import * as THREE from 'three';

/**
 * Instanced material with thin-surface Subsurface Scattering (SSS) approximation
 * for canyon foliage crowns, translucent cloud puffs, and canopy accents.
 */
export function createSssInstancedMaterial(
  baseColor: number,
  sunDir: THREE.Vector3,
  options: {
    opacity?: number;
    sssStrength?: number;
    sssColor?: number;
    fogColor?: number;
    isCloud?: boolean;
    useInstanceColor?: boolean;
    windSway?: number;
  } = {},
): THREE.ShaderMaterial {
  const {
    opacity = 1.0,
    sssStrength = 0.65,
    sssColor = 0xffeed0,
    fogColor = 0x9fc2de,
    isCloud = false,
    useInstanceColor = false,
    windSway = 0.0,
  } = options;

  const instColorAttrDecl = useInstanceColor ? 'attribute vec3 aInstColor;\nvarying vec3 vInstColor;' : '';
  const instColorAssign = useInstanceColor ? 'vInstColor = aInstColor;' : '';
  const instColorFragDecl = useInstanceColor ? 'varying vec3 vInstColor;' : '';
  const baseColorExpr = useInstanceColor ? '(uBaseColor * vInstColor)' : 'uBaseColor';

  return new THREE.ShaderMaterial({
    transparent: opacity < 1,
    depthWrite: opacity >= 0.99,
    uniforms: {
      uBaseColor: { value: new THREE.Color(baseColor) },
      uSunDir: { value: sunDir.clone().normalize() },
      uSunColor: { value: new THREE.Color(1.0, 0.92, 0.78) },
      uSssColor: { value: new THREE.Color(sssColor) },
      uSssStrength: { value: sssStrength },
      uUseSss: { value: 1.0 },
      uOpacity: { value: opacity },
      uFogColor: { value: new THREE.Color(fogColor) },
      uIsCloud: { value: isCloud ? 1.0 : 0.0 },
      uTime: { value: 0.0 },
      uWindSway: { value: windSway },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uWindSway;
      ${instColorAttrDecl}
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying float vDist;
      void main() {
        ${instColorAssign}
        vec3 localPos = position;
        if (uWindSway > 0.0001) {
          float instSeed = instanceMatrix[3][0] * 0.07 + instanceMatrix[3][2] * 0.09;
          float heightMask = clamp(localPos.y * 0.08, 0.0, 1.5);
          float sway = sin(uTime * 1.45 + instSeed) * uWindSway * heightMask;
          localPos.x += sway;
          localPos.z += cos(uTime * 1.1 + instSeed * 1.3) * uWindSway * 0.55 * heightMask;
        }
        vec4 worldPos = modelMatrix * instanceMatrix * vec4(localPos, 1.0);
        mat3 instNrm = mat3(modelMatrix) * mat3(instanceMatrix);
        vNormalW = normalize(instNrm * normal);
        vWorldPos = worldPos.xyz;
        vec4 mvPos = viewMatrix * worldPos;
        vDist = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBaseColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSssColor;
      uniform float uSssStrength;
      uniform float uUseSss;
      uniform float uOpacity;
      uniform vec3 uFogColor;
      uniform float uIsCloud;

      ${instColorFragDecl}
      varying vec3 vNormalW;
      varying vec3 vWorldPos;
      varying float vDist;

      void main() {
        vec3 N = normalize(vNormalW);
        vec3 L = normalize(uSunDir);
        vec3 V = normalize(cameraPosition - vWorldPos);

        // Wrapped diffuse mimics soft multi-scattering in clouds / leaves
        float wrap = uIsCloud > 0.5 ? 0.65 : 0.35;
        float ndl = clamp((dot(N, L) + wrap) / (1.0 + wrap), 0.0, 1.0);
        float hemi = N.y * 0.5 + 0.5;
        vec3 amb = mix(vec3(0.24, 0.3, 0.38), vec3(0.58, 0.72, 0.9), hemi);

        // Back-lit subsurface scattering forward-scatter lobe
        float backScatter = pow(clamp(dot(V, -L), 0.0, 1.0), uIsCloud > 0.5 ? 3.5 : 2.6);
        float rim = pow(1.0 - max(dot(N, V), 0.0), 2.5);
        vec3 sss = uUseSss * uSssColor * (backScatter * uSssStrength + rim * 0.25 * ndl);

        vec3 col = ${baseColorExpr} * (amb * 0.65 + uSunColor * ndl * 0.95) + sss;
        float fog = clamp(1.0 - exp(-vDist * (uIsCloud > 0.5 ? 0.0001 : 0.00024)), 0.0, 0.88);
        col = mix(col, uFogColor, fog);

        gl_FragColor = vec4(col, uOpacity);
      }
    `,
  });
}
