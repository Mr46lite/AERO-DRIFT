import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SwarmLockSystem, type SwarmCandidateInput } from '../src/gameplay/SwarmLockSystem';
import { MissileSystem } from '../src/gameplay/MissileSystem';

function makeTarget(id: string, x: number, y: number, z: number, alive = true): SwarmCandidateInput {
  return { id, position: new THREE.Vector3(x, y, z), alive };
}

describe('SwarmLockSystem (0 / 1 / 2+ cone rule + separated arm/fire)', () => {
  const origin = new THREE.Vector3(0, 0, 0);
  const fwdQuat = new THREE.Quaternion(); // forward = -Z

  it('hides pop-up button and refuses arm/fire when 0 targets are ahead', () => {
    const sys = new SwarmLockSystem();
    const snap = sys.evaluate(origin, fwdQuat, [makeTarget('rear', 0, 0, 300)], 0.016);
    expect(snap.state).toBe('NO_TARGET');
    expect(snap.canShowButton).toBe(false);
    expect(snap.canFire).toBe(false);
    expect(sys.toggleArm()).toBe(false);
    expect(sys.consumeFire()).toBeNull();
  });

  it('pops up button for sole target in cone, keeps arming separate from firing, and excludes rear/side jets', () => {
    const sys = new SwarmLockSystem();
    const targets = [
      makeTarget('solo', 8, 2, -350),
      makeTarget('behind', 0, 0, 200),
      makeTarget('flank', 320, 0, -250),
      makeTarget('dead', 0, 0, -280, false),
    ];

    const snap = sys.evaluate(origin, fwdQuat, targets, 0.016);
    expect(snap.state).toBe('LOCKED');
    expect(snap.canShowButton).toBe(true);
    expect(snap.lockedTargetId).toBe('solo');
    expect(snap.armed).toBe(false);
    expect(snap.canFire).toBe(false);

    // Cannot fire before arming (strict separation!)
    expect(sys.consumeFire()).toBeNull();

    // Arm via Q toggle -> now ready to fire
    expect(sys.toggleArm()).toBe(true);
    expect(sys.getSnapshot().canFire).toBe(true);

    // Fire consumes lock and starts cooldown
    expect(sys.consumeFire()).toBe('solo');
    expect(sys.getSnapshot().state).toBe('COOLDOWN');
    expect(sys.getSnapshot().canShowButton).toBe(false);
    expect(sys.consumeFire()).toBeNull();
  });

  it('blocks and hides button immediately when 2+ targets occupy forward cone', () => {
    const sys = new SwarmLockSystem();
    const single = [makeTarget('a', -10, 0, -320)];
    sys.evaluate(origin, fwdQuat, single, 0.016);
    expect(sys.toggleArm()).toBe(true);

    // Second jet enters forward cone -> must disarm immediately (zero grace) and refuse fire!
    const pair = [makeTarget('a', -10, 0, -320), makeTarget('b', 18, 4, -360)];
    const snap = sys.evaluate(origin, fwdQuat, pair, 0.016);
    expect(snap.state).toBe('BLOCKED_MULTI');
    expect(snap.canShowButton).toBe(false);
    expect(snap.armed).toBe(false);
    expect(snap.canFire).toBe(false);
    expect(sys.toggleArm()).toBe(false);
    expect(sys.consumeFire()).toBeNull();
  });

  it('holds armed lock across < 220ms transient 0-target cone jitter, then disarms at >= 220ms', () => {
    const sys = new SwarmLockSystem();
    const inCone = [makeTarget('solo', 0, 0, -320)];
    const outOfCone = [makeTarget('solo', 240, 0, -320)];

    sys.evaluate(origin, fwdQuat, inCone, 0.016);
    expect(sys.toggleArm()).toBe(true);

    // 100ms transient jitter -> still armed and fireable
    const grace1 = sys.evaluate(origin, fwdQuat, outOfCone, 0.1);
    expect(grace1.state).toBe('LOCKED');
    expect(grace1.armed).toBe(true);
    expect(grace1.canFire).toBe(true);

    // Re-entering cone resets grace timer
    const recovered = sys.evaluate(origin, fwdQuat, inCone, 0.05);
    expect(recovered.armed).toBe(true);

    // Exceeding 220ms out of cone disarms cleanly
    sys.evaluate(origin, fwdQuat, outOfCone, 0.15);
    const expired = sys.evaluate(origin, fwdQuat, outOfCone, 0.08);
    expect(expired.state).toBe('NO_TARGET');
    expect(expired.armed).toBe(false);
    expect(expired.canFire).toBe(false);
  });

  it('excludes targets outside min/max range or wider than lateral corridor', () => {
    const sys = new SwarmLockSystem();
    const snap = sys.evaluate(
      origin,
      fwdQuat,
      [
        makeTarget('too-close', 0, 0, -10),
        makeTarget('too-far', 0, 0, -1400),
      ],
      0.016,
    );
    expect(snap.state).toBe('NO_TARGET');
    expect(snap.canShowButton).toBe(false);
  });

  it('homing missiles converge via Quaternion.slerp and trigger target impact', () => {
    const ms = new MissileSystem(12);
    const targetPos = new THREE.Vector3(24, 10, -280);
    let hits = 0;

    const spawned = ms.launchSalvo(new THREE.Vector3(0, 0, 0), new THREE.Quaternion(), 180, 't1', 6);
    expect(spawned).toBe(6);

    for (let i = 0; i < 180 && hits === 0; i++) {
      ms.step(
        1 / 60,
        {
          getTargetPosition: (id, out) => {
            if (id !== 't1') return false;
            out.copy(targetPos);
            return true;
          },
          onTargetHit: () => {
            hits++;
          },
        },
        {
          onSmoke: () => undefined,
          onImpact: () => undefined,
        },
      );
    }

    expect(hits).toBeGreaterThan(0);
  });
});
