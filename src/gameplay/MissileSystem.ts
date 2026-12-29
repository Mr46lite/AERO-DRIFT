import * as THREE from 'three';
import { FLIGHT_CONFIG } from '../config/flightConfig';
import { clamp } from '../core/SeededRandom';
import { SCRATCH } from '../physics/scratch';

export interface MissileSlot {
  active: boolean;
  targetId: string;
  age: number;
  spreadAngle: number;
  position: THREE.Vector3;
  prevPosition: THREE.Vector3;
  quaternion: THREE.Quaternion;
  prevQuaternion: THREE.Quaternion;
  speed: number;
  smokeTimer: number;
}

export interface MissileTargetLookup {
  getTargetPosition(id: string, out: THREE.Vector3): boolean;
  onTargetHit(id: string, impactPos: THREE.Vector3): void;
}

export interface MissileEffectsCallback {
  onSmoke(pos: THREE.Vector3, dir: THREE.Vector3): void;
  onImpact(pos: THREE.Vector3): void;
}

/**
 * Fixed-capacity object-pooled homing missile system.
 * Uses Quaternion.slerp steering toward the locked target with lateral launch fan-out
 * and prev/curr transform interpolation. Zero runtime heap allocations.
 */
export class MissileSystem {
  readonly pool: MissileSlot[] = [];
  activeCount = 0;

  constructor(poolSize: number = FLIGHT_CONFIG.swarm.missilePoolSize) {
    for (let i = 0; i < poolSize; i++) {
      this.pool.push({
        active: false,
        targetId: '',
        age: 0,
        spreadAngle: 0,
        position: new THREE.Vector3(),
        prevPosition: new THREE.Vector3(),
        quaternion: new THREE.Quaternion(),
        prevQuaternion: new THREE.Quaternion(),
        speed: FLIGHT_CONFIG.swarm.missileSpeed,
        smokeTimer: 0,
      });
    }
  }

  reset(): void {
    for (let i = 0; i < this.pool.length; i++) {
      this.pool[i].active = false;
      this.pool[i].targetId = '';
      this.pool[i].age = 0;
    }
    this.activeCount = 0;
  }

  snapPrevToCurrent(): void {
    for (let i = 0; i < this.pool.length; i++) {
      const m = this.pool[i];
      m.prevPosition.copy(m.position);
      m.prevQuaternion.copy(m.quaternion);
    }
  }

  launchSalvo(
    originPos: THREE.Vector3,
    originQuat: THREE.Quaternion,
    initialSpeed: number,
    targetId: string,
    count = FLIGHT_CONFIG.swarm.missilesPerSalvo,
  ): number {
    let spawned = 0;
    for (let i = 0; i < this.pool.length && spawned < count; i++) {
      const m = this.pool[i];
      if (m.active) continue;

      const slotFrac = count > 1 ? spawned / (count - 1) : 0.5;
      const angle = (spawned / count) * Math.PI * 2 + 0.35;
      const side = (slotFrac - 0.5) * 6.4;

      SCRATCH.v0.set(side, -1.6 + Math.sin(angle) * 0.9, -2.5).applyQuaternion(originQuat);
      m.position.copy(originPos).add(SCRATCH.v0);
      m.prevPosition.copy(m.position);

      // Slight radial launch dispersion so the salvo arcs outward into a cinematic swarm
      SCRATCH.v1.set(Math.cos(angle) * 0.32, Math.sin(angle) * 0.24 + 0.14, -1).normalize();
      SCRATCH.q0.setFromUnitVectors(SCRATCH.v2.set(0, 0, -1), SCRATCH.v1);
      m.quaternion.copy(originQuat).multiply(SCRATCH.q0).normalize();
      m.prevQuaternion.copy(m.quaternion);

      m.active = true;
      m.targetId = targetId;
      m.age = 0;
      m.spreadAngle = angle;
      m.speed = Math.max(initialSpeed + 180, FLIGHT_CONFIG.swarm.missileSpeed * 0.72);
      m.smokeTimer = 0;
      spawned++;
    }
    this.recount();
    return spawned;
  }

  step(dt: number, lookup: MissileTargetLookup, fx: MissileEffectsCallback): void {
    const cfg = FLIGHT_CONFIG.swarm;
    const hitDistSq = cfg.missileHitRadius * cfg.missileHitRadius;
    let alive = 0;

    for (let i = 0; i < this.pool.length; i++) {
      const m = this.pool[i];
      if (!m.active) continue;

      m.prevPosition.copy(m.position);
      m.prevQuaternion.copy(m.quaternion);
      m.age += dt;

      if (m.age >= cfg.missileLifetime) {
        m.active = false;
        continue;
      }

      // Accelerate to cruise homing speed
      m.speed = Math.min(cfg.missileSpeed, m.speed + 260 * dt);

      const hasTarget = lookup.getTargetPosition(m.targetId, SCRATCH.v0);
      if (hasTarget) {
        // Fan-out curve dissolves cleanly over the first 0.55s into laser-sharp homing
        const swarmArc = Math.max(0, 1 - m.age / 0.65);
        const arcRadius = swarmArc * 42;
        SCRATCH.v1.set(
          Math.cos(m.spreadAngle + m.age * 3.8) * arcRadius,
          Math.sin(m.spreadAngle + m.age * 3.8) * arcRadius,
          0,
        );
        SCRATCH.v2.copy(SCRATCH.v0).add(SCRATCH.v1).sub(m.position);
        const dist = SCRATCH.v2.length();
        if (dist > 0.001) {
          SCRATCH.v2.multiplyScalar(1 / dist);
          // Desired orientation looking along -Z toward target
          SCRATCH.q0.setFromUnitVectors(SCRATCH.v3.set(0, 0, -1), SCRATCH.v2);
          const turnAlpha = 1 - Math.exp(-cfg.missileTurnRate * (1 + m.age * 0.9) * dt);
          m.quaternion.slerp(SCRATCH.q0, clamp(turnAlpha, 0, 1)).normalize();
        }
      }

      // Advance missile forward along -Z
      const fwd = SCRATCH.v4.set(0, 0, -1).applyQuaternion(m.quaternion);
      m.position.addScaledVector(fwd, m.speed * dt);

      // Emit pooled smoke trail at fixed spacing
      m.smokeTimer += dt;
      if (m.smokeTimer >= 0.022) {
        m.smokeTimer = 0;
        fx.onSmoke(m.position, fwd);
      }

      // Proximity detonation check against target
      if (hasTarget) {
        const dx = m.position.x - SCRATCH.v0.x;
        const dy = m.position.y - SCRATCH.v0.y;
        const dz = m.position.z - SCRATCH.v0.z;
        if (dx * dx + dy * dy + dz * dz <= hitDistSq) {
          m.active = false;
          fx.onImpact(SCRATCH.v0);
          lookup.onTargetHit(m.targetId, SCRATCH.v0);
          continue;
        }
      }

      alive++;
    }

    this.activeCount = alive;
  }

  private recount(): void {
    let n = 0;
    for (let i = 0; i < this.pool.length; i++) {
      if (this.pool[i].active) n++;
    }
    this.activeCount = n;
  }
}
