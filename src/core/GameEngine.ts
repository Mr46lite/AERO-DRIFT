import * as THREE from 'three';
import { FLIGHT_CONFIG } from '../config/flightConfig';
import { clonePreset, type GraphicsPresetId, type GraphicsSettings } from '../config/graphicsPresets';
import { WORLD_CONFIG } from '../config/worldConfig';
import { createProceduralJetRig, type JetRig } from '../assets/JetModelProvider';
import { createProceduralTextureLibrary, type ProceduralTextureLibrary } from '../assets/ProceduralTextures';
import { AIJetController, type TargetScenarioId } from '../gameplay/AIJetController';
import { MissileSystem } from '../gameplay/MissileSystem';
import { buildRaceCheckpoints, RaceManager } from '../gameplay/RaceManager';
import { SwarmLockSystem } from '../gameplay/SwarmLockSystem';
import { ChaseCamera } from '../physics/ChaseCamera';
import { CollisionSystem } from '../physics/CollisionSystem';
import { FlightPhysics } from '../physics/FlightPhysics';
import { SCRATCH } from '../physics/scratch';
import { JetVfxRig } from '../render/JetVfxRig';
import { OcclusionCuller } from '../render/OcclusionCuller';
import { ParticleSystem } from '../render/ParticleSystem';
import { PlanarReflectionPass } from '../render/PlanarReflectionPass';
import { RenderPipeline } from '../render/RenderPipeline';
import { SkyIBLManager } from '../render/SkyIBLManager';
import { createSkyDome } from '../shaders/skyAtmosphere.glsl';
import { createOceanMaterial } from '../shaders/waterPlanar.glsl';
import type { CursorReticleDomHandles } from '../ui/CursorReticle';
import type { BooleanSettingKey } from '../ui/GraphicsPanel';
import { generateErodedTerrain, type TerrainGenerationResult } from '../world/erosionCore';
import { GeometryClipmaps } from '../world/GeometryClipmaps';
import { buildInstancedWorld, type InstancedWorldResult } from '../world/InstancedWorld';
import { TerrainSampler } from '../world/TerrainSampler';
import type { TerrainWorkerMessage, TerrainWorkerRequest } from '../world/terrainWorker';
import { buildWfcStructures, type BuiltStructures, type CullableBatch } from '../world/wfc/StructureBuilder';
import { AudioEngine } from './AudioEngine';
import { probeGpuCapabilities, selectInitialPreset, type GpuCapabilities } from './gpuCaps';
import { InputManager } from './InputManager';
import { hideSystemBars, setKeepAwake, triggerHaptic } from './nativeBridge';
import { clamp, lerp } from './SeededRandom';
import { TelemetryBridge, type ProjectedTargetHud, type TelemetrySnapshot } from './TelemetryBridge';
import type { SteeringRampCurve } from '../config/mobileConfig';

export interface EngineCallbacks {
  onLoadingProgress: (progress: number, label: string, done: boolean) => void;
  onContextLost: (lost: boolean) => void;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/**
 * Full AERO//DRIFT GameEngine:
 * - Zero-allocation fixed 120 Hz quaternion physics + accumulator interpolation
 * - Hydraulic erosion Worker + Geometry Clipmaps + analytic runway flatten
 * - WFC Outposts & Gate Arches + Interior Mapping + draw-call batching
 * - Spatially chunked InstancedMesh props + Frustum & Horizon Occlusion Culling
 * - Rayleigh sky + PMREM IBL + y=0 half-res Planar Reflections
 * - Shock Diamonds, Prandtl-Glauert Vapour Cone, Wingtip Vortices, Pooled Particles
 * - HDR multi-pass PostPipeline: SSAO, God Rays, Dual-Kawase Bloom, Motion Blur, ACES, FXAA 3.11
 * - Async stepped shader compilation during LoadingOverlay + mobile/low-GPU auto-tiering
 */
export class GameEngine {
  private readonly host: HTMLElement;
  private readonly callbacks: EngineCallbacks;
  readonly telemetry = new TelemetryBridge();
  readonly input = new InputManager();
  readonly audio = new AudioEngine();

  private renderer!: THREE.WebGLRenderer;
  private caps!: GpuCapabilities;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private sunLight!: THREE.DirectionalLight;
  private readonly sunDir = new THREE.Vector3(...WORLD_CONFIG.sunDirection).normalize();

  private textures!: ProceduralTextureLibrary;
  private iblManager!: SkyIBLManager;
  private skyDome!: { mesh: THREE.Mesh; material: THREE.ShaderMaterial; dispose(): void };
  private planarRefl!: PlanarReflectionPass;
  private oceanMesh!: THREE.Mesh;
  private oceanMat!: THREE.ShaderMaterial;
  private pipeline!: RenderPipeline;

  private sampler: TerrainSampler | null = null;
  private clipmaps: GeometryClipmaps | null = null;
  private structures: BuiltStructures | null = null;
  private instancedWorld: InstancedWorldResult | null = null;

  private playerRig!: JetRig;
  private jetVfx!: JetVfxRig;
  private particles!: ParticleSystem;
  private aiRigs: JetRig[] = [];
  private missileMeshes: THREE.Mesh[] = [];

  private readonly culler = new OcclusionCuller();
  private readonly cullables: CullableBatch[] = [];
  private readonly reflectionHidden: THREE.Object3D[] = [];

  private readonly physics = new FlightPhysics();
  private readonly chaseCam = new ChaseCamera();
  private readonly collision = new CollisionSystem();
  private readonly swarm = new SwarmLockSystem();
  private readonly missiles = new MissileSystem();
  private ai!: AIJetController;
  private race!: RaceManager;

  private settings!: GraphicsSettings;
  private rafId: number | null = null;
  private lastTimeMs = 0;
  private accumulator = 0;
  private elapsedSec = 0;
  private exhaustEmitTimer = 0;
  private fpsSmoothed = 60;
  private frameMsSmoothed = 16.6;
  private disposed = false;
  private ready = false;
  private appInactive = false;
  private contextLost = false;
  private hapticsEnabled = true;
  private lastWakeState: boolean | null = null;
  private audioUnlockListenersBound = false;
  private hitFeedbackTimer = 0;
  private checkpointFlashTimer = 0;
  private prevSwarmCanShow = false;
  private prevBoosting = false;
  private sonicBoomPulse = 0;
  private gatePassPulse = 0;
  private chromaPulse = 0;
  private bloomPulse = 0;
  private flybyCooldown = 0;
  private reducedMotion = false;
  private reducedMotionQuery: MediaQueryList | null = null;
  private worker: Worker | null = null;
  private reticleHandles: CursorReticleDomHandles | null = null;
  private readonly fxPulses = {
    timeSec: 0,
    heatShimmerStrength: 0,
    exhaustScreenX: 0.5,
    exhaustScreenY: 0.45,
    chromaAmount: 0,
    bloomPulse: 0,
  };

  private readonly targetHudPool: ProjectedTargetHud[] = [];
  private readonly sharedGeos: THREE.BufferGeometry[] = [];
  private readonly sharedMats: THREE.Material[] = [];

  private readonly snapshot: TelemetrySnapshot;

