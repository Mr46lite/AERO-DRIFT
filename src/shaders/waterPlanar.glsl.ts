import * as THREE from 'three';

/**
 * Strictly y = 0 ocean shader blending:
 * - Half-res mirrored planar reflection texture (with oblique clip plane)
 * - Sky Fresnel reflection fallback when planar reflections are toggled off
 * - Animated capillary / Gerstner wave normals
 * - Beer-Lambert deep ocean tint + solar specular sparkle
 */
export function createOceanMaterial(
  sunDir: THREE.Vector3,
  reflectionTex: THREE.Texture,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uReflectionMap: { value: reflectionTex },
      uTextureMatrix: { value: new THREE.Matrix4() },
      uUsePlanar: { value: 1.0 },
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uSunColor: { value: new THREE.Color(1.0, 0.92, 0.74) },
      uDeepColor: { value: new THREE.Color(0.015, 0.11, 0.21) },
      uShallowColor: { value: new THREE.Color(0.04, 0.36, 0.48) },
      uSkyZenith: { value: new THREE.Color(0.12, 0.32, 0.68) },
      uSkyHorizon: { value: new THREE.Color(0.62, 0.78, 0.94) },
    },
    vertexShader: /* glsl */ `
      uniform mat4 uTextureMatrix;
      varying vec3 vWorldPos;
      varying vec4 vReflUv;
      varying float vDist;

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vReflUv = uTextureMatrix * wp;
        vec4 mvPos = viewMatrix * wp;
        vDist = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uReflectionMap;
      uniform float uUsePlanar;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSkyZenith;
      uniform vec3 uSkyHorizon;

      varying vec3 vWorldPos;
      varying vec4 vReflUv;
      varying float vDist;

      vec2 waveGrad(vec2 p, vec2 dir, float freq, float speed, float amp) {
        float phase = dot(p, dir) * freq + uTime * speed;
        return dir * (cos(phase) * freq * amp);
      }

      void main() {
        vec2 p = vWorldPos.xz;
        // Multi-directional wave normal synthesis (zero texture fetch)
        vec2 g = vec2(0.0);
        g += waveGrad(p, normalize(vec2(0.8, 0.6)), 0.11, 1.4, 0.08);
        g += waveGrad(p, normalize(vec2(-0.5, 0.86)), 0.19, 1.85, 0.055);
        g += waveGrad(p, normalize(vec2(0.25, -0.96)), 0.37, 2.35, 0.032);
        g += waveGrad(p, normalize(vec2(-0.92, -0.35)), 0.64, 2.9, 0.018);

        // Damp capillary ripples smoothly with distance to prevent aliasing shimmer
        float rippleFade = exp(-vDist * 0.00055);
        vec3 N = normalize(vec3(-g.x * rippleFade, 1.0, -g.y * rippleFade));

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);
        vec3 H = normalize(L + V);

        float fresnel = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 4.6);

        // Sky reflection fallback
        vec3 R = reflect(-V, N);
        vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, clamp(R.y * 1.4, 0.0, 1.0));

        vec3 reflCol = skyRefl;
        if (uUsePlanar > 0.5 && vReflUv.w > 0.001) {
          vec2 projUv = vReflUv.xy / vReflUv.w;
          projUv += N.xz * 0.022 * rippleFade;
          projUv = clamp(projUv, 0.002, 0.998);
          vec3 planarCol = texture2D(uReflectionMap, projUv).rgb;
          reflCol = mix(skyRefl, planarCol, 0.92);
        }

        // Shallow turquoise scattering glow + crisp sun glint
        float scatter = pow(max(dot(V, -L), 0.0), 4.0) * 0.25;
        vec3 waterBody = mix(uDeepColor, uShallowColor, 0.38 + scatter);
        float spec = pow(max(dot(N, H), 0.0), 220.0) * 3.8 + pow(max(dot(N, H), 0.0), 32.0) * 0.22;

        vec3 col = mix(waterBody, reflCol, clamp(fresnel * 0.95, 0.08, 0.96)) + uSunColor * spec;

        float fog = clamp(1.0 - exp(-pow(vDist * 0.00024, 1.25)), 0.0, 0.92);
        col = mix(col, mix(uSkyHorizon, uSkyZenith, 0.14), fog);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}
