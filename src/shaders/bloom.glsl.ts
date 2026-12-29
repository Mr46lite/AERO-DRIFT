/**
 * Dual-Kawase bright-pass threshold + multi-mip downsample/upsample emissive bloom.
 */
export const BLOOM_BRIGHT_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uTex;
  uniform sampler2D uDepthTex;
  uniform float uThreshold;
  uniform float uKnee;
  uniform float uLdrMode;
  uniform float uNear;
  uniform float uFar;
  uniform float uSkyCutoff;
  varying vec2 vUv;

  float linearizeDepth(float d, float nearP, float farP) {
    float z = d * 2.0 - 1.0;
    return (2.0 * nearP * farP) / max(farP + nearP - z * (farP - nearP), 0.0001);
  }

  void main() {
    vec3 col = min(texture2D(uTex, vUv).rgb, vec3(12.0));
    float lum = max(col.r, max(col.g, col.b));
    float knee = max(uKnee, 0.001);
    float soft = clamp((lum - uThreshold + knee) / (2.0 * knee), 0.0, 1.0);
    float contrib = max(lum - uThreshold, 0.0) + soft * soft * knee;

    if (uLdrMode > 0.5) {
      float rawDepth = texture2D(uDepthTex, vUv).r;
      float linDepth = linearizeDepth(rawDepth, uNear, uFar);
      float skyMask = 1.0 - smoothstep(uFar * 0.72, uFar * 0.92, linDepth);
      if (rawDepth >= uSkyCutoff) {
        skyMask = 0.0;
      }
      contrib *= skyMask;
    }

    gl_FragColor = vec4(col * (contrib / max(lum, 0.001)), 1.0);
  }
`;

export const KAWASE_DOWN_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uTex;
  uniform vec2 uHalfPixel;
  varying vec2 vUv;

  void main() {
    vec3 sum = texture2D(uTex, vUv).rgb * 4.0;
    sum += texture2D(uTex, vUv - uHalfPixel).rgb;
    sum += texture2D(uTex, vUv + uHalfPixel).rgb;
    sum += texture2D(uTex, vUv + vec2(uHalfPixel.x, -uHalfPixel.y)).rgb;
    sum += texture2D(uTex, vUv - vec2(uHalfPixel.x, -uHalfPixel.y)).rgb;
    gl_FragColor = vec4(sum * 0.125, 1.0);
  }
`;

export const KAWASE_UP_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uTex;
  uniform vec2 uHalfPixel;
  varying vec2 vUv;

  void main() {
    vec3 sum = texture2D(uTex, vUv + vec2(-uHalfPixel.x * 2.0, 0.0)).rgb;
    sum += texture2D(uTex, vUv + vec2(-uHalfPixel.x, uHalfPixel.y)).rgb * 2.0;
    sum += texture2D(uTex, vUv + vec2(0.0, uHalfPixel.y * 2.0)).rgb;
    sum += texture2D(uTex, vUv + vec2(uHalfPixel.x, uHalfPixel.y)).rgb * 2.0;
    sum += texture2D(uTex, vUv + vec2(uHalfPixel.x * 2.0, 0.0)).rgb;
    sum += texture2D(uTex, vUv + vec2(uHalfPixel.x, -uHalfPixel.y)).rgb * 2.0;
    sum += texture2D(uTex, vUv + vec2(0.0, -uHalfPixel.y * 2.0)).rgb;
    sum += texture2D(uTex, vUv + vec2(-uHalfPixel.x, -uHalfPixel.y)).rgb * 2.0;
    gl_FragColor = vec4(sum / 12.0, 1.0);
  }
`;
