/**
 * FXAA 3.11-inspired perceptual luma edge anti-aliasing pass.
 * Runs right after ACES tone mapping + sRGB conversion to eliminate jagged
 * silhouettes and truss shimmering when WebGL2 DepthTexture precludes FBO MSAA.
 */
export const FXAA_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uTex;
  uniform vec2 uInvRes;
  uniform float uEnabled;
  varying vec2 vUv;

  // Rec.709 perceptual luma for sRGB input from compositeTarget (NoColorSpace)
  float luma(vec3 rgb) {
    return dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  }

  void main() {
    vec3 rgbM = texture2D(uTex, vUv).rgb;
    if (uEnabled < 0.5) {
      gl_FragColor = vec4(rgbM, 1.0);
      return;
    }

    vec3 rgbNW = texture2D(uTex, vUv + vec2(-1.0, -1.0) * uInvRes).rgb;
    vec3 rgbNE = texture2D(uTex, vUv + vec2( 1.0, -1.0) * uInvRes).rgb;
    vec3 rgbSW = texture2D(uTex, vUv + vec2(-1.0,  1.0) * uInvRes).rgb;
    vec3 rgbSE = texture2D(uTex, vUv + vec2( 1.0,  1.0) * uInvRes).rgb;

    float lumaM  = luma(rgbM);
    float lumaNW = luma(rgbNW);
    float lumaNE = luma(rgbNE);
    float lumaSW = luma(rgbSW);
    float lumaSE = luma(rgbSE);

    float lumaMin = min(lumaM, min(min(lumaNW, lumaNE), min(lumaSW, lumaSE)));
    float lumaMax = max(lumaM, max(max(lumaNW, lumaNE), max(lumaSW, lumaSE)));
    float lumaRange = lumaMax - lumaMin;

    // Early exit on flat areas
    if (lumaRange < max(0.0312, lumaMax * 0.125)) {
      gl_FragColor = vec4(rgbM, 1.0);
      return;
    }

    vec2 dir;
    dir.x = -((lumaNW + lumaNE) - (lumaSW + lumaSE));
    dir.y =  ((lumaNW + lumaSW) - (lumaNE + lumaSE));

    float dirReduce = max((lumaNW + lumaNE + lumaSW + lumaSE) * 0.25 * 0.125, 0.0078125);
    float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
    dir = clamp(dir * rcpDirMin, vec2(-8.0), vec2(8.0)) * uInvRes;

    vec3 rgbA = 0.5 * (
      texture2D(uTex, vUv + dir * (1.0 / 3.0 - 0.5)).rgb +
      texture2D(uTex, vUv + dir * (2.0 / 3.0 - 0.5)).rgb
    );
    vec3 rgbB = rgbA * 0.5 + 0.25 * (
      texture2D(uTex, vUv + dir * -0.5).rgb +
      texture2D(uTex, vUv + dir *  0.5).rgb
    );

    float lumaB = luma(rgbB);
    vec3 outCol = (lumaB < lumaMin || lumaB > lumaMax) ? rgbA : rgbB;
    gl_FragColor = vec4(outCol, 1.0);
  }
`;
