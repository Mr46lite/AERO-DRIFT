/**
 * Final HDR Composite pass:
 * - Combines scene * SSAO + Emissive Bloom + Crepuscular God Rays
 * - Speed-driven radial motion blur centered on forward vanishing point
 * - Cinematic vignette + ACES Filmic tone mapping + linear->sRGB encoding
 */
export const COMPOSITE_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uSceneTex;
  uniform sampler2D uDepthTex;
  uniform sampler2D uAoTex;
  uniform sampler2D uBloomTex;
  uniform sampler2D uGodRaysTex;
  uniform float uUseSsao;
  uniform float uUseBloom;
  uniform float uUseGodRays;
  uniform float uUseMotionBlur;
  uniform int uBlurTaps;
  uniform float uBlurAmount;
  uniform float uUseAces;
  uniform float uExposure;
  uniform float uBloomIntensity;
  uniform float uBloomPulse;
  uniform float uTime;
  uniform float uHeatShimmerStrength;
  uniform vec2 uExhaustScreenPos;
  uniform float uChromaAmount;

  varying vec2 vUv;

  vec3 acesFilm(vec3 x) {
    float a = 2.51;
    float b = 0.03;
    float c = 2.43;
    float d = 0.59;
    float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  // Exact piecewise IEC 61966-2-1 linear -> sRGB transfer (manual sRGB encode, no Three.js colorspace chunk)
  vec3 linearToSrgb(vec3 c) {
    vec3 clamped = clamp(c, 0.0, 1.0);
    vec3 lo = clamped * 12.92;
    vec3 hi = 1.055 * pow(max(clamped, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055;
    return mix(lo, hi, step(vec3(0.0031308), clamped));
  }

  void main() {
    vec2 sampleUv = vUv;

    // Subtle localized exhaust heat shimmer behind the nozzle (strictly guarded in GameEngine)
    if (uHeatShimmerStrength > 0.0001) {
      vec2 toEx = vUv - uExhaustScreenPos;
      float exDistSq = dot(toEx, toEx);
      float heatMask = exp(-exDistSq * 52.0);
      float waveX = sin(vUv.y * 92.0 - uTime * 28.0) * 0.0022;
      float waveY = cos(vUv.x * 78.0 + uTime * 22.0) * 0.0018;
      sampleUv = clamp(vUv + vec2(waveX, waveY) * heatMask * uHeatShimmerStrength, 0.001, 0.999);
    }

    vec3 col = texture2D(uSceneTex, sampleUv).rgb;

    // Radial chromatic pulse (max 0.004 UV offset, gated off on Low / reduced-motion)
    if (uChromaAmount > 0.0001) {
      vec2 radial = sampleUv - vec2(0.5);
      float edgeW = smoothstep(0.1, 0.68, length(radial));
      vec2 offset = normalize(radial + vec2(1e-5)) * min(uChromaAmount, 0.004) * edgeW;
      float rCh = texture2D(uSceneTex, clamp(sampleUv + offset, 0.001, 0.999)).r;
      float bCh = texture2D(uSceneTex, clamp(sampleUv - offset, 0.001, 0.999)).b;
      col.r = rCh;
      col.b = bCh;
    }

    // Velocity-scaled radial motion blur (avoids blurring the player's own fuselage center)
    if (uUseMotionBlur > 0.5 && uBlurAmount > 0.002) {
      vec2 toEdge = sampleUv - vec2(0.5, 0.5);
      float edgeWeight = smoothstep(0.14, 0.65, length(toEdge));
      vec2 stepUv = toEdge * (uBlurAmount * edgeWeight * 0.065) / max(float(uBlurTaps), 1.0);
      vec3 acc = col;
      float total = 1.0;
      for (int i = 1; i <= 10; i++) {
        if (i > uBlurTaps) break;
        vec2 suv = clamp(sampleUv - stepUv * float(i), 0.001, 0.999);
        acc += texture2D(uSceneTex, suv).rgb;
        total += 1.0;
      }
      col = acc / total;
    }

    if (uUseSsao > 0.5) {
      float ao = texture2D(uAoTex, sampleUv).r;
      col *= ao;
    }

    if (uUseBloom > 0.5) {
      col += texture2D(uBloomTex, sampleUv).rgb * (uBloomIntensity + uBloomPulse);
    }

    if (uUseGodRays > 0.5) {
      col += texture2D(uGodRaysTex, sampleUv).rgb * 0.55;
    }

    col *= uExposure;

    // Subtle cockpit vignette
    float vig = 1.0 - smoothstep(0.45, 0.98, length(vUv - vec2(0.5)) * 1.18) * 0.28;
    col *= vig;

    if (uUseAces > 0.5) {
      col = acesFilm(col);
    } else {
      col = clamp(col, 0.0, 1.0);
    }

    gl_FragColor = vec4(linearToSrgb(col), 1.0);
  }
`;