  constructor(host: HTMLElement, callbacks: EngineCallbacks) {
    this.host = host;
    this.callbacks = callbacks;
    this.settings = clonePreset('high');

    this.snapshot = {
      speedMs: 0,
      knots: 0,
      mach: 0,
      altitudeM: 0,
      headingDeg: 0,
      pitchDeg: 0,
      rollDeg: 0,
      throttle: 0.56,
      boostEnergy: 1,
      boosting: false,
      braking: false,
      gLoad: 1,
      phase: 'countdown',
      countdown: 3,
      lap: 1,
      totalLaps: WORLD_CONFIG.totalLaps,
      nextCheckpoint: 0,
      totalCheckpoints: 10,
      checkpointDistM: 0,
      checkpointBearingDeg: 0,
      raceElapsedMs: 0,
      lapElapsedMs: 0,
      lastLapMs: null,
      lastSplitDeltaMs: null,
      bestLapMs: null,
      bestRaceMs: null,
      lapTimesMs: [],
      wrongWay: false,
      swarmState: 'NO_TARGET',
      swarmCanShowButton: false,
      swarmArmed: false,
      swarmCanFire: false,
      swarmCandidateCount: 0,
      swarmCooldown: 0,
      activeMissiles: 0,
      hitsScored: 0,
      scenario: 'race',
      targets: [],
      isDesktopPointer: this.input.isDesktopPointer,
      cursorEnabled: this.input.cursorEnabled,
      invertY: this.input.invertY,
      fps: 60,
      frameMs: 16.6,
      drawCalls: 0,
      triangles: 0,
      activeParticles: 0,
      culledFrustum: 0,
      culledOccluded: 0,
      preset: 'high',
      settings: { ...this.settings },
      audioMuted: false,
      gpuLabel: 'detecting',
      heightFormatLabel: 'float',
      bloomMode: 'HDR',
      hitFeedbackTimer: 0,
      checkpointFlashTimer: 0,
      machPulse: 0,
      highGPulse: 0,
    };
  }

  private readonly handleReducedMotionChange = (): void => {
    if (!this.reducedMotionQuery) return;
    this.reducedMotion = this.reducedMotionQuery.matches;
    if (this.reducedMotion) {
      this.sonicBoomPulse = 0;
      this.gatePassPulse = 0;
      this.chromaPulse = 0;
      this.bloomPulse = 0;
      this.chaseCam.resetPulses();
    }
  };

  async init(): Promise<void> {
    this.callbacks.onLoadingProgress(0.03, 'Probing WebGL2 & float texture support', false);

    this.renderer = new THREE.WebGLRenderer({
      antialias: false, // Handled by FXAA 3.11 pass cleanly alongside WebGL2 DepthTexture!
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.info.autoReset = false;
    this.caps = probeGpuCapabilities(this.renderer);
    this.settings = clonePreset(selectInitialPreset(this.caps));

    this.renderer.shadowMap.enabled = this.settings.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.applyRendererSize();
    this.host.appendChild(this.renderer.domElement);

    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored, false);

    this.scene = new THREE.Scene();

    const w = this.host.clientWidth || window.innerWidth;
    const h = this.host.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(64, w / Math.max(1, h), 0.6, 18000);

    // 1. Rayleigh Sky Dome + Procedural PMREM IBL (chunked yield)
    this.callbacks.onLoadingProgress(0.08, 'Baking Rayleigh sky & PMREM reflections', false);
    await nextFrame();
    if (this.disposed) return;

    this.skyDome = createSkyDome(this.sunDir);
    this.scene.add(this.skyDome.mesh);
    const hasHdrTarget = this.caps.renderTargetType !== THREE.UnsignedByteType;
    this.iblManager = new SkyIBLManager(this.renderer, hasHdrTarget);
    const envTex = this.iblManager.bakeFromSun(this.sunDir);
    if (envTex) this.scene.environment = envTex;

    // Lighting
    const hemi = new THREE.HemisphereLight(0xaad4ff, 0x3b4852, 0.72);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff0d0, 2.35);
    this.sunLight.castShadow = this.settings.shadows;
    this.sunLight.shadow.mapSize.set(this.settings.shadowSize, this.settings.shadowSize);
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.04;
    this.sunLight.shadow.camera.near = 180;
    this.sunLight.shadow.camera.far = 2200;
    const sExt = 240;
    this.sunLight.shadow.camera.left = -sExt;
    this.sunLight.shadow.camera.right = sExt;
    this.sunLight.shadow.camera.top = sExt;
    this.sunLight.shadow.camera.bottom = -sExt;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // 2. Synthesize offline PBR texture library
    this.callbacks.onLoadingProgress(0.14, 'Synthesizing procedural PBR textures', false);
    await nextFrame();
    if (this.disposed) return;
    this.textures = createProceduralTextureLibrary(this.caps.maxAnisotropy);

    // 3. Hydraulic Erosion in Web Worker
    const terrainData = await this.generateTerrainAsync();
    if (this.disposed) return;

    this.sampler = new TerrainSampler(
      terrainData.res,
      terrainData.coreSize,
      terrainData.heights,
      terrainData.flow,
      terrainData.sediment,
      terrainData.ao,
    );

    // 4. Geometry Clipmaps + Analytic Runway Flatten
    this.callbacks.onLoadingProgress(0.68, 'Building Geometry Clipmaps', false);
    await nextFrame();
    if (this.disposed) return;

    this.clipmaps = new GeometryClipmaps(
      terrainData,
      this.textures.terrain,
      this.caps,
      7,
      this.settings.clipmapGrid,
    );
    this.clipmaps.setVisibleLevels(this.settings.clipmapLevels);
    this.scene.add(this.clipmaps.group);

    // 5. Planar Reflection Pass (strictly y = 0 ocean) & Runway Tarmac (y = 1.2m, IBL only)
    const drawBuf = SCRATCH.v2_0;
    this.renderer.getDrawingBufferSize(drawBuf);
    this.planarRefl = new PlanarReflectionPass(drawBuf.x, drawBuf.y, this.caps.renderTargetType);
    this.buildOceanAndRunway();

    // 6. Race Checkpoints + WFC Outposts/Gates (Interior Mapping + Draw-Call Batching)
    this.callbacks.onLoadingProgress(0.76, 'Solving WFC outposts & checkpoint arches', false);
    await nextFrame();
    if (this.disposed) return;

    const checkpoints = buildRaceCheckpoints(this.sampler);
    this.race = new RaceManager(checkpoints);
    this.ai = new AIJetController(checkpoints.map((c) => c.position.clone()));

    this.structures = buildWfcStructures(
      this.textures.concrete,
      this.sunDir,
      checkpoints,
      this.sampler,
    );
    this.scene.add(this.structures.group);
    this.cullables.push(...this.structures.cullables);

    // 7. Spatially Chunked Instanced World (Spires, SSS Foliage, Beacons, SSS Clouds, Debris)
    this.callbacks.onLoadingProgress(0.82, 'Scattering instanced spires, foliage & clouds', false);
    await nextFrame();
    if (this.disposed) return;

    this.instancedWorld = buildInstancedWorld(
      this.sampler,
      this.sunDir,
      this.settings.instanceScale,
    );
    this.scene.add(this.instancedWorld.group);
    this.cullables.push(...this.instancedWorld.cullables);

    // 8. Player Jet + VFX Rig + Pooled Particles + AI Jets + Missiles
    this.playerRig = createProceduralJetRig(this.textures.hull, 0x38bdf8);
    this.scene.add(this.playerRig.root);

    this.jetVfx = new JetVfxRig(this.playerRig);
    this.scene.add(this.jetVfx.vortexGroup);

    this.particles = new ParticleSystem();
    this.particles.setPoolScale(this.settings.particleScale);
    this.scene.add(this.particles.group);

    this.reflectionHidden.push(
      this.oceanMesh,
      this.jetVfx.vortexGroup,
      this.particles.group,
      this.particles.speedStreaksMesh,
    );

    for (let i = 0; i < this.ai.jets.length; i++) {
      const rig = createProceduralJetRig(this.textures.hull, this.ai.jets[i].colorHex);
      this.aiRigs.push(rig);
      this.scene.add(rig.root);
      this.cullables.push({
        object: rig.root,
        boundingSphere: new THREE.Sphere(this.ai.jets[i].position.clone(), 16),
        heightHint: this.ai.jets[i].position.y + 8,
        occlusionExempt: true,
      });
      this.targetHudPool.push({
        id: this.ai.jets[i].id,
        callsign: this.ai.jets[i].callsign,
        screenX: 0,
        screenY: 0,
        inFront: false,
        inCone: false,
        isLocked: false,
        distanceM: 0,
        alive: true,
      });
    }

    this.buildMissileMeshes();

    this.physics.reset();
    this.snapAllTransforms(true);

    // 9. Multi-pass HDR Post-Processing Pipeline
    this.pipeline = new RenderPipeline(drawBuf.x, drawBuf.y, this.caps);
    this.particles.setLdrMode(this.pipeline.bloomConfig.ldrMode);
    this.jetVfx.setLdrMode(this.pipeline.bloomConfig.ldrMode);

    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      if (mq) {
        this.reducedMotion = mq.matches;
        if (typeof mq.addEventListener === 'function') {
          mq.addEventListener('change', this.handleReducedMotionChange);
          this.reducedMotionQuery = mq;
        }
      }
    }

