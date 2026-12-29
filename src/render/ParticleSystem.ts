import * as THREE from 'three';

interface ParticlePoolData {
  mesh: THREE.Mesh;
  geo: THREE.InstancedBufferGeometry;
  offsetAttr: THREE.InstancedBufferAttribute;
  metaAttr: THREE.InstancedBufferAttribute; // x=size, y=alpha
  capacity: number;
  cursor: number;
  px: Float32Array;
  py: Float32Array;
  pz: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  vz: Float32Array;
  age: Float32Array;
  life: Float32Array;
  sizeStart: Float32Array;
  sizeEnd: Float32Array;
  activeCount: number;
}

interface ShockRingSlot {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  age: number;
  life: number;
  active: boolean;
}

function createSoftParticleMaterial(
  colorHex: number,
  additive: boolean,
  baseOpacity: number,
  hdrBoost = 1.45,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: {
      uColor: { value: new THREE.Color(colorHex) },
      uBaseOpacity: { value: baseOpacity },
      uLdrMode: { value: 0.0 },
      uHdrBoost: { value: hdrBoost },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aOffset;
      attribute vec2 aMeta; // x = world size, y = alpha
      varying vec2 vUv;
      varying float vAlpha;

      void main() {
        vUv = uv;
        vAlpha = aMeta.y;
        if (aMeta.y <= 0.001 || aMeta.x <= 0.001) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec4 mvCenter = viewMatrix * vec4(aOffset, 1.0);
        mvCenter.xy += position.xy * aMeta.x;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uBaseOpacity;
      uniform float uLdrMode;
      uniform float uHdrBoost;
      varying vec2 vUv;
      varying float vAlpha;

      void main() {
        vec2 d = vUv * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        float falloff = exp(-r2 * 3.1) * (1.0 - r2);
        float a = falloff * vAlpha * uBaseOpacity;
        float gain = mix(uHdrBoost, min(uHdrBoost, 1.08), uLdrMode);
        gl_FragColor = vec4(uColor * (1.0 + (1.0 - r2) * (gain - 1.0)), a);
      }
    `,
  });
}

function createWreckageMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0x524b47) },
      uEmber: { value: new THREE.Color(0xff6b2b) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aOffset;
      attribute vec2 aMeta; // x = size, y = lifeRemaining(0..1)
      varying vec2 vUv;
      varying float vHeat;
      void main() {
        vUv = uv;
        vHeat = aMeta.y;
        if (aMeta.y <= 0.001 || aMeta.x <= 0.001) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        float spin = (aOffset.x + aOffset.z) * 0.35 + aMeta.y * 12.0;
        float c = cos(spin);
        float s = sin(spin);
        vec2 p = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
        vec4 mvCenter = viewMatrix * vec4(aOffset, 1.0);
        mvCenter.xy += p * vec2(aMeta.x, aMeta.x * 0.55);
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uEmber;
      varying vec2 vUv;
      varying float vHeat;
      void main() {
        vec3 col = mix(uColor, uEmber * 1.4, pow(clamp(vHeat, 0.0, 1.0), 2.5));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

function createExplosionRingMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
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
        if (uAlpha <= 0.002) discard;
        vec2 d = vUv * 2.0 - 1.0;
        float r = length(d);
        float ring = smoothstep(0.55, 0.82, r) * (1.0 - smoothstep(0.84, 1.0, r));
        float gain = mix(2.2, 1.05, uLdrMode);
        vec3 col = mix(vec3(1.0, 0.55, 0.18), vec3(1.0, 0.92, 0.72), ring) * gain;
        gl_FragColor = vec4(col, ring * uAlpha);
      }
    `,
  });
}

