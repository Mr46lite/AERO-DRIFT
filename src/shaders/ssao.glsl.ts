export const FULLSCREEN_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/**
 * Half-resolution depth-derivative SSAO shader (zero extra G-buffer pass!).
 */
export const SSAO_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uDepthTex;
  uniform vec2 uTexelSize;
  uniform float uNear;
  uniform float uFar;
  uniform int uTaps;
  uniform float uRadius;

  varying vec2 vUv;

  float linearizeDepth(float d) {
    float z = d * 2.0 - 1.0;
    return (2.0 * uNear * uFar) / max(uFar + uNear - z * (uFar - uNear), 0.0001);
  }

  float ign(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  }

  void main() {
    float centerD = texture2D(uDepthTex, vUv).r;
    if (centerD >= 0.9994) {
      gl_FragColor = vec4(1.0);
      return;
    }
    float linC = linearizeDepth(centerD);
    // Fade AO smoothly into horizon fog
    float distFade = 1.0 - smoothstep(250.0, 1600.0, linC);
    if (distFade <= 0.01) {
      gl_FragColor = vec4(1.0);
      return;
    }

    float angle0 = ign(gl_FragCoord.xy) * 6.2831853;
    float occ = 0.0;
    float radPx = clamp(uRadius * 280.0 / max(linC, 12.0), 2.5, 22.0);
    int count = uTaps;

    for (int i = 0; i < 12; i++) {
      if (i >= count) break;
      float fi = (float(i) + 0.5) / float(count);
      float ang = angle0 + fi * 12.56637;
      vec2 dir = vec2(cos(ang), sin(ang));
      vec2 suv = clamp(vUv + dir * uTexelSize * (radPx * (0.28 + fi * 0.72)), 0.001, 0.999);
      float linS = linearizeDepth(texture2D(uDepthTex, suv).r);
      float diff = linC - linS;
      float rangeCheck = smoothstep(0.0, 1.0, uRadius / max(abs(diff), 0.001));
      occ += step(0.18, diff) * step(diff, 22.0) * rangeCheck;
    }

    float ao = 1.0 - clamp((occ / max(float(count), 1.0)) * 0.92 * distFade, 0.0, 0.62);
    gl_FragColor = vec4(ao, ao, ao, 1.0);
  }
`;

export const SSAO_BLUR_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uAoTex;
  uniform sampler2D uDepthTex;
  uniform vec2 uTexelSize;
  uniform float uNear;
  uniform float uFar;
  varying vec2 vUv;

  float linearizeDepth(float d) {
    float z = d * 2.0 - 1.0;
    return (2.0 * uNear * uFar) / max(uFar + uNear - z * (uFar - uNear), 0.0001);
  }

  void main() {
    float centerD = linearizeDepth(texture2D(uDepthTex, vUv).r);
    float sum = 0.0;
    float wSum = 0.0;
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 uv = clamp(vUv + vec2(float(x), float(y)) * uTexelSize * 1.5, 0.001, 0.999);
        float d = linearizeDepth(texture2D(uDepthTex, uv).r);
        float w = exp(-abs(d - centerD) * 0.15);
        sum += texture2D(uAoTex, uv).r * w;
        wSum += w;
      }
    }
    float res = sum / max(wSum, 0.001);
    gl_FragColor = vec4(res, res, res, 1.0);
  }
`;