    // 10. Async stepped GLSL shader compilation across frames during LoadingOverlay
    await this.warmShadersStepwise();
    if (this.disposed) return;

    this.input.attach(this.renderer.domElement);
    window.addEventListener('resize', this.handleResize);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.bindAudioUnlockListeners();

    this.snapshot.gpuLabel = this.caps.rendererString.slice(0, 32);
    this.snapshot.heightFormatLabel = this.caps.heightPackedRgba8
      ? 'RGBA8 (manual bilinear)'
      : `${this.caps.heightTextureType === THREE.HalfFloatType ? 'RGBA16F' : 'RGBA32F'} (${this.caps.heightNeedsManualBilinear ? 'manual' : 'hw'} linear)`;
    this.snapshot.bloomMode = this.pipeline.bloomMode;

    this.applySettings();
    this.ready = true;
    this.syncKeepAwake();
    this.lastTimeMs = performance.now();
    this.callbacks.onLoadingProgress(1.0, 'Flight deck ready', true);
    this.syncTelemetry(performance.now());
    this.rafId = requestAnimationFrame(this.loop);
  }

  /**
   * Compiles main scene + each custom post-processing shader incrementally across
   * animation frames so startup never stalls the main thread in one synchronous block.
   */
  private async warmShadersStepwise(): Promise<void> {
    const passMats = this.pipeline.getAllMaterials();
    const totalSteps = passMats.length + 1;

    this.callbacks.onLoadingProgress(0.86, 'Compiling scene shaders', false);
    if (typeof this.renderer.compileAsync === 'function') {
      try {
        await this.renderer.compileAsync(this.scene, this.camera);
      } catch {
        this.renderer.compile(this.scene, this.camera);
      }
    } else {
      this.renderer.compile(this.scene, this.camera);
    }

    for (let i = 0; i < passMats.length; i++) {
      if (this.disposed) return;
      const frac = 0.86 + (0.12 * (i + 1)) / totalSteps;
      this.callbacks.onLoadingProgress(frac, `Compiling post shader ${i + 1}/${passMats.length}`, false);
      await nextFrame();
      this.pipeline.compilePassMaterial(this.renderer, passMats[i]);
    }
  }

  private generateTerrainAsync(): Promise<TerrainGenerationResult> {
    return new Promise((resolve) => {
      try {
        const worker = new Worker(new URL('../world/terrainWorker.ts', import.meta.url), {
          type: 'module',
        });
        this.worker = worker;
        worker.onmessage = (e: MessageEvent<TerrainWorkerMessage>) => {
          const msg = e.data;
          if (msg.type === 'progress') {
            this.callbacks.onLoadingProgress(0.16 + msg.fraction * 0.48, msg.label, false);
          } else {
            worker.terminate();
            this.worker = null;
            resolve({
              res: msg.res,
              coreSize: msg.coreSize,
              heights: msg.heights,
              flow: msg.flow,
              sediment: msg.sediment,
              ao: msg.ao,
              packedRgba: msg.packedRgba,
            });
          }
        };
        worker.onerror = () => {
          worker.terminate();
          this.worker = null;
          resolve(
            generateErodedTerrain(WORLD_CONFIG.heightmapRes, WORLD_CONFIG.erosionDroplets, WORLD_CONFIG.seed),
          );
        };
        const req: TerrainWorkerRequest = {
          res: WORLD_CONFIG.heightmapRes,
          droplets: this.caps.recommendedPreset === 'low' ? 28000 : WORLD_CONFIG.erosionDroplets,
          seed: WORLD_CONFIG.seed,
        };
        worker.postMessage(req);
      } catch {
        resolve(
          generateErodedTerrain(WORLD_CONFIG.heightmapRes, WORLD_CONFIG.erosionDroplets, WORLD_CONFIG.seed),
        );
      }
    });
  }

  private buildOceanAndRunway(): void {
    // Ocean strictly at y = 0 with planar reflection shader
    const oceanGeo = new THREE.PlaneGeometry(24000, 24000, 1, 1);
    oceanGeo.rotateX(-Math.PI / 2);
    this.oceanMat = createOceanMaterial(this.sunDir, this.planarRefl.target.texture);
    this.sharedGeos.push(oceanGeo);
    this.sharedMats.push(this.oceanMat);

    this.oceanMesh = new THREE.Mesh(oceanGeo, this.oceanMat);
    this.oceanMesh.name = 'PlanarOcean_Y0';
    this.oceanMesh.position.y = WORLD_CONFIG.seaLevel;
    this.scene.add(this.oceanMesh);

    // Coastal runway tarmac at y = 1.2m uses IBL + wet roughness map (never shifts reflection plane!)
    const runwayGeo = new THREE.PlaneGeometry(
      WORLD_CONFIG.runwayHalfWidth * 2,
      WORLD_CONFIG.runwayHalfLength * 2,
    );
    runwayGeo.rotateX(-Math.PI / 2);
    const runwayMat = new THREE.MeshStandardMaterial({
      map: this.textures.runway.map,
      normalMap: this.textures.runway.normalMap,
      roughnessMap: this.textures.runway.roughnessMap,
      metalnessMap: this.textures.runway.metalnessMap,
      roughness: 0.78,
      metalness: 0.35,
      envMapIntensity: 1.35,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    });
    this.sharedGeos.push(runwayGeo);
    this.sharedMats.push(runwayMat);

    const runwayMesh = new THREE.Mesh(runwayGeo, runwayMat);
    runwayMesh.name = 'CoastalRunway_Y1_2';
    runwayMesh.position.set(
      WORLD_CONFIG.runwayCenterX,
      WORLD_CONFIG.runwayElevation + 0.08,
      WORLD_CONFIG.runwayCenterZ,
    );
    runwayMesh.receiveShadow = true;
    this.scene.add(runwayMesh);
  }

