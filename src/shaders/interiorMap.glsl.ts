import * as THREE from 'three';

/**
 * Fake 3D Parallax Interior Mapping GLSL Shader:
 * Intersects view ray in tangent space against virtual cuboid rooms behind every
 * hangar, control tower, and outpost window quad — zero extra room geometry!
 */
export function createInteriorMappingMaterial(sunDir: THREE.Vector3): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uTime: { value: 0 },
      uEnabled: { value: 1.0 },
      uRoomTiles: { value: new THREE.Vector2(4.0, 3.0) },
      uRoomDepth: { value: 0.72 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vTangent;
      varying vec3 vBitangent;

      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        mat3 nMat = mat3(modelMatrix);
        vec3 N = normalize(nMat * normal);
        vec3 upRef = abs(N.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 T = normalize(cross(upRef, N));
        vec3 B = normalize(cross(N, T));
        vWorldNormal = N;
        vTangent = T;
        vBitangent = B;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform float uEnabled;
      uniform vec2 uRoomTiles;
      uniform float uRoomDepth;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vTangent;
      varying vec3 vBitangent;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.0);
        vec3 skyRefl = mix(vec3(0.18, 0.34, 0.56), vec3(0.68, 0.84, 0.96), clamp(reflect(-V, N).y * 0.5 + 0.5, 0.0, 1.0));
        vec3 sunGlint = vec3(1.0, 0.9, 0.72) * pow(max(dot(reflect(-V, N), normalize(uSunDir)), 0.0), 48.0) * 1.4;

        // Window mullion frame grid
        vec2 scaledUv = vUv * uRoomTiles;
        vec2 cell = floor(scaledUv);
        vec2 f = fract(scaledUv);
        float mullion = step(f.x, 0.06) + step(0.94, f.x) + step(f.y, 0.08) + step(0.92, f.y);
        if (mullion > 0.5) {
          gl_FragColor = vec4(vec3(0.1, 0.13, 0.18), 1.0);
          return;
        }

        if (uEnabled < 0.5) {
          gl_FragColor = vec4(mix(vec3(0.12, 0.22, 0.34), skyRefl, 0.55) + sunGlint * 0.5, 1.0);
          return;
        }

        // Convert incoming view direction (-V) into tangent room space
        vec3 dirIn = normalize(vec3(
          dot(-V, normalize(vTangent)),
          dot(-V, normalize(vBitangent)),
          dot(-V, N)
        ));

        // Ray origin on front window pane in [0..1]x[0..1], z=0 entering toward z=-uRoomDepth
        vec3 p = vec3(f, 0.0);
        vec3 invD = 1.0 / (sign(dirIn) * max(abs(dirIn), vec3(1e-4)));

        vec3 tMax = vec3(
          (step(0.0, dirIn.x) - p.x) * invD.x,
          (step(0.0, dirIn.y) - p.y) * invD.y,
          (-uRoomDepth - p.z) * invD.z
        );

        float tHit = min(min(tMax.x, tMax.y), tMax.z);
        vec3 hit = p + dirIn * tHit;

        float seed = hash21(cell + floor(vWorldPos.xz * 0.05));
        float litChance = smoothstep(0.22, 0.35, seed);
        vec3 warmLamp = mix(vec3(0.25, 0.65, 1.0), vec3(1.0, 0.82, 0.52), step(0.55, seed));

        vec3 roomCol = vec3(0.06, 0.09, 0.14);
        if (tHit == tMax.z) {
          // Back wall: consoles/shelves + subtle blinking telemetry strip
          float shelf = smoothstep(0.04, 0.08, fract(hit.y * 4.0));
          float monitor = step(0.32, hit.x) * step(hit.x, 0.68) * step(0.34, hit.y) * step(hit.y, 0.64);
          float pulse = 0.75 + 0.25 * sin(uTime * 2.5 + seed * 12.0);
          roomCol = mix(vec3(0.11, 0.15, 0.22), vec3(0.22, 0.28, 0.35), shelf) * (0.25 + 0.75 * litChance);
          roomCol += monitor * warmLamp * 0.85 * pulse * litChance;
        } else if (tHit == tMax.y && dirIn.y > 0.0) {
          // Ceiling fluorescent panel
          float panel = smoothstep(0.25, 0.42, hit.x) * smoothstep(0.75, 0.58, hit.x);
          roomCol = mix(vec3(0.14, 0.18, 0.24), warmLamp * 1.65, panel * litChance);
        } else if (tHit == tMax.y && dirIn.y <= 0.0) {
          // Tiled floor
          float tile = 0.8 + 0.2 * mod(floor(hit.x * 4.0) + floor(hit.z * -4.0), 2.0);
          roomCol = vec3(0.08, 0.11, 0.15) * tile * (0.35 + 0.65 * litChance);
        } else {
          // Side walls with vertical ribbing
          float rib = 0.82 + 0.18 * sin(hit.z * 18.0);
          roomCol = vec3(0.13, 0.17, 0.23) * rib * (0.3 + 0.7 * litChance);
        }

        // Exterior subtle blinds across upper 22% of glass pane
        float blinds = smoothstep(0.78, 0.81, f.y) * (0.5 + 0.5 * step(0.5, fract(f.y * 28.0)));
        roomCol = mix(roomCol, vec3(0.08, 0.11, 0.16), blinds * 0.35);

        vec3 glass = mix(roomCol, skyRefl, clamp(0.18 + fresnel * 0.72, 0.0, 0.88)) + sunGlint * 0.75;
        gl_FragColor = vec4(glass, 1.0);
      }
    `,
  });
}
