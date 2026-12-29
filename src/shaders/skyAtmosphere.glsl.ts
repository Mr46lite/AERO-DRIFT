import * as THREE from 'three';

/**
 * Physical Rayleigh + Mie atmospheric scattering sky dome with solar disc.
 * Used both for main rendering and baked into the procedural PMREM IBL cubemap.
 */
export function createSkyDome(sunDir: THREE.Vector3): {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  dispose(): void;
} {
  const geo = new THREE.SphereGeometry(14000, 32, 20);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uZenithColor: { value: new THREE.Color(0.08, 0.25, 0.62) },
      uHorizonColor: { value: new THREE.Color(0.62, 0.78, 0.94) },
      uGroundColor: { value: new THREE.Color(0.16, 0.24, 0.34) },
      uSunColor: { value: new THREE.Color(1.0, 0.92, 0.76) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        vec4 mvPos = viewMatrix * modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGroundColor;
      uniform vec3 uSunColor;

      varying vec3 vWorldDir;

      void main() {
        vec3 d = normalize(vWorldDir);
        vec3 s = normalize(uSunDir);
        float mu = dot(d, s);
        float up = max(d.y, 0.0);

        // Rayleigh gradient + horizon optical depth boost
        float horizonBand = pow(1.0 - up, 3.6);
        vec3 sky = mix(uZenithColor, uHorizonColor, horizonBand);

        // Warm atmospheric Rayleigh scatter toward solar azimuth
        float sunAzimuth = pow(max(mu, 0.0), 4.0);
        sky += uSunColor * sunAzimuth * (0.18 + horizonBand * 0.36);

        // Henyey-Greenstein Mie forward aureole
        float g = 0.78;
        float g2 = g * g;
        float mie = (1.0 - g2) / (4.0 * 3.14159 * pow(max(1.0 + g2 - 2.0 * g * mu, 0.001), 1.5));
        sky += uSunColor * clamp(mie * 0.14, 0.0, 1.8);

        // Crisp HDR solar disc (picked up by Emissive Bloom & Crepuscular God Rays!)
        float sunDisc = smoothstep(0.99905, 0.99965, mu);
        sky += uSunColor * sunDisc * 9.5;

        // Subtle below-horizon ground reflection tint
        if (d.y < 0.0) {
          float gFade = clamp(-d.y * 5.0, 0.0, 1.0);
          sky = mix(uHorizonColor * 0.75, uGroundColor, gFade);
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'RayleighSkyDome';
  mesh.frustumCulled = false;

  return {
    mesh,
    material,
    dispose(): void {
      geo.dispose();
      material.dispose();
    },
  };
}