  private buildMissileMeshes(): void {
    const bodyGeo = new THREE.ConeGeometry(0.45, 3.8, 8);
    bodyGeo.rotateX(-Math.PI / 2);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xffedd5,
      emissive: 0xff6b2b,
      emissiveIntensity: 3.0,
      roughness: 0.25,
    });
    this.sharedGeos.push(bodyGeo);
    this.sharedMats.push(bodyMat);

    for (let i = 0; i < this.missiles.pool.length; i++) {
      const m = new THREE.Mesh(bodyGeo, bodyMat);
      m.visible = false;
      this.missileMeshes.push(m);
      this.scene.add(m);
    }
  }

  private bindAudioUnlockListeners(): void {
    if (this.audioUnlockListenersBound) return;
    this.audioUnlockListenersBound = true;
    window.addEventListener('pointerdown', this.handleFirstGesture, { passive: true });
    window.addEventListener('touchstart', this.handleFirstGesture, { passive: true });
    window.addEventListener('keydown', this.handleFirstGesture);
  }

  private unbindAudioUnlockListeners(): void {
    if (!this.audioUnlockListenersBound) return;
    this.audioUnlockListenersBound = false;
    window.removeEventListener('pointerdown', this.handleFirstGesture);
    window.removeEventListener('touchstart', this.handleFirstGesture);
    window.removeEventListener('keydown', this.handleFirstGesture);
  }

  private readonly handleFirstGesture = (): void => {
    this.audio.unlock();
    if (this.audio.isRunning()) {
      this.unbindAudioUnlockListeners();
    }
  };

  private readonly handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    this.callbacks.onContextLost(true);
  };

  private readonly handleContextRestored = (): void => {
    this.contextLost = false;
    this.lastTimeMs = performance.now();
    if (this.sunLight?.shadow.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
    }
    if (this.iblManager && this.scene) {
      const envTex = this.iblManager.bakeFromSun(this.sunDir);
      if (envTex) this.scene.environment = envTex;
    }
    this.applySettings();
    this.callbacks.onContextLost(false);
  };

  private readonly handleResize = (): void => {
    if (this.disposed) return;
    this.applyRendererSize();
  };

  private readonly handleVisibilityChange = (): void => {
    const isHidden = typeof document !== 'undefined' && document.hidden;
    this.audio.setHidden(isHidden);
    this.input.clearCursorActions(isHidden);
    if (isHidden) {
      this.input.resetMobileInputs();
      void setKeepAwake(false);
      this.lastWakeState = false;
    } else {
      this.lastTimeMs = performance.now();
      this.syncKeepAwake();
    }
  };

  private syncKeepAwake(): void {
    if (!this.race) return;
    const shouldAwake =
      !this.appInactive &&
      !this.disposed &&
      (this.race.phase === 'racing' || this.race.phase === 'freeroam' || this.race.phase === 'countdown');
    if (this.lastWakeState === shouldAwake) return;
    this.lastWakeState = shouldAwake;
    void setKeepAwake(shouldAwake);
  }

  setAppActive(active: boolean): void {
    this.appInactive = !active;
    if (!active) {
      if (this.race && (this.race.phase === 'racing' || this.race.phase === 'freeroam' || this.race.phase === 'countdown')) {
        this.setPaused(true);
      }
      this.audio.setHidden(true);
      this.input.resetMobileInputs();
      this.input.clearCursorActions(true);
      this.syncKeepAwake();
    } else {
      this.lastTimeMs = performance.now();
      this.applyRendererSize();
      this.audio.setHidden(false);
      void hideSystemBars();
      this.syncKeepAwake();
    }
  }

  setCursorReticleHandles(handles: CursorReticleDomHandles | null): void {
    this.reticleHandles = handles;
  }

  /**
   * Centralized transform snap across initial spawn, Restart (R), crash respawn,
   * Backspace checkpoint recovery, and Scenario switches.
   * Zeroes accumulator, snaps prev = curr for all dynamic entities, and optionally clears transient VFX.
   */
  private snapAllTransforms(clearEffects: boolean): void {
    this.accumulator = 0;
    this.physics.snapPrevToCurrent();
    this.chaseCam.reset(this.physics.position, this.physics.quaternion);
    this.playerRig.root.position.copy(this.physics.position);
    this.playerRig.root.quaternion.copy(this.physics.quaternion);

    if (this.ai) {
      this.ai.snapPrevToCurrent();
      for (let i = 0; i < this.ai.jets.length; i++) {
        const aj = this.ai.jets[i];
        const rig = this.aiRigs[i];
        if (rig) {
          rig.root.position.copy(aj.position);
          rig.root.quaternion.copy(aj.quaternion);
          rig.root.visible = aj.alive;
        }
      }
    }

    if (clearEffects) {
      this.jetVfx?.reset();
      this.particles?.reset();
      this.swarm.reset();
      this.missiles.reset();
      this.chaseCam.resetPulses();
      this.prevSwarmCanShow = false;
      this.prevBoosting = false;
      this.sonicBoomPulse = 0;
      this.gatePassPulse = 0;
      this.chromaPulse = 0;
      this.bloomPulse = 0;
      this.flybyCooldown = 0;
      this.hitFeedbackTimer = 0;
      this.checkpointFlashTimer = 0;
    } else {
      this.missiles.snapPrevToCurrent();
    }
  }

  private applyRendererSize(): void {
    const w = this.host.clientWidth || window.innerWidth;
    const h = this.host.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, this.settings.maxDpr) * this.settings.resolutionScale;
    this.renderer.setPixelRatio(Math.max(0.5, dpr));
    this.renderer.setSize(w, h, false);

    if (this.camera) {
      this.camera.aspect = w / Math.max(1, h);
      this.camera.updateProjectionMatrix();
    }

    const drawBuf = SCRATCH.v2_0;
    this.renderer.getDrawingBufferSize(drawBuf);
    this.planarRefl?.resize(drawBuf.x, drawBuf.y);
    this.pipeline?.resize(drawBuf.x, drawBuf.y);
  }

  private readonly loop = (nowMs: number): void => {
    if (this.disposed || !this.ready) return;
    this.rafId = requestAnimationFrame(this.loop);
    if (this.appInactive || this.contextLost) {
      this.lastTimeMs = nowMs;
      return;
    }

    const rawDt = (nowMs - this.lastTimeMs) / 1000;
    this.lastTimeMs = nowMs;
    const frameDt = clamp(rawDt, 0.001, FLIGHT_CONFIG.maxFrameDt);
    this.elapsedSec += frameDt;

    this.fpsSmoothed = lerp(this.fpsSmoothed, 1 / Math.max(0.001, rawDt), 0.1);
    this.frameMsSmoothed = lerp(this.frameMsSmoothed, rawDt * 1000, 0.1);

    this.processDiscreteActions();

    const paused = this.race.phase === 'paused';
    const flightIn = this.input.pollFlightState(frameDt);
    const wheelDelta = this.input.consumeWheelThrottle();
    let aglM = Math.max(0, this.physics.position.y);

    if (!paused) {
      const canMoveNow = this.race.phase !== 'countdown' && this.race.phase !== 'finished';
      if (canMoveNow && wheelDelta !== 0) {
        this.physics.adjustThrottle(wheelDelta);
      } else if (!canMoveNow) {
        this.input.clearCursorActions();
      }

      this.accumulator = Math.min(this.accumulator + frameDt, FLIGHT_CONFIG.maxFrameDt * 2);

      while (this.accumulator >= FLIGHT_CONFIG.fixedDt) {
        const dt = FLIGHT_CONFIG.fixedDt;
        const canMove = this.race.phase !== 'countdown' && this.race.phase !== 'finished';

        if (canMove) {
          this.physics.step(flightIn, dt);
          if (this.physics.boosting && !this.prevBoosting) {
            triggerHaptic('boost', this.hapticsEnabled);
            if (!this.reducedMotion) this.chaseCam.triggerIgnitionShake();
          }
          this.prevBoosting = this.physics.boosting;

          if (this.sampler) {
            const gH = this.sampler.sampleHeight(this.physics.position.x, this.physics.position.z);
            aglM = Math.max(0, this.physics.position.y - Math.max(0, gH));
            const col = this.collision.resolveTerrainAndWater(this.physics, this.sampler);
            if (col.collided) {
              triggerHaptic('collision', this.hapticsEnabled);
              if (!this.reducedMotion) this.chaseCam.addImpactShake(col.severity);
              this.particles.emitExplosion(this.physics.position, Math.max(0.7, col.severity));
              this.audio.playExplosion();
              if (col.severity >= 0.85 && this.race.phase === 'racing') {
                const pose = this.race.getCrashResetPose(this.sampler);
                this.physics.setPose(pose.position, pose.quaternion);
                this.snapAllTransforms(true);
                this.telemetry.markDirty();
                break;
              }
            }
          }
        }

        const jetFwd = SCRATCH.v15.set(0, 0, -1).applyQuaternion(this.physics.quaternion).normalize();
        const raceEvt = this.race.step(dt, this.physics.position, jetFwd);
        if (raceEvt.passedCheckpoint) {
          this.checkpointFlashTimer = 0.5;
          this.gatePassPulse = this.reducedMotion ? 0 : 0.85;
          if (!this.reducedMotion) this.chaseCam.triggerGateFovKick();
          this.particles.emitGatePassSparks(this.physics.position, jetFwd);
          this.audio.playCheckpoint();
          this.audio.playGateWhoosh(0);
          this.telemetry.markDirty();
        }
        if (raceEvt.finishedRace) {
          this.input.clearCursorActions(true);
          this.telemetry.markDirty();
        }

        this.ai.step(dt, this.physics.position, this.physics.quaternion);
        const lockSnap = this.swarm.evaluate(this.physics.position, this.physics.quaternion, this.ai.jets, dt);
        if (lockSnap.canShowButton && !this.prevSwarmCanShow) {
          this.audio.playSwarmReady();
          this.telemetry.markDirty();
        } else if (!lockSnap.canShowButton && this.prevSwarmCanShow) {
          this.telemetry.markDirty();
        }
        this.prevSwarmCanShow = lockSnap.canShowButton;
        this.audio.setSwarmArmedHum(
          lockSnap.armed && (this.race.phase === 'racing' || this.race.phase === 'freeroam'),
        );

        // AI Doppler flyby whoosh when passing close at speed
        this.flybyCooldown = Math.max(0, this.flybyCooldown - dt);
        if (this.flybyCooldown <= 0 && canMove) {
          const right = SCRATCH.v12.set(1, 0, 0).applyQuaternion(this.physics.quaternion);
          for (let i = 0; i < this.ai.jets.length; i++) {
            const aj = this.ai.jets[i];
            if (!aj.alive) continue;
            const dSq = this.physics.position.distanceToSquared(aj.position);
            if (dSq < 68 * 68) {
              SCRATCH.v11.subVectors(aj.position, this.physics.position).normalize();
              const pan = clamp(SCRATCH.v11.dot(right), -1, 1);
              this.audio.playFlybyWhoosh(pan, this.physics.speed + 120);
              this.flybyCooldown = 1.6;
              break;
            }
          }
        }

        this.missiles.step(
          dt,
          {
            getTargetPosition: (id, out) => this.ai.getTargetPosition(id, out),
            onTargetHit: (id, impactPos) => {
              this.ai.onTargetHit(id, impactPos);
              this.particles.emitExplosion(impactPos, 1.25);
              this.hitFeedbackTimer = 0.45;
              if (!this.reducedMotion) this.chaseCam.addImpactShake(0.6);
              this.telemetry.markDirty();
            },
          },
          {
            onSmoke: (pos, dir) => {
              if (this.settings.particles) this.particles.emitSmoke(pos, dir);
            },
            onImpact: () => this.audio.playExplosion(),
          },
        );

        this.chaseCam.step(
          this.physics.position,
          this.physics.quaternion,
          this.physics.speed,
          this.physics.boosting,
          this.physics.gLoad,
          dt,
          this.sampler,
          aglM,
          this.reducedMotion,
        );

        this.accumulator -= dt;
      }

      this.hitFeedbackTimer = Math.max(0, this.hitFeedbackTimer - frameDt);
      this.checkpointFlashTimer = Math.max(0, this.checkpointFlashTimer - frameDt);
      const decayFast = Math.exp(-3.4 * frameDt);
      this.sonicBoomPulse *= Math.exp(-2.8 * frameDt);
      this.gatePassPulse *= decayFast;
      this.chromaPulse *= Math.exp(-4.2 * frameDt);
      this.bloomPulse *= Math.exp(-3.8 * frameDt);
    }

    // Interpolate dynamic transforms between 120 Hz physics ticks using accumulator remainder
    const alpha = paused ? 1 : clamp(this.accumulator / FLIGHT_CONFIG.fixedDt, 0, 1);
    this.physics.getInterpolatedTransform(alpha, SCRATCH.v0, SCRATCH.q0);
    this.playerRig.root.position.copy(SCRATCH.v0);
    this.playerRig.root.quaternion.copy(SCRATCH.q0);
    this.animateControlSurfaces(this.playerRig);

    const interpSpeed = this.physics.getInterpolatedSpeed(alpha);
    this.chaseCam.applyToCamera(this.camera, alpha, interpSpeed, this.physics.boosting, this.reducedMotion);

    // Keep sky dome centered on camera so horizon never clips
    this.skyDome.mesh.position.copy(this.camera.position);

    // Interpolate AI jets (and keep their cullable bounding spheres synced)
    const aiCullStart = this.cullables.length - this.ai.jets.length;
    for (let i = 0; i < this.ai.jets.length; i++) {
      const aj = this.ai.jets[i];
      const rig = this.aiRigs[i];
      const cullEntry = this.cullables[aiCullStart + i];
      if (!aj.alive) {
        rig.root.visible = false;
        cullEntry.boundingSphere.center.set(0, -9999, 0);
        cullEntry.object.visible = false;
        continue;
      }
      rig.root.position.lerpVectors(aj.prevPosition, aj.position, alpha);
      rig.root.quaternion.slerpQuaternions(aj.prevQuaternion, aj.quaternion, alpha);
      cullEntry.boundingSphere.center.copy(rig.root.position);
      cullEntry.heightHint = rig.root.position.y + 8;
      cullEntry.object.visible = true;
      rig.root.visible = true;
    }

    // Interpolate active pooled missiles
    for (let i = 0; i < this.missiles.pool.length; i++) {
      const m = this.missiles.pool[i];
      const mesh = this.missileMeshes[i];
      mesh.visible = m.active;
      if (!m.active) continue;
      mesh.position.lerpVectors(m.prevPosition, m.position, alpha);
      mesh.quaternion.slerpQuaternions(m.prevQuaternion, m.quaternion, alpha);
    }

    // Highlight active next checkpoint gate ring
    if (this.structures) {
      this.structures.interiorMaterial.uniforms.uTime.value = this.elapsedSec;
      this.structures.interiorMaterial.uniforms.uEnabled.value = this.settings.interiorMapping ? 1.0 : 0.0;
      const glows = this.structures.checkpointGlowMeshes;
      for (let i = 0; i < glows.length; i++) {
        const mat = glows[i].material as THREE.MeshStandardMaterial;
        const isNext = i === this.race.nextCheckpoint;
        mat.color.setHex(isNext ? 0x34d399 : 0x38bdf8);
        mat.emissive.setHex(isNext ? 0x10b981 : 0x0284c7);
        mat.emissiveIntensity = isNext ? 2.2 + Math.sin(this.elapsedSec * 5.2) * 0.55 : 0.4;
      }
    }

    // Emit pooled jet exhaust & update GPU-wrapped dust/speed streaks (zero per-frame JS buffer updates!)
    if (!paused && this.settings.particles) {
      this.exhaustEmitTimer += frameDt;
      if (this.exhaustEmitTimer >= (this.physics.boosting ? 0.018 : 0.038)) {
        this.exhaustEmitTimer = 0;
        const aftDir = SCRATCH.v1.set(0, 0, 1).applyQuaternion(this.playerRig.root.quaternion);
        for (let i = 0; i < this.playerRig.nozzleAnchors.length; i++) {
          this.playerRig.nozzleAnchors[i].getWorldPosition(SCRATCH.v2);
          this.particles.emitExhaust(SCRATCH.v2, aftDir, this.physics.boosting);
        }
      }
    }
    this.particles.setEnabled(this.settings.particles);
    if (this.settings.particles) {
      SCRATCH.v8.set(0, 0, -1).applyQuaternion(this.playerRig.root.quaternion).normalize();
      const streakFactor =
        this.reducedMotion
          ? 0
          : clamp((interpSpeed - 125) / 260, 0, 1) * (this.physics.boosting ? 1.0 : 0.72);
      this.particles.updateAmbient(
        this.elapsedSec,
        this.playerRig.root.position,
        SCRATCH.v8,
        streakFactor,
        aglM,
      );
      if (!paused) this.particles.step(frameDt, this.camera.quaternion);
    }

    // Update Shock Diamonds, Vapour Cone, Sonic Boom Ring, and Helical Wingtip Vortices
    const sonicTriggered = this.jetVfx.update(
      this.elapsedSec,
      paused ? 0 : frameDt,
      this.physics.throttle,
      this.physics.boosting,
      this.physics.mach,
      this.physics.gLoad,
      this.settings.shockDiamonds,
      this.settings.vapourCone,
      this.settings.wingtipVortices,
      this.physics.angularVelocity.length(),
    );
    if (sonicTriggered && !this.reducedMotion) {
      this.sonicBoomPulse = 1.0;
      this.chromaPulse = 0.004;
      this.bloomPulse = 0.24;
    }

    // Update instanced world animated shaders (turbines, wind sway, beacons) & orthogonal LOD
    this.instancedWorld?.update(
      this.elapsedSec,
      this.playerRig.root.position.x,
      this.playerRig.root.position.z,
    );

    // Texel-snapped directional sun shadow frustum around player (zero shadow swimming!)
    const sExt = 240;
    const texelWorld = (sExt * 2) / Math.max(256, this.settings.shadowSize);
    const tx = Math.floor(this.playerRig.root.position.x / texelWorld) * texelWorld;
    const ty = Math.floor(this.playerRig.root.position.y / texelWorld) * texelWorld;
    const tz = Math.floor(this.playerRig.root.position.z / texelWorld) * texelWorld;
    this.sunLight.target.position.set(tx, ty, tz);
    this.sunLight.position.set(
      tx + this.sunDir.x * 850,
      ty + this.sunDir.y * 850,
      tz + this.sunDir.z * 850,
    );

    // Update clipmaps & ocean uniforms
    this.clipmaps?.update(
      this.playerRig.root.position.x,
      this.playerRig.root.position.z,
      this.elapsedSec,
      this.settings.sss,
    );
    this.oceanMat.uniforms.uTime.value = this.elapsedSec;
    this.oceanMat.uniforms.uUsePlanar.value = this.settings.planarReflections ? 1.0 : 0.0;

    // Frustum + Horizon Occlusion Culling
    const cullStats = this.culler.update(
      this.camera,
      this.cullables,
      this.sampler,
      this.settings.occlusionCulling,
    );

    // Reset renderer stats once per frame so drawCalls / triangles reflect REAL frame totals
    this.renderer.info.reset();

    // Optional strictly y = 0 half-res Planar Reflection pass (frustum-only bypass + forced far LOD)
    if (this.settings.planarReflections) {
      this.planarRefl.render(
        this.renderer,
        this.scene,
        this.camera,
        this.reflectionHidden,
        this.culler,
        this.cullables,
        this.instancedWorld?.setForceFarLod,
      );
      this.oceanMat.uniforms.uTextureMatrix.value.copy(this.planarRefl.textureMatrix);
    }

    // Prepare post-processing pulses (strict pause / behind-camera / off-screen heat shimmer guards)
    const fp = this.fxPulses;
    fp.timeSec = this.elapsedSec;
    fp.heatShimmerStrength = 0;
    fp.exhaustScreenX = 0.5;
    fp.exhaustScreenY = 0.45;
    const shimmerAllowed =
      this.settings.preset === 'high' ||
      this.settings.preset === 'ultra' ||
      (this.settings.preset === 'custom' && this.settings.motionBlur && this.settings.bloom);
    if (!paused && shimmerAllowed && this.physics.boosting && this.playerRig.nozzleAnchors.length > 0) {
      SCRATCH.v9.set(0, 0, 0);
      for (let i = 0; i < this.playerRig.nozzleAnchors.length; i++) {
        this.playerRig.nozzleAnchors[i].getWorldPosition(SCRATCH.v10);
        SCRATCH.v9.add(SCRATCH.v10);
      }
      SCRATCH.v9.multiplyScalar(1 / this.playerRig.nozzleAnchors.length);
      this.camera.updateMatrixWorld();
      SCRATCH.v10.copy(SCRATCH.v9).applyMatrix4(this.camera.matrixWorldInverse);
      if (SCRATCH.v10.z < -this.camera.near) {
        SCRATCH.v9.project(this.camera);
        const exU = SCRATCH.v9.x * 0.5 + 0.5;
        const exV = SCRATCH.v9.y * 0.5 + 0.5;
        if (exU >= -0.1 && exU <= 1.1 && exV >= -0.1 && exV <= 1.1) {
          fp.exhaustScreenX = exU;
          fp.exhaustScreenY = exV;
          fp.heatShimmerStrength = clamp(0.65 + (interpSpeed - 180) / 380, 0.5, 1.15);
        }
      }
    }
    const chromaAllowed =
      !this.reducedMotion &&
      this.settings.preset !== 'low' &&
      (this.settings.motionBlur || this.settings.bloom);
    const highGChroma = this.physics.gLoad > 3.2 ? ((this.physics.gLoad - 3.2) / 2.2) * 0.0022 : 0;
    fp.chromaAmount = chromaAllowed
      ? Math.min(0.004, Math.max(this.chromaPulse, this.gatePassPulse * 0.0028, highGChroma))
      : 0;
    fp.bloomPulse = this.settings.bloom && !this.reducedMotion ? this.bloomPulse + this.gatePassPulse * 0.12 : 0;

    // Main HDR + SSAO + God Rays + Dual-Kawase Bloom + Shimmer + Motion Blur + ACES + FXAA 3.11
    this.pipeline.render(
      this.renderer,
      this.scene,
      this.camera,
      this.settings,
      this.sunDir,
      interpSpeed,
      this.physics.boosting,
      fp,
    );

    this.updateCursorReticleDom();
    this.audio.updateJet(
      this.physics.throttle,
      this.physics.mach,
      this.physics.boosting,
      this.physics.gLoad,
      aglM,
      this.physics.aoaRad,
    );
    this.syncTelemetry(nowMs, cullStats.culledFrustum, cullStats.culledOccluded);
  };

  private updateCursorReticleDom(): void {
    const h = this.reticleHandles;
    if (!h || !h.root || !h.tether || !h.puck) return;
    const activePhase = this.race.phase === 'racing' || this.race.phase === 'freeroam';
    const rs = this.input.reticleState;
    if (!activePhase || !rs.visible) {
      h.root.style.opacity = '0';
      return;
    }
    const halfW = (this.host.clientWidth || window.innerWidth) * 0.5;
    const halfH = (this.host.clientHeight || window.innerHeight) * 0.5;
    const dx = rs.normX * halfW;
    const dy = -rs.normY * halfH; // +normY is UP (-screenY)
    const dist = Math.hypot(dx, dy);
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

    h.root.style.opacity = rs.overUi ? '0.35' : '0.9';
    h.puck.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
    h.tether.style.width = `${dist.toFixed(1)}px`;
    h.tether.style.transform = `rotate(${angleDeg.toFixed(2)}deg)`;
  }

  private tryFireSwarmSalvo(): void {
    const targetId = this.swarm.consumeFire();
    if (targetId) {
      const spawned = this.missiles.launchSalvo(
        this.physics.position,
        this.physics.quaternion,
        this.physics.speed,
        targetId,
      );
      this.audio.playMissileLaunch(spawned);
      if (spawned > 0) triggerHaptic('swarm', this.hapticsEnabled);
      if (!this.reducedMotion) this.chaseCam.addImpactShake(0.32);
      this.telemetry.markDirty();
    } else if (this.swarm.getSnapshot().state === 'BLOCKED_MULTI') {
      this.audio.playSwarmBlocked();
    }
  }

  private processDiscreteActions(): void {
    const acts = this.input.consumeActions();
    if (acts.toggleAudio) {
      this.audio.toggleMute();
      this.telemetry.markDirty();
    }
    if (acts.toggleCursor) {
      this.toggleCursorFlight();
    }
    if (acts.togglePause) {
      this.togglePause();
    }
    if (acts.restart) {
      this.restartRace();
    }
    if (acts.resetToCheckpoint && this.race.phase === 'racing') {
      this.resetToLastCheckpoint();
    }
    if (acts.toggleSwarm && (this.race.phase === 'racing' || this.race.phase === 'freeroam')) {
      const armed = this.swarm.toggleArm();
      if (armed) this.audio.playSwarmArmed();
      else if (this.swarm.getSnapshot().state === 'BLOCKED_MULTI') this.audio.playSwarmBlocked();
      this.telemetry.markDirty();
    }
    if (acts.fireSwarm && (this.race.phase === 'racing' || this.race.phase === 'freeroam')) {
      this.tryFireSwarmSalvo();
    }
    if (acts.cursorPrimaryClick && (this.race.phase === 'racing' || this.race.phase === 'freeroam')) {
      // Exclusive arm-then-fire on LMB
      const lockSnap = this.swarm.getSnapshot();
      if (lockSnap.canFire) {
        this.tryFireSwarmSalvo();
      } else if (lockSnap.canShowButton && !lockSnap.armed) {
        const armed = this.swarm.toggleArm();
        if (armed) this.audio.playSwarmArmed();
        this.telemetry.markDirty();
      } else if (lockSnap.state === 'BLOCKED_MULTI') {
        this.audio.playSwarmBlocked();
      }
    }
    this.input.clearActions();
  }

  private animateControlSurfaces(rig: JetRig): void {
    const cs = rig.controlSurfaces;
    if (cs.aileronL) cs.aileronL.rotation.x = this.physics.smoothedRoll * 0.42;
    if (cs.aileronR) cs.aileronR.rotation.x = -this.physics.smoothedRoll * 0.42;
    if (cs.elevatorL) cs.elevatorL.rotation.x = -this.physics.smoothedPitch * 0.48;
    if (cs.elevatorR) cs.elevatorR.rotation.x = -this.physics.smoothedPitch * 0.48;
    if (cs.rudderL) cs.rudderL.rotation.y = this.physics.smoothedYaw * 0.42;
    if (cs.rudderR) cs.rudderR.rotation.y = this.physics.smoothedYaw * 0.42;
  }

  private syncTelemetry(nowMs: number, culledFrustum = 0, culledOccluded = 0): void {
    const lock = this.swarm.getSnapshot();
    const fwd = SCRATCH.v1.set(0, 0, -1).applyQuaternion(this.playerRig.root.quaternion).normalize();
    const pitchDeg = Math.asin(clamp(fwd.y, -1, 1)) * (180 / Math.PI);
    const right = SCRATCH.v2.set(1, 0, 0).applyQuaternion(this.playerRig.root.quaternion).normalize();
    const rollDeg = Math.asin(clamp(-right.y, -1, 1)) * (180 / Math.PI);

    const cp = this.race.checkpoints[this.race.nextCheckpoint];
    const cpDist = cp ? this.playerRig.root.position.distanceTo(cp.position) : 0;
    let bearingDeg = 0;
    if (cp) {
      SCRATCH.v3.subVectors(cp.position, this.playerRig.root.position).normalize();
      bearingDeg = Math.atan2(SCRATCH.v3.dot(right), SCRATCH.v3.dot(fwd)) * (180 / Math.PI);
    }

    const camFwd = SCRATCH.v6.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    for (let i = 0; i < this.ai.jets.length; i++) {
      const aj = this.ai.jets[i];
      const hud = this.targetHudPool[i];
      hud.alive = aj.alive;
      hud.distanceM = this.playerRig.root.position.distanceTo(aj.position);
      hud.inCone = lock.candidateIds.includes(aj.id);
      hud.isLocked = lock.lockedTargetId === aj.id;

      // Behind-camera guard in view space before NDC projection
      SCRATCH.v5.subVectors(aj.position, this.camera.position);
      const inFrontOfCam = SCRATCH.v5.dot(camFwd) > this.camera.near;
      SCRATCH.v4.copy(aj.position).project(this.camera);
      hud.inFront = inFrontOfCam && SCRATCH.v4.z >= -1 && SCRATCH.v4.z <= 1;
      hud.screenX = SCRATCH.v4.x * 0.5 + 0.5;
      hud.screenY = -SCRATCH.v4.y * 0.5 + 0.5;
    }

    const s = this.snapshot;
    s.speedMs = this.physics.speed;
    s.knots = this.physics.speed * 1.94384;
    s.mach = this.physics.mach;
    s.altitudeM = this.playerRig.root.position.y;
    s.headingDeg = this.physics.headingDeg;
    s.pitchDeg = pitchDeg;
    s.rollDeg = rollDeg;
    s.throttle = this.physics.throttle;
    s.boostEnergy = this.physics.boostEnergy;
    s.boosting = this.physics.boosting;
    s.braking = this.physics.braking;
    s.gLoad = this.physics.gLoad;
    s.phase = this.race.phase;
    s.countdown = this.race.countdownTimer;
    s.lap = this.race.lap;
    s.nextCheckpoint = this.race.nextCheckpoint;
    s.checkpointDistM = cpDist;
    s.checkpointBearingDeg = bearingDeg;
    s.raceElapsedMs = this.race.raceElapsedMs;
    s.lapElapsedMs = this.race.lapElapsedMs;
    s.lastLapMs = this.race.lastLapMs;
    s.lastSplitDeltaMs = this.race.lastSplitDeltaMs;
    s.bestLapMs = this.race.records.bestLapMs;
    s.bestRaceMs = this.race.records.bestRaceMs;
    s.wrongWay = this.race.wrongWay;
    s.swarmState = lock.state;
    s.swarmCanShowButton = lock.canShowButton;
    s.swarmArmed = lock.armed;
    s.swarmCanFire = lock.canFire;
    s.swarmCandidateCount = lock.candidateIds.length;
    s.swarmCooldown = lock.cooldownRemaining;
    s.activeMissiles = this.missiles.activeCount;
    s.hitsScored = this.ai.hitsScored;
    s.scenario = this.ai.scenario;
    s.targets = this.targetHudPool;
    s.isDesktopPointer = this.input.isDesktopPointer;
    s.cursorEnabled = this.input.cursorEnabled;
    s.invertY = this.input.invertY;
    s.fps = this.fpsSmoothed;
    s.frameMs = this.frameMsSmoothed;
    s.drawCalls = this.renderer.info.render.calls;
    s.triangles = this.renderer.info.render.triangles;
    s.activeParticles = this.particles.totalActive;
    s.culledFrustum = culledFrustum;
    s.culledOccluded = culledOccluded;
    s.preset = this.settings.preset;
    s.settings = { ...this.settings };
    s.audioMuted = this.audio.isMuted();
    s.bloomMode = this.pipeline?.bloomMode ?? 'HDR';
    s.hitFeedbackTimer = this.hitFeedbackTimer;
    s.checkpointFlashTimer = this.checkpointFlashTimer;
    s.machPulse = this.reducedMotion ? 0 : Math.max(this.sonicBoomPulse, this.gatePassPulse * 0.6);
    s.highGPulse = this.reducedMotion ? 0 : clamp((this.physics.gLoad - 2.9) / 2.0, 0, 1);

    this.telemetry.maybeEmit(nowMs, { ...s, targets: s.targets.map((t) => ({ ...t })) }, 66);
  }

  // Public UI actions
  setPreset(preset: Exclude<GraphicsPresetId, 'custom'>): void {
    this.settings = clonePreset(preset);
    this.applySettings();
    this.telemetry.markDirty();
  }

  toggleFeature(key: BooleanSettingKey): void {
    this.settings = { ...this.settings, [key]: !this.settings[key], preset: 'custom' };
    this.applySettings();
    this.telemetry.markDirty();
  }

  private applySettings(): void {
    this.renderer.shadowMap.enabled = this.settings.shadows;
    this.sunLight.castShadow = this.settings.shadows;
    if (this.sunLight.shadow.mapSize.x !== this.settings.shadowSize) {
      this.sunLight.shadow.mapSize.set(this.settings.shadowSize, this.settings.shadowSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
    this.applyRendererSize();
    this.clipmaps?.setVisibleLevels(this.settings.clipmapLevels);
    this.instancedWorld?.setInstanceScale(this.settings.instanceScale);
    this.instancedWorld?.setSssEnabled(this.settings.sss);
    this.particles?.setPoolScale(this.settings.particleScale);
    if (this.structures) {
      this.structures.interiorMaterial.uniforms.uEnabled.value = this.settings.interiorMapping ? 1.0 : 0.0;
    }
  }

  setScenario(mode: TargetScenarioId): void {
    this.ai.setScenario(mode, this.physics.position, this.physics.quaternion);
    this.snapAllTransforms(true);
    this.input.clearCursorActions(true);
    this.swarm.evaluate(this.physics.position, this.physics.quaternion, this.ai.jets, 0);
    this.telemetry.markDirty();
  }

  toggleSwarmArm(): void {
    this.input.queueToggleSwarm();
  }

  fireSwarm(): void {
    this.input.queueFireSwarm();
  }

  togglePause(): void {
    const isPaused = this.race.togglePause();
    this.audio.setPaused(isPaused);
    if (isPaused) this.input.resetMobileInputs();
    this.input.clearCursorActions(isPaused);
    this.syncKeepAwake();
    this.telemetry.markDirty();
  }

  setPaused(paused: boolean): void {
    if ((this.race.phase === 'paused') === paused) return;
    if (paused && this.race.phase === 'finished') return;
    this.togglePause();
  }

  configureMobileOptions(opts: {
    mobileUiActive: boolean;
    rampCurve: SteeringRampCurve;
    hapticsEnabled: boolean;
    autoThrottle: boolean;
  }): void {
    this.hapticsEnabled = opts.hapticsEnabled;
    this.input.steeringRampCurve = opts.rampCurve;
    this.input.mobileAutoThrottle = opts.mobileUiActive && opts.autoThrottle;
    this.input.setMobileUiActive(opts.mobileUiActive);
    this.telemetry.markDirty();
  }

  resetMobileInputs(): void {
    this.input.resetMobileInputs();
  }

  triggerUiHaptic(kind: 'boost' | 'swarm' | 'collision' | 'tap' = 'tap'): void {
    triggerHaptic(kind, this.hapticsEnabled);
  }

  resetToLastCheckpoint(): void {
    if (this.race.phase !== 'racing') return;
    const pose = this.race.getCrashResetPose(this.sampler);
    this.physics.setPose(pose.position, pose.quaternion);
    this.snapAllTransforms(true);
    this.input.clearCursorActions(true);
    this.telemetry.markDirty();
  }

  restartRace(): void {
    this.physics.reset();
    this.ai.reset();
    this.race.restart('race');
    this.audio.setPaused(false);
    this.snapAllTransforms(true);
    this.input.resetMobileInputs();
    this.input.clearCursorActions(true);
    this.syncKeepAwake();
    this.telemetry.markDirty();
  }

  toggleFreeRoam(): void {
    this.race.setFreeRoam(this.race.phase !== 'freeroam');
    this.audio.setPaused(false);
    this.input.clearCursorActions();
    this.syncKeepAwake();
    this.telemetry.markDirty();
  }

  toggleAudio(): void {
    this.audio.toggleMute();
    this.telemetry.markDirty();
  }

  toggleCursorFlight(): void {
    this.input.toggleCursorEnabled();
    this.telemetry.markDirty();
  }

  toggleInvertY(): void {
    this.input.toggleInvertY();
    this.telemetry.markDirty();
  }

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    if (this.worker) this.worker.terminate();
    this.input.detach();
    window.removeEventListener('resize', this.handleResize);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.unbindAudioUnlockListeners();
    void setKeepAwake(false);
    if (this.reducedMotionQuery && typeof this.reducedMotionQuery.removeEventListener === 'function') {
      this.reducedMotionQuery.removeEventListener('change', this.handleReducedMotionChange);
    }
    this.reducedMotionQuery = null;
    this.audio.dispose();
    this.clipmaps?.dispose();
    this.structures?.dispose();
    this.instancedWorld?.dispose();
    this.jetVfx?.dispose();
    this.particles?.dispose();
    this.planarRefl?.dispose();
    this.pipeline?.dispose();
    this.skyDome?.dispose();
    this.iblManager?.dispose();
    this.playerRig?.dispose();
    this.aiRigs.forEach((r) => r.dispose());
    this.textures?.dispose();
    this.sharedGeos.forEach((g) => g.dispose());
    this.sharedMats.forEach((m) => m.dispose());
    if (this.renderer) {
      this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
      this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
      this.renderer.dispose();
      this.renderer.domElement.remove();
    }
  }
}
