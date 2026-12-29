import * as THREE from 'three';
import { FLIGHT_CONFIG } from '../config/flightConfig';
import { WORLD_CONFIG } from '../config/worldConfig';
import { SCRATCH } from '../physics/scratch';
import type { TerrainSampler } from '../world/TerrainSampler';

export type RacePhase = 'countdown' | 'racing' | 'paused' | 'finished' | 'freeroam';

export interface CheckpointDef {
  index: number;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  forward: THREE.Vector3;
  radius: number;
  isFloating: boolean;
}

export interface RaceRecords {
  bestLapMs: number | null;
  bestRaceMs: number | null;
}

export interface CrashResetPose {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
}

const STORAGE_KEY = 'aero-drift-records-v1';
const WRONG_WAY_DOT_THRESHOLD = -0.25;
const WRONG_WAY_HYSTERESIS_SEC = 0.9;
const RESET_TERRAIN_CLEARANCE_M = 38;

export function buildRaceCheckpoints(sampler: TerrainSampler | null): CheckpointDef[] {
  // Dramatic canyon/archipelago circuit starting directly ahead of the runway
  const rawPts: Array<[number, number, number, boolean]> = [
    [0, 62, 420, false],      // Gate 0: end of coastal runway over bay edge
    [-20, 74, 80, true],      // Gate 1: coastal strait arch
    [-240, 118, -260, true],  // Gate 2: west canyon sweep
    [-580, 152, -480, false], // Gate 3: west ridge gate
    [-460, 148, -900, true],  // Gate 4: north-west valley crest
    [60, 185, -1040, true],   // Gate 5: alpine high pass
    [540, 142, -740, false],  // Gate 6: east caldera approach
    [680, 108, -140, true],   // Gate 7: east strait dive
    [420, 82, 420, false],    // Gate 8: south-east sea skimming gate
    [160, 64, 980, true],     // Gate 9: runway turnaround loop
  ];

  const defs: CheckpointDef[] = [];
  for (let i = 0; i < rawPts.length; i++) {
    const [x, baseY, z, isFloating] = rawPts[i];
    const groundY = sampler ? sampler.sampleHeight(x, z) : 0;
    const minClear = Math.max(groundY, WORLD_CONFIG.seaLevel) + 38;
    const y = Math.max(baseY, minClear);
    const nextRaw = rawPts[(i + 1) % rawPts.length];
    const pos = new THREE.Vector3(x, y, z);
    const nextPos = new THREE.Vector3(nextRaw[0], nextRaw[1], nextRaw[2]);
    const forward = nextPos.sub(pos).normalize();
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), forward);
    defs.push({
      index: i,
      position: pos,
      quaternion: quat,
      forward,
      radius: 46,
      isFloating,
    });
  }
  return defs;
}

export class RaceManager {
  phase: RacePhase = 'countdown';
  private prevPhaseBeforePause: RacePhase = 'racing';
  countdownTimer = 3.0;
  lap = 1;
  readonly totalLaps = WORLD_CONFIG.totalLaps;
  nextCheckpoint = 0;
  raceElapsedMs = 0;
  lapElapsedMs = 0;
  lastLapMs: number | null = null;
  lastSplitDeltaMs: number | null = null;
  readonly lapTimesMs: number[] = [];
  records: RaceRecords;
  checkpoints: CheckpointDef[];

  wrongWay = false;
  wrongWayTimer = 0;
  private prevCheckpointDist = Infinity;

  constructor(checkpoints: CheckpointDef[]) {
    this.checkpoints = checkpoints;
    this.records = loadRecords();
  }

  restart(mode: 'race' | 'freeroam' = 'race'): void {
    this.nextCheckpoint = 0;
    this.lap = 1;
    this.raceElapsedMs = 0;
    this.lapElapsedMs = 0;
    this.lastLapMs = null;
    this.lastSplitDeltaMs = null;
    this.lapTimesMs.length = 0;
    this.wrongWay = false;
    this.wrongWayTimer = 0;
    this.prevCheckpointDist = Infinity;
    if (mode === 'freeroam') {
      this.phase = 'freeroam';
      this.countdownTimer = 0;
    } else {
      this.phase = 'countdown';
      this.countdownTimer = 3.0;
    }
  }

