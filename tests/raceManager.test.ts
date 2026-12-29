import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildRaceCheckpoints, RaceManager } from '../src/gameplay/RaceManager';
import type { TerrainSampler } from '../src/world/TerrainSampler';

describe('RaceManager complete loop & recovery hardening', () => {
  it('transitions countdown -> racing -> pause/resume -> lap completion -> finished', () => {
    const cps = buildRaceCheckpoints(null);
    const rm = new RaceManager(cps);
    expect(rm.phase).toBe('countdown');

    // Finish countdown
    rm.step(3.2, cps[0].position);
    expect(rm.phase).toBe('racing');

    // Pause & resume
    expect(rm.togglePause()).toBe(true);
    expect(rm.phase).toBe('paused');
    expect(rm.togglePause()).toBe(false);
    expect(rm.phase).toBe('racing');

    // Fly through all checkpoints across 3 laps
    let finished = false;
    for (let lap = 0; lap < rm.totalLaps; lap++) {
      for (let i = 0; i < cps.length; i++) {
        const res = rm.step(0.5, cps[i].position);
        expect(res.passedCheckpoint).toBe(true);
        if (res.finishedRace) finished = true;
      }
    }

    expect(finished).toBe(true);
    expect(rm.phase).toBe('finished');
    expect(rm.records.bestLapMs).not.toBeNull();
    expect(rm.records.bestRaceMs).not.toBeNull();
  });

  it('enforces wrongWay hysteresis (dot < -0.25 & increasing dist for >= 0.9s) and zeroes timer on gate pass', () => {
    const cps = buildRaceCheckpoints(null);
    const rm = new RaceManager(cps);
    rm.step(3.2, cps[0].position); // enter racing

    const cp0 = cps[0].position;
    // Start 200m south of Gate 0, flying AWAY (+Z, so dot with -Z is -1)
    const awayFwd = new THREE.Vector3(0, 0, 1);
    const pos = cp0.clone().add(new THREE.Vector3(0, 0, 200));
    rm.step(0.1, pos, awayFwd); // establish initial distance
    expect(rm.wrongWay).toBe(false);

    // Move away for 0.6s (< 0.9s) -> still false
    for (let i = 0; i < 6; i++) {
      pos.z += 15;
      rm.step(0.1, pos, awayFwd);
    }
    expect(rm.wrongWay).toBe(false);

    // Continue moving away past 0.9s -> wrongWay becomes true
    for (let i = 0; i < 4; i++) {
      pos.z += 15;
      rm.step(0.1, pos, awayFwd);
    }
    expect(rm.wrongWay).toBe(true);

    // Passing gate zeroes wrongWayTimer and clears wrongWay
    const pass = rm.step(0.1, cp0.clone(), new THREE.Vector3(0, 0, -1));
    expect(pass.passedCheckpoint).toBe(true);
    expect(rm.wrongWay).toBe(false);
    expect(rm.wrongWayTimer).toBe(0);
  });

  it('computes terrain-cleared crash reset pose aligned toward active gate', () => {
    const cps = buildRaceCheckpoints(null);
    const rm = new RaceManager(cps);
    rm.step(3.2, cps[0].position);
    rm.step(0.1, cps[0].position); // advance to Gate 1

    const highTerrain = { sampleHeight: () => 210 } as unknown as TerrainSampler;
    const pose = rm.getCrashResetPose(highTerrain);
    expect(pose.position.y).toBeGreaterThanOrEqual(210 + 38);
    expect(rm.wrongWay).toBe(false);
    expect(rm.wrongWayTimer).toBe(0);
  });
});
