import * as THREE from 'three';
import { clamp } from '../core/SeededRandom';
import { SCRATCH } from '../physics/scratch';
import type { SwarmCandidateInput } from './SwarmLockSystem';

export type TargetScenarioId = 'race' | 'none' | 'solo' | 'pair';

export interface AIJetState extends SwarmCandidateInput {
  id: string;
  callsign: string;
  colorHex: number;
  position: THREE.Vector3;
  prevPosition: THREE.Vector3;
  quaternion: THREE.Quaternion;
  prevQuaternion: THREE.Quaternion;
  alive: boolean;
  respawnTimer: number;
  splineT: number;
  laneOffset: number;
  altitudeOffset: number;
  speed: number;
  hp: number;
  hitFlash: number;
}

const CALLSIGNS = ['VIPER-2', 'TALON-4', 'SPECTRE-7', 'NOMAD-9'];
const COLORS = [0xff6b35, 0x38bdf8, 0xfacc15, 0xf43f5e];

/**
 * Manages AI racing jets along the canyon circuit AND deterministic test scenarios
 * (0 Ahead / 1 Ahead / 2 Ahead) for verifying the Swarm lock-on rule live.
 */
export class AIJetController {
  readonly jets: AIJetState[] = [];
  readonly spline: THREE.CatmullRomCurve3;
  scenario: TargetScenarioId = 'race';
  hitsScored = 0;

  constructor(waypoints: THREE.Vector3[]) {
    this.spline = new THREE.CatmullRomCurve3(waypoints, true, 'catmullrom', 0.5);
    for (let i = 0; i < 4; i++) {
      const startT = (0.04 + i * 0.23) % 1;
      const jet: AIJetState = {
        id: `ai-${i}`,
        callsign: CALLSIGNS[i],
        colorHex: COLORS[i],
        position: new THREE.Vector3(),
        prevPosition: new THREE.Vector3(),
        quaternion: new THREE.Quaternion(),
        prevQuaternion: new THREE.Quaternion(),
        alive: true,
        respawnTimer: 0,
        splineT: startT,
        laneOffset: (i % 2 === 0 ? -1 : 1) * (18 + i * 5),
        altitudeOffset: 10 + (i % 3) * 14,
        speed: 138 + i * 11,
        hp: 2,
        hitFlash: 0,
      };
      this.placeOnSpline(jet);
      jet.prevPosition.copy(jet.position);
      jet.prevQuaternion.copy(jet.quaternion);
      this.jets.push(jet);
    }
  }

  setScenario(mode: TargetScenarioId, playerPos: THREE.Vector3, playerQuat: THREE.Quaternion): void {
    this.scenario = mode;
    this.hitsScored = mode === 'race' ? this.hitsScored : 0;
    for (let i = 0; i < this.jets.length; i++) {
      const j = this.jets[i];
      j.alive = true;
      j.hp = 2;
      j.respawnTimer = 0;
      j.hitFlash = 0;
    }
    if (mode !== 'race') {
      this.syncScenarioPositions(playerPos, playerQuat, true);
    }
  }

  reset(): void {
    this.scenario = 'race';
    this.hitsScored = 0;
    for (let i = 0; i < this.jets.length; i++) {
      const j = this.jets[i];
      j.alive = true;
      j.hp = 2;
      j.respawnTimer = 0;
      j.hitFlash = 0;
      j.splineT = (0.04 + i * 0.23) % 1;
      this.placeOnSpline(j);
      j.prevPosition.copy(j.position);
      j.prevQuaternion.copy(j.quaternion);
    }
  }

  snapPrevToCurrent(): void {
    for (let i = 0; i < this.jets.length; i++) {
      const j = this.jets[i];
      j.prevPosition.copy(j.position);
      j.prevQuaternion.copy(j.quaternion);
    }
  }

  getTargetPosition(id: string, out: THREE.Vector3): boolean {
    for (let i = 0; i < this.jets.length; i++) {
      if (this.jets[i].id === id && this.jets[i].alive) {
        out.copy(this.jets[i].position);
        return true;
      }
    }
    return false;
  }

  onTargetHit(id: string, _impactPos: THREE.Vector3): void {
    for (let i = 0; i < this.jets.length; i++) {
      const j = this.jets[i];
      if (j.id !== id || !j.alive) continue;
      j.hitFlash = 1.0;
      j.hp -= 1;
      if (j.hp <= 0) {
        j.alive = false;
        j.respawnTimer = 4.2;
        this.hitsScored += 1;
      }
      return;
    }
  }

