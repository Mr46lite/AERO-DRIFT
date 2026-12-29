import type { GraphicsPresetId, GraphicsSettings } from '../config/graphicsPresets';
import type { RacePhase } from '../gameplay/RaceManager';
import type { SwarmLockState } from '../gameplay/SwarmLockSystem';
import type { TargetScenarioId } from '../gameplay/AIJetController';

export interface ProjectedTargetHud {
  id: string;
  callsign: string;
  screenX: number; // 0..1 normalized viewport
  screenY: number; // 0..1 normalized viewport
  inFront: boolean;
  inCone: boolean;
  isLocked: boolean;
  distanceM: number;
  alive: boolean;
}

export interface TelemetrySnapshot {
  speedMs: number;
  knots: number;
  mach: number;
  altitudeM: number;
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
  throttle: number;
  boostEnergy: number;
  boosting: boolean;
  braking: boolean;
  gLoad: number;

  // Race
  phase: RacePhase;
  countdown: number;
  lap: number;
  totalLaps: number;
  nextCheckpoint: number;
  totalCheckpoints: number;
  checkpointDistM: number;
  checkpointBearingDeg: number;
  raceElapsedMs: number;
  lapElapsedMs: number;
  lastLapMs: number | null;
  lastSplitDeltaMs: number | null;
  bestLapMs: number | null;
  bestRaceMs: number | null;
  lapTimesMs: number[];
  wrongWay: boolean;

  // Swarm
  swarmState: SwarmLockState;
  swarmCanShowButton: boolean;
  swarmArmed: boolean;
  swarmCanFire: boolean;
  swarmCandidateCount: number;
  swarmCooldown: number;
  activeMissiles: number;
  hitsScored: number;
  scenario: TargetScenarioId;
  targets: ProjectedTargetHud[];

  // Controls
  isDesktopPointer: boolean;
  cursorEnabled: boolean;
  invertY: boolean;

  // Perf & Settings
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  activeParticles: number;
  culledFrustum: number;
  culledOccluded: number;
  preset: GraphicsPresetId;
  settings: GraphicsSettings;
  audioMuted: boolean;
  gpuLabel: string;
  heightFormatLabel: string;
  bloomMode: 'HDR' | 'LDR-Safe';
  hitFeedbackTimer: number;
  checkpointFlashTimer: number;
  machPulse: number;
  highGPulse: number;
}

export type TelemetryListener = (snap: TelemetrySnapshot) => void;

export class TelemetryBridge {
  private readonly listeners = new Set<TelemetryListener>();
  private lastEmitTime = 0;
  private dirty = false;

  subscribe(listener: TelemetryListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  markDirty(): void {
    this.dirty = true;
  }

  maybeEmit(nowMs: number, snapshot: TelemetrySnapshot, minIntervalMs = 66): void {
    if (!this.dirty && nowMs - this.lastEmitTime < minIntervalMs) return;
    this.dirty = false;
    this.lastEmitTime = nowMs;
    this.listeners.forEach((cb) => cb(snapshot));
  }
}