  togglePause(): boolean {
    if (this.phase === 'paused') {
      this.phase = this.prevPhaseBeforePause;
      return false;
    }
    if (this.phase === 'finished') return false;
    this.prevPhaseBeforePause = this.phase;
    this.phase = 'paused';
    return true;
  }

  setFreeRoam(enabled: boolean): void {
    if (enabled) {
      this.phase = 'freeroam';
      this.countdownTimer = 0;
      this.wrongWay = false;
      this.wrongWayTimer = 0;
      this.prevCheckpointDist = Infinity;
    } else {
      this.restart('race');
    }
  }

  /**
   * Computes a terrain-cleared recovery pose aligned toward the active next checkpoint.
   * Uses the previous passed gate (or runway spawn if before Gate 0 on Lap 1).
   */
  getCrashResetPose(sampler: TerrainSampler | null): CrashResetPose {
    const count = this.checkpoints.length;
    if (count === 0) {
      const [sx, sy, sz] = FLIGHT_CONFIG.spawnPosition;
      const groundY = sampler ? sampler.sampleHeight(sx, sz) : 0;
      const y = Math.max(sy, Math.max(groundY, WORLD_CONFIG.seaLevel) + RESET_TERRAIN_CLEARANCE_M);
      return {
        position: new THREE.Vector3(sx, y, sz),
        quaternion: new THREE.Quaternion(),
      };
    }

    const clampedNext = Math.max(0, Math.min(count - 1, this.nextCheckpoint));
    const targetCp = this.checkpoints[clampedNext];
    let pos: THREE.Vector3;

    if (clampedNext === 0 && this.lap === 1) {
      const [sx, sy, sz] = FLIGHT_CONFIG.spawnPosition;
      pos = new THREE.Vector3(sx, sy, sz);
    } else {
      const prevIdx = (clampedNext - 1 + count) % count;
      const prevCp = this.checkpoints[prevIdx];
      // Place slightly ahead of the last passed gate along the leg toward the next gate
      const dir = targetCp.position.clone().sub(prevCp.position).normalize();
      pos = prevCp.position.clone().addScaledVector(dir, 30);
    }

    const groundY = sampler ? sampler.sampleHeight(pos.x, pos.z) : 0;
    const minSafeY = Math.max(groundY, WORLD_CONFIG.seaLevel) + RESET_TERRAIN_CLEARANCE_M;
    pos.y = Math.max(pos.y, minSafeY);

    const toTarget = targetCp.position.clone().sub(pos);
    toTarget.y = 0; // Level pitch on recovery so the jet doesn't dive into terrain
    if (toTarget.lengthSq() < 1e-4) {
      toTarget.set(0, 0, -1);
    } else {
      toTarget.normalize();
    }
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), toTarget);

    this.wrongWay = false;
    this.wrongWayTimer = 0;
    this.prevCheckpointDist = Infinity;

    return { position: pos, quaternion: quat };
  }

  step(
    dt: number,
    jetPos: THREE.Vector3,
    jetForward?: THREE.Vector3,
  ): { passedCheckpoint: boolean; completedLap: boolean; finishedRace: boolean } {
    let passedCheckpoint = false;
    let completedLap = false;
    let finishedRace = false;

    if (this.phase === 'paused' || this.phase === 'finished') {
      return { passedCheckpoint, completedLap, finishedRace };
    }

    if (this.phase === 'countdown') {
      this.countdownTimer = Math.max(0, this.countdownTimer - dt);
      if (this.countdownTimer <= 0) {
        this.phase = 'racing';
      }
      return { passedCheckpoint, completedLap, finishedRace };
    }

    if (this.phase === 'racing') {
      const dtMs = dt * 1000;
      this.raceElapsedMs += dtMs;
      this.lapElapsedMs += dtMs;
    }

    const count = this.checkpoints.length;
    if (count === 0) {
      return { passedCheckpoint, completedLap, finishedRace };
    }

    // Ordered-gate clamping: guarantee nextCheckpoint stays strictly in [0, count - 1]
    this.nextCheckpoint = Math.max(0, Math.min(count - 1, this.nextCheckpoint));
    const cp = this.checkpoints[this.nextCheckpoint];

    const toCp = SCRATCH.v14.subVectors(cp.position, jetPos);
    const dist = toCp.length();

    if (dist <= cp.radius) {
      passedCheckpoint = true;
      this.wrongWayTimer = 0;
      this.wrongWay = false;
      this.prevCheckpointDist = Infinity;
      this.nextCheckpoint = (this.nextCheckpoint + 1) % count;

      if (this.nextCheckpoint === 0 && this.phase === 'racing') {
        completedLap = true;
        this.lastLapMs = this.lapElapsedMs;
        this.lapTimesMs.push(this.lapElapsedMs);
        if (this.records.bestLapMs !== null) {
          this.lastSplitDeltaMs = this.lapElapsedMs - this.records.bestLapMs;
        } else {
          this.lastSplitDeltaMs = null;
        }
        if (this.records.bestLapMs === null || this.lapElapsedMs < this.records.bestLapMs) {
          this.records.bestLapMs = this.lapElapsedMs;
          saveRecords(this.records);
        }
        this.lapElapsedMs = 0;

        if (this.lap >= this.totalLaps) {
          this.phase = 'finished';
          finishedRace = true;
          if (this.records.bestRaceMs === null || this.raceElapsedMs < this.records.bestRaceMs) {
            this.records.bestRaceMs = this.raceElapsedMs;
            saveRecords(this.records);
          }
        } else {
          this.lap += 1;
        }
      }
    } else if (this.phase === 'racing' && jetForward) {
      const invDist = dist > 1e-4 ? 1 / dist : 0;
      const dot = toCp.dot(jetForward) * invDist;
      const distIncreasing = Number.isFinite(this.prevCheckpointDist) && dist > this.prevCheckpointDist + 1e-3;

      if (dot < WRONG_WAY_DOT_THRESHOLD && distIncreasing) {
        this.wrongWayTimer += dt;
        if (this.wrongWayTimer >= WRONG_WAY_HYSTERESIS_SEC) {
          this.wrongWay = true;
        }
      } else {
        this.wrongWayTimer = 0;
        this.wrongWay = false;
      }
      this.prevCheckpointDist = dist;
    } else {
      this.wrongWayTimer = 0;
      this.wrongWay = false;
      this.prevCheckpointDist = dist;
    }

    return { passedCheckpoint, completedLap, finishedRace };
  }
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) return null;
    const storage = globalThis.localStorage;
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
      return null;
    }
    return storage;
  } catch {
    return null;
  }
}

function loadRecords(): RaceRecords {
  const storage = getSafeStorage();
  if (!storage) return { bestLapMs: null, bestRaceMs: null };
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return { bestLapMs: null, bestRaceMs: null };
    const parsed = JSON.parse(raw) as Partial<RaceRecords>;
    return {
      bestLapMs:
        typeof parsed.bestLapMs === 'number' && Number.isFinite(parsed.bestLapMs)
          ? parsed.bestLapMs
          : null,
      bestRaceMs:
        typeof parsed.bestRaceMs === 'number' && Number.isFinite(parsed.bestRaceMs)
          ? parsed.bestRaceMs
          : null,
    };
  } catch {
    return { bestLapMs: null, bestRaceMs: null };
  }
}

function saveRecords(records: RaceRecords): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    // Ignore storage quota / security errors in restricted browsers
  }
}
