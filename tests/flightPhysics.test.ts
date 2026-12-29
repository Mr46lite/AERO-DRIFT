import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FlightPhysics, type FlightInputState } from '../src/physics/FlightPhysics';

const NEUTRAL: FlightInputState = {
  pitch: 0,
  roll: 0,
  yaw: 0,
  throttleDelta: 0,
  boost: false,
  brake: false,
};

describe('FlightPhysics (quaternion integration)', () => {
  it('maintains unit quaternion and finite state through vertical ±90° pitch loops (no gimbal lock)', () => {
    const p = new FlightPhysics();
    const dt = 1 / 120;
    const pitchUp: FlightInputState = { ...NEUTRAL, pitch: 1, boost: true };

    // Hold full pitch up for ~5 seconds to loop completely past +90°, upside-down, and back
    let sawInverted = false;
    for (let i = 0; i < 600; i++) {
      p.step(pitchUp, dt);
      const len = p.quaternion.length();
      expect(Math.abs(len - 1)).toBeLessThan(1e-4);
      expect(Number.isFinite(p.position.x)).toBe(true);
      expect(Number.isFinite(p.position.y)).toBe(true);
      expect(Number.isFinite(p.position.z)).toBe(true);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(p.quaternion);
      if (up.y < -0.5) sawInverted = true;
    }

    expect(sawInverted).toBe(true);
  });

  it('interpolates smoothly between prev and curr physics ticks', () => {
    const p = new FlightPhysics();
    p.step(NEUTRAL, 1 / 120);

    const pos0 = new THREE.Vector3();
    const q0 = new THREE.Quaternion();
    const posMid = new THREE.Vector3();
    const qMid = new THREE.Quaternion();
    const pos1 = new THREE.Vector3();
    const q1 = new THREE.Quaternion();

    p.getInterpolatedTransform(0, pos0, q0);
    p.getInterpolatedTransform(0.5, posMid, qMid);
    p.getInterpolatedTransform(1, pos1, q1);

    expect(posMid.z).toBeLessThan(pos0.z);
    expect(posMid.z).toBeGreaterThan(pos1.z);
    expect(Math.abs(posMid.z - (pos0.z + pos1.z) * 0.5)).toBeLessThan(1e-4);
  });

  it('boost raises airspeed past Mach 1 and brake decelerates smoothly', () => {
    const p = new FlightPhysics();
    for (let i = 0; i < 420; i++) {
      p.step({ ...NEUTRAL, boost: true }, 1 / 120);
    }
    expect(p.mach).toBeGreaterThan(1.0);

    const peakSpeed = p.speed;
    for (let i = 0; i < 240; i++) {
      p.step({ ...NEUTRAL, brake: true }, 1 / 120);
    }
    expect(p.speed).toBeLessThan(peakSpeed * 0.75);
  });
});
