import * as THREE from 'three';
import { FLIGHT_CONFIG } from '../config/flightConfig';
import { clamp, lerp } from '../core/SeededRandom';
import { SCRATCH } from './scratch';

export interface FlightInputState {
  pitch: number; // -1..1 (+1 = pitch up)
  roll: number; // -1..1 (+1 = bank right)
  yaw: number; // -1..1 (+1 = yaw right)
  throttleDelta: number; // -1..1
  boost: boolean;
  brake: boolean;
}

/**
 * Gimbal-lock-free quaternion flight physics running at fixed 120 Hz.
 * Stores prev/curr states so the render loop interpolates smoothly at any display Hz.
 */
export class FlightPhysics {
  // Current physics tick state
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  readonly angularVelocity = new THREE.Vector3(); // body-space: x=pitch, y=yaw, z=roll

  // Previous tick state for accumulator interpolation
  readonly prevPosition = new THREE.Vector3();
  readonly prevQuaternion = new THREE.Quaternion();

  speed: number = FLIGHT_CONFIG.cruiseSpeed;
  prevSpeed: number = FLIGHT_CONFIG.cruiseSpeed;
  throttle = 0.56;
  boostEnergy = 1.0;
  boosting = false;
  braking = false;
  gLoad = 1.0;
  aoaRad = 0.0;
  mach = 0.51;
  headingDeg = 0;

  // Smoothed visual control surface inputs (-1..1)
  smoothedPitch = 0;
  smoothedRoll = 0;
  smoothedYaw = 0;

  constructor() {
    this.reset();
  }

  reset(): void {
    const [sx, sy, sz] = FLIGHT_CONFIG.spawnPosition;
    this.position.set(sx, sy, sz);
    this.prevPosition.copy(this.position);
    this.quaternion.identity(); // Facing -Z, Up +Y
    this.prevQuaternion.copy(this.quaternion);
    this.speed = FLIGHT_CONFIG.cruiseSpeed;
    this.prevSpeed = this.speed;
    this.velocity.set(0, 0, -this.speed);
    this.angularVelocity.set(0, 0, 0);
    this.throttle = 0.56;
    this.boostEnergy = 1.0;
    this.boosting = false;
    this.braking = false;
    this.gLoad = 1.0;
    this.aoaRad = 0;
    this.mach = this.speed / FLIGHT_CONFIG.speedOfSound;
    this.headingDeg = 0;
    this.smoothedPitch = 0;
    this.smoothedRoll = 0;
    this.smoothedYaw = 0;
  }

  snapPrevToCurrent(): void {
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
    this.prevSpeed = this.speed;
  }

  setPose(position: THREE.Vector3, quaternion: THREE.Quaternion, speed = FLIGHT_CONFIG.cruiseSpeed): void {
    this.position.copy(position);
    this.quaternion.copy(quaternion).normalize();
    this.speed = clamp(speed, FLIGHT_CONFIG.minSpeed, FLIGHT_CONFIG.maxNormalSpeed);
    const fwd = SCRATCH.v0.set(0, 0, -1).applyQuaternion(this.quaternion).normalize();
    this.velocity.copy(fwd).multiplyScalar(this.speed);
    this.angularVelocity.set(0, 0, 0);
    this.boosting = false;
    this.braking = false;
    this.gLoad = 1.0;
    this.aoaRad = 0;
    this.mach = this.speed / FLIGHT_CONFIG.speedOfSound;
    this.headingDeg = (Math.atan2(fwd.x, -fwd.z) * (180 / Math.PI) + 360) % 360;
    this.smoothedPitch = 0;
    this.smoothedRoll = 0;
    this.smoothedYaw = 0;
    this.snapPrevToCurrent();
  }

  adjustThrottle(delta: number): void {
    if (!Number.isFinite(delta) || delta === 0) return;
    this.throttle = clamp(this.throttle + delta, 0.15, 1.0);
  }

