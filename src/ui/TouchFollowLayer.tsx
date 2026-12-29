import { useEffect, useRef, useState } from 'react';
import { TOUCH_FOLLOW_RADIUS_PX, type MobileSteeringController } from '../core/mobileSteering';
import type { SwarmLockState } from '../gameplay/SwarmLockSystem';

interface TouchFollowLayerProps {
  steering: MobileSteeringController;
  enabled: boolean;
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
 * Mode A — Touch-Follow (Drag-Anywhere):
 * - Dragging a finger anywhere on the flight area anchors a virtual steering puck and
 *   guides the jet nose relative to that touch-down anchor (mobile cursor-flight adaptation).
 * - Paired with large independent multi-touch buttons for BOOST, BRAKE, and SWARM ARM/FIRE.
 */
export function TouchFollowLayer({
  steering,
  enabled,
  swarmState,
  swarmCanShowButton,
  swarmArmed,
  swarmCanFire,
  swarmCandidateCount,
  swarmCooldown,
  onToggleSwarmArm,
  onFireSwarm,
  onBoostTapHaptic,
}: TouchFollowLayerProps) {
  const dragPtrRef = useRef<number | null>(null);
  const ringRef = useRef<HTMLDivElement>(null);
  const puckRef = useRef<HTMLDivElement>(null);
  const [activeBtns, setActiveBtns] = useState({ boost: false, brake: false });
  const ptrMapRef = useRef<{ boost: Set<number>; brake: Set<number> }>({
    boost: new Set(),
    brake: new Set(),
  });

  const hideReticle = () => {
    if (ringRef.current) ringRef.current.style.opacity = '0';
  };

  const updateReticle = (anchorX: number, anchorY: number, currentX: number, currentY: number) => {
    const ring = ringRef.current;
    const puck = puckRef.current;
    if (!ring || !puck) return;
    ring.style.opacity = '1';
    ring.style.transform = `translate3d(${anchorX - TOUCH_FOLLOW_RADIUS_PX}px, ${anchorY - TOUCH_FOLLOW_RADIUS_PX}px, 0)`;
    let dx = currentX - anchorX;
    let dy = currentY - anchorY;
    const dist = Math.hypot(dx, dy);
    if (dist > TOUCH_FOLLOW_RADIUS_PX) {
      dx = (dx / dist) * TOUCH_FOLLOW_RADIUS_PX;
      dy = (dy / dist) * TOUCH_FOLLOW_RADIUS_PX;
    }
    puck.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
  };

  useEffect(() => {
    if (!enabled) {
      dragPtrRef.current = null;
      ptrMapRef.current.boost.clear();
      ptrMapRef.current.brake.clear();
      steering.reset();
      hideReticle();
      setActiveBtns({ boost: false, brake: false });
    }
  }, [enabled, steering]);

  const syncBtns = () => {
    setActiveBtns({
      boost: ptrMapRef.current.boost.size > 0,
      brake: ptrMapRef.current.brake.size > 0,
    });
  };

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
        // Ignore capture error
      }
      const wasEmpty = ptrMapRef.current[key].size === 0;
      ptrMapRef.current[key].add(e.pointerId);
      setter(e.pointerId, true);
      if (wasEmpty && onDown) onDown();
      syncBtns();
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (!ptrMapRef.current[key].delete(e.pointerId)) return;
      setter(e.pointerId, false);
      syncBtns();
    },
    onPointerCancel: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (!ptrMapRef.current[key].delete(e.pointerId)) return;
      setter(e.pointerId, false);
      syncBtns();
    },
    onLostPointerCapture: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (!ptrMapRef.current[key].delete(e.pointerId)) return;
      setter(e.pointerId, false);
      syncBtns();
    },
  });

  const handleSwarmTap = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (!enabled) return;
    if (swarmArmed && swarmCanFire) onFireSwarm();
    else if (swarmCanShowButton) onToggleSwarmArm();
  };

  return (
    <>
      {/* Full-screen drag-anywhere steering surface behind HUD buttons */}
      <div
        className="touch-follow-surface"
        data-testid="touch-follow-surface"
        aria-label="Drag anywhere to steer jet"
        onPointerDown={(e) => {
          if (!enabled) return;
          if (!steering.startTouchFollow(e.pointerId, e.clientX, e.clientY)) return;
          dragPtrRef.current = e.pointerId;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore capture error
          }
          updateReticle(e.clientX, e.clientY, e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (dragPtrRef.current !== e.pointerId) return;
          steering.moveTouchFollow(e.pointerId, e.clientX, e.clientY, TOUCH_FOLLOW_RADIUS_PX);
          const r = steering.getTouchFollowReticle();
          updateReticle(r.anchorX, r.anchorY, e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          if (dragPtrRef.current !== e.pointerId) return;
          dragPtrRef.current = null;
          steering.endTouchFollow(e.pointerId);
          hideReticle();
        }}
        onPointerCancel={(e) => {
          if (dragPtrRef.current !== e.pointerId) return;
          dragPtrRef.current = null;
          steering.endTouchFollow(e.pointerId);
          hideReticle();
        }}
        onLostPointerCapture={(e) => {
          if (dragPtrRef.current !== e.pointerId) return;
          dragPtrRef.current = null;
          steering.endTouchFollow(e.pointerId);
          hideReticle();
        }}
      >
        <div
          ref={ringRef}
          className="touch-follow-ring"
          style={{
            width: `${TOUCH_FOLLOW_RADIUS_PX * 2}px`,
            height: `${TOUCH_FOLLOW_RADIUS_PX * 2}px`,
            opacity: 0,
          }}
        >
          <div ref={puckRef} className="touch-follow-puck" />
        </div>
      </div>

      {/* Large tap buttons for Boost, Brake, and Swarm Arm/Fire */}
      <div className="touch-follow-actions" data-testid="touch-follow-actions">
        <button
          type="button"
          className={`mobile-action-btn mobile-brake-btn mobile-follow-btn ${activeBtns.brake ? 'is-pressed' : ''}`}
          aria-label="Airbrake"
          data-testid="mobile-brake-btn"
          {...bindAction('brake', (id, active) => steering.setBrakePointer(id, active))}
        >
          BRAKE
        </button>

        <div className="touch-follow-right-stack">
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
              className={`mobile-action-btn mobile-swarm-btn mobile-follow-btn ${swarmArmed && swarmCanFire ? 'is-fire' : swarmArmed ? 'is-armed' : ''}`}
              aria-label={swarmArmed && swarmCanFire ? 'Fire swarm salvo' : 'Arm swarm lock'}
              data-testid={swarmArmed && swarmCanFire ? 'mobile-swarm-fire-button' : 'mobile-swarm-arm-button'}
              onPointerDown={handleSwarmTap}
            >
              {swarmArmed && swarmCanFire ? 'FIRE' : swarmArmed ? 'ARMED' : 'SWARM'}
            </button>
          )}
          <button
            type="button"
            className={`mobile-action-btn mobile-boost-btn mobile-follow-btn ${activeBtns.boost ? 'is-pressed' : ''}`}
            aria-label="Afterburner boost"
            data-testid="mobile-boost-btn"
            {...bindAction('boost', (id, active) => steering.setBoostPointer(id, active), onBoostTapHaptic)}
          >
            BOOST
          </button>
        </div>
      </div>
    </>
  );
}
