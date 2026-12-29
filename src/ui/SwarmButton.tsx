import type { SwarmLockState } from '../gameplay/SwarmLockSystem';

interface SwarmButtonProps {
  state: SwarmLockState;
  canShowButton: boolean;
  armed: boolean;
  canFire: boolean;
  candidateCount: number;
  cooldown: number;
  onToggleArm: () => void;
  onFire: () => void;
}

/**
 * Pop-up-only Swarm button:
 * - Renders interactive toggle ONLY when all lock conditions are met (sole jet in forward cone, ready).
 * - Separates arming (Q / Swarm Toggle) from firing (F / Space / Launch button).
 * - When 2+ jets occupy the forward cone, stays un-popped and shows only a passive blocked notice.
 */
export function SwarmButton({
  state,
  canShowButton,
  armed,
  canFire,
  candidateCount,
  cooldown,
  onToggleArm,
  onFire,
}: SwarmButtonProps) {
  if (state === 'BLOCKED_MULTI') {
    return (
      <div className="swarm-passive swarm-passive-blocked" role="status" aria-live="polite">
        <span className="swarm-dot swarm-dot-blocked" />
        <span>SWARM BLOCKED [{candidateCount} IN CONE]</span>
      </div>
    );
  }

  if (state === 'COOLDOWN') {
    return (
      <div className="swarm-passive swarm-passive-cool" role="status" aria-live="polite">
        <span>SWARM RELOADING {cooldown.toFixed(1)}s</span>
      </div>
    );
  }

  // Zero targets ahead -> button stays hidden (no lock clutter when conditions aren't met)
  if (!canShowButton) {
    return null;
  }

  return (
    <div className="swarm-popup-stack" aria-live="polite">
      <button
        type="button"
        className={`swarm-toggle-btn ${armed ? 'is-armed' : ''}`}
        onClick={onToggleArm}
        aria-pressed={armed}
        data-testid="swarm-toggle-button"
      >
        <svg viewBox="0 0 24 24" className="swarm-icon" aria-hidden="true">
          <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <circle cx="12" cy="12" r="2.2" fill="currentColor" />
          <path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="currentColor" strokeWidth="1.8" />
        </svg>
        <span className="swarm-label">
          <strong>{armed ? 'SWARM ARMED' : 'SWARM READY'}</strong>
          <small>{armed ? 'Q TO DISARM · SOLE LOCK [1]' : 'PRESS Q TO ARM · SOLE LOCK [1]'}</small>
        </span>
      </button>

      {canFire && (
        <button
          type="button"
          className="swarm-fire-btn swarm-fire-btn-desktop"
          onClick={onFire}
          data-testid="swarm-fire-button"
        >
          <span>FIRE SALVO</span>
          <small>F / SPACE / LMB</small>
        </button>
      )}
    </div>
  );
}
