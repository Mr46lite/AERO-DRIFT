import { useRef } from 'react';

interface TouchControlsProps {
  onStick: (pitch: number, roll: number) => void;
  onBoost: (active: boolean) => void;
  onBrake: (active: boolean) => void;
  showFireSalvo: boolean;
  onFireSalvo: () => void;
}

export function TouchControls({ onStick, onBoost, onBrake, showFireSalvo, onFireSalvo }: TouchControlsProps) {
  const padRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const pointerIdRef = useRef<number | null>(null);

  const updateFromClient = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    const maxR = rect.width * 0.38;
    let dx = (clientX - cx) / maxR;
    let dy = (clientY - cy) / maxR;
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      dx /= len;
      dy /= len;
    }
    if (knobRef.current) {
      knobRef.current.style.transform = `translate(${dx * maxR}px, ${dy * maxR}px)`;
    }
    // Drag down = pitch up, drag right = roll right
    onStick(dy, dx);
  };

  const resetStick = () => {
    pointerIdRef.current = null;
    if (knobRef.current) {
      knobRef.current.style.transform = 'translate(0px, 0px)';
    }
    onStick(0, 0);
  };

  return (
    <div className="touch-controls" aria-label="Touch flight controls">
      <div
        ref={padRef}
        className="touch-stick"
        onPointerDown={(e) => {
          pointerIdRef.current = e.pointerId;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateFromClient(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (pointerIdRef.current !== e.pointerId) return;
          updateFromClient(e.clientX, e.clientY);
        }}
        onPointerUp={resetStick}
        onPointerCancel={resetStick}
      >
        <div className="touch-stick-ring" />
        <div ref={knobRef} className="touch-stick-knob" />
      </div>

      <div className="touch-actions">
        {showFireSalvo && (
          <button
            type="button"
            className="touch-btn touch-fire"
            onClick={onFireSalvo}
            data-testid="mobile-swarm-fire-button"
          >
            FIRE SALVO
          </button>
        )}
        <button
          type="button"
          className="touch-btn touch-boost"
          onPointerDown={() => onBoost(true)}
          onPointerUp={() => onBoost(false)}
          onPointerCancel={() => onBoost(false)}
          onPointerLeave={() => onBoost(false)}
        >
          BOOST
        </button>
        <button
          type="button"
          className="touch-btn touch-brake"
          onPointerDown={() => onBrake(true)}
          onPointerUp={() => onBrake(false)}
          onPointerCancel={() => onBrake(false)}
          onPointerLeave={() => onBrake(false)}
        >
          BRAKE
        </button>
      </div>
    </div>
  );
}
