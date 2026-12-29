import * as THREE from 'three';

/**
 * Animated emissive Mach shock-diamond exhaust shader with safe LDR clamping.
 */
export function createShockDiamondMaterial(isCore = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0.6 },
      uBoost: { value: 0 },
      uLdrMode: { value: 0 },
      uIsCore: { value: isCore ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalV;
      void main() {
        vUv = uv;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform float uBoost;
      uniform float uLdrMode;
      uniform float uIsCore;
      varying vec2 vUv;
      varying vec3 vNormalV;

      void main() {
        float along = 1.0 - vUv.y;
        float freq = mix(10.0, 15.0, uBoost) * mix(1.0, 1.4, uIsCore);
        float speed = mix(34.0, 48.0, uIsCore);
        float diamonds = pow(abs(sin(along * freq - uTime * speed)), mix(3.0, 4.5, uIsCore));
        float taper = smoothstep(0.0, 0.14, along) * (1.0 - smoothstep(0.55, 1.0, along));
        float edgeFade = pow(abs(vNormalV.z), 0.7);

        vec3 outerCore = mix(vec3(0.25, 0.75, 1.0), vec3(1.0, 0.65, 0.25), uBoost * 0.68);
        vec3 innerCore = mix(vec3(0.82, 0.96, 1.0), vec3(1.0, 0.93, 0.76), uBoost);
        vec3 coreCol = mix(outerCore, innerCore, uIsCore);
        vec3 tipCol = mix(vec3(0.45, 0.28, 1.0), vec3(1.0, 0.35, 0.12), uBoost);
        vec3 col = mix(coreCol, tipCol, along);
        col += vec3(1.0, 0.96, 0.92) * diamonds * mix(0.95, 1.15, uIsCore);

        float alpha = (0.35 + diamonds * 0.85) * taper * (0.4 + edgeFade * 0.6) * uIntensity;
        float hdrGain = 1.8 + uBoost * 2.2;
        float ldrGain = 1.0 + uBoost * 0.42;
        float gain = mix(hdrGain, ldrGain, uLdrMode);
        gl_FragColor = vec4(col * gain * alpha, alpha);
      }
    `,
  });
}

/**
 * Transonic Prandtl-Glauert condensation vapour cone peaking around Mach 0.95 - 1.08.
 */
export function createVapourConeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uStrength: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalV;
      void main() {
        vUv = uv;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uStrength;
      varying vec2 vUv;
      varying vec3 vNormalV;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
      }
      float vnoise(vec2 p) {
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
        if (uStrength < 0.01) discard;
        float rim = pow(1.0 - abs(vNormalV.z), 0.75);
        float n = vnoise(vec2(vUv.x * 16.0, vUv.y * 8.0 + uTime * 9.0)) * 0.65
                + vnoise(vec2(vUv.x * 32.0 - uTime * 4.0, vUv.y * 14.0 + uTime * 14.0)) * 0.35;
        float mask = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.45, 0.98, vUv.y));
        float alpha = mask * (0.35 + rim * 0.65) * (0.45 + n * 0.75) * uStrength * 0.72;
        vec3 col = mix(vec3(0.84, 0.92, 1.0), vec3(1.0, 0.99, 0.97), n);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Expanding Fresnel condensation/shockwave ring fired once when breaking Mach 1.
 */
export function createSonicBoomRingMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uAlpha: { value: 0 },
      uLdrMode: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha;
      uniform float uLdrMode;
      varying vec2 vUv;
      void main() {
        if (uAlpha <= 0.004) discard;
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        float edge = smoothstep(0.66, 0.86, r) * (1.0 - smoothstep(0.89, 1.0, r));
        float glow = smoothstep(0.42, 0.88, r) * (1.0 - smoothstep(0.88, 1.0, r)) * 0.35;
        float gain = mix(1.9, 1.05, uLdrMode);
        vec3 col = mix(vec3(0.62, 0.88, 1.0), vec3(1.0, 0.98, 0.95), edge) * gain;
        gl_FragColor = vec4(col, (edge + glow) * uAlpha);
      }
    `,
  });
}

/**
 * Dynamic high-G wingtip vortex ribbon shader reading per-vertex alpha attribute.
 */
export function createVortexRibbonMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0.88, 0.95, 1.0) },
    },
    vertexShader: /* glsl */ `
      attribute float aAlpha;
      varying float vAlpha;
      void main() {
        vAlpha = aAlpha;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAlpha;
      void main() {
        if (vAlpha <= 0.005) discard;
        gl_FragColor = vec4(uColor, vAlpha * 0.68);
      }
    `,
  });
}