function createGpuAmbientDustMesh(capacity: number): {
  mesh: THREE.Mesh;
  geo: THREE.InstancedBufferGeometry;
  mat: THREE.ShaderMaterial;
} {
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.attributes.position = base.attributes.position;
  geo.attributes.uv = base.attributes.uv;
  base.dispose();

  const seeds = new Float32Array(capacity * 4);
  for (let i = 0; i < capacity; i++) {
    seeds[i * 4] = Math.random();
    seeds[i * 4 + 1] = Math.random();
    seeds[i * 4 + 2] = Math.random();
    seeds[i * 4 + 3] = 0.65 + Math.random() * 1.15;
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = capacity;

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uJetPos: { value: new THREE.Vector3() },
      uAglFade: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime;
      uniform vec3 uJetPos;
      varying vec2 vUv;
      varying float vFade;
      void main() {
        vUv = uv;
        vec3 box = vec3(240.0, 72.0, 240.0);
        vec3 basePos = aSeed.xyz * box + vec3(uTime * 3.5, sin(uTime * 0.6 + aSeed.x * 12.0) * 4.0, uTime * 2.1);
        vec3 wrapped = mod(basePos - uJetPos + box * 0.5, box) - box * 0.5 + uJetPos;
        wrapped.y = max(1.8, wrapped.y);
        float dist = length(wrapped - uJetPos);
        vFade = smoothstep(120.0, 28.0, dist) * smoothstep(4.0, 14.0, dist);
        vec4 mvCenter = viewMatrix * vec4(wrapped, 1.0);
        mvCenter.xy += position.xy * aSeed.w * 2.2;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAglFade;
      varying vec2 vUv;
      varying float vFade;
      void main() {
        vec2 d = vUv * 2.0 - 1.0;
        float r2 = dot(d, d);
        if (r2 > 1.0) discard;
        float a = exp(-r2 * 2.8) * (1.0 - r2) * vFade * uAglFade * 0.22;
        gl_FragColor = vec4(vec3(0.92, 0.86, 0.74), a);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'GpuWrappedDustMotes';
  mesh.frustumCulled = false; // Mandatory so Three.js never culls volume away from (0, 0, 0)
  mesh.renderOrder = 2;
  return { mesh, geo, mat };
}

function createGpuSpeedStreaksMesh(capacity: number): {
  mesh: THREE.Mesh;
  geo: THREE.InstancedBufferGeometry;
  mat: THREE.ShaderMaterial;
} {
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.attributes.position = base.attributes.position;
  geo.attributes.uv = base.attributes.uv;
  base.dispose();

  const seeds = new Float32Array(capacity * 4);
  for (let i = 0; i < capacity; i++) {
    seeds[i * 4] = Math.random();
    seeds[i * 4 + 1] = Math.random();
    seeds[i * 4 + 2] = Math.random();
    seeds[i * 4 + 3] = 0.6 + Math.random() * 0.9;
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = capacity;

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uJetPos: { value: new THREE.Vector3() },
      uJetVelDir: { value: new THREE.Vector3(0, 0, -1) },
      uSpeedFactor: { value: 0.0 },
      uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform vec3 uJetPos;
      uniform vec3 uJetVelDir;
      uniform float uSpeedFactor;
      uniform float uTime;
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        vUv = uv;
        vec3 box = vec3(92.0, 48.0, 128.0);
        vec3 drift = aSeed.xyz * box - uJetVelDir * uTime * 35.0;
        vec3 wrapped = mod(drift - uJetPos + box * 0.5, box) - box * 0.5 + uJetPos;
        vec3 rel = wrapped - uJetPos;
        float dist = length(rel);
        // Keep streaks in a peripheral tunnel around canopy without obscuring center sightline
        float radialMask = smoothstep(5.5, 16.0, dist) * smoothstep(68.0, 26.0, dist);
        vAlpha = radialMask * uSpeedFactor;
        if (vAlpha <= 0.005) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vec3 fwd = normalize(uJetVelDir);
        vec3 upRef = abs(fwd.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
        vec3 right = normalize(cross(upRef, fwd));
        float len = (5.5 + uSpeedFactor * 14.0) * aSeed.w;
        float width = 0.09 * aSeed.w;
        vec3 worldPos = wrapped + fwd * (position.y * len) + right * (position.x * width);
        gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying float vAlpha;
      void main() {
        float along = sin(clamp(vUv.y, 0.0, 1.0) * 3.14159);
        float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
        float a = along * across * vAlpha * 0.28;
        gl_FragColor = vec4(vec3(0.75, 0.92, 1.0), a);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'GpuWrappedSpeedStreaks';
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return { mesh, geo, mat };
}

/**
 * Strict Object-Pooled Billboarded & GPU-Wrapped Particle System:
 * - Zero JS updates for ambient dust motes and canopy speed streaks (wrapped in GLSL)
 * - Dedicated wreckage & additive spark streak pools
 * - Multi-stage explosion: flash core + expanding shockwave ring + smoke plume + sparks + wreckage
 * - Safe LDR-Mode intensity clamping to avoid whiteouts on UnsignedByteType targets
 */
export class ParticleSystem {
  readonly group = new THREE.Group();
  readonly speedStreaksMesh: THREE.Mesh;

  private readonly exhaust: ParticlePoolData;
  private readonly smoke: ParticlePoolData;
  private readonly sparks: ParticlePoolData;
  private readonly streaks: ParticlePoolData;
  private readonly wreckage: ParticlePoolData;
  private readonly flash: ParticlePoolData;
  private readonly shockRings: ShockRingSlot[] = [];

  private readonly ambientDustGeo: THREE.InstancedBufferGeometry;
  private readonly ambientDustMat: THREE.ShaderMaterial;
  private readonly ambientDustCapacity = 220;

  private readonly speedStreaksGeo: THREE.InstancedBufferGeometry;
  private readonly speedStreaksMat: THREE.ShaderMaterial;
  private readonly speedStreaksCapacity = 140;

  private readonly ringGeo: THREE.PlaneGeometry;
  private readonly mats: THREE.ShaderMaterial[] = [];
  private poolScale = 1.0;
  private ldrMode = false;

  totalActive = 0;

  constructor() {
    this.group.name = 'PooledParticles';

    const exhaustMat = createSoftParticleMaterial(0x7ae8ff, true, 0.85, 1.5);
    const smokeMat = createSoftParticleMaterial(0xdbe6f2, false, 0.44, 1.15);
    const sparkMat = createSoftParticleMaterial(0xffaa3b, true, 1.0, 1.9);
    const streakMat = createSoftParticleMaterial(0x52f2c8, true, 0.95, 1.7);
    const wreckageMat = createWreckageMaterial();
    const flashMat = createSoftParticleMaterial(0xfff1c9, true, 0.95, 2.8);
    this.mats.push(exhaustMat, smokeMat, sparkMat, streakMat, wreckageMat, flashMat);

    this.exhaust = this.createPool(exhaustMat, 512, 5);
    this.smoke = this.createPool(smokeMat, 900, 4);
    this.sparks = this.createPool(sparkMat, 360, 6);
    this.streaks = this.createPool(streakMat, 220, 6);
    this.wreckage = this.createPool(wreckageMat, 140, 4);
    this.flash = this.createPool(flashMat, 24, 7);

    // Expanding shockwave rings pool (multi-stage explosions)
    this.ringGeo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 6; i++) {
      const rMat = createExplosionRingMaterial();
      const mesh = new THREE.Mesh(this.ringGeo, rMat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 6;
      this.group.add(mesh);
      this.shockRings.push({ mesh, mat: rMat, age: 99, life: 0.62, active: false });
      this.mats.push(rMat);
    }

    // GPU-wrapped ambient dust motes & canopy speed streaks (zero per-frame JS matrix updates)
    const dustWrap = createGpuAmbientDustMesh(this.ambientDustCapacity);
    this.ambientDustGeo = dustWrap.geo;
    this.ambientDustMat = dustWrap.mat;
    this.group.add(dustWrap.mesh);
    this.mats.push(dustWrap.mat);

    const streaksWrap = createGpuSpeedStreaksMesh(this.speedStreaksCapacity);
    this.speedStreaksMesh = streaksWrap.mesh;
    this.speedStreaksGeo = streaksWrap.geo;
    this.speedStreaksMat = streaksWrap.mat;
    this.group.add(streaksWrap.mesh);
    this.mats.push(streaksWrap.mat);
  }

  private createPool(mat: THREE.ShaderMaterial, capacity: number, renderOrder: number): ParticlePoolData {
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.attributes.position = base.attributes.position;
    geo.attributes.uv = base.attributes.uv;
    base.dispose();

    const offsets = new Float32Array(capacity * 3);
    const meta = new Float32Array(capacity * 2);
    const offsetAttr = new THREE.InstancedBufferAttribute(offsets, 3);
    offsetAttr.setUsage(THREE.DynamicDrawUsage);
    const metaAttr = new THREE.InstancedBufferAttribute(meta, 2);
    metaAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aOffset', offsetAttr);
    geo.setAttribute('aMeta', metaAttr);
    geo.instanceCount = capacity;

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = renderOrder;
    this.group.add(mesh);

    return {
      mesh,
      geo,
      offsetAttr,
      metaAttr,
      capacity,
      cursor: 0,
      px: new Float32Array(capacity),
      py: new Float32Array(capacity),
      pz: new Float32Array(capacity),
      vx: new Float32Array(capacity),
      vy: new Float32Array(capacity),
      vz: new Float32Array(capacity),
      age: new Float32Array(capacity).fill(999),
      life: new Float32Array(capacity).fill(1),
      sizeStart: new Float32Array(capacity),
      sizeEnd: new Float32Array(capacity),
      activeCount: 0,
    };
  }

  setLdrMode(isLdr: boolean): void {
    this.ldrMode = isLdr;
    const v = isLdr ? 1.0 : 0.0;
    for (let i = 0; i < this.mats.length; i++) {
      if (this.mats[i].uniforms.uLdrMode) {
        this.mats[i].uniforms.uLdrMode.value = v;
      }
    }
  }

  setPoolScale(scale: number): void {
    this.poolScale = Math.max(0.25, Math.min(1.5, scale));
    const factor = Math.min(1, this.poolScale);
    this.ambientDustGeo.instanceCount = Math.max(32, Math.floor(this.ambientDustCapacity * factor));
    this.speedStreaksGeo.instanceCount = Math.max(24, Math.floor(this.speedStreaksCapacity * factor));
  }

  setEnabled(enabled: boolean): void {
    this.group.visible = enabled;
  }

  updateAmbient(
    timeSec: number,
    jetPos: THREE.Vector3,
    jetVelDir: THREE.Vector3,
    speedFactor: number,
    aglM: number,
  ): void {
    this.ambientDustMat.uniforms.uTime.value = timeSec;
    this.ambientDustMat.uniforms.uJetPos.value.copy(jetPos);
    const aglFade = Math.max(0, Math.min(1, 1 - (aglM - 25) / 85));
    this.ambientDustMat.uniforms.uAglFade.value = aglFade;

    this.speedStreaksMat.uniforms.uTime.value = timeSec;
    this.speedStreaksMat.uniforms.uJetPos.value.copy(jetPos);
    this.speedStreaksMat.uniforms.uJetVelDir.value.copy(jetVelDir);
    this.speedStreaksMat.uniforms.uSpeedFactor.value = Math.max(0, Math.min(1, speedFactor));
  }

  private spawn(
    pool: ParticlePoolData,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    sizeStart: number,
    sizeEnd: number,
  ): void {
    const limit = Math.max(16, Math.min(pool.capacity, Math.floor(pool.capacity * Math.min(1, this.poolScale))));
    const idx = pool.cursor % limit;
    pool.cursor = (idx + 1) % limit;

    pool.px[idx] = x;
    pool.py[idx] = y;
    pool.pz[idx] = z;
    pool.vx[idx] = vx;
    pool.vy[idx] = vy;
    pool.vz[idx] = vz;
    pool.age[idx] = 0;
    pool.life[idx] = life;
    pool.sizeStart[idx] = sizeStart;
    pool.sizeEnd[idx] = sizeEnd;
  }

  emitExhaust(pos: THREE.Vector3, dir: THREE.Vector3, boosting: boolean): void {
    const spd = boosting ? 58 : 26;
    this.spawn(
      this.exhaust,
      pos.x,
      pos.y,
      pos.z,
      dir.x * spd + (Math.random() - 0.5) * 2.2,
      dir.y * spd + (Math.random() - 0.5) * 2.2,
      dir.z * spd,
      boosting ? 0.22 : 0.14,
      boosting ? 1.85 : 1.05,
      boosting ? 5.2 : 2.6,
    );
  }

  emitSmoke(pos: THREE.Vector3, dir: THREE.Vector3): void {
    this.spawn(
      this.smoke,
      pos.x,
      pos.y,
      pos.z,
      -dir.x * 6 + (Math.random() - 0.5) * 5,
      -dir.y * 6 + 3.5 + Math.random() * 3,
      -dir.z * 6 + (Math.random() - 0.5) * 5,
      1.75,
      2.2,
      13.5,
    );
    // Subtle glowing core ember along missile plume
    if (Math.random() < 0.5) {
      this.spawn(
        this.sparks,
        pos.x,
        pos.y,
        pos.z,
        -dir.x * 16 + (Math.random() - 0.5) * 6,
        -dir.y * 16 + (Math.random() - 0.5) * 6,
        -dir.z * 16 + (Math.random() - 0.5) * 6,
        0.22,
        1.6,
        0.2,
      );
    }
  }

  emitGatePassSparks(pos: THREE.Vector3, forward: THREE.Vector3): void {
    const count = 24;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      const rx = Math.cos(ang) * 44;
      const ry = Math.sin(ang) * 44;
      this.spawn(
        this.streaks,
        pos.x + Math.cos(ang) * 7,
        pos.y + Math.sin(ang) * 7,
        pos.z,
        rx + forward.x * 35,
        ry + forward.y * 35,
        forward.z * 35 + (Math.random() - 0.5) * 14,
        0.42 + Math.random() * 0.25,
        3.6,
        0.4,
      );
    }
  }

  emitExplosion(pos: THREE.Vector3, scale = 1.0): void {
    // 1. Flash core billboard (clamped under LDR-Safe)
    const flashSize = (this.ldrMode ? 22 : 30) * scale;
    this.spawn(this.flash, pos.x, pos.y, pos.z, 0, 1.5, 0, 0.22, flashSize * 0.45, flashSize);

    // 2. Expanding shockwave ring
    for (let i = 0; i < this.shockRings.length; i++) {
      const slot = this.shockRings[i];
      if (!slot.active) {
        slot.active = true;
        slot.age = 0;
        slot.life = 0.58;
        slot.mesh.position.copy(pos);
        slot.mesh.scale.set(4 * scale, 4 * scale, 1);
        slot.mesh.visible = true;
        break;
      }
    }

    // 3. Lingering embers & sparks
    const sparkCount = Math.round(28 * scale);
    for (let i = 0; i < sparkCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const spd = (28 + Math.random() * 105) * scale;
      this.spawn(
        this.sparks,
        pos.x,
        pos.y,
        pos.z,
        Math.sin(phi) * Math.cos(theta) * spd,
        Math.cos(phi) * spd,
        Math.sin(phi) * Math.sin(theta) * spd,
        0.5 + Math.random() * 0.65,
        4.6 * scale,
        0.4,
      );
    }

    // 4. Tumbling wreckage shards
    const shardCount = Math.round(14 * scale);
    for (let i = 0; i < shardCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const spd = 18 + Math.random() * 58;
      this.spawn(
        this.wreckage,
        pos.x + (Math.random() - 0.5) * 4,
        pos.y + (Math.random() - 0.5) * 4,
        pos.z + (Math.random() - 0.5) * 4,
        Math.cos(theta) * spd,
        14 + Math.random() * 38,
        Math.sin(theta) * spd,
        1.15 + Math.random() * 0.7,
        2.1 * scale,
        0.8 * scale,
      );
    }

    // 5. Rising billowing smoke plume
    const smokeCount = Math.round(18 * scale);
    for (let i = 0; i < smokeCount; i++) {
      this.spawn(
        this.smoke,
        pos.x + (Math.random() - 0.5) * 7,
        pos.y + (Math.random() - 0.5) * 7,
        pos.z + (Math.random() - 0.5) * 7,
        (Math.random() - 0.5) * 20,
        8 + Math.random() * 18,
        (Math.random() - 0.5) * 20,
        2.2,
        7.5 * scale,
        28.0 * scale,
      );
    }
  }

  emitBurst(pos: THREE.Vector3, count = 26): void {
    this.emitExplosion(pos, Math.max(0.65, Math.min(1.4, count / 28)));
  }

  step(dt: number, cameraQuat?: THREE.Quaternion): void {
    if (!this.group.visible) {
      this.totalActive = 0;
      return;
    }
    const a = this.stepPool(this.exhaust, dt, 0.92, 0);
    const b = this.stepPool(this.smoke, dt, 0.94, 2.2);
    const c = this.stepPool(this.sparks, dt, 0.9, -28);
    const d = this.stepPool(this.streaks, dt, 0.89, 0);
    const e = this.stepPool(this.wreckage, dt, 0.96, -34);
    const f = this.stepPool(this.flash, dt, 0.9, 0);
    this.totalActive = a + b + c + d + e + f;

    for (let i = 0; i < this.shockRings.length; i++) {
      const slot = this.shockRings[i];
      if (!slot.active) continue;
      slot.age += dt;
      if (slot.age >= slot.life) {
        slot.active = false;
        slot.mesh.visible = false;
        slot.mat.uniforms.uAlpha.value = 0;
        continue;
      }
      const t = slot.age / slot.life;
      const rad = 4 + Math.pow(t, 0.55) * 78;
      slot.mesh.scale.set(rad, rad, 1);
      if (cameraQuat) slot.mesh.quaternion.copy(cameraQuat);
      slot.mat.uniforms.uAlpha.value = (1 - t) * (1 - t) * 0.85;
    }
  }

  private stepPool(pool: ParticlePoolData, dt: number, drag: number, gravityY: number): number {
    let active = 0;
    const damp = Math.pow(drag, dt * 60);
    const offArr = pool.offsetAttr.array as Float32Array;
    const metaArr = pool.metaAttr.array as Float32Array;

    for (let i = 0; i < pool.capacity; i++) {
      if (pool.age[i] >= pool.life[i]) {
        metaArr[i * 2] = 0;
        metaArr[i * 2 + 1] = 0;
        continue;
      }

      pool.age[i] += dt;
      if (pool.age[i] >= pool.life[i]) {
        metaArr[i * 2] = 0;
        metaArr[i * 2 + 1] = 0;
        continue;
      }

      pool.vx[i] *= damp;
      pool.vy[i] = pool.vy[i] * damp + gravityY * dt;
      pool.vz[i] *= damp;
      pool.px[i] += pool.vx[i] * dt;
      pool.py[i] += pool.vy[i] * dt;
      pool.pz[i] += pool.vz[i] * dt;

      const t = pool.age[i] / pool.life[i];
      const sc = pool.sizeStart[i] + (pool.sizeEnd[i] - pool.sizeStart[i]) * t;
      const alpha = (1 - t) * (1 - t) * Math.min(1, t * 8);

      const o3 = i * 3;
      offArr[o3] = pool.px[i];
      offArr[o3 + 1] = pool.py[i];
      offArr[o3 + 2] = pool.pz[i];

      const o2 = i * 2;
      metaArr[o2] = sc;
      metaArr[o2 + 1] = alpha;
      active++;
    }

    pool.offsetAttr.needsUpdate = true;
    pool.metaAttr.needsUpdate = true;
    pool.activeCount = active;
    return active;
  }

  reset(): void {
    const pools = [this.exhaust, this.smoke, this.sparks, this.streaks, this.wreckage, this.flash];
    for (let p = 0; p < pools.length; p++) {
      pools[p].age.fill(999);
      (pools[p].metaAttr.array as Float32Array).fill(0);
      pools[p].metaAttr.needsUpdate = true;
      pools[p].activeCount = 0;
    }
    for (let i = 0; i < this.shockRings.length; i++) {
      this.shockRings[i].active = false;
      this.shockRings[i].age = 99;
      this.shockRings[i].mesh.visible = false;
      this.shockRings[i].mat.uniforms.uAlpha.value = 0;
    }
    this.speedStreaksMat.uniforms.uSpeedFactor.value = 0;
    this.totalActive = 0;
  }

  dispose(): void {
    [this.exhaust, this.smoke, this.sparks, this.streaks, this.wreckage, this.flash].forEach((p) =>
      p.geo.dispose(),
    );
    this.ringGeo.dispose();
    this.ambientDustGeo.dispose();
    this.speedStreaksGeo.dispose();
    this.mats.forEach((m) => m.dispose());
  }
}
