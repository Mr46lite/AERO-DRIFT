import type { ProjectedTargetHud } from '../core/TelemetryBridge';

export interface PlacedTargetBracket {
  target: ProjectedTargetHud;
  labelOffsetY: number;
}

const OVERLAP_DX = 0.045; // ~65px at 1440px
const OVERLAP_DY = 0.025; // ~22.5px at 900px
const APPROX_VIEWPORT_H = 900;
const LABEL_STEP_PX = 18;
const CANDIDATE_OFFSETS = [0, LABEL_STEP_PX, -LABEL_STEP_PX, LABEL_STEP_PX * 2, -LABEL_STEP_PX * 2];

export function layoutTargetBrackets(targets: ProjectedTargetHud[]): PlacedTargetBracket[] {
  const visible = targets
    .filter(
      (t) =>
        t.alive &&
        t.inFront &&
        Number.isFinite(t.screenX) &&
        Number.isFinite(t.screenY) &&
        t.screenX >= -0.05 &&
        t.screenX <= 1.05 &&
        t.screenY >= -0.05 &&
        t.screenY <= 1.05,
    )
    .sort((a, b) => a.screenY - b.screenY || a.distanceM - b.distanceM);

  const placed: PlacedTargetBracket[] = [];
  for (const target of visible) {
    // Check if unshifted label collides with any previously placed label center
    const collidesAtZero = placed.some(
      (p) =>
        Math.abs(target.screenX - p.target.screenX) < OVERLAP_DX &&
        Math.abs(target.screenY - (p.target.screenY + p.labelOffsetY / APPROX_VIEWPORT_H)) <
          OVERLAP_DY,
    );

    let chosenOffset = 0;
    if (collidesAtZero) {
      const minClearDy = LABEL_STEP_PX / APPROX_VIEWPORT_H - 1e-4;
      chosenOffset = CANDIDATE_OFFSETS[1];
      for (const offset of CANDIDATE_OFFSETS) {
        if (offset === 0) continue;
        const testY = target.screenY + offset / APPROX_VIEWPORT_H;
        const blocked = placed.some(
          (p) =>
            Math.abs(target.screenX - p.target.screenX) < OVERLAP_DX &&
            Math.abs(testY - (p.target.screenY + p.labelOffsetY / APPROX_VIEWPORT_H)) < minClearDy,
        );
        if (!blocked) {
          chosenOffset = offset;
          break;
        }
      }
    }

    placed.push({ target, labelOffsetY: chosenOffset });
  }
  return placed;
}

interface TargetBracketsProps {
  targets: ProjectedTargetHud[];
  swarmArmed: boolean;
  multiBlocked: boolean;
}

export function TargetBrackets({ targets, swarmArmed, multiBlocked }: TargetBracketsProps) {
  const placed = layoutTargetBrackets(targets);

  return (
    <div className="target-layer" aria-hidden="true">
      {/* Forward Swarm dot-product cone reticle */}
      <div
        className={`cone-reticle ${swarmArmed ? 'is-armed' : multiBlocked ? 'is-blocked' : ''}`}
      />

      {placed.map(({ target: t, labelOffsetY }) => {
        const cls = t.isLocked
          ? swarmArmed
            ? 'bracket is-armed'
            : 'bracket is-locked'
          : t.inCone && multiBlocked
            ? 'bracket is-blocked'
            : 'bracket';
        return (
          <div
            key={t.id}
            className={cls}
            style={{
              left: `${(t.screenX * 100).toFixed(2)}%`,
              top: `${(t.screenY * 100).toFixed(2)}%`,
            }}
          >
            <span className="bracket-box" />
            <span
              className="bracket-tag"
              style={labelOffsetY !== 0 ? { transform: `translateY(${labelOffsetY}px)` } : undefined}
            >
              {t.callsign} {Math.round(t.distanceM)}m
            </span>
          </div>
        );
      })}
    </div>
  );
}
