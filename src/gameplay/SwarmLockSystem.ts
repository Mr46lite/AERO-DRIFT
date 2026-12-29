import * as THREE from 'three';
import { FLIGHT_CONFIG } from '../config/flightConfig';
import { SCRATCH } from '../physics/scratch';

export type SwarmLockState = 'NO_TARGET' | 'LOCKED' | 'BLOCKED_MULTI' | 'COOLDOWN';

export interface SwarmCandidateInput {
  id: string;
  position: THREE.Vector3;
  alive: boolean;
}

export interface SwarmLockSnapshot {
  state: SwarmLockState;
  /** Button pops up ONLY when all toggle conditions are satisfied (sole target in cone & ready). */
  canShowButton: boolean;
  /** Separate armed flag toggled by Q / button; resets if sole lock breaks past grace window. */
  armed: boolean;
  /** True only when armed AND sole target locked AND off cooldown. */
  canFire: boolean;
  lockedTargetId: string | null;
  candidateIds: string[];
  cooldownRemaining: number;
  coneHalfAngleDeg: number;
  maxRange: number;
}

const DISARM_GRACE_SEC = 0.22; // 220 ms grace window on transient 0-target cone jitter

/**
 * Enforces the Swarm lock-on rule:
 * - Only a sole jet directly inside the forward dot-product cone & corridor
 *   (and within min/max range) satisfies the lock/pop-up conditions.
 * - 0 targets -> NO_TARGET (button hidden, cannot arm or fire); if already armed,
 *   retains lock for up to 220 ms of transient 0-target cone jitter while locked target stays alive.
 * - 2+ targets -> instant BLOCKED_MULTI (zero grace, button hidden, disarms immediately).
 * - Arming (Q / HUD button / LMB) is strictly separated from firing (F / Space / Fire button / LMB).
 */
export class SwarmLockSystem {
  private armed = false;
  private cooldownRemaining = 0;
  private disarmGraceTimer = 0;
  private state: SwarmLockState = 'NO_TARGET';
  private lockedTargetId: string | null = null;
  private readonly candidateIds: string[] = [];

  readonly coneHalfAngleDeg = FLIGHT_CONFIG.swarm.coneHalfAngleDeg;
  readonly coneCosThreshold = FLIGHT_CONFIG.swarm.coneCosThreshold;
  readonly minRange = FLIGHT_CONFIG.swarm.minRange;
  readonly maxRange = FLIGHT_CONFIG.swarm.maxRange;
  readonly maxLateralCorridor = FLIGHT_CONFIG.swarm.maxLateralCorridor;
  readonly disarmGraceSec = DISARM_GRACE_SEC;

  reset(): void {
    this.armed = false;
    this.cooldownRemaining = 0;
    this.disarmGraceTimer = 0;
    this.state = 'NO_TARGET';
    this.lockedTargetId = null;
    this.candidateIds.length = 0;
  }

  evaluate(
    playerPos: THREE.Vector3,
    playerQuat: THREE.Quaternion,
    targets: readonly SwarmCandidateInput[],
    dt: number,
  ): SwarmLockSnapshot {
    if (this.cooldownRemaining > 0) {
      this.cooldownRemaining = Math.max(0, this.cooldownRemaining - dt);
    }

    const fwd = SCRATCH.v0.set(0, 0, -1).applyQuaternion(playerQuat).normalize();
    this.candidateIds.length = 0;
    let prevLockedAlive = false;

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      if (!t.alive) continue;
      if (t.id === this.lockedTargetId) {
        prevLockedAlive = true;
      }

      const toTarget = SCRATCH.v1.subVectors(t.position, playerPos);
      const dist = toTarget.length();
      if (dist < this.minRange || dist > this.maxRange) continue;

      const invDist = 1 / dist;
      const forwardProj = toTarget.dot(fwd);
      if (forwardProj <= 0) continue;

      const dot = forwardProj * invDist;
      if (dot < this.coneCosThreshold) continue;

      // Secondary lateral corridor cap so very distant wide targets stay cleanly in front
      const lateralSq = Math.max(0, dist * dist - forwardProj * forwardProj);
      if (lateralSq > this.maxLateralCorridor * this.maxLateralCorridor) continue;

      this.candidateIds.push(t.id);
    }

    if (this.cooldownRemaining > 0) {
      this.state = 'COOLDOWN';
      this.lockedTargetId = null;
      this.armed = false;
      this.disarmGraceTimer = 0;
    } else if (this.candidateIds.length >= 2) {
      // Instant BLOCKED_MULTI on 2+ targets (zero grace window)
      this.state = 'BLOCKED_MULTI';
      this.lockedTargetId = null;
      this.armed = false;
      this.disarmGraceTimer = 0;
    } else if (this.candidateIds.length === 1) {
      this.state = 'LOCKED';
      this.lockedTargetId = this.candidateIds[0];
      this.disarmGraceTimer = 0;
    } else {
      // 0 targets in cone: hold armed lock for up to 220 ms against transient jitter
      if (this.armed && this.lockedTargetId !== null && prevLockedAlive) {
        this.disarmGraceTimer += Math.max(0, dt);
        if (this.disarmGraceTimer < DISARM_GRACE_SEC) {
          this.state = 'LOCKED';
        } else {
          this.state = 'NO_TARGET';
          this.lockedTargetId = null;
          this.armed = false;
          this.disarmGraceTimer = 0;
        }
      } else {
        this.state = 'NO_TARGET';
        this.lockedTargetId = null;
        this.armed = false;
        this.disarmGraceTimer = 0;
      }
    }

    return this.getSnapshot();
  }

  /**
   * Toggle Swarm arming (Q / popped-up HUD button / LMB).
   * Refuses to arm when conditions aren't satisfied (0 or 2+ jets, or cooldown).
   */
  toggleArm(): boolean {
    if (this.state !== 'LOCKED' || this.lockedTargetId === null || this.cooldownRemaining > 0) {
      this.armed = false;
      this.disarmGraceTimer = 0;
      return false;
    }
    this.armed = !this.armed;
    if (!this.armed) {
      this.disarmGraceTimer = 0;
    }
    return this.armed;
  }

  /**
   * Attempt to fire the homing salvo (F / Space / Fire button / LMB when armed).
   * Strictly requires armed === true AND active sole target lock.
   */
  consumeFire(): string | null {
    if (
      !this.armed ||
      this.state !== 'LOCKED' ||
      this.lockedTargetId === null ||
      this.cooldownRemaining > 0
    ) {
      return null;
    }
    const targetId = this.lockedTargetId;
    this.armed = false;
    this.disarmGraceTimer = 0;
    this.state = 'COOLDOWN';
    this.lockedTargetId = null;
    this.cooldownRemaining = FLIGHT_CONFIG.swarm.salvoCooldown;
    return targetId;
  }

  getSnapshot(): SwarmLockSnapshot {
    const canShowButton =
      this.state === 'LOCKED' &&
      this.lockedTargetId !== null &&
      this.cooldownRemaining <= 0;
    const canFire = canShowButton && this.armed;
    return {
      state: this.state,
      canShowButton,
      armed: this.armed,
      canFire,
      lockedTargetId: this.lockedTargetId,
      candidateIds: this.candidateIds.slice(),
      cooldownRemaining: this.cooldownRemaining,
      coneHalfAngleDeg: this.coneHalfAngleDeg,
      maxRange: this.maxRange,
    };
  }
}