  step(input: FlightInputState, dt: number): void {
    // Snapshot previous state for render interpolation
    this.prevPosition.copy(this.position);
    this.prevQuaternion.copy(this.quaternion);
    this.prevSpeed = this.speed;

    // Throttle + boost / airbrake
    this.throttle = clamp(this.throttle + input.throttleDelta * FLIGHT_CONFIG.throttleRate * dt, 0.15, 1.0);
    this.braking = input.brake;

    const canBoost = input.boost && this.boostEnergy > 0.04 && !input.brake;
    this.boosting = canBoost;
    if (canBoost) {
      this.boostEnergy = clamp(this.boostEnergy - FLIGHT_CONFIG.boostDrainRate * dt, 0, 1);
      this.throttle = Math.max(this.throttle, 1.0);
    } else {
      this.boostEnergy = clamp(this.boostEnergy + FLIGHT_CONFIG.boostRechargeRate * dt, 0, 1);
    }

    const targetMax = canBoost ? FLIGHT_CONFIG.maxBoostSpeed : FLIGHT_CONFIG.maxNormalSpeed;
    const desiredSpeed = FLIGHT_CONFIG.minSpeed + (targetMax - FLIGHT_CONFIG.minSpeed) * this.throttle;

    let accel = (desiredSpeed - this.speed) * (canBoost ? 2.4 : 1.35);
    if (canBoost) {
      accel = Math.max(accel, FLIGHT_CONFIG.boostAccel * 0.55);
    }
    if (input.brake) {
      accel -= FLIGHT_CONFIG.brakeDecel;
    }

    // Gentle aerodynamic drag scaling with v^2
    const drag = (this.speed * this.speed - FLIGHT_CONFIG.cruiseSpeed * FLIGHT_CONFIG.cruiseSpeed) * FLIGHT_CONFIG.dragCoeff * 0.12;
    this.speed = clamp(this.speed + (accel - drag) * dt, FLIGHT_CONFIG.minSpeed, FLIGHT_CONFIG.maxBoostSpeed);
    this.mach = this.speed / FLIGHT_CONFIG.speedOfSound;

    // Smooth visual control deflections
    const ctrlLerp = 1 - Math.exp(-10 * dt);
    this.smoothedPitch = lerp(this.smoothedPitch, input.pitch, ctrlLerp);
    this.smoothedRoll = lerp(this.smoothedRoll, input.roll, ctrlLerp);
    this.smoothedYaw = lerp(this.smoothedYaw, input.yaw, ctrlLerp);

    // Body-space angular accelerations with exponential damping
    const damp = Math.exp(-FLIGHT_CONFIG.angularDamping * dt);
    const agilityScale = lerp(1.08, 0.78, clamp((this.speed - 120) / 360, 0, 1));

    const targetPitchVel = input.pitch * FLIGHT_CONFIG.pitchRate * agilityScale;
    const targetRollVel = -input.roll * FLIGHT_CONFIG.rollRate * agilityScale; // +roll input = right wing down (-Z rotation in RH coords)
    const targetYawVel = -input.yaw * FLIGHT_CONFIG.yawRate * agilityScale; // +yaw input = nose right (-Y rotation)

    this.angularVelocity.x = lerp(targetPitchVel, this.angularVelocity.x, damp);
    this.angularVelocity.y = lerp(targetYawVel, this.angularVelocity.y, damp);
    this.angularVelocity.z = lerp(targetRollVel, this.angularVelocity.z, damp);

    // Mild roll auto-stabilization when player releases roll input
    const rightVec = SCRATCH.v0.set(1, 0, 0).applyQuaternion(this.quaternion);
    const fwdVec = SCRATCH.v1.set(0, 0, -1).applyQuaternion(this.quaternion);
    const upVec = SCRATCH.v2.set(0, 1, 0).applyQuaternion(this.quaternion);

    if (Math.abs(input.roll) < 0.05 && Math.abs(fwdVec.y) < 0.85) {
      const bankSin = rightVec.y; // + when left wing up (banked right), - when banked left
      this.angularVelocity.z += bankSin * FLIGHT_CONFIG.autoLevelRoll * dt * 6;
    }

    // Integrate body-space angular velocity via incremental quaternion (zero gimbal lock!)
    const angSpeed = this.angularVelocity.length();
    if (angSpeed > 1e-6) {
      const axis = SCRATCH.v3.copy(this.angularVelocity).multiplyScalar(1 / angSpeed);
      const dq = SCRATCH.q0.setFromAxisAngle(axis, angSpeed * dt);
      this.quaternion.multiply(dq).normalize();
    }

    // Banking coordination: rolling induces smooth world-Y turn rate proportional to bank sin & speed
    if (Math.abs(fwdVec.y) < 0.92 && Math.abs(upVec.y) > 0.15) {
      const bankTurn = rightVec.y * FLIGHT_CONFIG.bankTurnFactor * (this.speed / FLIGHT_CONFIG.cruiseSpeed);
      const dqTurn = SCRATCH.q1.setFromAxisAngle(SCRATCH.v4.set(0, 1, 0), bankTurn * dt);
      this.quaternion.premultiply(dqTurn).normalize();
    }

    // Recompute updated forward vector and lift/gravity feel
    const newFwd = SCRATCH.v5.set(0, 0, -1).applyQuaternion(this.quaternion).normalize();
    const targetVel = SCRATCH.v6.copy(newFwd).multiplyScalar(this.speed);

    // Slight aerodynamic velocity lag gives believable AoA and wingtip vortex load
    const velFollow = 1 - Math.exp(-7.5 * dt);
    this.velocity.lerp(targetVel, velFollow);

    // Mild gravity dip only when speed approaches stall floor
    const speedRatio = clamp(this.speed / 120, 0, 1);
    const netVert = (FLIGHT_CONFIG.liftBase * speedRatio * speedRatio - FLIGHT_CONFIG.gravity) * (1 - Math.abs(newFwd.y) * 0.6);
    this.velocity.y += netVert * dt;

    // Advance position
    this.position.addScaledVector(this.velocity, dt);

    // Soft world play-radius fence turns jet smoothly back if straying far past 4km
    const distFromOrigin = Math.hypot(this.position.x, this.position.z);
    if (distFromOrigin > 3200) {
      const inv = 1 / distFromOrigin;
      this.position.x *= 3200 * inv;
      this.position.z *= 3200 * inv;
    }
    this.position.y = Math.min(this.position.y, 920);

    // Compute AoA & G-load for VFX (wingtip vortices, shake, HUD)
    const velDir = SCRATCH.v7.copy(this.velocity).normalize();
    this.aoaRad = Math.acos(clamp(newFwd.dot(velDir), -1, 1));
    const turnLoad = Math.abs(this.angularVelocity.x) * (this.speed / 95) + Math.abs(rightVec.y) * 1.4;
    this.gLoad = lerp(this.gLoad, 1.0 + turnLoad * 1.85 + this.aoaRad * 12, 1 - Math.exp(-10 * dt));

    // Compass heading (0 = North/-Z, 90 = East/+X)
    this.headingDeg = (Math.atan2(newFwd.x, -newFwd.z) * (180 / Math.PI) + 360) % 360;
  }

  /**
   * Zero-allocation transform interpolation between prev & curr physics ticks.
   */
  getInterpolatedTransform(
    alpha: number,
    outPos: THREE.Vector3,
    outQuat: THREE.Quaternion,
  ): void {
    const t = clamp(alpha, 0, 1);
    outPos.lerpVectors(this.prevPosition, this.position, t);
    outQuat.slerpQuaternions(this.prevQuaternion, this.quaternion, t);
  }

  getInterpolatedSpeed(alpha: number): number {
    return lerp(this.prevSpeed, this.speed, clamp(alpha, 0, 1));
  }
}
