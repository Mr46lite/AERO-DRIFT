import { useEffect, useRef, useState } from 'react';
import type { MobileSteeringController } from '../core/mobileSteering';
import type { SwarmLockState } from '../gameplay/SwarmLockSystem';

interface MobileTapControlsProps {
  steering: MobileSteeringController;
  enabled: boolean;
  invertY: boolean;
  swarmState: SwarmLockState;
  swarmCanShowButton: boolean;
  swarmArmed: boolean;
  swarmCanFire: boolean;
  swarmCandidateCount: number;
  swarmCooldown: number;
  onToggleSwarmArm: () => void;
  onFireSwarm: () => void;
  onBoostTapHaptic: () => void;
}

/**
 * Mode B — 4-Button Landscape Tap-Play with balanced two-thumb layout:
 * - Left thumb (bottom-left): [Left] [Right] side-by-side + [BRAKE] inboard
 * - Right thumb (bottom-right): [SWARM] (contextual) + [BOOST] inboard + [Up]/[Down] stacked
 *
 * Tracks active PointerEvent.pointerId independently per button so horizontal steering,
 * vertical steering, Boost, Brake, and Swarm all work simultaneously without input drop.
 */
export function MobileTapControls({
  steering,
  enabled,
  invertY,
  swarmState,
  swarmCanShowButton,
  swarmArmed,
  swarmCanFire,
  swarmCandidateCount,
  swarmCooldown,
  onToggleSwarmArm,
  onFireSwarm,
  onBoostTapHaptic,
}: MobileTapControlsProps) {
  const [activeBtns, setActiveBtns] = useState({
    left: false,
    right: false,
    up: false,
    down: false,
    boost: false,
    brake: false,
  });

  const leftBarRef = useRef<HTMLSpanElement>(null);
  const rightBarRef = useRef<HTMLSpanElement>(null);
  const upBarRef = useRef<HTMLSpanElement>(null);
  const downBarRef = useRef<HTMLSpanElement>(null);

  const ptrMapRef = useRef<{
    left: Set<number>;
    right: Set<number>;
    up: Set<number>;
    down: Set<number>;
    boost: Set<number>;
    brake: Set<number>;
  }>({
    left: new Set(),
    right: new Set(),
    up: new Set(),
    down: new Set(),
    boost: new Set(),
    brake: new Set(),
  });

  const syncVisualFlags = () => {
    const m = ptrMapRef.current;
    setActiveBtns({
      left: m.left.size > 0,
      right: m.right.size > 0,
      up: m.up.size > 0,
      down: m.down.size > 0,
      boost: m.boost.size > 0,
      brake: m.brake.size > 0,
    });
  };

  // Drive progressive hold-strength fill meters directly via DOM refs (no React re-render per frame)
  useEffect(() => {
    if (!enabled) return;
    let raf = 0;
    const tick = () => {
      const hVal = steering.horizontal.getValue();
      const vRaw = steering.vertical.getValue();
      const leftPct = Math.max(0, -hVal) * 100;
      const rightPct = Math.max(0, hVal) * 100;
      const upPct = Math.max(0, vRaw) * 100;
      const downPct = Math.max(0, -vRaw) * 100;
      if (leftBarRef.current) leftBarRef.current.style.height = `${leftPct.toFixed(1)}%`;
      if (rightBarRef.current) rightBarRef.current.style.height = `${rightPct.toFixed(1)}%`;
      if (upBarRef.current) upBarRef.current.style.height = `${upPct.toFixed(1)}%`;
      if (downBarRef.current) downBarRef.current.style.height = `${downPct.toFixed(1)}%`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [enabled, steering]);

  useEffect(() => {
    if (!enabled) {
      const m = ptrMapRef.current;
      m.left.clear();
      m.right.clear();
      m.up.clear();
      m.down.clear();
      m.boost.clear();
      m.brake.clear();
      steering.reset();
      syncVisualFlags();
    }
  }, [enabled, steering]);

  const bindDir = (
    key: 'left' | 'right' | 'up' | 'down',
    onPress: (id: number) => void,
    onRelease: (id: number) => void,
  ) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (!enabled) return;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failure in synthetic events
      }
      ptrMapRef.current[key].add(e.pointerId);
      onPress(e.pointerId);
      syncVisualFlags();
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (!ptrMapRef.current[key].delete(e.pointerId)) return;
      onRelease(e.pointerId);
      syncVisualFlags();
    },
    onPointerCancel: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (!ptrMapRef.current[key].delete(e.pointerId)) return;
      onRelease(e.pointerId);
      syncVisualFlags();
    },
    onLostPointerCapture: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!ptrMapRef.current[key].delete(e.pointerId)) return;
      onRelease(e.pointerId);
      syncVisualFlags();
    },
  });

  const bindAction = (
    key: 'boost' | 'brake',
    setter: (id: number, active: boolean) => void,
    onDown?: () => void,
  ) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (!enabled) return;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failure in synthetic events
      }
      const wasEmpty = ptrMapRef.current[key].size === 0;
      ptrMapRef.current[key].add(e.pointerId);
      setter(e.pointerId, true);
      if (wasEmpty && onDown) onDown();
      syncVisualFlags();
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (!ptrMapRef.current[key].delete(e.pointerId)) return;
      setter(e.pointerId, false);
      syncVisualFlags();
    },
    onPointerCancel: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (!ptrMapRef.current[key].delete(e.pointerId)) return;
      setter(e.pointerId, false);
      syncVisualFlags();
    },
    onLostPointerCapture: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!ptrMapRef.current[key].delete(e.pointerId)) return;
      setter(e.pointerId, false);
      syncVisualFlags();
    },
  });

  const handleSwarmTap = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (!enabled) return;
    if (swarmArmed && swarmCanFire) {
      onFireSwarm();
    } else if (swarmCanShowButton) {
      onToggleSwarmArm();
    }
  };

  return (
    <div className="mobile-tap-controls" aria-label="4-Button Landscape Tap-Play controls" data-testid="mobile-tap-controls">
      {/* Left thumb zone: Horizontal arrows side-by-side + BRAKE inboard */}
      <div className="mobile-cluster mobile-cluster-left">
        <div className="mobile-h-arrows">
          <button
            type="button"
            className={`mobile-arrow-btn ${activeBtns.left ? 'is-pressed' : ''}`}
            aria-label="Bank and turn left"
            data-testid="mobile-steer-left"
            {...bindDir('left', (id) => steering.pressLeft(id), (id) => steering.releaseHorizontal(id))}
          >
            <span ref={leftBarRef} className="mobile-arrow-fill" aria-hidden="true" />
            <span className="mobile-arrow-glyph" aria-hidden="true">◀</span>
          </button>
          <button
            type="button"
            className={`mobile-arrow-btn ${activeBtns.right ? 'is-pressed' : ''}`}
            aria-label="Bank and turn right"
            data-testid="mobile-steer-right"
            {...bindDir('right', (id) => steering.pressRight(id), (id) => steering.releaseHorizontal(id))}
          >
            <span ref={rightBarRef} className="mobile-arrow-fill" aria-hidden="true" />
            <span className="mobile-arrow-glyph" aria-hidden="true">▶</span>
          </button>
        </div>

        <button
          type="button"
          className={`mobile-action-btn mobile-brake-btn ${activeBtns.brake ? 'is-pressed' : ''}`}
          aria-label="Airbrake"
          data-testid="mobile-brake-btn"
          {...bindAction('brake', (id, active) => steering.setBrakePointer(id, active))}
        >
          BRAKE
        </button>
      </div>

      {/* Right thumb zone: SWARM (contextual) + BOOST inboard + Vertical arrows stacked */}
      <div className="mobile-cluster mobile-cluster-right">
        <div className="mobile-right-actions">
          {swarmState === 'BLOCKED_MULTI' && (
            <div className="mobile-swarm-status is-blocked" role="status">
              BLK [{swarmCandidateCount}]
            </div>
          )}
          {swarmState === 'COOLDOWN' && (
            <div className="mobile-swarm-status" role="status">
              {swarmCooldown.toFixed(1)}s
            </div>
          )}
          {swarmCanShowButton && (
            <button
              type="button"
              className={`mobile-action-btn mobile-swarm-btn ${swarmArmed && swarmCanFire ? 'is-fire' : swarmArmed ? 'is-armed' : ''}`}
              aria-label={swarmArmed && swarmCanFire ? 'Fire swarm salvo' : 'Arm swarm lock'}
              data-testid={swarmArmed && swarmCanFire ? 'mobile-swarm-fire-button' : 'mobile-swarm-arm-button'}
              onPointerDown={handleSwarmTap}
            >
              {swarmArmed && swarmCanFire ? 'FIRE' : swarmArmed ? 'ARMED' : 'SWARM'}
            </button>
          )}
          <button
            type="button"
            className={`mobile-action-btn mobile-boost-btn ${activeBtns.boost ? 'is-pressed' : ''}`}
            aria-label="Afterburner boost"
            data-testid="mobile-boost-btn"
            {...bindAction('boost', (id, active) => steering.setBoostPointer(id, active), onBoostTapHaptic)}
          >
            BOOST
          </button>
        </div>

        <div className="mobile-v-arrows">
          <button
            type="button"
            className={`mobile-arrow-btn ${activeBtns.up ? 'is-pressed' : ''}`}
            aria-label={invertY ? 'Pitch down' : 'Pitch up'}
            data-testid="mobile-steer-up"
            {...bindDir('up', (id) => steering.pressUp(id), (id) => steering.releaseVertical(id))}
          >
            <span ref={upBarRef} className="mobile-arrow-fill" aria-hidden="true" />
            <span className="mobile-arrow-glyph" aria-hidden="true">▲</span>
          </button>
          <button
            type="button"
            className={`mobile-arrow-btn ${activeBtns.down ? 'is-pressed' : ''}`}
            aria-label={invertY ? 'Pitch up' : 'Pitch down'}
            data-testid="mobile-steer-down"
            {...bindDir('down', (id) => steering.pressDown(id), (id) => steering.releaseVertical(id))}
          >
            <span ref={downBarRef} className="mobile-arrow-fill" aria-hidden="true" />
            <span className="mobile-arrow-glyph" aria-hidden="true">▼</span>
          </button>
        </div>
      </div>
    </div>
  );
}
