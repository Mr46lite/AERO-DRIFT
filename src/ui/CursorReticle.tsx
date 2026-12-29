import { useEffect, useRef } from 'react';

export interface CursorReticleDomHandles {
  root: HTMLDivElement | null;
  tether: HTMLDivElement | null;
  puck: HTMLDivElement | null;
}

interface CursorReticleProps {
  onRegisterHandles: (handles: CursorReticleDomHandles | null) => void;
}

/**
 * Direct-DOM Cursor Vector Tether / Reticle overlay.
 * - Strictly `pointer-events: none` so it never intercepts mouse events or causes hover flicker.
 * - Updated directly in GameEngine.loop() via transform/opacity at 60-144 Hz (zero React re-renders).
 */
export function CursorReticle({ onRegisterHandles }: CursorReticleProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const tetherRef = useRef<HTMLDivElement>(null);
  const puckRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    onRegisterHandles({
      root: rootRef.current,
      tether: tetherRef.current,
      puck: puckRef.current,
    });
    return () => {
      onRegisterHandles(null);
    };
  }, [onRegisterHandles]);

  return (
    <div
      ref={rootRef}
      className="cursor-reticle-layer"
      aria-hidden="true"
      data-testid="cursor-reticle"
      style={{ opacity: 0 }}
    >
      <div ref={tetherRef} className="cursor-tether-line" />
      <div ref={puckRef} className="cursor-reticle-puck" />
    </div>
  );
}
