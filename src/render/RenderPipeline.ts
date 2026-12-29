import * as THREE from 'three';
import type { GraphicsSettings } from '../config/graphicsPresets';
import type { GpuCapabilities } from '../core/gpuCaps';
import { clamp } from '../core/SeededRandom';
import { SCRATCH } from '../physics/scratch';
import {
  BLOOM_BRIGHT_FRAGMENT_SHADER,
  KAWASE_DOWN_FRAGMENT_SHADER,
  KAWASE_UP_FRAGMENT_SHADER,
} from '../shaders/bloom.glsl';
import { COMPOSITE_FRAGMENT_SHADER } from '../shaders/composite.glsl';
import { FXAA_FRAGMENT_SHADER } from '../shaders/fxaa.glsl';
import { GOD_RAYS_FRAGMENT_SHADER } from '../shaders/godRays.glsl';
import {
  FULLSCREEN_VERTEX_SHADER,
  SSAO_BLUR_FRAGMENT_SHADER,
  SSAO_FRAGMENT_SHADER,
} from '../shaders/ssao.glsl';

const MAX_BLOOM_MIPS = 5;

export type BloomMode = 'HDR' | 'LDR-Safe';

export interface PostFxPulses {
  timeSec: number;
  heatShimmerStrength: number;
  exhaustScreenX: number;
  exhaustScreenY: number;
  chromaAmount: number;
  bloomPulse: number;
}

export interface BloomConfig {
  mode: BloomMode;
  threshold: number;
  knee: number;
  intensity: number;
  skyCutoff: number;
  ldrMode: boolean;
}

/**
 * Adapts emissive bloom thresholds & depth sky-masking based on render target precision.
 * UnsignedByteType targets cannot store >1.0 HDR radiance, so LDR-Safe lowers the bright
 * threshold and masks distant sky pixels using linearized depth.
 */
export function resolveBloomConfig(renderTargetType: THREE.TextureDataType): BloomConfig {
  if (renderTargetType === THREE.UnsignedByteType) {
    return {
      mode: 'LDR-Safe',
      threshold: 0.82,
      knee: 0.16,
      intensity: 0.24,
      skyCutoff: 0.995,
      ldrMode: true,
    };
  }
  return {
    mode: 'HDR',
    threshold: 1.48,
    knee: 0.25,
    intensity: 0.34,
    skyCutoff: 1.0,
    ldrMode: false,
  };
}

/**
 * Multi-pass HDR WebGL2 Post-Processing Pipeline (zero runtime allocations):
 * 1. Main HDR scene target + shared DepthTexture (no FBO MSAA conflict)
 * 2. Half-res depth-derivative SSAO + bilateral blur
 * 3. Quarter-res sky-masked radial crepuscular God Rays
 * 4. 5-mip Dual-Kawase Emissive Bloom (HDR or linearized-depth LDR-Safe)
 * 5. Composite: SSAO + Bloom + God Rays + Velocity Motion Blur + ACES Filmic + IEC sRGB
 * 6. FXAA 3.11 Rec.709 perceptual-luma edge anti-aliasing pass -> Screen
 */
export class RenderPipeline {
  readonly bloomConfig: BloomConfig;
  readonly bloomMode: BloomMode;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quadGeo = new THREE.PlaneGeometry(2, 2);
  private readonly quadMesh: THREE.Mesh;

  private readonly sceneTarget: THREE.WebGLRenderTarget;
  private readonly depthTexture: THREE.DepthTexture;
  private readonly ssaoRawTarget: THREE.WebGLRenderTarget;
  private readonly ssaoBlurTarget: THREE.WebGLRenderTarget;
  private readonly godRaysTarget: THREE.WebGLRenderTarget;
  private readonly bloomMips: THREE.WebGLRenderTarget[] = [];
  private readonly compositeTarget: THREE.WebGLRenderTarget;

  readonly ssaoMat: THREE.ShaderMaterial;
  readonly ssaoBlurMat: THREE.ShaderMaterial;
  readonly godRaysMat: THREE.ShaderMaterial;
  readonly bloomBrightMat: THREE.ShaderMaterial;
  readonly kawaseDownMat: THREE.ShaderMaterial;
  readonly kawaseUpMat: THREE.ShaderMaterial;
  readonly compositeMat: THREE.ShaderMaterial;
  readonly fxaaMat: THREE.ShaderMaterial;

  private width = 1280;
  private height = 720;

