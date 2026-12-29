/**
 * Quarter-resolution screen-space crepuscular rays (god rays) derived directly
 * from the shared HDR color + DepthTexture (zero extra occlusion scene render!).
 */
export const GOD_RAYS_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uSceneTex;
  uniform sampler2D uDepthTex;
  uniform vec2 uSunScreenPos;
  uniform float uSunVisibility;
  uniform int uTaps;
  varying vec2 vUv;

  void main() {
    if (uSunVisibility <= 0.01) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec2 delta = (vUv - uSunScreenPos) * (0.92 / max(float(uTaps), 1.0));
    vec2 uv = vUv;
    float decay = 1.0;
    vec3 accum = vec3(0.0);

    for (int i = 0; i < 48; i++) {
      if (i >= uTaps) break;
      uv -= delta;
      if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) continue;
      float d = texture2D(uDepthTex, uv).r;
      // Only sky pixels beyond far plane contribute light shafts
      float skyMask = smoothstep(0.9982, 0.9997, d);
      if (skyMask > 0.01) {
        vec3 s = min(texture2D(uSceneTex, uv).rgb, vec3(6.0));
        float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
        accum += s * skyMask * smoothstep(0.55, 2.2, lum) * decay;
      }
      decay *= 0.94;
    }

    vec3 rays = accum / max(float(uTaps), 1.0) * 1.45 * uSunVisibility;
    gl_FragColor = vec4(rays, 1.0);
  }
`;