  step(dt: number, playerPos: THREE.Vector3, playerQuat: THREE.Quaternion): void {
    if (this.scenario !== 'race') {
      for (let i = 0; i < this.jets.length; i++) {
        const j = this.jets[i];
        j.hitFlash = Math.max(0, j.hitFlash - dt * 2.5);
        if (!j.alive) {
          j.respawnTimer -= dt;
          if (j.respawnTimer <= 0) {
            j.alive = true;
            j.hp = 2;
          }
        }
      }
      this.syncScenarioPositions(playerPos, playerQuat, false);
      return;
    }

    const totalLen = this.spline.getLength();
    for (let i = 0; i < this.jets.length; i++) {
      const j = this.jets[i];
      j.prevPosition.copy(j.position);
      j.prevQuaternion.copy(j.quaternion);
      j.hitFlash = Math.max(0, j.hitFlash - dt * 2.5);

      if (!j.alive) {
        j.respawnTimer -= dt;
        if (j.respawnTimer <= 0) {
          j.alive = true;
          j.hp = 2;
        }
        continue;
      }

      j.splineT = (j.splineT + (j.speed * dt) / totalLen) % 1;
      this.placeOnSpline(j);
    }
  }

  private placeOnSpline(j: AIJetState): void {
    const p = this.spline.getPointAt(j.splineT, SCRATCH.v0);
    const tangent = this.spline.getTangentAt(j.splineT, SCRATCH.v1).normalize();
    const nextT = (j.splineT + 0.015) % 1;
    const nextTangent = this.spline.getTangentAt(nextT, SCRATCH.v2).normalize();

    const side = SCRATCH.v3.crossVectors(tangent, SCRATCH.v4.set(0, 1, 0)).normalize();
    j.position.copy(p).addScaledVector(side, j.laneOffset);
    j.position.y += j.altitudeOffset;

    const bank = clamp(SCRATCH.v5.crossVectors(tangent, nextTangent).y * 12, -0.75, 0.75);
    const lookTarget = SCRATCH.v6.copy(j.position).add(tangent);
    SCRATCH.m0.lookAt(j.position, lookTarget, SCRATCH.v4.set(0, 1, 0));
    j.quaternion.setFromRotationMatrix(SCRATCH.m0);
    SCRATCH.q0.setFromAxisAngle(SCRATCH.v7.set(0, 0, -1), bank);
    j.quaternion.multiply(SCRATCH.q0).normalize();
  }

  /**
   * Locks AI jets smoothly relative to the player frame for deterministic
   * testing of the 0 / 1 / 2+ Swarm cone rules while still allowing flight.
   */
  private syncScenarioPositions(
    playerPos: THREE.Vector3,
    playerQuat: THREE.Quaternion,
    snapPrev: boolean,
  ): void {
    const fwd = SCRATCH.v0.set(0, 0, -1).applyQuaternion(playerQuat).normalize();
    const right = SCRATCH.v1.set(1, 0, 0).applyQuaternion(playerQuat).normalize();
    const up = SCRATCH.v2.set(0, 1, 0).applyQuaternion(playerQuat).normalize();

    for (let i = 0; i < this.jets.length; i++) {
      const j = this.jets[i];
      j.prevPosition.copy(j.position);
      j.prevQuaternion.copy(j.quaternion);

      if (this.scenario === 'none') {
        // Place all jets far behind player (outside forward cone)
        j.position
          .copy(playerPos)
          .addScaledVector(fwd, -320 - i * 80)
          .addScaledVector(right, (i - 1.5) * 90)
          .addScaledVector(up, 20);
      } else if (this.scenario === 'solo') {
        if (i === 0) {
          j.position.copy(playerPos).addScaledVector(fwd, 340).addScaledVector(up, 4);
        } else {
          // Remaining jets off to flanks/rear outside the 14° cone
          j.position
            .copy(playerPos)
            .addScaledVector(fwd, -160 - i * 50)
            .addScaledVector(right, (i % 2 === 0 ? -1 : 1) * 380);
        }
      } else {
        // 'pair': exactly 2 jets inside the forward cone -> triggers BLOCKED_MULTI
        if (i === 0) {
          j.position
            .copy(playerPos)
            .addScaledVector(fwd, 330)
            .addScaledVector(right, -22)
            .addScaledVector(up, 6);
        } else if (i === 1) {
          j.position
            .copy(playerPos)
            .addScaledVector(fwd, 390)
            .addScaledVector(right, 24)
            .addScaledVector(up, -4);
        } else {
          j.position
            .copy(playerPos)
            .addScaledVector(fwd, -260)
            .addScaledVector(right, (i % 2 === 0 ? -1 : 1) * 420);
        }
      }

      j.quaternion.copy(playerQuat);
      if (snapPrev) {
        j.prevPosition.copy(j.position);
        j.prevQuaternion.copy(j.quaternion);
      }
    }
  }
}
