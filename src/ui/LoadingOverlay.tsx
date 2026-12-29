interface LoadingOverlayProps {
  progress: number;
  label: string;
  visible: boolean;
}

export function LoadingOverlay({ progress, label, visible }: LoadingOverlayProps) {
  if (!visible) return null;
  const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
  return (
    <div className="loading-overlay" aria-live="polite" aria-label="Loading game">
      <div className="loading-panel">
        <div className="loading-eyebrow">AERO // DRIFT</div>
        <h1 className="loading-title">INITIALIZING FLIGHT DECK</h1>
        <div className="loading-bar-track">
          <div className="loading-bar-fill" style={{ width: `${pct}%` }} />
        </div>
        <div className="loading-meta">
          <span>{label}</span>
          <span>{pct}%</span>
        </div>
      </div>
    </div>
  );
}
