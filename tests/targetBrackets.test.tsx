import { describe, expect, it } from 'vitest';
import { layoutTargetBrackets } from '../src/ui/TargetBrackets';
import type { ProjectedTargetHud } from '../src/core/TelemetryBridge';

function makeTarget(overrides: Partial<ProjectedTargetHud>): ProjectedTargetHud {
  return {
    id: overrides.id ?? 'ai-1',
    callsign: overrides.callsign ?? 'VIPER-2',
    screenX: overrides.screenX ?? 0.5,
    screenY: overrides.screenY ?? 0.5,
    distanceM: overrides.distanceM ?? 420,
    inCone: overrides.inCone ?? false,
    isLocked: overrides.isLocked ?? false,
    inFront: overrides.inFront ?? true,
    alive: overrides.alive ?? true,
  };
}

describe('TargetBrackets label de-overlap', () => {
  it('nudges overlapping distant target tags with alternating +-18px offsets while keeping boxes pinned', () => {
    // Coincident stack alternates 0, +18, -18
    const s1 = makeTarget({ id: 'viper', callsign: 'VIPER-2', screenX: 0.5, screenY: 0.42, distanceM: 900 });
    const s2 = makeTarget({ id: 'talon', callsign: 'TALON-4', screenX: 0.505, screenY: 0.42, distanceM: 1100 });
    const s3 = makeTarget({ id: 'kestrel', callsign: 'KESTREL-6', screenX: 0.51, screenY: 0.42, distanceM: 1300 });
    const stacked = layoutTargetBrackets([s1, s2, s3]);
    expect(stacked.map((p) => p.labelOffsetY)).toEqual([0, 18, -18]);

    // Slightly staggered cluster stays strictly >= 18px separated while boxes stay pinned
    const t1 = makeTarget({ id: 'viper', callsign: 'VIPER-2', screenX: 0.5, screenY: 0.42, distanceM: 900 });
    const t2 = makeTarget({ id: 'talon', callsign: 'TALON-4', screenX: 0.51, screenY: 0.425, distanceM: 1100 });
    const t3 = makeTarget({ id: 'kestrel', callsign: 'KESTREL-6', screenX: 0.505, screenY: 0.422, distanceM: 1300 });
    const placed = layoutTargetBrackets([t1, t2, t3]);
    expect(placed).toHaveLength(3);
    const ys = placed.map((p) => p.target.screenY * 900 + p.labelOffsetY).sort((a, b) => a - b);
    expect(ys[1] - ys[0]).toBeGreaterThanOrEqual(18);
    expect(ys[2] - ys[1]).toBeGreaterThanOrEqual(18);
    // Underlying screen positions remain exact
    expect(placed[1].target.screenY).toBe(0.422);
    expect(placed[2].target.screenY).toBe(0.425);
  });

  it('leaves separated targets unshifted and filters dead, behind-camera, or invalid projections', () => {
    const farLeft = makeTarget({ id: 'a', screenX: 0.2, screenY: 0.4 });
    const farRight = makeTarget({ id: 'b', screenX: 0.8, screenY: 0.4 });
    const behind = makeTarget({ id: 'c', screenX: 0.5, screenY: 0.4, inFront: false });
    const dead = makeTarget({ id: 'd', screenX: 0.5, screenY: 0.4, alive: false });
    const nanPos = makeTarget({ id: 'e', screenX: Number.NaN, screenY: 0.4 });
    const offscreen = makeTarget({ id: 'f', screenX: 1.5, screenY: 0.4 });

    const placed = layoutTargetBrackets([farLeft, farRight, behind, dead, nanPos, offscreen]);
    expect(placed.map((p) => p.target.id)).toEqual(['a', 'b']);
    expect(placed[0].labelOffsetY).toBe(0);
    expect(placed[1].labelOffsetY).toBe(0);
  });
});