  constructor(width: number, height: number, caps: GpuCapabilities) {
    this.width = Math.max(16, width);
    this.height = Math.max(16, height);

    const hdrType = caps.renderTargetType;
    this.bloomConfig = resolveBloomConfig(hdrType);
    this.bloomMode = this.bloomConfig.mode;

    this.depthTexture = new THREE.DepthTexture(this.width, this.height);
    this.depthTexture.format = THREE.DepthFormat;
    this.depthTexture.type = THREE.UnsignedIntType;

    this.sceneTarget = new THREE.WebGLRenderTarget(this.width, this.height, {
      type: hdrType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false,
      depthTexture: this.depthTexture,
    });

    this.ssaoRawTarget = new THREE.WebGLRenderTarget(
      Math.max(8, Math.floor(this.width * 0.5)),
      Math.max(8, Math.floor(this.height * 0.5)),
      { type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false },
    );
    this.ssaoBlurTarget = new THREE.WebGLRenderTarget(
      Math.max(8, Math.floor(this.width * 0.5)),
      Math.max(8, Math.floor(this.height * 0.5)),
      { type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false },
    );

    this.godRaysTarget = new THREE.WebGLRenderTarget(
      Math.max(8, Math.floor(this.width * 0.25)),
      Math.max(8, Math.floor(this.height * 0.25)),
      { type: hdrType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false },
    );

    for (let i = 0; i < MAX_BLOOM_MIPS; i++) {
      const div = 1 << (i + 1);
      this.bloomMips.push(
        new THREE.WebGLRenderTarget(
          Math.max(4, Math.floor(this.width / div)),
          Math.max(4, Math.floor(this.height / div)),
          { type: hdrType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false },
        ),
      );
    }

    // Perceptual sRGB target feeding FXAA 3.11 (NoColorSpace prevents double sRGB transform)
    this.compositeTarget = new THREE.WebGLRenderTarget(this.width, this.height, {
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
    });
    this.compositeTarget.texture.colorSpace = THREE.NoColorSpace;

    this.ssaoMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: SSAO_FRAGMENT_SHADER,
      uniforms: {
        uDepthTex: { value: this.depthTexture },
        uTexelSize: { value: new THREE.Vector2(1 / this.ssaoRawTarget.width, 1 / this.ssaoRawTarget.height) },
        uNear: { value: 0.6 },
        uFar: { value: 18000 },
        uTaps: { value: 8 },
        uRadius: { value: 9.0 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.ssaoBlurMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: SSAO_BLUR_FRAGMENT_SHADER,
      uniforms: {
        uAoTex: { value: this.ssaoRawTarget.texture },
        uDepthTex: { value: this.depthTexture },
        uTexelSize: { value: new THREE.Vector2(1 / this.ssaoRawTarget.width, 1 / this.ssaoRawTarget.height) },
        uNear: { value: 0.6 },
        uFar: { value: 18000 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.godRaysMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: GOD_RAYS_FRAGMENT_SHADER,
      uniforms: {
        uSceneTex: { value: this.sceneTarget.texture },
        uDepthTex: { value: this.depthTexture },
        uSunScreenPos: { value: new THREE.Vector2(0.5, 0.5) },
        uSunVisibility: { value: 0.0 },
        uTaps: { value: 32 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.bloomBrightMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: BLOOM_BRIGHT_FRAGMENT_SHADER,
      uniforms: {
        uTex: { value: this.sceneTarget.texture },
        uDepthTex: { value: this.depthTexture },
        uThreshold: { value: this.bloomConfig.threshold },
        uKnee: { value: this.bloomConfig.knee },
        uLdrMode: { value: this.bloomConfig.ldrMode ? 1.0 : 0.0 },
        uNear: { value: 0.6 },
        uFar: { value: 18000 },
        uSkyCutoff: { value: this.bloomConfig.skyCutoff },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.kawaseDownMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: KAWASE_DOWN_FRAGMENT_SHADER,
      uniforms: {
        uTex: { value: this.sceneTarget.texture },
        uHalfPixel: { value: new THREE.Vector2(0.001, 0.001) },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.kawaseUpMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: KAWASE_UP_FRAGMENT_SHADER,
      uniforms: {
        uTex: { value: this.sceneTarget.texture },
        uHalfPixel: { value: new THREE.Vector2(0.001, 0.001) },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: COMPOSITE_FRAGMENT_SHADER,
      uniforms: {
        uSceneTex: { value: this.sceneTarget.texture },
        uDepthTex: { value: this.depthTexture },
        uAoTex: { value: this.ssaoBlurTarget.texture },
        uBloomTex: { value: this.bloomMips[0].texture },
        uGodRaysTex: { value: this.godRaysTarget.texture },
        uUseSsao: { value: 1.0 },
        uUseBloom: { value: 1.0 },
        uUseGodRays: { value: 1.0 },
        uUseMotionBlur: { value: 1.0 },
        uBlurTaps: { value: 6 },
        uBlurAmount: { value: 0.0 },
        uUseAces: { value: 1.0 },
        uExposure: { value: 1.02 },
        uBloomIntensity: { value: this.bloomConfig.intensity },
        uBloomPulse: { value: 0.0 },
        uTime: { value: 0.0 },
        uHeatShimmerStrength: { value: 0.0 },
        uExhaustScreenPos: { value: new THREE.Vector2(0.5, 0.45) },
        uChromaAmount: { value: 0.0 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.fxaaMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERTEX_SHADER,
      fragmentShader: FXAA_FRAGMENT_SHADER,
      uniforms: {
        uTex: { value: this.compositeTarget.texture },
        uInvRes: { value: new THREE.Vector2(1 / this.width, 1 / this.height) },
        uEnabled: { value: 1.0 },
      },
      depthTest: false,
      depthWrite: false,
    });

    this.quadMesh = new THREE.Mesh(this.quadGeo, this.compositeMat);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);
  }

  getAllMaterials(): THREE.ShaderMaterial[] {
    return [
      this.ssaoMat,
      this.ssaoBlurMat,
      this.godRaysMat,
      this.bloomBrightMat,
      this.kawaseDownMat,
      this.kawaseUpMat,
      this.compositeMat,
      this.fxaaMat,
    ];
  }

  /**
   * Pre-compiles one fullscreen pass shader at a time for smooth async LoadingOverlay ticks.
   */
  compilePassMaterial(renderer: THREE.WebGLRenderer, mat: THREE.ShaderMaterial): void {
    this.quadMesh.material = mat;
    renderer.compile(this.quadScene, this.quadCamera);
  }

  resize(width: number, height: number): void {
    const rw = Math.max(16, Math.floor(width));
    const rh = Math.max(16, Math.floor(height));
    if (rw === this.width && rh === this.height) return;
    this.width = rw;
    this.height = rh;

    this.sceneTarget.setSize(rw, rh);
    this.compositeTarget.setSize(rw, rh);
    this.fxaaMat.uniforms.uInvRes.value.set(1 / rw, 1 / rh);

    const hw = Math.max(8, Math.floor(rw * 0.5));
    const hh = Math.max(8, Math.floor(rh * 0.5));
    this.ssaoRawTarget.setSize(hw, hh);
    this.ssaoBlurTarget.setSize(hw, hh);
    this.ssaoMat.uniforms.uTexelSize.value.set(1 / hw, 1 / hh);
    this.ssaoBlurMat.uniforms.uTexelSize.value.set(1 / hw, 1 / hh);

    this.godRaysTarget.setSize(Math.max(8, Math.floor(rw * 0.25)), Math.max(8, Math.floor(rh * 0.25)));

    for (let i = 0; i < MAX_BLOOM_MIPS; i++) {
      const div = 1 << (i + 1);
      this.bloomMips[i].setSize(Math.max(4, Math.floor(rw / div)), Math.max(4, Math.floor(rh / div)));
    }
  }

  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    settings: GraphicsSettings,
    sunDir: THREE.Vector3,
    speedMs: number,
    boosting: boolean,
    pulses?: PostFxPulses,
  ): void {
    const prevToneMapping = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;

    // 1. Render main HDR scene + DepthTexture
    renderer.setRenderTarget(this.sceneTarget);
    renderer.clear();
    renderer.render(scene, camera);

    // 2. Half-res SSAO + Bilateral Blur
    if (settings.ssao) {
      this.ssaoMat.uniforms.uNear.value = camera.near;
      this.ssaoMat.uniforms.uFar.value = camera.far;
      this.ssaoMat.uniforms.uTaps.value = settings.ssaoTaps;
      this.quadMesh.material = this.ssaoMat;
      renderer.setRenderTarget(this.ssaoRawTarget);
      renderer.render(this.quadScene, this.quadCamera);

      this.ssaoBlurMat.uniforms.uNear.value = camera.near;
      this.ssaoBlurMat.uniforms.uFar.value = camera.far;
      this.quadMesh.material = this.ssaoBlurMat;
      renderer.setRenderTarget(this.ssaoBlurTarget);
      renderer.render(this.quadScene, this.quadCamera);
    }

    // 3. Quarter-res Crepuscular God Rays
    if (settings.godRays) {
      const camFwd = SCRATCH.v0.set(0, 0, -1).applyQuaternion(camera.quaternion);
      const sunDot = camFwd.dot(sunDir);
      const sunPosWorld = SCRATCH.v1.copy(camera.position).addScaledVector(sunDir, 4000);
      sunPosWorld.project(camera);
      const sunU = sunPosWorld.x * 0.5 + 0.5;
      const sunV = sunPosWorld.y * 0.5 + 0.5;
      const vis = sunDot > 0.05 ? clamp((sunDot - 0.05) * 1.4, 0, 1) : 0;

      this.godRaysMat.uniforms.uSunScreenPos.value.set(sunU, sunV);
      this.godRaysMat.uniforms.uSunVisibility.value = vis;
      this.godRaysMat.uniforms.uTaps.value = settings.godRayTaps;
      this.quadMesh.material = this.godRaysMat;
      renderer.setRenderTarget(this.godRaysTarget);
      renderer.render(this.quadScene, this.quadCamera);
    }

    // 4. Dual-Kawase Emissive Bloom pyramid (HDR or linearized-depth LDR-Safe)
    if (settings.bloom) {
      const mipCount = clamp(settings.bloomMips, 2, MAX_BLOOM_MIPS);
      this.bloomBrightMat.uniforms.uTex.value = this.sceneTarget.texture;
      this.bloomBrightMat.uniforms.uNear.value = camera.near;
      this.bloomBrightMat.uniforms.uFar.value = camera.far;
      this.quadMesh.material = this.bloomBrightMat;
      renderer.setRenderTarget(this.bloomMips[0]);
      renderer.render(this.quadScene, this.quadCamera);

      for (let i = 1; i < mipCount; i++) {
        const src = this.bloomMips[i - 1];
        const dst = this.bloomMips[i];
        this.kawaseDownMat.uniforms.uTex.value = src.texture;
        this.kawaseDownMat.uniforms.uHalfPixel.value.set(0.5 / src.width, 0.5 / src.height);
        this.quadMesh.material = this.kawaseDownMat;
        renderer.setRenderTarget(dst);
        renderer.render(this.quadScene, this.quadCamera);
      }

      for (let i = mipCount - 1; i > 0; i--) {
        const src = this.bloomMips[i];
        const dst = this.bloomMips[i - 1];
        this.kawaseUpMat.uniforms.uTex.value = src.texture;
        this.kawaseUpMat.uniforms.uHalfPixel.value.set(0.5 / src.width, 0.5 / src.height);
        this.quadMesh.material = this.kawaseUpMat;
        renderer.setRenderTarget(dst);
        renderer.render(this.quadScene, this.quadCamera);
      }
    }

    // 5. Composite + Velocity Motion Blur + ACES Filmic -> compositeTarget (perceptual sRGB)
    const speedBlur = clamp((speedMs - 190) / 290, 0, 1) * (boosting ? 1.25 : 0.72);
    this.compositeMat.uniforms.uUseSsao.value = settings.ssao ? 1.0 : 0.0;
    this.compositeMat.uniforms.uUseBloom.value = settings.bloom ? 1.0 : 0.0;
    this.compositeMat.uniforms.uUseGodRays.value = settings.godRays ? 1.0 : 0.0;
    this.compositeMat.uniforms.uUseMotionBlur.value = settings.motionBlur ? 1.0 : 0.0;
    this.compositeMat.uniforms.uBlurTaps.value = settings.motionBlurTaps;
    this.compositeMat.uniforms.uBlurAmount.value = speedBlur;
    this.compositeMat.uniforms.uUseAces.value = settings.acesGrading ? 1.0 : 0.0;
    this.compositeMat.uniforms.uTime.value = pulses?.timeSec ?? 0;
    this.compositeMat.uniforms.uHeatShimmerStrength.value = pulses?.heatShimmerStrength ?? 0;
    this.compositeMat.uniforms.uExhaustScreenPos.value.set(
      pulses?.exhaustScreenX ?? 0.5,
      pulses?.exhaustScreenY ?? 0.45,
    );
    this.compositeMat.uniforms.uChromaAmount.value = clamp(pulses?.chromaAmount ?? 0, 0, 0.004);
    this.compositeMat.uniforms.uBloomPulse.value = pulses?.bloomPulse ?? 0;

    this.quadMesh.material = this.compositeMat;
    if (settings.fxaa) {
      renderer.setRenderTarget(this.compositeTarget);
      renderer.render(this.quadScene, this.quadCamera);

      // 6. FXAA 3.11 edge AA pass -> screen
      this.fxaaMat.uniforms.uEnabled.value = 1.0;
      this.quadMesh.material = this.fxaaMat;
      renderer.setRenderTarget(null);
      renderer.render(this.quadScene, this.quadCamera);
    } else {
      renderer.setRenderTarget(null);
      renderer.render(this.quadScene, this.quadCamera);
    }

    renderer.toneMapping = prevToneMapping;
  }

  dispose(): void {
    this.quadGeo.dispose();
    this.getAllMaterials().forEach((m) => m.dispose());
    this.sceneTarget.dispose();
    this.depthTexture.dispose();
    this.ssaoRawTarget.dispose();
    this.ssaoBlurTarget.dispose();
    this.godRaysTarget.dispose();
    this.bloomMips.forEach((m) => m.dispose());
    this.compositeTarget.dispose();
  }
}
