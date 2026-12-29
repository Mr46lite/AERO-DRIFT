import { FLIGHT_CONFIG } from '../config/flightConfig';
import { WORLD_CONFIG } from '../config/worldConfig';
import type { TerrainSampler } from '../world/TerrainSampler';
import type { FlightPhysics } from './FlightPhysics';
import { SCRATCH } from './scratch';

export interface TerrainCollisionResult {
  collided: boolean;
  isWater: boolean;
  severity: number; // 0..1
}

export class CollisionSystem {
  resolveTerrainAndWater(physics: FlightPhysics, sampler: TerrainSampler): TerrainCollisionResult {
    const px = physics.position.x;
    const pz = physics.position.z;
    const terrainY = sampler.sampleHeight(px, pz);
    const isWater = terrainY < WORLD_CONFIG.seaLevel;
    const floorY = Math.max(terrainY, WORLD_CONFIG.seaLevel);
    const minY = floorY + FLIGHT_CONFIG.minAltitudeAboveGround;

    if (physics.position.y >= minY) {
      return { collided: false, isWater, severity: 0 };
    }

    const penetration = minY - physics.position.y;
    physics.position.y = minY + 1.5;

    // Reflect nose upward gently along local surface normal to prevent burying into cliffs
    const normal = isWater
      ? SCRATCH.v0.set(0, 1, 0)
      : sampler.sampleNormal(px, pz, SCRATCH.v0);
    const fwd = SCRATCH.v1.set(0, 0, -1).applyQuaternion(physics.quaternion);
    const vn = fwd.dot(normal);

    if (vn < 0) {
      // Nudge velocity + attitude smoothly upward along ground tangent
      physics.velocity.addScaledVector(normal, -vn * physics.speed * 1.45);
      physics.velocity.y = Math.max(physics.velocity.y, 18);
      const correctedFwd = SCRATCH.v2.copy(fwd).addScaledVector(normal, -vn * 1.15);
      correctedFwd.y = Math.max(correctedFwd.y, 0.14);
      correctedFwd.normalize();
      SCRATCH.q0.setFromUnitVectors(fwd, correctedFwd);
      physics.quaternion.premultiply(SCRATCH.q0).normalize();
    }

    physics.speed = Math.max(FLIGHT_CONFIG.minSpeed * 1.25, physics.speed * 0.86);
    const severity = Math.min(1, 0.35 + penetration * 0.08);
    return { collided: true, isWater, severity };
  }
}
